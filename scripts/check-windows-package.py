"""Teste a busca no heard.exe distribuído, com um perfil WebView2 novo e a saída WASAPI.

Requer Windows, Edge, uma saída de áudio silenciosa e uma área de trabalho livre.
Dependências de teste: pywinauto, PyAudioWPatch, numpy, Pillow e playwright.
"""

import argparse
from contextlib import contextmanager
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
from threading import Event
from time import monotonic, sleep

import numpy as np
import pyaudiowpatch as pa
import win32con
import win32gui
from playwright.sync_api import sync_playwright
from pywinauto import Desktop
from pywinauto.timings import wait_until, wait_until_passes


TITLE = 'Tocar Que Tal, Marina Sena, Fleezus'
TARGET = 'c-sSVY8axz8'
DURATION = 190.021


@contextmanager
def application(exe, profile):
    process = subprocess.Popen([exe], cwd=exe.parent, env={**os.environ, 'WEBVIEW2_USER_DATA_FOLDER': str(profile)})
    window = Desktop(backend='uia').window(process=process.pid, title='Heard Music', class_name='Tauri Window')
    try:
        window.wait('exists visible enabled', timeout=25)
        window.set_focus()
        window.child_window(control_type='Document', found_index=0).wait('visible', timeout=20)
        yield window
    finally:
        try:
            if process.poll() is None:
                window.close()
                process.wait(timeout=8)
        finally:
            if process.poll() is None:
                subprocess.run(['taskkill', '/PID', str(process.pid), '/T', '/F'], capture_output=True, timeout=10)


class OutputMeter:
    def __init__(self, audio):
        self.audio = audio
        self.output = audio.get_default_wasapi_device(d_out=True)
        self.monitor = audio.get_default_wasapi_loopback()

    @contextmanager
    def clock(self):
        # O monitor pode deixar de entregar frames quando nenhum app emite som.
        # Enviar zeros ao mesmo dispositivo permite medir a pausa, inclusive o silêncio total.
        channels = self.output['maxOutputChannels']  # Use também a configuração multicanal do dispositivo.

        def silence(_data, frames, _timing, _status):
            return bytes(frames * channels * 2), pa.paContinue

        stream = self.audio.open(format=pa.paInt16, channels=channels, rate=int(self.output['defaultSampleRate']),
                                 output=True, output_device_index=self.output['index'], stream_callback=silence)
        try:
            yield
        finally:
            stream.close()

    @contextmanager
    def levels(self):
        """Mantenha somente o RMS por janela de cerca de meio segundo, sem armazenar PCM."""
        rate = int(self.monitor['defaultSampleRate'])
        channels = self.monitor['maxInputChannels']
        squared = 0.0
        count = 0
        elapsed = 0.0
        bins = []
        invalid = Event()

        def measure(data, _frames, _timing, status):
            nonlocal squared, count, elapsed
            if status & pa.paInputOverflow:
                invalid.set()
                return None, pa.paAbort
            samples = np.frombuffer(data, dtype=np.float32)
            squared += float(samples @ samples)
            count += len(samples)
            if count >= .5 * rate * channels:
                elapsed += count / (rate * channels)
                bins.append((elapsed, (squared / count) ** .5))
                squared, count = 0.0, 0
            return None, pa.paContinue

        stream = self.audio.open(format=pa.paFloat32, channels=channels, rate=rate, input=True,
                                 input_device_index=self.monitor['index'], stream_callback=measure)
        try:
            yield bins
        finally:
            stream.close()
        assert not invalid.is_set() and bins, 'A captura WASAPI perdeu amostras.'

    def rms(self):
        with self.levels() as bins:
            deadline = monotonic() + 3
            while not bins and monotonic() < deadline:
                sleep(.05)
        return bins[0][1]


def control(parent, name, kind):
    return parent.child_window(title=name, control_type=kind, found_index=0)


def open_screen(window, button_name, expected):
    button = control(window, button_name, 'Button')
    button.wait('visible enabled', timeout=20)
    for activate in ('keyboard', 'mouse'):
        button.set_focus()
        if activate == 'keyboard':
            button.type_keys('{ENTER}')
        else:
            button.click_input()
        if expected.exists(timeout=5):
            return expected
    names = [el.window_text() for el in window.descendants() if el.element_info.control_type in ('Edit', 'ComboBox')]
    raise AssertionError(f'A janela não abriu {button_name}. Campos encontrados: {names}')


def search_box(window):
    return open_screen(window, 'Buscar', control(window, 'Buscar no YouTube Music', 'Edit'))


def search_result(window):
    box = search_box(window)
    box.click_input()
    box.type_keys('que tal', with_spaces=True)
    target = control(window, TITLE, 'Button')
    target.wait('visible enabled', timeout=30)
    return target


