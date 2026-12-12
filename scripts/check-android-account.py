"""Check the browser handoff in an installed debug APK, on a dedicated test emulator.

No Discord app, login, consent or credentials required. Example (adb on PATH):
python scripts/check-android-account.py --device emulator-5572 --captures /path/to/output
"""
import argparse
from io import BytesIO
from pathlib import Path
import re
import subprocess
from time import monotonic, sleep
from urllib.request import urlopen

from playwright.sync_api import expect, sync_playwright


APP = 'io.github.realkalashnikov.heard'
ACTIVITY = APP + '/.MainActivity'


def check(args):
    def adb(*command):
        return subprocess.check_output([args.adb, '-s', args.device, *command], timeout=30)

    def shell(*command):
        return adb('shell', *command).decode(errors='replace').strip()

    def foreground(package):
        deadline = monotonic() + 15
        while monotonic() < deadline:
            state = shell('dumpsys', 'activity', 'activities')
            match = re.search(r'(?:topResumedActivity|mResumedActivity)=[^\n]+?\su\d+\s+([\w.]+)/', state)
            if match and match[1] == package:
                return
            sleep(.2)
        raise AssertionError(f'{package} não assumiu o primeiro plano.')

    def capture(page, name):
        if args.captures:
            from PIL import Image
            foreground(APP)  # Never capture an external login screen.
            args.captures.mkdir(parents=True, exist_ok=True)
            with Image.open(BytesIO(page.locator('.heard-account').screenshot())) as image:
                image.thumbnail((650, 1300))
                image.convert('RGB').save(args.captures / name, quality=86)

    assert shell('getprop', 'ro.kernel.qemu') == '1', 'O teste requer um emulador dedicado.'
    assert not shell('pm', 'list', 'packages', 'com.discord'), 'Use um emulador sem o aplicativo Discord.'
    browser = shell('cmd', 'role', 'get-role-holders', 'android.app.role.BROWSER')
    assert re.fullmatch(r'[\w.]+', browser) and browser != APP, 'Escolha um navegador padrão no emulador.'
    shell('am', 'start', '-W', '-n', ACTIVITY)
    foreground(APP)
    pid = shell('pidof', APP)
    assert pid.isdecimal(), 'Processo do Heard não encontrado.'
    port = adb('forward', 'tcp:0', 'localabstract:webview_devtools_remote_' + pid).decode().strip()
    try:
        endpoint = 'http://127.0.0.1:' + port
        deadline = monotonic() + 25
        while monotonic() < deadline:
            try:
                with urlopen(endpoint + '/json/list', timeout=2) as response:
                    if b'webSocketDebuggerUrl' in response.read():
                        break
            except OSError:
                pass
            sleep(.2)
        else:
            raise AssertionError('A WebView de depuração do Heard não ficou disponível.')
        with sync_playwright() as playwright:
            client = playwright.chromium.connect_over_cdp(endpoint, no_defaults=True)
            page = client.contexts[0].pages[0]
            origin = page.evaluate('location.origin')
            assert origin in ('http://tauri.localhost', 'https://tauri.localhost'), 'O APK não está na origem do Heard.'
            page.goto(origin + '/?tela=ajustes', wait_until='domcontentloaded')
            assert page.evaluate("!localStorage.getItem('heard:account-session') && !sessionStorage.getItem('heard:account-grant')"), 'Use uma instância de teste sem sessão nem pedido de entrada.'
            def button(label):
                return page.get_by_role('button', name=label, exact=True)

            expect(button('Entrar com Discord')).to_be_visible()
            capture(page, 'android-conta-visitante.webp')
            button('Entrar com Discord').click()
            foreground(browser)
            assert page.evaluate('''() => {
                const grant = JSON.parse(sessionStorage.getItem('heard:account-grant'));
                const url = new URL(grant.url);
                return url.origin === 'https://discord.com' && url.pathname === '/oauth2/authorize' &&
                    url.searchParams.get('scope') === 'identify' && url.searchParams.get('code_challenge_method') === 'S256';
            }'''), 'O pedido não é de identificação com PKCE.'
            print(f'Primeiro plano: {browser}; autorização Discord identify/S256; WebView preservada.', flush=True)

            def resume_app():
                shell('input', 'keyevent', 'KEYCODE_BACK')
                foreground(APP)
                assert page.evaluate('location.origin') == origin
                expect(page.get_by_text('Aguardando sua autorização no navegador.', exact=True)).to_be_visible(timeout=35_000)

            resume_app()
            button('Abrir Discord no navegador').click()
            foreground(browser)
            resume_app()
            with page.expect_response(lambda res: res.url.endswith('/api/account') and res.request.method == 'POST'
                                      and res.request.post_data_json.get('action') == 'resume', timeout=35_000) as reply:
                button('Já autorizei').click()
            assert reply.value.ok and reply.value.json().get('pending') is True
            capture(page, 'android-conta-retorno.webp')
            button('Cancelar').click()
            expect(button('Entrar com Discord')).to_be_visible()
            assert page.evaluate("!localStorage.getItem('heard:account-session') && !sessionStorage.getItem('heard:account-grant')")
            print('Reabertura externa, retorno aos Ajustes, consulta pendente e cancelamento confirmados. Nenhuma sessão criada.')
    finally:
        adb('forward', '--remove', 'tcp:' + port)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--device', required=True)
    parser.add_argument('--adb', default='adb')
    parser.add_argument('--captures', type=Path)
    check(parser.parse_args())
