"""Exercise the published search result, including real decoded audio after seeking.

Run with Python, Playwright and Edge. No login, fixture, intercepted requests or
audio capture. Optionally pass --screenshot FILE to keep the post-seek view.
"""

import argparse
from time import monotonic, sleep
from urllib.parse import urlsplit
from playwright.sync_api import Error, expect, sync_playwright


def audio_progress(frame, earliest, latest, advance=1):
    videos = frame.locator('video')
    # The provider can show a long pre-roll, replace a frame, or reuse its video for a new load.
    deadline = monotonic() + 300
    states, first = [], {}
    while monotonic() < deadline:
        try:
            states = videos.evaluate_all('''videos => videos.map(v => {
                const loads = window.__heardTestLoads ??= new WeakMap();
                if (!loads.has(v)) {
                    const mark = () => loads.set(v, {id: crypto.randomUUID(), src: v.currentSrc});
                    v.addEventListener('loadstart', mark);
                    mark();
                }
                if (loads.get(v).src !== v.currentSrc) loads.set(v, {id: crypto.randomUUID(), src: v.currentSrc});
                return {load: loads.get(v).id, seconds: v.currentTime, duration: v.duration || 0,
                    decoded: v.webkitAudioDecodedByteCount, paused: v.paused, ready: v.readyState,
                    seeking: v.seeking, error: v.error?.code ?? null};
            })''')
        except Error as error:
            if 'Execution context was destroyed' not in str(error) and 'Frame was detached' not in str(error):
                raise
            continue
        for v in states:
            if (abs(v['duration'] - 190.021) < .1 and not v['paused'] and not v['seeking'] and v['ready'] >= 3
                    and earliest < v['seconds'] < latest and v['decoded'] > 0):
                initial = first.setdefault(v['load'], v)
                if v['seconds'] > initial['seconds'] + advance and v['decoded'] > initial['decoded']:
                    return initial, v
        sleep(.25)
    raise AssertionError(f'Sem avanço de áudio da gravação entre {earliest:.3f} e {latest:.3f} s: {states}')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--url', default='https://realkalashnikov.github.io/heard/?tela=buscar&q=que+tal')
    parser.add_argument('--screenshot')
    parser.add_argument('--trace', action='store_true', help='Mostrar comandos/estados do iframe e a posição salva, sem URLs de mídia.')
    parser.add_argument('--headed', action='store_true', help='Abrir a janela do Edge durante a verificação.')
    args = parser.parse_args()
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(channel='msedge', headless=not args.headed)
        page = browser.new_page(viewport={'width': 1280, 'height': 850}, locale='pt-BR')
        if args.trace:
            page.on('console', lambda message: print(message.text, flush=True) if message.text.startswith('HEARDTEST ') else None)
            def media_response(response):
                url = urlsplit(response.url)
                if url.path == '/api/stream' or url.path.endswith('/videoplayback') or url.path.endswith('/player'):
                    print('HTTP', url.path.rsplit('/', 1)[-1], response.status, flush=True)
            page.on('response', media_response)
            page.add_init_script('''addEventListener('message', ({data}) => { try {
              const v = JSON.parse(data);
              if (['onReady','onStateChange','onError','onAutoplayBlocked'].includes(v.event))
                console.log('HEARDTEST', Date.now(), v.event, typeof v.info === 'number' ? v.info : '');
              if (v.event === 'command' && ['seekTo','cueVideoById','loadVideoById','playVideo','pauseVideo'].includes(v.func))
                console.log('HEARDTEST', Date.now(), v.func, v.args?.[0]?.startSeconds ?? (v.func === 'seekTo' ? v.args?.[0] : ''));
            } catch {} });
            if (top === self) addEventListener('pagehide', () => {
              const s = JSON.parse(sessionStorage.getItem('heard:session-playback') || '{}');
              console.log('HEARDTEST', Date.now(), 'pagehide', s.position, s.playing);
            });''')
        page.goto(args.url, wait_until='domcontentloaded')
        page.get_by_role('button', name='Tocar Que Tal, Marina Sena, Fleezus', exact=True).click()
        panel = page.get_by_role('region', name='Que Tal', exact=True)
        embed = panel.locator('iframe[src*="/embed/c-sSVY8axz8"]')
        expect(embed).to_be_visible(timeout=40000)
        frame = embed.content_frame
        bar = page.get_by_role('region', name='Player', exact=True)
        slider = bar.get_by_role('slider', name='Posição da faixa')
        expect(bar.get_by_role('button', name='Pausar')).to_have_attribute('aria-busy', 'false', timeout=300000)
        _, start = audio_progress(frame, 1, 30)
        if args.trace:
            print('Começo da gravação:', start, flush=True)
        box = slider.bounding_box()
        slider.click(position={'x': round(box['width'] * .49), 'y': round(box['height'] / 2)})
        # loadVideoById may start a fresh decoder; its counter is local to this load.
        try:
            seek, playing = audio_progress(frame, 91, 115, advance=2)
        except AssertionError:
            print('Estado após a régua:', panel.inner_text(), bar.inner_text(), frame.locator('body').inner_text()[:320], flush=True)
            raise
        expect(bar.get_by_role('button', name='Pausar')).to_have_attribute('aria-busy', 'false')
        print('Início / busca / avanço no trecho:', start, seek, playing, flush=True)
        if args.screenshot:
            page.screenshot(path=args.screenshot)

        bar.get_by_role('button', name='Pausar').click()
        expect(frame.locator('video').first).to_have_js_property('paused', True)
        paused = float(slider.input_value())
        occurrence = 'JSON.parse(sessionStorage.getItem("heard:session-playback")).key'
        key = page.evaluate(occurrence)
        page.reload(wait_until='domcontentloaded')
        expect(embed).to_be_visible()
        resume = bar.get_by_role('button', name='Reproduzir', exact=True)
        expect(resume).to_be_visible()
        assert abs(float(slider.input_value()) - paused) < 1 and page.evaluate(occurrence) == key
        if args.trace:
            print('Retomando a ocorrência pausada em', paused, flush=True)
        resume.click()
        try:
            resume_start, restored = audio_progress(frame, paused - 1, paused + 14)
        except AssertionError:
            print('Retomada:', panel.inner_text(), bar.inner_text(), slider.input_value(),
                  frame.locator('body').inner_text()[:300], flush=True)
            raise
        print('Pausa / retomada após recarga:', paused, resume_start, restored, flush=True)
        page.set_viewport_size({'width': 320, 'height': 740})
        expect(embed).to_be_in_viewport()
        page.wait_for_function('document.documentElement.scrollWidth <= innerWidth')
        panel.get_by_role('button', name='Fechar player do YouTube').click()
        expect(panel).to_have_count(0)
        browser.close()


if __name__ == '__main__':
    main()
