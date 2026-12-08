"""Check the packaged WebKitGTK app. An optional live test measures its own Pulse sink."""
from array import array
from math import sqrt
import os
from pathlib import Path
import shutil
import subprocess
import sys
from selenium import webdriver
from selenium.webdriver.common.action_chains import ActionChains
from selenium.webdriver.common.by import By
from selenium.webdriver.support.ui import WebDriverWait
from selenium.webdriver.webkitgtk.service import Service


def live_playback(driver, screenshot, sink):
    wait = WebDriverWait(driver, 65)

    def visible(selector):
        return wait.until(lambda d: next((el for el in d.find_elements(By.CSS_SELECTOR, selector) if el.is_displayed()), None))

    def media():
        return driver.execute_script('''const slot = window.__heardLiveDeck;
            if (!slot) return null;
            const a = slot.deck.audio;
            return { key: slot.key, target: a.currentSrc.includes('/c-sSVY8axz8'),
                seconds: a.currentTime, duration: Number.isFinite(a.duration) ? a.duration : 0,
                ready: a.readyState, paused: a.paused, seeking: a.seeking, error: a.error?.code ?? null };''')

    def session():
        return driver.execute_script('''const {key, position, playing} = JSON.parse(sessionStorage.getItem('heard:session-playback'));
            return {key, position, playing};''')

    def sound(lo, hi):
        def at_position(_):
            state = media()
            if state and state['error']:
                raise AssertionError(f'Erro do elemento de áudio: {state}')
            return state if (state and state['target'] and abs(state['duration']-190.021) < .4
                             and not state['paused'] and not state['seeking'] and state['ready'] >= 3
                             and lo < state['seconds'] < hi) else None

        start = wait.until(at_position)
        # Only the packaged app is routed to this monitor. Keep the level, discard the PCM.
        args = ['ffmpeg', '-nostdin', '-loglevel', 'error', '-f', 'pulse', '-i', f'{sink}.monitor',
                '-t', '0.5', '-ac', '1', '-ar', '16000', '-f', 's16le', 'pipe:1']
        pcm = array('h', subprocess.check_output(args, timeout=8))
        rms = sqrt(sum(x*x for x in pcm) / len(pcm)) / 32768 if pcm else 0
        end = media()
        assert rms > .001 and end and end['key'] == start['key'] and end['seconds'] > start['seconds'], (start, end, rms)
        print(f"Que Tal, {start['seconds']:.3f} → {end['seconds']:.3f} s; RMS {rms:.5f}", flush=True)
        return end

    visible('.rail a[aria-label="Buscar"]').click()
    visible('input[type="search"]').send_keys('que tal')
    try:
        visible('button[aria-label="Tocar Que Tal, Marina Sena, Fleezus"]').click()
        first = sound(2, 30)
        slider = visible('.bar input[aria-label="Posição da faixa"]')
        # Selenium's offset is relative to the in-view center of the element.
        ActionChains(driver).move_to_element_with_offset(slider, -round(slider.size['width']*.01), 0).click().perform()
        after_seek = sound(90, 105)
        assert after_seek['key'] == first['key']
        assert driver.save_screenshot(str(screenshot.with_name('heard-linux-playing.png')))
        visible('.bar button[aria-label="Pausar"]').click()
        wait.until(lambda _: media()['paused'] and not session()['playing'])
        saved = session()
        assert saved['key'] == first['key'] and abs(saved['position']-after_seek['seconds']) < 6, saved
        driver.refresh()
        resume = visible('.bar button[aria-label="Reproduzir"]')
        restored = session()
        assert not restored['playing'] and restored['key'] == saved['key'] and abs(restored['position']-saved['position']) < 1
        resume.click()
        assert sound(saved['position'], saved['position']+9)['key'] == saved['key']
    except Exception:
        print('Estado do áudio no pacote:', media(), flush=True)
        diagnosis = driver.execute_async_script('''const done = arguments[0], src = window.__heardLiveDeck?.deck.audio.src;
            if (!src?.includes('/c-sSVY8axz8')) return done({semFaixa: true});
            fetch(src, {headers: {Range: 'bytes=0-511'}, signal: AbortSignal.timeout(18000)}).then(r =>
                done({status: r.status, type: r.headers.get('Content-Type'), range: r.headers.get('Content-Range')}),
                e => done({networkError: e.name}));''')
        print('Diagnóstico separado do primeiro Range:', diagnosis, flush=True)
        driver.save_screenshot(str(screenshot.with_name('heard-linux-interrupted.png')))
        raise


def main(binary, has_sdk, screenshot):
    options = webdriver.WebKitGTKOptions()
    options.binary_location = binary
    # Match this app's WebKit automation session, not the default MiniBrowser.
    options.set_capability('browserName', 'wry')
    # Ubuntu 24.04's WebKitGTK wrapper predates the service= constructor.
    service = Service(executable_path=shutil.which('WebKitWebDriver'))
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
            if sink := os.environ.get('HEARD_TEST_SINK'):
                live_playback(driver, Path(screenshot), sink)
    finally:
        service.stop()


if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2] == 'true', sys.argv[3])
