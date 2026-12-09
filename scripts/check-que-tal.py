"""Verify the full recording in Heard's own audio deck. Requires Playwright and Edge.

The default checks the published search with a fresh browser, no account, no file
and no intercepted requests. --file is a separate, explicitly labeled local-file test.
"""

import argparse
from pathlib import Path
from time import monotonic
from urllib.parse import urlsplit
from playwright.sync_api import expect, sync_playwright


TARGET = 'c-sSVY8axz8'
SESSION = "JSON.parse(sessionStorage.getItem('heard:session-playback') || '{}')"


def sample(page):
    return page.evaluate('''() => {
        const slot = window.__heardLiveDeck;
        if (!slot) return null;
        const a = slot.deck.audio;
        const url = a.currentSrc ? new URL(a.currentSrc) : null;
        return {key: slot.key, seconds: a.currentTime, duration: a.duration || 0, atmos: slot.deck.atmos,
            source: slot.deck.source, target: url?.searchParams.get('id'),
            blob: url?.protocol === 'blob:', decoded: a.webkitAudioDecodedByteCount,
            paused: a.paused, ready: a.readyState, seeking: a.seeking, error: a.error?.code ?? null};
    }''')


def signal_level(page):
    # Tap a copy, not the player's own Web Audio graph. Never capture or save the recording.
    return page.evaluate('''async () => {
        const deck = window.__heardLiveDeck.deck;
        if (deck.atmos) return null;
        const stream = deck.audio.captureStream();
        const context = new AudioContext();
        try {
            await context.resume();
            const analyser = context.createAnalyser();
            context.createMediaStreamSource(stream).connect(analyser);
            const mute = context.createGain(); mute.gain.value = 0;
            analyser.connect(mute).connect(context.destination);
            const samples = new Float32Array(analyser.fftSize);
            let peak = 0;
            for (let i = 0; i < 6; i++) {
                await new Promise(resolve => setTimeout(resolve, 55));
                analyser.getFloatTimeDomainData(samples);
                peak = Math.max(peak, Math.sqrt(samples.reduce((sum,x) => sum + x*x, 0)/samples.length));
            }
            return peak;
        } finally { await context.close(); stream.getTracks().forEach(track => track.stop()); }
    }''')


def progress(page, key, local, low, high):
    first = state = None
    deadline = monotonic() + 45
    while monotonic() < deadline:
        assert not page.locator('iframe[src*="/embed/"]').count(), 'A busca abriu um vídeo'
        state = sample(page)
        if state and state['error']:
            raise AssertionError(f'Falha no decodificador: {state}')
        if (state and state['key'] == key and state['source'] in (('file',) if local else ('stream', 'licensed'))
                and (state['blob'] if local else state['target'] == TARGET)
                and abs(state['duration'] - 190.021) < .6 and not state['paused'] and not state['seeking']
                and state['ready'] >= 3 and low < state['seconds'] < high and state['decoded'] > 0):
            if first and state['seconds'] > first['seconds'] + 1 and state['decoded'] > first['decoded']:
                rms = signal_level(page)
                assert state['atmos'] or rms > .001, f'Sem sinal da gravação: {state}, RMS={rms}'
                return (round(first['seconds'], 3), first['decoded']), (round(state['seconds'], 3), state['decoded']), {'RMS': round(rms, 5) if rms is not None else None}
            if not first or state['decoded'] < first['decoded']:
                first = state
        page.wait_for_timeout(200)
    raise AssertionError(f'Sem áudio decodificado no trecho {low:.2f}–{high:.2f} s: {state}')


def verify(page, args):
    stream_responses = []

    def response_seen(response):
        url = urlsplit(response.url)
        if url.path == '/api/stream' and TARGET in url.query:
            stream_responses.append((response.request.method, response.status, response.headers.get('x-heard-stream-error')))

    page.on('response', response_seen)
    page.goto(args.url, wait_until='domcontentloaded')
    page.get_by_role('button', name='Tocar Que Tal, Marina Sena, Fleezus', exact=True).click()
    bar = page.get_by_role('region', name='Player', exact=True)
    slider = bar.get_by_role('slider', name='Posição da faixa')
    expect(slider).to_be_visible()
    key = page.evaluate(f'{SESSION}.key')
    assert key and page.evaluate(f'{SESSION}.queue.find(x => x.key === {SESSION}.key).track.id') == TARGET
    if args.file:
        # The menu works whether the provider is available or not. Bind via the product UI.
        bar.get_by_role('button', name='Abrir Tocando agora').click()
        page.get_by_label('Mais opções da faixa').click()
        with page.expect_file_chooser() as picker:
            page.locator('.now-menu-list').get_by_role('button', name='Usar meu arquivo desta faixa').click()
        picker.value.set_files(args.file)
        page.wait_for_function("window.__heardLiveDeck?.deck.source === 'file'")
        page.go_back(wait_until='domcontentloaded')
        # The stage uses history even for the Pages query-string router.
        expect(slider).to_be_visible()
        if sample(page)['paused']:
            resume = bar.get_by_role('button', name='Reproduzir', exact=True)
            if resume.is_visible():
                resume.click()

    local = bool(args.file)
    try:
        print('Fonte:', 'arquivo deste dispositivo' if local else 'streaming, perfil limpo', flush=True)
        print('Início (segundos, bytes):', progress(page, key, local, 0, 30), flush=True)
        box = slider.bounding_box()
        slider.click(position={'x': round(box['width'] * .49), 'y': round(box['height'] / 2)})
        print('Após a régua:', progress(page, key, local, 90, 110), flush=True)
        bar.get_by_role('button', name='Pausar', exact=True).click()
        page.wait_for_function(f'window.__heardLiveDeck?.deck.audio.paused && !{SESSION}.playing')
        saved = page.evaluate(SESSION)
        assert saved['key'] == key and 90 < saved['position'] < 112
        page.reload(wait_until='domcontentloaded')
        resume = bar.get_by_role('button', name='Reproduzir', exact=True)
        expect(resume).to_be_visible()
        saved_again = page.evaluate(SESSION)
        assert saved_again['key'] == key and not saved_again['playing']
        assert abs(float(slider.input_value()) - saved['position']) < 1
        resume.click()
        print('Pausa / retomada:', round(saved['position'], 3), progress(page, key, local, saved['position'] - .6, saved['position'] + 12), flush=True)
        if args.screenshot:
            page.screenshot(path=args.screenshot)
    finally:
        if args.trace:
            print('HTTP do stream (sem URLs):', stream_responses, flush=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--url', default='https://realkalashnikov.github.io/heard/?tela=buscar&q=que+tal')
    parser.add_argument('--file', type=Path, help='Gravação completa obtida pelo ouvinte; não testa streaming público.')
    parser.add_argument('--trace', action='store_true')
    parser.add_argument('--screenshot')
    parser.add_argument('--headed', action='store_true')
    args = parser.parse_args()
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(channel='msedge', headless=not args.headed)
        try:
            verify(browser.new_page(viewport={'width': 1280, 'height': 850}, locale='pt-BR'), args)
        finally:
            browser.close()
