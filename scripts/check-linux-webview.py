"""Check the packaged Linux app in WebKitGTK, without a Discord account or desktop client."""
import shutil
import sys
from selenium import webdriver
from selenium.webdriver.common.by import By
from selenium.webdriver.support.ui import WebDriverWait
from selenium.webdriver.webkitgtk.service import Service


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
            assert driver.save_screenshot(screenshot)
            print('WebView Linux do pacote: oito atividades; SDK disponível:', has_sdk, '; conta desconectada.')
    finally:
        service.stop()


if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2] == 'true', sys.argv[3])
