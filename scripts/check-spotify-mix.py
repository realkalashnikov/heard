"""Exercise playlist import → queue → decoded audio in Edge. Requires bun run build.

Default: offline catalog fixture and two locally generated, tagged FLACs (ffmpeg).
--url points at a live player, without intercepting its requests. Add --catalog to
use the Marina Sena example with real streaming instead of the two test files.
"""
import argparse
import json
import runpy
import subprocess
from io import BytesIO
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.parse import parse_qs, urlsplit

from playwright.sync_api import expect, sync_playwright


HERE = Path(__file__).resolve().parent
AUDIO = runpy.run_path(str(HERE / 'check-que-tal.py'))
DEMO = HERE.parent / 'docs' / 'exemplo-playlist-spotify.json'
DIST = HERE.parent / 'dist'
ARTIST, ALBUM = 'Heard · teste', 'Sessão de teste'


def expect_audio(page, key, source, duration, recording=None):
    page.wait_for_function('''([key, source, duration, id]) => {
        const slot = window.__heardLiveDeck;
        if (slot?.key !== key || slot.deck.source !== source) return false;
        const a = slot.deck.audio;
        return Math.abs(a.duration - duration) < 2 && !a.paused && a.currentTime > .1 &&
            a.webkitAudioDecodedByteCount > 0 && (!id || new URL(a.currentSrc).searchParams.get('id') === id);
    }''', arg=[key, source, duration, recording], timeout=45_000)
    first = AUDIO['sample'](page)
    try:
        page.wait_for_function('''([key, t, count]) => { const slot = window.__heardLiveDeck;
            return slot?.key === key && slot.deck.audio.currentTime > t + 1 && slot.deck.audio.webkitAudioDecodedByteCount > count;
        }''', arg=[key, first['seconds'], first['decoded']], timeout=10_000)
    except Exception:
        print('Primeira e última amostras:', first, AUDIO['sample'](page), flush=True)
        raise
    last = AUDIO['sample'](page)
    rms = AUDIO['signal_level'](page)
    assert rms > .001 and not page.locator('iframe[src*="/embed/"]').count()
    print(f"{recording or source}: {first['seconds']:.3f}–{last['seconds']:.3f} s; {first['decoded']}–{last['decoded']} bytes; RMS {rms:.4f}", flush=True)


def flac(directory, title, frequency):
    out = directory / (title + '.flac')
    subprocess.run(['ffmpeg', '-hide_banner', '-loglevel', 'error', '-nostdin', '-f', 'lavfi', '-i',
                    f'sine=frequency={frequency}:duration=120', '-c:a', 'flac', '-metadata', 'title=' + title,
                    '-metadata', 'artist=' + ARTIST, '-metadata', 'album=' + ALBUM, str(out)], check=True)
    return out


