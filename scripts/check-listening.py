"""Full-length, real YouTube playback. Only the Last.fm account/API is a fixture."""
import json
import sys
from time import monotonic
from playwright.sync_api import sync_playwright

origin = sys.argv[1] if len(sys.argv) > 1 else 'https://realkalashnikov-heard.vercel.app'
with sync_playwright() as playwright:
    browser = playwright.chromium.launch(channel='msedge')
    page = browser.new_page(viewport={'width': 1360, 'height': 880}, locale='pt-BR')
    events = []
    def lastfm(route):
        data = route.request.post_data_json
        events.append((monotonic(), data))
        result = {'accepted': len(data['rows']), 'ignored': 0} if data['action'] == 'scrobble' else {'ok': True}
        route.fulfill(status=200, content_type='application/json', body=json.dumps(result))
    page.route('**/api/lastfm', lastfm)
    page.add_init_script("localStorage.setItem('heard:lastfm-account', JSON.stringify({user:'playback-fixture',session:'fixture'}))")
    page.goto(origin)
    page.get_by_role('searchbox').fill('folded')
    page.get_by_role('button', name='Tocar Folded, Kehlani', exact=True).click(timeout=40000)
    page.locator('iframe[src*="/embed/KN-1jRlNsLs"]').wait_for(timeout=30000)
    page.wait_for_function("Number(document.querySelector('.timeline input').value) > 1",timeout=35000)
    page.get_by_role('searchbox').fill('stargazing')
    row = page.locator('.songs li').filter(has=page.get_by_role('button',name='Tocar Stargazing, Myles Smith',exact=True)).first
    row.get_by_role('button',name='Adicionar Stargazing à fila',exact=True).click(timeout=40000)
    page.wait_for_function("Number(document.querySelector('.timeline input').value) >= 116",timeout=135000)
    assert not [d for _, d in events if d['action'] == 'scrobble'], 'scrobble antecipado'
    page.wait_for_function("Number(document.querySelector('.timeline input').value) >= 124",timeout=20000)
    now = next(t for t, d in events if d['action']=='now' and d.get('track')=='Folded')
    submitted = [(t, r) for t,d in events if d['action']=='scrobble' for r in d['rows'] if r['track']=='Folded']
    assert len(submitted)==1 and submitted[0][1]['artist']=='Kehlani', submitted
    elapsed = submitted[0][0] - now
    assert 118 <= elapsed <= 124, elapsed
    print(f'Folded: um scrobble entregue ao coletor simulado após {elapsed:.1f}s de reprodução real.',flush=True)
    page.wait_for_function("document.querySelector('.current .names b').textContent === 'Stargazing' && Number(document.querySelector('.timeline input').value) > 2",timeout=150000)
    assert any(d['action']=='now' and d.get('artist')=='Myles Smith' for _,d in events)
    assert sum(r['track']=='Folded' for _,d in events if d['action']=='scrobble' for r in d['rows']) == 1
    page.get_by_role('button',name='Pausar',exact=True).click()
    print('Fim natural de Folded e início de Stargazing confirmados. Nenhuma conta Last.fm real usada.',flush=True)
