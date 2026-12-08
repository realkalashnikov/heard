"""Exercise the published search result, including real decoded audio after seeking.

Run with Python, Playwright and Edge. No login, fixture, intercepted requests or
audio capture. Optionally pass --screenshot FILE to keep the post-seek view.
"""

import argparse
from time import monotonic, sleep
from playwright.sync_api import expect, sync_playwright


def wait_for_audio(frame, after, latest):
    videos = frame.locator('video')
    # The provider can show a long pre-roll. Only count samples of the recording.
    deadline = monotonic() + 300
    states = []
    while monotonic() < deadline:
        states = videos.evaluate_all('''videos => videos.map(v => ({seconds: v.currentTime,
            duration: Number.isFinite(v.duration) ? v.duration : 0, decoded: v.webkitAudioDecodedByteCount,
            paused: v.paused, ready: v.readyState, seeking: v.seeking}))''')
        for v in states:
            if (abs(v['duration'] - 190) < 1 and not v['paused'] and not v['seeking'] and v['ready'] >= 3
                    and after['seconds'] < v['seconds'] < latest and v['decoded'] > after['decoded']):
                return v
        sleep(.25)
    raise AssertionError(f'Sem avanço de áudio após {after}: {states}')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--url', default='https://realkalashnikov.github.io/heard/?tela=buscar&q=que+tal')
    parser.add_argument('--screenshot')
    parser.add_argument('--trace', action='store_true', help='Mostrar comandos/estados do iframe e a posição salva, sem URLs de mídia.')
    args = parser.parse_args()
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(channel='msedge')
        page = browser.new_page(viewport={'width': 1280, 'height': 850}, locale='pt-BR')
        if args.trace:
            page.on('console', lambda message: print(message.text, flush=True) if message.text.startswith('HEARDTEST ') else None)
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
        start = wait_for_audio(frame, {'seconds': 2, 'decoded': 0}, 30)
        box = slider.bounding_box()
        slider.click(position={'x': round(box['width'] * .49), 'y': round(box['height'] / 2)})
        # loadVideoById may start a fresh decoder; its counter is local to this load.
        seek = wait_for_audio(frame, {'seconds': 91, 'decoded': 0}, 105)
        playing = wait_for_audio(frame, {'seconds': seek['seconds'] + 2, 'decoded': seek['decoded']}, 115)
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
            resume_start = wait_for_audio(frame, {'seconds': paused - 1, 'decoded': 0}, paused + 8)
            restored = wait_for_audio(frame, {'seconds': max(paused, resume_start['seconds']) + 1,
                                      'decoded': resume_start['decoded']}, paused + 14)
        except AssertionError:
            print('Retomada:', panel.inner_text(), bar.inner_text(), slider.input_value(),
                  frame.locator('body').inner_text()[:300], flush=True)
            raise
        print('Pausa / retomada após recarga:', paused, restored, flush=True)
        page.set_viewport_size({'width': 320, 'height': 740})
        expect(embed).to_be_in_viewport()
        page.wait_for_function('document.documentElement.scrollWidth <= innerWidth')
        panel.get_by_role('button', name='Fechar player do YouTube').click()
        expect(panel).to_have_count(0)
        browser.close()


if __name__ == '__main__':
    main()
