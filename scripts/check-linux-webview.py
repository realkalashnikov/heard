"""Check the packaged WebKitGTK app. An optional live test measures its own Pulse sink."""
from array import array
from math import sqrt
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory
from selenium import webdriver
from selenium.webdriver.common.action_chains import ActionChains
from selenium.webdriver.common.by import By
from selenium.webdriver.remote.file_detector import UselessFileDetector
from selenium.webdriver.support.ui import Select, WebDriverWait
from selenium.webdriver.webkitgtk.service import Service


def print_trace(path, label):
    # WebDriver's raw log stays in the temporary directory. Share only our fields.
    pattern = r'^heardstream-check \d+ (?:start probe=(?:true|false) method=(?:GET|HEAD|OPTIONS) range=(?:true|false)|end status=\d{3} reason=[a-z-]+)$'
    lines = path.read_text(errors='replace').splitlines() if path.exists() else []
    events = [line for line in lines if re.fullmatch(pattern, line)]
    print(label, *events, sep='\n', flush=True)
    if not events:
        print('Nenhum evento do handler para a faixa neste intervalo.', flush=True)


def print_audio_warnings(path):
    # Only report known classes of GStreamer errors, never arbitrary log text/URLs.
    log = path.read_text(errors='replace').lower() if path.exists() else ''
    for name, text in [('conexão Pulse recusada', 'connection refused'),
                       ('nenhuma saída de áudio', 'failed to create gstreamer audio sink'),
                       ('saída automática indisponível', 'failed to change autoaudiosink'),
                       ('saída fora de PLAYING', 'unexpectedly not in playing state'),
                       ('falta de plugin', 'missing a plug-in'),
                       ('elementos sem formato comum', 'not-negotiated')]:
        if text in log:
            print('Aviso encontrado no log do processo:', name, flush=True)


def output_rms(sink):
    args = ['ffmpeg', '-nostdin', '-loglevel', 'error', '-f', 'pulse', '-i', f'{sink}.monitor',
            '-t', '0.5', '-ac', '1', '-ar', '16000', '-f', 's16le', 'pipe:1']
    pcm = array('h', subprocess.check_output(args, timeout=8))
    return sqrt(sum(x*x for x in pcm) / len(pcm)) / 32768 if pcm else 0


def check_monitor(sink, temp):
    reference = temp / 'calibracao.wav'
    subprocess.run(['ffmpeg', '-nostdin', '-loglevel', 'error', '-f', 'lavfi', '-i',
                    'sine=frequency=550:duration=8', str(reference)], check=True)
    with subprocess.Popen(['paplay', '--device', sink, str(reference)]) as tone:
        try:
            level = output_rms(sink)
            print(f'Calibração do monitor PulseAudio (paplay, fora do Heard): RMS {level:.5f}', flush=True)
            assert level > .01, 'O monitor não captou o tom de calibração.'
        finally:
            tone.terminate()


def diagnose_output(sink):
    # Record the routing and the level even if the media clock never started.
    try:
        def pulse(resource):
            return json.loads(subprocess.check_output(['pactl', '-f', 'json', 'list', resource], timeout=4))
        dest = next(s for s in pulse('sinks') if s['name'] == sink)
        inputs = pulse('sink-inputs')
        routed = [s for s in inputs if str(s['sink']) == str(dest['index'])]
        print('Saída de teste:', dest['state'], 'entradas:', len(routed), 'total:', len(inputs),
              'ativas sem mute:', sum(not s['corked'] and not s['mute'] for s in routed), flush=True)
        print('RMS no instante da falha:', round(output_rms(sink), 5), flush=True)
    except (OSError, ValueError, KeyError, StopIteration, subprocess.SubprocessError) as error:
        print('Não foi possível medir a saída de diagnóstico:', type(error).__name__, flush=True)


