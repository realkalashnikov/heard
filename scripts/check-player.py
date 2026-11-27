"""Smoke the real catalog and player. Run with a local server and Playwright/Edge."""
import io
import sys
import wave
from playwright.sync_api import sync_playwright, TimeoutError

base = sys.argv[1] if len(sys.argv) > 1 else 'http://127.0.0.1:4190'
with sync_playwright() as playwright:
    browser = playwright.chromium.launch(channel='msedge')
    page = browser.new_page(viewport={'width': 1360, 'height': 880}, locale='pt-BR')
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.goto(base)
    page.locator('.album img').first.wait_for(timeout=40000)
    page.locator('.album').first.click()
    page.locator('.songs .song-link').first.wait_for(timeout=40000)
    search = page.get_by_role('searchbox')
    search.fill('redbone')
    page.locator('.songs .song-link').filter(has_text='Redbone').first.wait_for(timeout=40000)
    search.fill('folded')
    song = page.get_by_role('button', name='Tocar Folded, Kehlani', exact=True)
    song.wait_for(timeout=40000)
    page.locator('.songs li').nth(1).get_by_role('button',name='Adicionar',exact=False).click()
    page.locator('.feature .pill').click()
    page.frame_locator('.yt-frame iframe').locator('body').wait_for(timeout=25000)
    try:
        page.wait_for_function("parseFloat(document.querySelector('.timeline input').value) >= 2",timeout=16000)
    except TimeoutError:
        control = page.frame_locator('.yt-frame iframe').locator('button.ytp-large-play-button:visible, button.ytp-play-button:visible').first
        if control.is_visible(): control.click(timeout=4000)
        try:
            page.wait_for_function("parseFloat(document.querySelector('.timeline input').value) >= 2",timeout=17000)
        except TimeoutError:
            frame = next((f for f in page.frames if '/embed/' in f.url), None)
            print('Estado do player:', frame.locator('body').inner_text()[:750] if frame else 'iframe ausente', flush=True)
            print('Estado do Heard:', page.locator('.toast').all_inner_texts(), errors, flush=True)
            raise
    page.get_by_role('button',name='Pausar',exact=True).click()
    page.screenshot(path='docs/heard-desktop.png')
    page.set_viewport_size({'width':390,'height':844})
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
    page.get_by_role('button',name='Abrir Tocando agora').click()
    page.screenshot(path='docs/heard-mobile.png')
    page.get_by_role('navigation',name='Navegação móvel').get_by_role('button',name='Biblioteca').click()
    audio = io.BytesIO()
    with wave.open(audio,'wb') as wav:
        wav.setparams((1,2,8000,0,'NONE','not compressed'))
        wav.writeframes(bytes(16000*4))
    page.locator('input[type=file]').set_input_files({'name':'biblioteca-teste.wav','mimeType':'audio/wav','buffer':audio.getvalue()})
    page.get_by_role('button',name='Tocar biblioteca-teste,').wait_for()
    page.reload()
    page.get_by_role('navigation',name='Navegação móvel').get_by_role('button',name='Biblioteca').click()
    page.get_by_role('button',name='Tocar biblioteca-teste,').click()
    page.get_by_role('button',name='Pausar',exact=True).wait_for()
    assert not errors, errors
    print('OK: descoberta, álbum, duas buscas, reprodução incorporada, fila, pausa, desktop, mobile e importação persistente.')
    browser.close()
