"""Check the packaged WebKitGTK app. An optional live test measures its own Pulse sink."""
from array import array
from math import sqrt
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory
from selenium import webdriver
from selenium.webdriver.common.action_chains import ActionChains
from selenium.webdriver.common.by import By
from selenium.webdriver.remote.file_detector import UselessFileDetector
from selenium.webdriver.support.ui import WebDriverWait
from selenium.webdriver.webkitgtk.service import Service


def print_trace(path, label):
    # WebDriver's raw log stays in the temporary directory. Share only our fields.
    pattern = r'^heardstream-check \d+ (?:start probe=(?:true|false) method=(?:GET|HEAD|OPTIONS) range=(?:true|false)|end status=\d{3} reason=[a-z-]+)$'
    lines = path.read_text(errors='replace').splitlines() if path.exists() else []
    events = [line for line in lines if re.fullmatch(pattern, line)]
    print(label, *events, sep='\n', flush=True)
    if not events:
        print('Nenhum evento do handler para a faixa neste intervalo.', flush=True)


def live_playback(driver, screenshot, sink, trace_log, local_file=None):
    wait = WebDriverWait(driver, 65)
    title, artist = ('Tom de referência', 'Heard') if local_file else ('Que Tal', 'Marina Sena, Fleezus')
    duration = 120 if local_file else 190.021
    source = 'file' if local_file else 'stream'
    prefix = 'heard-linux-file' if local_file else 'heard-linux'

    def visible(selector):
        return wait.until(lambda d: next((el for el in d.find_elements(By.CSS_SELECTOR, selector) if el.is_displayed()), None))

    def media():
        return driver.execute_script('''const slot = window.__heardLiveDeck;
            if (!slot) return null;
            const a = slot.deck.audio;
            return { key: slot.key, source: slot.deck.source, target: slot.deck.source === 'file'
                    ? a.currentSrc.startsWith('blob:') : a.currentSrc.includes('/c-sSVY8axz8'),
                seconds: a.currentTime, duration: Number.isFinite(a.duration) ? a.duration : 0,
                ready: a.readyState, paused: a.paused, seeking: a.seeking, error: a.error?.code ?? null };''')

    def session():
        return driver.execute_script('''const {key, position, playing, queue} = JSON.parse(sessionStorage.getItem('heard:session-playback') || '{}');
            const track = queue?.find(row => row.key === key)?.track;
            return {key, position, playing, title: track?.title, artist: track?.artist, id: track?.id};''')

    def sound(lo, hi):
        def at_position(_):
            state = media()
            if not state or state['key'] != key:
                return None
            if state['error']:
                raise AssertionError(f'Erro do elemento de áudio: {state}')
            return state if (state['source'] == source and state['target'] and abs(state['duration']-duration) < .4
                             and not state['paused'] and not state['seeking'] and state['ready'] >= 3
                             and lo < state['seconds'] < hi) else None

        start = wait.until(at_position)
        # Only the packaged app is routed to this monitor. Keep the level, discard the PCM.
        args = ['ffmpeg', '-nostdin', '-loglevel', 'error', '-f', 'pulse', '-i', f'{sink}.monitor',
                '-t', '0.5', '-ac', '1', '-ar', '16000', '-f', 's16le', 'pipe:1']
        pcm = array('h', subprocess.check_output(args, timeout=8))
        rms = sqrt(sum(x*x for x in pcm) / len(pcm)) / 32768 if pcm else 0
        end = media()
        assert rms > .001 and end and end['key'] == key and end['seconds'] > start['seconds'], (start, end, rms)
        assert not driver.find_elements(By.CSS_SELECTOR, 'iframe[src*="/embed/"]')
        print(f"{title} ({source}), {start['seconds']:.3f} → {end['seconds']:.3f} s; RMS {rms:.5f}", flush=True)
        return end

    try:
        if local_file:
            visible('.rail a[aria-label="Biblioteca"]').click()
            driver.find_element(By.CSS_SELECTOR, 'input[type="file"][multiple]').send_keys(str(local_file))
        else:
            visible('.rail a[aria-label="Buscar"]').click()
            visible('input[type="search"]').send_keys('que tal')
        visible(f'button[aria-label="Tocar {title}, {artist}"]').click()
        def selected(_):
            row = session()
            return row.get('key') if row.get('title') == title and row.get('artist') == artist and (local_file or row.get('id') == 'c-sSVY8axz8') else None
        key = wait.until(selected)
        sound(2, 30)
        slider = visible('.bar input[aria-label="Posição da faixa"]')
        # Selenium's offset is relative to the in-view center of the element.
        ActionChains(driver).move_to_element_with_offset(slider, -round(slider.size['width']*.01), 0).click().perform()
        target = duration * .49
        after_seek = sound(target - 3, target + 12)
        assert driver.save_screenshot(str(screenshot.with_name(f'{prefix}-playing.png')))
        visible('.bar button[aria-label="Pausar"]').click()
        wait.until(lambda _: media()['paused'] and not session()['playing'])
        saved = session()
        assert saved['key'] == key and abs(saved['position']-after_seek['seconds']) < 6, saved
        driver.refresh()
        resume = visible('.bar button[aria-label="Reproduzir"]')
        restored = session()
        assert not restored['playing'] and restored['key'] == saved['key'] and abs(restored['position']-saved['position']) < 1
        resume.click()
        sound(saved['position'], saved['position']+9)
        print(f"{title}: pausa em {saved['position']:.3f} s; mesma ocorrência após recarga.", flush=True)
        assert driver.save_screenshot(str(screenshot.with_name(f'{prefix}-resumed.png')))
        visible('.bar button[aria-label="Pausar"]').click()
    except Exception:
        print(f'Estado de {title} no pacote:', media(), flush=True)
        if not local_file:
            print_trace(trace_log, 'Handler antes da sonda:')
            diagnosis = driver.execute_async_script('''const done = arguments[0], src = window.__heardLiveDeck?.deck.audio.src;
                if (!src?.includes('/c-sSVY8axz8')) return done({semFaixa: true});
                const url = new URL(src); url.searchParams.set('heard-probe', '1');
                fetch(url, {headers: {Range: 'bytes=0-511'}, signal: AbortSignal.timeout(18000)}).then(r =>
                    done({status: r.status, reason: r.headers.get('X-Heard-Stream-Error'),
                        type: r.headers.get('Content-Type'), range: r.headers.get('Content-Range')}),
                    e => done({networkError: e.name}));''')
            print('Diagnóstico separado do primeiro Range:', diagnosis, flush=True)
        driver.save_screenshot(str(screenshot.with_name(f'{prefix}-interrupted.png')))
        raise