def playing_sample(slider, meter, low, high, duration=DURATION, tolerance=.02):
    deadline = monotonic() + 32
    while monotonic() < deadline:
        start = slider.value()
        if low <= start < high and abs(slider.max_value() - duration) < tolerance:
            rms = meter.rms()
            # O valor acessível da régua tem resolução de um segundo.
            sleep(.45)
            end = slider.value()
            if start < end < high and rms > .001:
                print(f'{start:.0f} → {end:.0f} s; RMS {rms:.5f}', flush=True)
                return
        else:
            sleep(.15)
    raise AssertionError(f'Sem progresso com sinal em {low}–{high} s; régua em {slider.value()}/{slider.max_value()} s.')


def quiet(meter):
    rms = meter.rms()
    print(f'RMS em silêncio: {rms:.5f}', flush=True)
    assert rms < .0005, 'A saída não está em silêncio durante o controle.'


def capture(window, folder, name):
    if folder:
        window.set_focus()
        image = window.capture_as_image()
        assert image and image.width > 20 and image.height > 6, 'O Heard precisa estar visível para capturar sua janela.'
        # Retira a moldura não cliente, que pode deixar o desktop ao fundo visível.
        image.crop((10, 3, image.width - 10, image.height - 3)).save(folder / f'{name}.webp', quality=88)


def saved_session(profile, snapshot):
    # O pacote de release não requer DevTools. Depois que ele fecha, lemos apenas
    # a preferência do teste em uma CÓPIA da base descartável. O Edge fica offline.
    source = profile / 'EBWebView/Default/Local Storage'
    shutil.copytree(source, snapshot / 'Default/Local Storage', ignore=shutil.ignore_patterns('LOCK', 'LOG', 'LOG.old'))
    with sync_playwright() as pw:
        reader = pw.chromium.launch_persistent_context(str(snapshot), channel='msedge', offline=True)
        try:
            reader.route('**/*', lambda route: route.fulfill(content_type='text/html', body='<title>Teste</title>'))
            page = reader.new_page()
            page.goto('http://tauri.localhost')
            return page.evaluate('''() => {
                const s = JSON.parse(localStorage.getItem('heard:session-playback'));
                const track = s?.queue.find(item => item.key === s.key)?.track;
                return s && {key:s.key, position:s.position, playing:s.playing, target:track?.id, source:track?.source,
                    firstThree:s.queue.slice(0, 3).map(({key, track}) => ({key, id:track.id, source:track.source})),
                    previous:s.queue[s.queue.findIndex(item => item.key === s.key) - 1]?.track.id};
            }''')
        finally:
            reader.close()


def verify(exe, root, meter, captures):
    profile = root / 'app'
    with application(exe, profile) as window:
        quiet(meter)
        search_result(window).click_input()
        bar = control(window, 'Player', 'Group')
        slider = control(bar, 'Posição da faixa', 'Slider')
        slider.wait('visible', timeout=20)
        print('Início:', flush=True)
        playing_sample(slider, meter, 1, 28)
        capture(window, captures, 'windows-beta2-inicio')
        slider.set_value(round(slider.max_value() * .49))
        print('Após a régua:', flush=True)
        playing_sample(slider, meter, 90, 106)
        control(bar, 'Pausar', 'Button').click_input()
        control(bar, 'Reproduzir', 'Button').wait('enabled visible')
        paused = slider.value()
        quiet(meter)
        assert slider.value() == paused
        capture(window, captures, 'windows-beta2-pausa')

    before = saved_session(profile, root / 'antes')
    assert before and before['target'] == TARGET and before['source'] == 'youtube' and not before['playing']
    assert before['key'] and abs(before['position'] - paused) < 1
    print(f"Posição salva ao fechar: {before['position']:.3f} s", flush=True)

    with application(exe, profile) as window:
        bar = control(window, 'Player', 'Group')
        slider = control(bar, 'Posição da faixa', 'Slider')
        control(bar, 'Reproduzir', 'Button').wait('enabled visible', timeout=20)
        box = search_box(window)
        box.wait('visible')
        box.type_keys('{F5}')
        box.wait_not('exists', timeout=15)  # A beta.2 volta a Início ao recarregar a WebView.
        control(bar, 'Reproduzir', 'Button').wait('enabled visible', timeout=20)
        quiet(meter)
        assert abs(slider.value() - before['position']) < 1
        control(bar, 'Reproduzir', 'Button').click_input()
        print('Retomada depois de reabrir e recarregar:', flush=True)
        playing_sample(slider, meter, paused, paused + 13)
        capture(window, captures, 'windows-beta2-retomada')
        control(bar, 'Pausar', 'Button').click_input()
        control(bar, 'Reproduzir', 'Button').wait('enabled visible')

    after = saved_session(profile, root / 'depois')
    assert after and after['key'] == before['key'] and after['target'] == TARGET and not after['playing']
    assert before['position'] < after['position'] < before['position'] + 15
    print(f"Mesma ocorrência confirmada; posição final {after['position']:.3f} s.", flush=True)


