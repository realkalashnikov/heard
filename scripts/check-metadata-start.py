"""Require play() before canplay, as on a metadata-only mobile preload. Run with Vite or a preview.

Edge decodes and plays a generated WAV. Only the reported readiness before the
first play() is limited; transport actions, audio samples and the reload are real.
"""
import argparse
from io import BytesIO
from pathlib import Path
from time import monotonic

from playwright.sync_api import sync_playwright


GATE = '''() => {
    const proto = HTMLMediaElement.prototype;
    const ready = Object.getOwnPropertyDescriptor(proto, 'readyState').get;
    const play = proto.play;
    const requested = new WeakSet();
    const gated = el => el instanceof HTMLAudioElement && el.src.startsWith('blob:');
    Object.defineProperty(proto, 'readyState', { configurable: true, get() {
        const value = ready.call(this);
        return gated(this) && !requested.has(this) ? Math.min(value, 1) : value;
    } });
    proto.play = function(...args) {
        if (gated(this)) requested.add(this);
        return play.apply(this, args);
    };
}'''


def check(page, url, screenshot):
    rows = []
    page.expose_function('recordSample', lambda row: rows.append(row))
    script = Path(__file__).with_name('check-apple-playback.js').read_text(encoding='utf-8')
    page.add_init_script(f'({GATE})(); ({script})("file", window.recordSample);')
    page.goto(url, wait_until='domcontentloaded')
    deadline = monotonic() + 100
    while monotonic() < deadline:
        if rows and (rows[-1]['result'] != 'ok' or rows[-1]['stage'] == 'done'):
            break
        page.wait_for_timeout(100)
    for row in rows:
        print(row['stage'], row['result'], 'ready', row['ready'], 'pausado', row['paused'],
              'posição', round(row['end'], 3), 'RMS', row['rms'])
    assert [row['stage'] for row in rows] == ['select', 'start', 'seek', 'pause', 'restore', 'resume', 'done']
    assert all(row['result'] == 'ok' for row in rows)
    assert all(row['rms'] > .001 for row in rows if row['stage'] in ('start', 'seek', 'resume'))
    assert all(row['paused'] for row in rows if row['stage'] in ('pause', 'restore'))
    if screenshot:
        from PIL import Image
        with Image.open(BytesIO(page.screenshot())) as image:
            image.save(screenshot, quality=85)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--url', default='http://127.0.0.1:5173/')
    parser.add_argument('--screenshot', type=Path)
    args = parser.parse_args()
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(channel='msedge', args=['--autoplay-policy=no-user-gesture-required'])
        try:
            check(browser.new_page(viewport={'width': 430, 'height': 850}, locale='pt-BR'), args.url, args.screenshot)
        finally:
            browser.close()
