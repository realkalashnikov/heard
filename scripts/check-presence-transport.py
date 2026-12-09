"""Exercise the built web UI offline (bun run build; requires Playwright and Edge).

The catalog, WAV, session and Discord socket are fixtures. This checks what the
player sends, not whether a Discord account accepted or displayed the activity.
"""
import io
import json
import wave
from pathlib import Path
from time import monotonic, time
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright


def check(page, dist):
    songs = [dict(id=video_id, title=title, artist='Artista de teste', kind='song', source='youtube', seconds=120)
             for video_id, title in [('aa000000001', 'Faixa A'), ('bb000000002', 'Faixa B')]]
    queue = [dict(key=key, track=songs[0]) for key in ['primeira-cópia', 'segunda-cópia']]
    saved = dict(key=queue[1]['key'], queue=queue, position=37.375, playing=False)
    session = 'sessão-fictícia-do-teste'
    page.add_init_script(f'''localStorage.setItem('heard:discord-web-session', {json.dumps(session)});
        localStorage.setItem('heard:transition', '"gapless"');
        sessionStorage.setItem('heard:session-playback', {json.dumps(json.dumps(saved))});''')

    wav = io.BytesIO()
    with wave.open(wav, 'wb') as output:
        output.setparams((1, 2, 8000, 0, 'NONE', 'not compressed'))
        output.writeframes(bytes(120 * 16000))
    audio = wav.getvalue()
    unavailable = True
    answer_beats = True
    actions, sockets, hellos, publications = [], [], [], []

    def http(route):
        request = route.request
        url = urlsplit(request.url)
        if url.hostname != 'heard.test':
            return route.abort()
        if url.path == '/api/discord':
            if request.method == 'POST':
                actions.append(request.post_data_json['action'])
            return route.fulfill(json={'available': True, 'ok': True})
        if url.path == '/api/music':
            return route.fulfill(json={'entries': songs if 'q=' in url.query else []})
        if url.path == '/api/stream':
            if unavailable:
                return route.fulfill(status=502, body='Áudio indisponível na fixture')
            requested = request.headers.get('range')
            if not requested:
                return route.fulfill(content_type='audio/wav', body=audio)
            start, end = requested.removeprefix('bytes=').split('-')
            lo, hi = int(start), min(int(end) if end else len(audio)-1, len(audio)-1)
            return route.fulfill(status=206, content_type='audio/wav', body=audio[lo:hi+1],
                                 headers={'Accept-Ranges': 'bytes', 'Content-Range': f'bytes {lo}-{hi}/{len(audio)}'})
        if request.is_navigation_request():
            return route.fulfill(path=dist/'index.html')
        asset = dist/url.path.lstrip('/')
        if asset.is_file() and dist in asset.resolve().parents:
            return route.fulfill(path=asset)
        return route.fulfill(status=404, body='')

    def socket(ws):
        sockets.append(ws)

        def receive(raw):
            msg = json.loads(raw)
            if msg['type'] == 'hello':
                hellos.append(msg['session'])
                ws.send(json.dumps({'state': 'connecting', 'heartbeatAck': True}))
                ws.send(json.dumps({'state': 'ready', 'user': {'display_name': 'Conta de teste'}}))
            elif msg['type'] == 'beat' and answer_beats:
                ws.send(json.dumps({'state': 'alive'}))
            elif msg['type'] == 'activity':
                activity = msg['activity']
                publications.append(activity)
                ws.send(json.dumps({'state': 'accepted' if activity else 'idle', 'id': msg['id']}))
        ws.on_message(receive)

    def until(condition, description):
        deadline = monotonic() + 12
        while not condition():
            if monotonic() > deadline:
                raise AssertionError(f'{description}; última publicação: {publications[-1:]}')
            page.wait_for_timeout(75)

    def latest(title):
        return bool(publications and (publications[-1] or {}).get('title') == title)

    page.clock.install()
    page.route('**/*', http)
    page.route_web_socket('**/api/discord', socket)
    page.goto('https://heard.test/integracoes/discord')
    expect(page.get_by_text('O áudio direto desta faixa não está disponível agora.', exact=True)).to_be_visible()
    unavailable = False
    bar = page.get_by_role('region', name='Player', exact=True)
    bar.get_by_role('button', name='Reproduzir', exact=True).click()
    until(lambda: latest('Faixa A'), 'Reproduzir após falha')
    state = page.evaluate("JSON.parse(sessionStorage.getItem('heard:session-playback'))")
    assert state['key'] == saved['key'] and state['queue'] == queue, 'Tentar novamente alterou a ocorrência ou a fila'
    first = publications[-1]
    assert first['artist'] == 'Artista de teste' and first['end'] - first['start'] == 120
    assert abs(time() - first['start'] - saved['position']) < 4, 'Retomada fora do ponto salvo'
    slider = bar.get_by_role('slider', name='Posição da faixa')
    box = slider.bounding_box()
    slider.click(position={'x': round(box['width']*.78), 'y': round(box['height']/2)})
    until(lambda: latest('Faixa A') and first['start'] - publications[-1]['start'] > 45, 'Posição no Discord após o salto')
    after_seek = publications[-1].copy()
    cut = len(publications)
    sockets[0].close(code=1012, reason='Interrupção de teste')
    until(lambda: len(publications) > cut and latest('Faixa A'), 'Republicação após reconexão')
    assert hellos == [session, session] and abs(publications[-1]['start'] - after_seek['start']) <= 2
    assert not actions, 'A reconexão não deve iniciar uma autorização'

    def navigate(name):
        page.locator('.rail').get_by_role('link', name=name, exact=True).click()

    navigate('Last.fm')
    bar.get_by_role('button', name='Pausar', exact=True).click()
    until(lambda: latest('Explorando o Last.fm'), 'Atividade de Last.fm após pausa')
    # A suspended tab can return with an OPEN socket whose peer is no longer reachable.
    answer_beats = False
    count = len(publications)
    page.clock.fast_forward(110_000)
    until(lambda: len(hellos) == 3 and len(publications) > count and latest('Explorando o Last.fm'),
          'Reconexão de uma conexão silenciosa, sem evento close')
    answer_beats = True
    assert hellos == [session]*3 and not actions
    navigate('Discord')
    page.get_by_role('switch', name='Explorando o Last.fm').uncheck()
    navigate('Buscar')
    until(lambda: latest('Pesquisando músicas'), 'Atividade de busca')
    navigate('Last.fm')
    until(lambda: publications[-1] is None, 'Limpar com Last.fm desabilitado')
    navigate('Buscar')
    page.get_by_role('searchbox').fill('Faixa B')
    page.get_by_role('button', name='Tocar Faixa B, Artista de teste', exact=True).click()
    until(lambda: latest('Faixa B'), 'Mudança de faixa')
    navigate('Discord')
    expect(page.locator('.service-note[data-connected="true"]')).to_contain_text('Atividade aceita pelo Discord')
    page.get_by_role('button', name='Desconectar', exact=True).click()
    expect(page.get_by_role('button', name='Conectar Discord', exact=True)).to_be_visible()
    assert actions == ['disconnect'] and page.evaluate("localStorage.getItem('heard:discord-web-session')") is None
    print('Fixture offline: mesma ocorrência, posição, troca de faixa, Last.fm, reconexão após close e conexão silenciosa, e desconexão passaram.')


if __name__ == '__main__':
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(channel='msedge')
        try:
            check(browser.new_page(viewport={'width': 1280, 'height': 850}), Path(__file__).resolve().parents[1]/'dist')
        finally:
            browser.close()