def main(binary, has_sdk, screenshot, temp):
    options = webdriver.WebKitGTKOptions()
    options.binary_location = binary
    # Match this app's WebKit automation session, not the default MiniBrowser.
    options.set_capability('browserName', 'wry')
    # Ubuntu 24.04's WebKitGTK wrapper predates the service= constructor.
    sink = os.environ.get('HEARD_TEST_SINK')
    trace_log = temp / 'webdriver.log'
    service = Service(executable_path=shutil.which('WebKitWebDriver'), log_output=str(trace_log) if sink else None,
                      env={**os.environ, 'HEARD_TRACE_RECORDING': 'c-sSVY8axz8'} if sink else None)
    service.start()
    try:
        with webdriver.Remote(command_executor=service.service_url, options=options) as driver:
            wait = WebDriverWait(driver, 35)
            link = wait.until(lambda d: d.find_element(By.CSS_SELECTOR, '.rail a[aria-label="Discord"]'))
            link.click()
            wait.until(lambda d: len(d.find_elements(By.CSS_SELECTOR, '.discord-page [role="switch"]')) == 8)
            status = driver.execute_async_script('''const done=arguments[0];
                window.__TAURI_INTERNALS__.invoke('discord_status').then(s=>done({available:s.available,connected:s.connected}),()=>done(null));''')
            assert status == {'available': has_sdk, 'connected': False}, status
            panel = driver.find_element(By.CSS_SELECTOR, '.discord-page')
            assert 'Explorando o Last.fm' in panel.text
            assert ('Conectar Discord' if has_sdk else 'SDK ausente') in panel.text
            driver.execute_async_script('const done=arguments[0]; requestAnimationFrame(() => requestAnimationFrame(() => done(true)))')
            assert driver.save_screenshot(screenshot)
            print('WebView Linux do pacote: oito atividades; SDK disponível:', has_sdk, '; conta desconectada.')
            if sink:
                # The driver and this tagged file live on the same runner.
                driver.file_detector = UselessFileDetector()
                local_file = temp / 'Tom de referência.flac'
                subprocess.run(['ffmpeg', '-nostdin', '-loglevel', 'error', '-f', 'lavfi', '-i',
                                'sine=frequency=330:duration=120', '-metadata', 'title=Tom de referência',
                                '-metadata', 'artist=Heard', str(local_file)], check=True)
                errors = []
                for file in (None, local_file):
                    try:
                        live_playback(driver, Path(screenshot), sink, trace_log, file)
                    except Exception as error:
                        errors.append(error)
                        print('Falhou:', 'arquivo de controle' if file else 'busca real', type(error).__name__, flush=True)
                if errors:
                    raise errors[0]
    finally:
        service.stop()
        if sink:
            print_trace(trace_log, 'Handler ao encerrar (sonda marcada com probe=true):')


if __name__ == '__main__':
    with TemporaryDirectory() as tmp:
        main(sys.argv[1], sys.argv[2] == 'true', sys.argv[3], Path(tmp))