def live_playback(driver, screenshot, sink, trace_log, local_file=None, gapless=False):
    wait = WebDriverWait(driver, 65)
    title, artist = ('Tom de referência', 'Heard') if local_file else ('Que Tal', 'Marina Sena, Fleezus')
    duration = 120 if local_file else 190.021
    sources = ('file',) if local_file else ('stream', 'licensed')
    prefix = 'heard-linux-file' if local_file else 'heard-linux'
    if gapless:
        prefix += '-gapless'

    def visible(selector):
        return wait.until(lambda d: next((el for el in d.find_elements(By.CSS_SELECTOR, selector) if el.is_displayed()), None))

    def media():
        return driver.execute_script('''const slot = window.__heardLiveDeck;
            if (!slot) return null;
            const a = slot.deck.audio;
            const url = a.currentSrc ? new URL(a.currentSrc) : null;
            const target = slot.deck.source === 'file' ? url?.protocol === 'blob:'
                : slot.deck.source === 'licensed' ? url?.searchParams.get('id') === 'c-sSVY8axz8'
                : url?.pathname === '/c-sSVY8axz8';
            return { key: slot.key, source: slot.deck.source, target, effectsRunning: slot.deck.effectsRunning,
                seconds: a.currentTime, duration: Number.isFinite(a.duration) ? a.duration : 0,
                ready: a.readyState, paused: a.paused, seeking: a.seeking, error: a.error?.code ?? null,
                decoded: a.webkitAudioDecodedByteCount ?? null, rate: a.playbackRate,
                bufferedTo: a.buffered.length ? a.buffered.end(a.buffered.length - 1) : 0 };''')

    def session():
        return driver.execute_script('''const {key, position, playing, queue, directOutput} = JSON.parse(sessionStorage.getItem('heard:session-playback') || '{}');
            const track = queue?.find(row => row.key === key)?.track;
            return {key, position, playing, directOutput: directOutput === true, title: track?.title, artist: track?.artist, id: track?.id};''')

    def sound(lo, hi):
        def at_position(_):
            state = media()
            if not state or state['key'] != key:
                return None
            if state['error']:
                raise AssertionError(f'Erro do elemento de áudio: {state}')
            return state if (state['source'] in sources and state['target'] and abs(state['duration']-duration) < .4
                             and not state['paused'] and not state['seeking'] and state['ready'] >= 3
                             and lo < state['seconds'] < hi) else None

        start = wait.until(at_position)
        # Only the packaged app is routed to this monitor. Keep the level, discard the PCM.
        rms = output_rms(sink)
        end = media()
        assert rms > .001 and end and end['key'] == key and end['seconds'] > start['seconds'], (start, end, rms)
        assert not driver.find_elements(By.CSS_SELECTOR, 'iframe[src*="/embed/"]')
        print(f"{title} ({start['source']}), {start['seconds']:.3f} → {end['seconds']:.3f} s; RMS {rms:.5f}; "
              f"efeitos ativos: {end['effectsRunning']}; saída recuperada: {session()['directOutput']}", flush=True)
        return end

    try:
        if gapless:
            # The original failure and screenshot stay intact. Select a fresh occurrence
            # of the same library recording with the regular, effect-free player setting.
            visible('.rail a[aria-label="Ajustes"]').click()
            selector = Select(wait.until(lambda d: d.find_element(By.XPATH, '//select[option[@value="gapless"]]')))
            print('Comparação do arquivo: de', selector.first_selected_option.text, 'para Sem intervalo.', flush=True)
            selector.select_by_value('gapless')
            assert selector.first_selected_option.get_attribute('value') == 'gapless'
        if local_file:
            visible('.rail a[aria-label="Biblioteca"]').click()
            if not gapless:
                driver.find_element(By.CSS_SELECTOR, 'input[type="file"][multiple]').send_keys(str(local_file))
        else:
            visible('.rail a[aria-label="Buscar"]').click()
            visible('input[type="search"]').send_keys('que tal')
        previous = session().get('key')
        visible(f'button[aria-label="Tocar {title}, {artist}"]').click()
        def selected(_):
            row = session()
            if row.get('key') != previous and row.get('title') == title and row.get('artist') == artist:
                return row.get('key') if local_file or row.get('id') == 'c-sSVY8axz8' else None
        key = wait.until(selected)
        sound(2, 30)
        slider = visible('.bar input[aria-label="Posição da faixa"]')
        # Selenium's offset is relative to the in-view center of the element.
        ActionChains(driver).move_to_element_with_offset(slider, -round(slider.size['width']*.01), 0).click().perform()
        target = duration * .49
        after_seek = sound(target - 3, target + 12)
        assert driver.save_screenshot(str(screenshot.with_name(f'{prefix}-playing.png')))
        visible('.bar button[aria-label="Pausar"]').click()
        wait.until(lambda _: media()['paused'] and not session()['playing'])
        saved = session()
        assert saved['key'] == key and abs(saved['position']-after_seek['seconds']) < 6, saved
        driver.refresh()
        resume = visible('.bar button[aria-label="Reproduzir"]')
        restored = session()
        assert not restored['playing'] and restored['key'] == saved['key'] and abs(restored['position']-saved['position']) < 1
        assert restored['directOutput'] == saved['directOutput']
        resume.click()
        sound(saved['position'], saved['position']+9)
        print(f"{title}: pausa em {saved['position']:.3f} s; mesma ocorrência após recarga.", flush=True)
        assert driver.save_screenshot(str(screenshot.with_name(f'{prefix}-resumed.png')))
        visible('.bar button[aria-label="Pausar"]').click()
    except Exception:
        print(f'Estado de {title} no pacote:', media(), 'sessão:', session(), flush=True)
        if local_file:
            diagnose_output(sink)
        if not local_file:
            print_trace(trace_log, 'Handler antes da sonda:')
            diagnosis = driver.execute_async_script('''const done = arguments[0], src = window.__heardLiveDeck?.deck.audio.src;
                if (!src?.includes('/c-sSVY8axz8')) return done({semFaixa: true});
                const url = new URL(src); url.searchParams.set('heard-probe', '1');
                fetch(url, {headers: {Range: 'bytes=0-511'}, signal: AbortSignal.timeout(18000)}).then(r =>
                    done({status: r.status, reason: r.headers.get('X-Heard-Stream-Error'),
                        type: r.headers.get('Content-Type'), range: r.headers.get('Content-Range')}),
                    e => done({networkError: e.name}));''')
            print('Diagnóstico separado do primeiro Range:', diagnosis, flush=True)
        driver.save_screenshot(str(screenshot.with_name(f'{prefix}-interrupted.png')))
        raise