def import_spotify_example(window):
    link = control(window, 'Spotify', 'Hyperlink')
    link.wait('visible enabled', timeout=25)
    link.set_focus()
    link.type_keys('{ENTER}')
    picker = window.child_window(title_re='^Escolher arquivo JSON', control_type='Button', found_index=0)
    picker.wait('visible enabled', timeout=15)
    picker.set_focus()
    picker.type_keys('{SPACE}')

    # A janela Abrir pertence ao processo da WebView2; o proprietário é a janela deste Heard.
    def find_dialog():
        handle = win32gui.GetForegroundWindow()
        if (handle and win32gui.GetClassName(handle) == '#32770' and
                win32gui.GetAncestor(handle, win32con.GA_ROOTOWNER) == window.handle):
            return handle
        raise LookupError('Aguardando o seletor de arquivo do Heard.')

    handle = wait_until_passes(12, .1, find_dialog, (LookupError,))
    dialog = Desktop(backend='uia').window(handle=handle)
    example = Path(__file__).resolve().parents[1] / 'docs/exemplo-playlist-spotify.json'
    try:
        dialog.child_window(auto_id='1148', control_type='Edit').set_edit_text(str(example.resolve(strict=True)))
        dialog.child_window(auto_id='1', control_type='Button').invoke()
        wait_until(12, .1, lambda: not win32gui.IsWindowVisible(handle))
    finally:
        if win32gui.IsWindowVisible(handle) and win32gui.GetAncestor(handle, win32con.GA_ROOTOWNER) == window.handle:
            dialog.close()

    find = control(window, 'Buscar faixas', 'Button')
    find.wait('enabled visible', timeout=15)
    find.invoke()
    save = control(window, 'Salvar na Biblioteca', 'Button')
    save.wait('enabled visible', timeout=45)
    save.invoke()
    control(window, 'Abrir playlist', 'Button').wait('enabled visible')


def verify_spotify(exe, root, meter, captures):
    profile = root / 'spotify'
    with application(exe, profile) as window:
        import_spotify_example(window)
        bar = control(window, 'Player', 'Group')
        slider = control(bar, 'Posição da faixa', 'Slider')
        quiet(meter)
        control(window, 'Tocar faixas encontradas', 'Button').invoke()
        for i, (title, duration) in enumerate([('Que Tal', DURATION), ('Por Supuesto', 187), ('Que Tal', DURATION)]):
            if i:
                control(bar, 'Próxima faixa', 'Button').invoke()
            control(bar, f'Abrir Tocando agora: {title}', 'Button').wait('visible', timeout=15)
            print(f'Ocorrência {i+1}: {title}', flush=True)
            playing_sample(slider, meter, 1, 25, duration, tolerance=1)
        slider.set_value(93)
        print('Régua na segunda ocorrência de Que Tal:', flush=True)
        playing_sample(slider, meter, 93, 108)
        control(bar, 'Pausar', 'Button').invoke()
        control(bar, 'Reproduzir', 'Button').wait('enabled visible')
        quiet(meter)
        control(window, 'Abrir playlist', 'Button').invoke()
        control(window, 'Tocar Por Supuesto, Marina Sena', 'Button').wait('visible')
        capture(window, captures, 'windows-spotify-exemplo')

    before = saved_session(profile, root / 'mix-antes')
    queue = before['firstThree']
    assert [item['id'] for item in queue] == [TARGET, 'KPe9MU-bOf8', TARGET]
    assert len({item['key'] for item in queue}) == 3 and all(item['source'] == 'youtube' for item in queue)
    assert before['key'] == queue[2]['key'] and not before['playing'] and 93 <= before['position'] < 108
    with application(exe, profile) as window:
        bar = control(window, 'Player', 'Group')
        play = control(bar, 'Reproduzir', 'Button')
        play.wait('enabled visible', timeout=25)
        slider = control(bar, 'Posição da faixa', 'Slider')
        assert abs(slider.value() - before['position']) < 1
        quiet(meter)
        play.invoke()
        print(f"Retomada da terceira ocorrência, salva em {before['position']:.3f} s:", flush=True)
        playing_sample(slider, meter, int(before['position']), before['position'] + 15)
        control(bar, 'Pausar', 'Button').invoke()
        play.wait('enabled visible')
    after = saved_session(profile, root / 'mix-depois')
    assert after['key'] == before['key'] and after['target'] == TARGET and not after['playing']
    assert before['position'] < after['position'] < before['position'] + 15
    print(f"Mesma ocorrência após reabrir; posição final {after['position']:.3f} s.", flush=True)


