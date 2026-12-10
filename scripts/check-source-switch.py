"""Edge regression: a failed preload must not turn a paused file switch into Play.

The catalog track and failed stream are fixtures in both modes. --pages uses the
published UI. All playable audio is generated here; this does not test Que Tal.
Requires bun run build (local mode), FFmpeg and Playwright with Edge.
"""
import argparse
from io import BytesIO
import json
from pathlib import Path
import runpy
from shutil import copyfile
from tempfile import TemporaryDirectory
from urllib.parse import parse_qs, urlsplit

from playwright.sync_api import expect, sync_playwright


HERE = Path(__file__).resolve().parent
MIX = runpy.run_path(str(HERE / 'check-spotify-mix.py'))
SESSION = MIX['AUDIO']['SESSION']
SONG = dict(id='aa000000001', title='Tom de referência', artist='Heard · teste',
            kind='song', source='youtube', seconds=120)
KEY, START = 'segunda-ocorrencia', 51.25
STORAGE = 'heard:session-playback'


def capture(page, filename):
    from PIL import Image
    Image.open(BytesIO(page.screenshot())).save(filename, quality=86)


def check(page, directory, pages, screenshot, mobile_screenshot):
    origin = 'https://realkalashnikov.github.io' if pages else 'https://heard.test'
    url = origin + ('/heard/?tela=tocando' if pages else '/tocando')
    backend = 'realkalashnikov-heard.vercel.app' if pages else 'heard.test'
    dist = HERE.parent / 'dist'
    first_file = MIX['flac'](directory, 'Tom de referência', 330)
    second_file = directory / 'Segunda cópia.flac'
    copyfile(first_file, second_file)
    queue = [{'track': SONG, 'key': k} for k in ['primeira-ocorrencia', KEY]]
    old_session = json.dumps(dict(queue=queue, key=KEY, position=START, playing=False, official=True))
    page.add_init_script(f'''if (location.origin === {json.dumps(origin)} && !sessionStorage.getItem('{STORAGE}'))
        sessionStorage.setItem('{STORAGE}', {json.dumps(old_session)});''')
    stream_gets, embeds = [], []

    def http(route):
        request = route.request
        u = urlsplit(request.url)
        if u.hostname == backend and u.path == '/api/stream' and parse_qs(u.query).get('id') == [SONG['id']]:
            if request.method == 'GET':
                stream_gets.append(request.method)
            return route.fulfill(status=503, headers={'Access-Control-Allow-Origin': '*',
                'Access-Control-Expose-Headers': 'X-Heard-Stream-Error', 'X-Heard-Stream-Error': 'upstream-session-required'})
        if u.hostname == backend and u.path == '/api/music':
            return route.fulfill(json={'entries': []}, headers={'Access-Control-Allow-Origin': '*'})
        if '/embed/' in u.path:
            embeds.append(u.hostname)
            return route.abort()
        if pages:
            return route.continue_()
        if u.hostname != 'heard.test' or u.path.startswith('/api/'):
            return route.fulfill(status=404)
        if request.is_navigation_request():
            return route.fulfill(path=dist / 'index.html')
        asset = (dist / u.path.lstrip('/')).resolve()
        return route.fulfill(path=asset) if dist in asset.parents and asset.is_file() else route.fulfill(status=404)

    def session():
        saved = page.evaluate(SESSION)
        assert saved['key'] == KEY and [x['key'] for x in saved['queue']] == [x['key'] for x in queue]
        assert not embeds and not page.locator('iframe[src*="/embed/"]').count()
        return saved

    menu = page.locator('.now-menu')

    def option(name):
        if not menu.evaluate('el => el.open'):
            menu.get_by_label('Mais opções da faixa').click()
        return menu.get_by_role('button', name=name, exact=True)

    def choose(label, path, old_blob=''):
        with page.expect_file_chooser() as picker:
            option(label).click()
        picker.value.set_files(path)
        page.wait_for_function('''old => { const deck = window.__heardLiveDeck?.deck;
            return deck?.source === 'file' && deck.audio.currentSrc.startsWith('blob:') &&
                deck.audio.currentSrc !== old && deck.audio.readyState >= 3 && !deck.audio.seeking; }''', arg=old_blob)

    def failed():
        page.wait_for_function("window.__heardLiveDeck?.deck.source === 'stream' && !!window.__heardLiveDeck.deck.audio.error")
        expect(page.locator('.toast[data-error="true"]')).to_be_visible()

    page.route('**/*', http)
    page.goto(url, wait_until='domcontentloaded')
    failed()
    assert session()['position'] == START and not session()['playing']
    choose('Usar meu arquivo desta faixa', first_file)
    expect(page.locator('.now-play-button')).to_have_attribute('aria-label', 'Reproduzir')
    first = MIX['AUDIO']['sample'](page)
    assert first['paused'] and abs(first['seconds'] - START) < .1 and not session()['playing'], first
    print(f"Primeiro vínculo após a falha: pausada em {first['seconds']:.3f} s.", flush=True)
    if mobile_screenshot:
        page.set_viewport_size({'width': 320, 'height': 740})
        page.wait_for_function('document.documentElement.scrollWidth <= innerWidth')
        expect(page.locator('.now-play-button')).to_be_in_viewport()
        capture(page, mobile_screenshot)
        page.set_viewport_size({'width': 1140, 'height': 790})
    old_blob = page.evaluate('window.__heardLiveDeck.deck.audio.currentSrc')
    page.get_by_role('button', name='Reproduzir', exact=True).click()
    MIX['expect_audio'](page, KEY, 'file', SONG['seconds'])
    before_swap = MIX['AUDIO']['sample'](page)['seconds']
    choose('Trocar arquivo desta faixa', second_file, old_blob)
    MIX['expect_audio'](page, KEY, 'file', SONG['seconds'])
    after_swap = MIX['AUDIO']['sample'](page)['seconds']
    assert before_swap - .1 <= after_swap < before_swap + 8 and session()['playing']
    page.get_by_role('button', name='Pausar', exact=True).click()
    saved = session()['position']
    assert not session()['playing']
    if screenshot:
        option('Voltar ao streaming').wait_for()
        capture(page, screenshot)
    option('Voltar ao streaming').click()
    failed()
    page.reload(wait_until='domcontentloaded')
    failed()
    assert abs(session()['position'] - saved) < .1 and not session()['playing']
    count = len(stream_gets)
    page.get_by_role('button', name='Reproduzir', exact=True).click()
    expect(page.locator('.toast[data-error="true"]')).to_be_visible()
    assert len(stream_gets) > count and session()['playing']
    choose('Usar meu arquivo desta faixa', first_file)
    MIX['expect_audio'](page, KEY, 'file', SONG['seconds'])
    assert saved - .1 < MIX['AUDIO']['sample'](page)['seconds'] < saved + 8 and session()['playing']
    print(f'Retorno ao stream e recarga: pausada em {saved:.3f} s. Reproduzir retomou a mesma ocorrência pelo arquivo.', flush=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--pages', action='store_true')
    parser.add_argument('--screenshot')
    parser.add_argument('--mobile-screenshot')
    args = parser.parse_args()
    with TemporaryDirectory() as tmp, sync_playwright() as pw:
        browser = pw.chromium.launch(channel='msedge')
        try:
            page = browser.new_page(viewport={'width': 1140, 'height': 790}, reduced_motion='reduce')
            check(page, Path(tmp), args.pages, args.screenshot, args.mobile_screenshot)
        finally:
            browser.close()
