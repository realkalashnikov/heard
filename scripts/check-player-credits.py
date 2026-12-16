"""Exercise real catalog links from the dock and stage in a fresh Edge profile."""

import argparse
from io import BytesIO
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

from PIL import Image
from playwright.sync_api import expect, sync_playwright


def capture(page, folder, label):
    if folder:
        folder.mkdir(parents=True, exist_ok=True)
        Image.open(BytesIO(page.screenshot())).save(folder / f'player-{label}.webp', quality=91)


def check(page, args, width, height):
    page.set_viewport_size({'width': width, 'height': height})
    page.goto(args.url, wait_until='domcontentloaded')
    page.get_by_role('button', name='Tocar Que Tal, Marina Sena, Fleezus', exact=True).click()
    page.wait_for_function('window.__heardLiveDeck?.key')
    page.evaluate('window.originalDeck = window.__heardLiveDeck')
    for stage in (False, True):
        if stage:
            cover = page.locator('.bar-art-wrap').bounding_box()
            page.mouse.click(cover['x'] + 10, cover['y'] + 10)
        scope = page.locator('.now-meta' if stage else '.current')
        expect(scope.locator('a')).to_have_count(3, timeout=9000)
        if stage:
            page.wait_for_function('document.querySelector(".now-art-wrap .mix-cover-in img")?.naturalWidth > 0')
            page.wait_for_function('document.querySelector(".now-art-wrap").clientWidth >= Math.min(560, innerWidth - 34)', timeout=4000)
            size = page.locator('.now-art-wrap').bounding_box()['width']
            assert size >= (560 if width >= 1200 else width - 34), size
            assert page.evaluate('document.documentElement.scrollHeight <= innerHeight + 1')
            print(width, 'capa:', round(size, 1))
        if args.captures and width in (1280, 390):
            page.wait_for_function('window.originalDeck.deck.audio.currentTime > 1')
            page.wait_for_timeout(750)  # Let the artwork backdrop settle before the capture.
            capture(page, args.captures, f'{"capa" if stage else "barra"}-{width}')
        for i, title in enumerate(('Marina Sena', 'Fleezus', 'Vício Inerente')):
            # A public provider error has its own dismissible overlay above the controls.
            close = page.get_by_role('button', name='Fechar aviso', exact=True)
            if close.is_visible():
                close.click()
            link = scope.get_by_role('link', name=title, exact=True)
            href = urlsplit(link.get_attribute('href'))
            route = parse_qs(href.query).get('tela', [href.path.lstrip('/')])[0]
            assert route.startswith('album/' if i == 2 else 'artista/'), (title, route)
            if i == 1:
                scope.get_by_role('link', name='Marina Sena', exact=True).focus()
                page.keyboard.press('Tab')
                expect(link).to_be_focused()
                link.press('Enter')
            else:
                link.click()
            expect(page.get_by_role('heading', name=title, exact=True).first).to_be_visible(timeout=18000)
            page.go_back()
            expect(scope).to_be_visible()
            assert page.evaluate('window.originalDeck === window.__heardLiveDeck')
        print(width, 'palco' if stage else 'barra', '3 destinos, mesmo deck')
    if width == 390:
        page.get_by_role('button', name='Alternar letras', exact=True).click()
        expect(page.locator('.with-lyrics .now-art-wrap')).to_be_visible()
        expect(page.locator('.now-meta a')).to_have_count(3)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--url', default='http://127.0.0.1:5173/buscar?q=que+tal')
    parser.add_argument('--captures', type=Path)
    args = parser.parse_args()
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel='msedge')
        for w, h in [(1280, 850), (390, 844), (320, 740)]:
            page = browser.new_page()
            check(page, args, w, h)
            page.close()
        browser.close()