def check(page, args, directory):
    url = args.url or 'https://heard.test/integracoes/spotify'
    pages = urlsplit(url).hostname == 'realkalashnikov.github.io'
    library = url.split('?')[0] + '?tela=biblioteca' if pages else url.rsplit('/integracoes/', 1)[0] + '/biblioteca'
    if not args.url:
        def http(route):
            u = urlsplit(route.request.url)
            if u.netloc != 'heard.test':
                return route.abort()
            if u.path == '/api/music':
                q = parse_qs(u.query).get('q', [''])[0]
                if q.startswith('Erro de consulta'):
                    return route.fulfill(status=502)
                return route.fulfill(json={'entries': []})
            if u.path.startswith('/api/'):
                return route.fulfill(status=404)
            if route.request.is_navigation_request():
                return route.fulfill(path=DIST / 'index.html')
            asset = (DIST / u.path.lstrip('/')).resolve()
            return route.fulfill(path=asset) if DIST in asset.parents and asset.is_file() else route.fulfill(status=404)
        page.route('**/*', http)

    title_a, title_b = ('Que Tal', 'Por Supuesto') if args.catalog else ('Tom A', 'Tom B')
    if args.catalog:
        assert args.url, 'Use --url com um servidor real para medir as gravações do catálogo.'
        data = json.loads(DEMO.read_text(encoding='utf8'))
    else:
        page.goto(library, wait_until='domcontentloaded')
        with page.expect_file_chooser() as picker:
            page.get_by_role('button', name='Importar áudio', exact=True).click()
        picker.value.set_files([flac(directory, title_a, 220), flac(directory, title_b, 330)])
        expect(page.get_by_role('button', name=f'Tocar {title_b}, {ARTIST}', exact=True)).to_be_visible()
        titles = [title_a, title_b, title_a] if args.url else [title_a, 'Erro de consulta', title_b, 'Sem correspondência', title_a]
        data = {'playlists': [{'name': 'Mix de teste · Heard', 'items': [{'track': {
            'trackName': t, 'artistName': ARTIST, 'albumName': ALBUM}} for t in titles]}]}
    page.goto(url, wait_until='domcontentloaded')
    page.locator('input[accept*=json]').set_input_files({'name': 'Playlist1.json', 'mimeType': 'application/json', 'buffer': json.dumps(data).encode()})
    page.get_by_role('button', name='Buscar faixas', exact=True).click()
    expect(page.get_by_text('3 faixas encontradas', exact=False)).to_be_visible(timeout=40_000)
    if not args.url:
        expect(page.get_by_text('1 com falha na consulta', exact=False)).to_be_visible()
        expect(page.get_by_text('1 sem correspondência', exact=False)).to_be_visible()
    page.get_by_role('button', name='Salvar na Biblioteca', exact=True).click()
    expect(page.get_by_role('button', name='Abrir playlist')).to_be_visible()
    page.get_by_role('button', name='Tocar faixas encontradas').click()
    session = AUDIO['SESSION']
    page.wait_for_function(f'{session}.queue?.length >= 3')
    queue = page.evaluate(session)['queue'][:3]
    assert [x['track']['title'] for x in queue] == [title_a, title_b, title_a]
    assert len({x['key'] for x in queue}) == 3 and queue[0]['track']['id'] == queue[2]['track']['id']
    bar = page.get_by_role('region', name='Player', exact=True)
    for i, x in enumerate(queue):
        if i:
            bar.get_by_role('button', name='Próxima faixa', exact=True).click()
        entry = x['track']
        print(f"Ocorrência {i+1}: {entry['title']} · {entry['artist']}", flush=True)
        expect_audio(page, x['key'], 'stream' if args.catalog else 'file', entry['seconds'], entry['id'] if args.catalog else None)
    bar.get_by_role('button', name='Pausar', exact=True).click()
    page.get_by_role('button', name='Abrir playlist').click()
    page.reload(wait_until='domcontentloaded')
    expect(page.get_by_role('heading', name=data['playlists'][0]['name'])).to_be_visible()
    expect(page.locator('main .songs .song-link')).to_have_count(3)
    assert page.evaluate(session)['key'] == queue[2]['key']
    if args.screenshot:
        from PIL import Image
        if args.catalog:
            page.wait_for_function('Array.from(document.querySelectorAll(".playlist-detail img")).every(img => img.complete)')
        Image.open(BytesIO(page.screenshot())).save(args.screenshot, quality=85)
    print('Três ocorrências na fila e na playlist salva; a duplicata manteve sua própria posição na fila.', flush=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--url')
    parser.add_argument('--catalog', action='store_true')
    parser.add_argument('--screenshot')
    args = parser.parse_args()
    with TemporaryDirectory() as tmp, sync_playwright() as pw:
        browser = pw.chromium.launch(channel='msedge')
        try:
            check(browser.new_page(viewport={'width': 1140, 'height': 790}, reduced_motion='reduce'), args, Path(tmp))
        finally:
            browser.close()