def main(binary, has_sdk, screenshot, temp):
    options = webdriver.WebKitGTKOptions()
    options.binary_location = binary
    # Match this app's WebKit automation session, not the default MiniBrowser.
    options.set_capability('browserName', 'wry')
    # Ubuntu 24.04's WebKitGTK wrapper predates the service= constructor.
    sink = os.environ.get('HEARD_TEST_SINK')
    if sink:
        check_monitor(sink, temp)
    trace_log = temp / 'webdriver.log'
    service = Service(executable_path=shutil.which('WebKitWebDriver'), log_output=str(trace_log) if sink else None,
                      env={**os.environ, 'HEARD_TRACE_RECORDING': 'c-sSVY8axz8', 'GST_DEBUG': '2'} if sink else None)
    service.start()
    try:
        with webdriver.Remote(command_executor=service.service_url, options=options) as driver:
            wait = WebDriverWait(driver, 35)
            link = wait.until(lambda d: d.find_element(By.CSS_SELECTOR, '.rail a[aria-label="Discord"]'))
            link.click()
            wait.until(lambda d: len(d.find_elements(By.CSS_SELECTOR, '.discord-page [role="switch"]')) == 8)
            status = driver.execute_async_script('''const done=arguments[0];
                window.__TAURI_INTERNALS__.invoke('discord_status').then(s=>done({available:s.available,connected:s.connected}),()=>done(null));''')
            assert status == {'available': has_sdk, 'connected': False}, status
            panel = driver.find_element(By.CSS_SELECTOR, '.discord-page')
            assert 'Explorando o Last.fm' in panel.text
            assert ('Conectar Discord' if has_sdk else 'SDK ausente') in panel.text
            driver.execute_async_script('const done=arguments[0]; requestAnimationFrame(() => requestAnimationFrame(() => done(true)))')
            assert driver.save_screenshot(screenshot)
            print('WebView Linux do pacote: oito atividades; SDK disponível:', has_sdk, '; conta desconectada.')
            if sink:
                # The driver and this tagged file live on the same runner.
                driver.file_detector = UselessFileDetector()
                local_file = temp / 'Tom de referência.flac'
                subprocess.run(['ffmpeg', '-nostdin', '-loglevel', 'error', '-f', 'lavfi', '-i',
                                'sine=frequency=330:duration=120', '-metadata', 'title=Tom de referência',
                                '-metadata', 'artist=Heard', str(local_file)], check=True)
                errors = []
                for file in (None, local_file):
                    try:
                        live_playback(driver, Path(screenshot), sink, trace_log, file)
                    except Exception as error:
                        errors.append(error)
                        print('Falhou:', 'arquivo de controle' if file else 'busca real', type(error).__name__, flush=True)
                        if file:
                            try:
                                live_playback(driver, Path(screenshot), sink, trace_log, file, gapless=True)
                            except Exception as comparison:
                                print('Falhou também em Sem intervalo:', type(comparison).__name__, flush=True)
                if errors:
                    raise errors[0]
    finally:
        service.stop()
        if sink:
            print_trace(trace_log, 'Handler ao encerrar (sonda marcada com probe=true):')
            print_audio_warnings(trace_log)


if __name__ == '__main__':
    with TemporaryDirectory() as tmp:
        main(sys.argv[1], sys.argv[2] == 'true', sys.argv[3], Path(tmp))
