"""Edge + built Heard + actual HTTP handlers/Neon. Only Discord and the catalog are fixtures.

bun run build; configure DATABASE_URL for a test DB; python scripts/check-account.py [--screenshots]
The two fictional accounts from this run and their dependent rows are removed on exit.
"""
import argparse
import hashlib
import json
import subprocess
from base64 import urlsafe_b64encode
from pathlib import Path
from urllib.parse import parse_qs, urlencode, urlsplit

from playwright.sync_api import expect, sync_playwright


def check(browser, origin, capture):
    context = browser.new_context(viewport={'width': 1140, 'height': 790}, reduced_motion='reduce')
    page = context.new_page()
    dist = Path('dist').resolve()
    songs = [dict(id=key, title=title, artist='Artista de teste', source='youtube', kind='song', seconds=190)
             for key, title in [('aa000000001', 'Faixa do visitante'), ('bb000000002', 'Faixa da conta')]]
    attempt, challenges, presence_posts = ['cancel'], {}, []

    def http(route):
        request = route.request
        url = urlsplit(request.url)
        if (url.hostname, url.path) == ('discord.com', '/oauth2/authorize'):
            query = parse_qs(url.query)
            assert query['scope'] == ['identify'] and query['code_challenge_method'] == ['S256']
            state = query['state'][0]
            challenges[state] = query['code_challenge'][0]
            callback = query['redirect_uri'][0]
            assert callback == origin + '/api/discord'
            params = {'state': state, **({'error': 'access_denied'} if attempt[0] == 'cancel' else {'code': attempt[0]})}
            return route.fulfill(status=302, headers={'Location': callback + '?' + urlencode(params)})
        if url.netloc != urlsplit(origin).netloc:
            return route.abort()
        if url.path == '/api/account':
            data = request.post_data_json
            if data['action'] == 'confirm':
                digest = hashlib.sha256(data['verifier'].encode()).digest()
                assert urlsafe_b64encode(digest).decode().rstrip('=') == challenges.pop(data['state'])
            return route.continue_()
        if url.path == '/api/discord' and 'state=' in url.query:
            return route.continue_()
        if url.path == '/api/discord' and request.method == 'POST':
            presence_posts.append(request.post_data_json['action'])
        if url.path == '/api/music':
            return route.fulfill(json={'entries': songs if 'q=' in url.query else []})
        if url.path.startswith('/api/'):
            return route.fulfill(status=404)
        if request.is_navigation_request():
            return route.fulfill(path=dist / 'index.html')
        asset = (dist / url.path.lstrip('/')).resolve()
        return route.fulfill(path=asset) if dist in asset.parents and asset.is_file() else route.fulfill(status=404)

    context.route('**/*', http)
    settings = origin + '/ajustes'
    search = origin + '/buscar?q=teste'
    library = origin + '/biblioteca'

    def navigate(url):
        page.goto(url, wait_until='domcontentloaded')

    def button(name, tab=page):
        return tab.get_by_role('button', name=name, exact=True)

    def collection(titles, tab=page):
        for song in songs:
            name = song['title']
            expect(button(f'Tocar {name}, Artista de teste', tab)).to_have_count(int(name in titles))

    def login(who):
        attempt[0] = who
        navigate(settings)
        button('Entrar com Discord').click()
        if who == 'cancel':
            expect(page.get_by_role('status').filter(has_text='cancelada')).to_be_visible()
        else:
            expect(page.get_by_text('Ouvinte de teste ' + who[-1].upper(), exact=True)).to_be_visible(timeout=30_000)
        assert urlsplit(page.url).fragment == ''

    def shot(name):
        if capture:
            from io import BytesIO
            from PIL import Image
            Image.open(BytesIO(page.screenshot())).save(Path('docs') / name, quality=85)

    navigate(settings)
    expect(button('Entrar com Discord')).to_be_visible()
    shot('conta-heard-visitante.webp')
    navigate(search)
    button('Favoritar Faixa do visitante').click()
    expect(button('Favoritar Faixa do visitante')).to_have_attribute('aria-pressed', 'true')
    login('cancel')
    login('fixture-a')
    navigate(library)
    collection([])
    navigate(search)
    button('Favoritar Faixa da conta').click()
    expect(button('Favoritar Faixa da conta')).to_have_attribute('aria-pressed', 'true', timeout=20_000)
    navigate(library)
    collection(['Faixa da conta'])
    page.reload()
    collection(['Faixa da conta'])
    navigate(settings)
    expect(page.get_by_text('1 favorita na sua conta.')).to_be_visible()
    page.set_viewport_size({'width': 320, 'height': 740})
    page.wait_for_function('document.documentElement.scrollWidth <= innerWidth && document.querySelector(".heard-account").getBoundingClientRect().left < 32')
    shot('conta-heard-celular.webp')
    page.set_viewport_size({'width': 1140, 'height': 790})
    other = context.new_page()
    other.goto(library)
    collection(['Faixa da conta'], other)
    button('Sair da conta').click()
    expect(button('Entrar com Discord')).to_be_visible()
    collection(['Faixa do visitante'], other)
    login('fixture-b')
    collection([], other)
    navigate(settings)
    expect(page.get_by_text('Ouvinte de teste B', exact=True)).to_be_visible()
    button('Sair da conta').click()
    expect(button('Entrar com Discord')).to_be_visible()
    login('fixture-a')
    navigate(library)
    collection(['Faixa da conta'])
    button('Favoritar Faixa da conta').click()
    collection([])
    page.reload()
    collection([])
    navigate(settings)
    expect(page.get_by_text('Suas favoritas do catálogo aparecerão na Biblioteca.')).to_be_visible()
    assert not presence_posts
    assert [e['title'] for e in json.loads(page.evaluate("localStorage.getItem('heard:saved')"))] == ['Faixa do visitante']
    context.close()
    print('Edge + Neon: visitante, cancelamento, S256, duas contas isoladas, duas abas, recarga, remoção e logout; zero pedidos de presença.')


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--screenshots', action='store_true')
    args = parser.parse_args()
    fixture = subprocess.Popen(['bun', 'scripts/fixture-account.ts'], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True)
    try:
        origin = fixture.stdout.readline().strip()
        assert origin.startswith('http://127.0.0.1:'), 'O servidor da fixture não abriu.'
        with sync_playwright() as playwright:
            browser = playwright.chromium.launch(channel='msedge')
            check(browser, origin, args.screenshots)
            browser.close()
    finally:
        fixture.stdin.close()
        assert fixture.wait(timeout=25) == 0, 'A limpeza das contas de teste não concluiu.'
