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
from playwright.sync_api import sync_playwright
from pywinauto import Desktop


TITLE = 'Tocar Que Tal, Marina Sena, Fleezus'
TARGET = 'c-sSVY8axz8'


@contextmanager
def application(exe, profile):
    process = subprocess.Popen([exe], cwd=exe.parent, env={**os.environ, 'WEBVIEW2_USER_DATA_FOLDER': str(profile)})
    window = Desktop(backend='uia').window(process=process.pid, title='Heard Music')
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
        channels = min(2, self.output['maxOutputChannels'])

        def silence(_data, frames, _timing, _status):
            return bytes(frames * channels * 2), pa.paContinue

        stream = self.audio.open(format=pa.paInt16, channels=channels, rate=int(self.output['defaultSampleRate']),
                                 output=True, output_device_index=self.output['index'], stream_callback=silence)
        try:
            yield
        finally:
            stream.close()

    def rms(self):
        rate = int(self.monitor['defaultSampleRate'])
        channels = self.monitor['maxInputChannels']
        squared = 0.0
        count = 0
        ready = Event()

        def measure(data, _frames, _timing, status):
            nonlocal squared, count
            if status & pa.paInputOverflow:
                return None, pa.paAbort
            samples = np.frombuffer(data, dtype=np.float32)
            squared += float(samples @ samples)
            count += len(samples)
            if count >= .65 * rate * channels:
                ready.set()
                return None, pa.paComplete
            return None, pa.paContinue

        stream = self.audio.open(format=pa.paFloat32, channels=channels, rate=rate, input=True,
                                 input_device_index=self.monitor['index'], stream_callback=measure)
        try:
            assert ready.wait(3), 'O monitor WASAPI não entregou amostras válidas.'
            return (squared / count) ** .5
        finally:
            stream.close()


def control(parent, name, kind):
    return parent.child_window(title=name, control_type=kind, found_index=0)


def search_box(window):
    box = control(window, 'Buscar no YouTube Music', 'Edit')
    search = control(window, 'Buscar', 'Button')
    search.wait('visible enabled', timeout=20)
    for _ in range(2):
        search.click_input()
        if box.exists(timeout=4):
            return box
    raise AssertionError('A janela do Heard não mostrou a busca após o clique.')


def select_track(window):
    box = search_box(window)
    box.click_input()
    box.type_keys('que tal', with_spaces=True)
    target = control(window, TITLE, 'Button')
    target.wait('visible enabled', timeout=30)
    target.click_input()


def playing_sample(slider, meter, low, high):
    deadline = monotonic() + 32
    while monotonic() < deadline:
        start = slider.value()
        if low <= start < high and abs(slider.max_value() - 190.021) < .02:
            rms = meter.rms()
            # O valor acessível da régua tem resolução de um segundo.
            sleep(.45)
            end = slider.value()
            if start < end < high and rms > .001:
                print(f'{start:.0f} → {end:.0f} s; RMS {rms:.5f}', flush=True)
                return
        else:
            sleep(.15)
    raise AssertionError(f'Sem progresso com sinal em {low}–{high} s; régua em {slider.value()} s.')


def quiet(meter):
    rms = meter.rms()
    print(f'RMS em silêncio: {rms:.5f}', flush=True)
    assert rms < .0005, 'A saída não está em silêncio durante o controle.'


def capture(window, folder, name):
    if folder:
        image = window.capture_as_image()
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
                return s && {key:s.key, position:s.position, playing:s.playing, target:track?.id, source:track?.source};
            }''')
        finally:
            reader.close()


def verify(exe, root, meter, captures):
    profile = root / 'app'
    with application(exe, profile) as window:
        quiet(meter)
        select_track(window)
        bar = control(window, 'Player', 'Group')
        slider = control(bar, 'Posição da faixa', 'Slider')
        slider.wait('visible', timeout=20)
        print('Início:', flush=True)
        playing_sample(slider, meter, 1, 28)
        capture(window, captures, 'windows-beta2-inicio')
        box = slider.rectangle()
        slider.click_input(coords=(round(box.width() * .49), box.height() // 2))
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


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--exe', type=Path, required=True, help='heard.exe extraído ou instalado da beta.2.')
    parser.add_argument('--captures', type=Path, help='Pasta para as capturas da janela do Heard.')
    args = parser.parse_args()
    exe = args.exe.resolve(strict=True)
    if args.captures:
        args.captures.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='heard-windows-', ignore_cleanup_errors=True) as root, pa.PyAudio() as audio:
        meter = OutputMeter(audio)
        with meter.clock():
            verify(exe, Path(root), meter, args.captures)