def full_track_levels(bins, origin, last):
    music = [(t - origin, rms) for t, rms in bins if 1 <= t - origin <= last]
    assert music and music[-1][0] > last - 2, 'A saída não cobriu o final.'
    for begin in range(1, 181, 10):
        peak = max((rms for t, rms in music if begin <= t < begin + 10), default=0)
        assert peak > .001, f'Sem sinal no intervalo {begin}–{begin + 10} s.'
    final_peak = max(rms for t, rms in music if t >= 183)
    assert final_peak > .001, 'Sem sinal no trecho final.'
    active = sum(rms > .001 for _, rms in music)
    assert active >= .9 * len(music), 'Menos de 90% das janelas tiveram sinal mensurável.'
    return active, len(music), final_peak


def verify_continuous(exe, root, meter, captures):
    profile = root / 'integral'
    with application(exe, profile) as window:
        transition = open_screen(window, 'Ajustes', control(window, 'Transição', 'ComboBox'))
        transition.set_focus()
        transition.click_input()
        control(window, 'Sem intervalo', 'ListItem').click_input()
        assert transition.iface_value.CurrentValue == 'Sem intervalo'
        skip = control(window, 'SponsorBlock Pula trechos sem música', 'CheckBox')
        if skip.get_toggle_state():
            skip.click_input()
        assert not skip.get_toggle_state()
        target = search_result(window)
        bar = control(window, 'Player', 'Group')
        slider = control(bar, 'Posição da faixa', 'Slider')
        stopped = control(bar, 'Reproduzir', 'Button')
        quiet(meter)
        with meter.levels() as bins:
            target.click_input()
            slider.wait('visible', timeout=15)
            timeline = slider.wrapper_object()
            deadline = monotonic() + 218
            start = None
            last = 0
            near_end = False
            while monotonic() < deadline:
                seconds = timeline.value()
                duration = timeline.max_value()
                if abs(duration - DURATION) > .02 or seconds < last:
                    if last >= 189:
                        break  # A próxima ocorrência entrou só no fim.
                    if last:
                        labels = [item.window_text() for item in bar.descendants(control_type='Text')]
                        recent = [round(rms, 5) for _, rms in bins[-4:]]
                        capture(window, captures, 'windows-beta2-interrupcao')
                        raise AssertionError(f'Último ponto: {last} s; agora: {seconds}/{duration} s; '
                                             f'player: {labels}; últimos RMS: {recent}.')
                elif seconds >= 1:
                    now = monotonic()
                    if start is None:
                        assert seconds <= 3, f'Início não observado: {seconds} s.'
                        start = now - seconds
                        # Cada entrada informa o final da janela; alinhe os RMS com a régua.
                        audio_origin = (bins[-1][0] if bins else 0) - seconds
                    assert abs(now - start - seconds) < 3, f'Descontinuidade na régua em {seconds} s.'
                    last = seconds
                    if seconds >= 189 and not near_end:
                        capture(window, captures, 'windows-beta2-fim')
                        near_end = True
                    if seconds >= 190 and stopped.exists(timeout=0):
                        break
                sleep(.25)
            else:
                raise AssertionError(f'O fim natural não foi observado; última posição: {last} s.')
            assert near_end and start is not None and 188 < monotonic() - start < 196
        active, total, final_peak = full_track_levels(bins, audio_origin, last)
        pause = control(bar, 'Pausar', 'Button')
        if pause.exists(timeout=1):
            pause.click_input()
    session = saved_session(profile, root / 'fim')
    assert session and TARGET in (session['target'], session.get('previous')), 'ID da gravação não confirmado na fila final.'
    print(f'Contínuo: {last:.0f} de 190,021 s observados; {active}/{total} janelas com RMS > 0,001; '
          f'maior RMS a partir de 183 s: {final_peak:.5f}.', flush=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--exe', type=Path, required=True, help='heard.exe instalado ou extraído do pacote em teste.')
    parser.add_argument('--captures', type=Path, help='Pasta para as capturas da janela do Heard.')
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument('--continuous', dest='check', action='store_const', const=verify_continuous,
                      help='Ouvir do início ao fim, sem sobreposição nem salto.')
    mode.add_argument('--spotify-example', dest='check', action='store_const', const=verify_spotify,
                      help='Testar o JSON de exemplo em uma versão com importador Spotify, pelo catálogo.')
    parser.set_defaults(check=verify)
    args = parser.parse_args()
    exe = args.exe.resolve(strict=True)
    if args.captures:
        args.captures.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='heard-windows-', ignore_cleanup_errors=True) as root, pa.PyAudio() as audio:
        meter = OutputMeter(audio)
        with meter.clock():
            args.check(exe, Path(root), meter, args.captures)
