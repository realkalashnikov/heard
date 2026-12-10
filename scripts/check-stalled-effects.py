"""Freeze the reported clock of ONE effects deck in Edge, then measure its real replacement.

Requires Vite on port 5173 (or --url pointing at the published Library), Edge and FFmpeg.
The FLAC is generated here. Neither the clock fixture nor this recording tests public streaming.
"""
import argparse
from io import BytesIO
from pathlib import Path
import runpy
from tempfile import TemporaryDirectory

from playwright.sync_api import expect, sync_playwright


MIX = runpy.run_path(str(Path(__file__).with_name('check-spotify-mix.py')))
SESSION = MIX['AUDIO']['SESSION']
SLOT = 'window.__heardLiveDeck'


def check(page, url, directory, screenshot):
    page.route('**/api/profile*', lambda route: route.fulfill(status=404))
    page.goto(url, wait_until='domcontentloaded')
    with page.expect_file_chooser() as picker:
        page.get_by_role('button', name='Importar áudio', exact=True).click()
    title = 'Tom de referência'
    picker.value.set_files(MIX['flac'](directory, title, 330))
    song = page.get_by_role('button', name=f"Tocar {title}, {MIX['ARTIST']}", exact=True)
    bar = page.get_by_role('region', name='Player', exact=True)
    song.click()
    page.wait_for_function(f'{SLOT}?.deck.effectsRunning && {SLOT}.deck.audio.currentTime > .2')
    first = page.evaluate(f'{SESSION}.key')
    song.click()
    page.wait_for_function(f'first => {SLOT}?.key !== first && {SLOT}?.deck.effectsRunning', arg=first)
    slider = bar.get_by_role('slider', name='Posição da faixa')
    box = slider.bounding_box()
    slider.click(position={'x': round(box['width'] * .42), 'y': round(box['height'] / 2)})
    page.wait_for_function(f'!{SLOT}.deck.audio.seeking && {SLOT}.deck.audio.currentTime > 45')
    bar.get_by_role('button', name='Pausar', exact=True).click()
    page.wait_for_function(f'{SLOT}.deck.audio.paused && !{SESSION}.playing')
    saved = page.evaluate(SESSION)
    keys = [row['key'] for row in saved['queue']]
    key = saved['key']
    assert keys == [first, key] and key != first and 46 < saved['position'] < 58
    # The real element has already loaded and sought. Only its JS time readback stalls.
    page.evaluate(f'''() => {{
        const a = {SLOT}.deck.audio, position = a.currentTime;
        window.frozenAudio = a;
        Object.defineProperty(a, 'currentTime', {{get: () => position}});
    }}''')
    page.wait_for_timeout(3500)
    assert page.evaluate(f'{SLOT}.deck.audio === window.frozenAudio && !{SESSION}.playing')
    bar.get_by_role('button', name='Reproduzir', exact=True).click()
    page.wait_for_function(f'{SESSION}.directOutput && {SLOT}?.deck.audio !== window.frozenAudio')
    MIX['expect_audio'](page, key, 'file', 120)
    def check_recovered():
        row = page.evaluate(SESSION)
        assert row['key'] == key and [x['key'] for x in row['queue']] == keys and row['directOutput']
        assert not page.evaluate(f'{SLOT}.deck.effectsRunning')
    check_recovered()
    assert page.evaluate('window.frozenAudio.paused && !window.frozenAudio.hasAttribute("src")')
    after = page.evaluate(f'{SLOT}.deck.audio.currentTime')
    assert saved['position'] < after < saved['position'] + 8
    print(f"Saída direta na segunda ocorrência: {saved['position']:.3f} → {after:.3f} s.", flush=True)
    bar.get_by_role('button', name='Pausar', exact=True).click()
    page.wait_for_function(f'{SLOT}.deck.audio.paused && !{SESSION}.playing')
    position = page.evaluate(f'{SESSION}.position')
    page.reload(wait_until='domcontentloaded')
    resume = bar.get_by_role('button', name='Reproduzir', exact=True)
    expect(resume).to_be_visible()
    page.wait_for_function(f'pos => {SLOT}?.deck.audio.paused && Math.abs({SLOT}.deck.audio.currentTime - pos) < .1', arg=position)
    check_recovered()
    resume.click()
    MIX['expect_audio'](page, key, 'file', 120)
    check_recovered()
    if screenshot:
        from PIL import Image
        Image.open(BytesIO(page.screenshot())).save(screenshot, quality=86)
    song.click()
    page.wait_for_function(f'key => {SLOT}?.key !== key && {SLOT}?.deck.effectsRunning && {SLOT}.deck.audio.currentTime > .3', arg=key)
    assert not page.evaluate(f'{SESSION}.directOutput === true')
    print('A recarga preservou a pausa e a saída direta; a nova ocorrência tocou com os efeitos ligados.', flush=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--url', default='http://127.0.0.1:5173/biblioteca')
    parser.add_argument('--screenshot')
    args = parser.parse_args()
    with TemporaryDirectory() as tmp, sync_playwright() as pw:
        browser = pw.chromium.launch(channel='msedge')
        try:
            page = browser.new_page(viewport={'width': 1140, 'height': 790}, locale='pt-BR', reduced_motion='reduce')
            check(page, args.url, Path(tmp), args.screenshot)
        finally:
            browser.close()
