"""Fine-tune Heard's frozen v3 backbone. Never upload or print individual votes."""
import hashlib
import json
import os
from pathlib import Path
import urllib.request

import torch
from torch.nn import functional as F

ENDPOINT = 'https://realkalashnikov-heard.vercel.app/api/automix'
SCHEMA = 'heard-preference-v1'
BACKBONE = 'automix-v3-gtzan-1'
WEIGHTS = Path(__file__).resolve().parents[1] / 'packages/core/src/automix-v3-weights.json'
DEVICE = 'cuda' if torch.cuda.is_available() else 'cpu'


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def fetch(path='', token=None):
    headers = {'Authorization': f'Bearer {token}'} if token else {}
    request = urllib.request.Request(ENDPOINT + path, headers=headers)
    with urllib.request.build_opener(NoRedirect).open(request, timeout=45) as response:
        return json.load(response)


def snapshot(token):
    after = until = 0
    while True:
        page = fetch(f'?dataset=1&after={after}&until={until}', token)
        if page['schema'] != SCHEMA or (until and until != page['until']):
            raise ValueError('Versão do dataset mudou')
        until = page['until']
        yield from page['samples']
        if page['next'] is None:
            print(f'{SCHEMA} · corte {until}')
            return
        if not after < page['next'] <= until:
            raise ValueError('Cursor inválido')
        after = page['next']


def split(samples):
    # One example per pair and style, at most three styles per pair. Repeated
    # votes for the same passage must not dominate the validation metric.
    pairs = {}
    for row in samples:
        group = pairs.setdefault(row['pair'], {})
        if len(group) < 3 or row['style'] in group:
            group[row['style']] = row
    train, validation = [], []
    for key, group in sorted(pairs.items()):
        dest = validation if int(key[:8], 16) % 5 == 0 else train
        dest.extend(group.values())
    return train, validation


def tensor(x):
    return torch.tensor(x, dtype=torch.float32, device=DEVICE)


def encode(w, seq, glob):
    def gelu(x):
        return F.gelu(x, approximate='tanh')
    x = gelu(F.conv1d(seq, w['conv1_w'], w['conv1_b'], padding=1))
    x = gelu(F.conv1d(x, w['conv2_w'], w['conv2_b'], padding=1))
    x = torch.cat([x.mean(-1), x.amax(-1), glob], dim=1)
    h = F.linear(x, w['fc1_w'], w['fc1_b'])
    h = gelu(F.layer_norm(h, (64,), w['ln1_w'], w['ln1_b']))
    return h + gelu(F.linear(h, w['fc2_w'], w['fc2_b']))


def train(samples, live=None):
    training, validation = split(samples)
    print(f'{DEVICE} · treino: {len(training)} · validação: {len(validation)}')
    if len(training) < 96 or len(validation) < 24 or any(
            min(sum(r['rating'] == label for r in rows) for label in (0, 1)) < minimum
            for rows, minimum in [(training, 12), (validation, 4)]):
        print('Aguardando mais avaliações de ambos os tipos.')
        return None
    data = WEIGHTS.read_bytes().replace(b'\r\n', b'\n')
    if hashlib.sha256(data).hexdigest() != '7b5110c22745db0e793ef82322316e72189dc144811b3d9f32429497a20e4cf6':
        raise ValueError('Backbone incompatível')
    base = json.loads(data)
    w = {k: tensor(v) for k, v in base['weights'].items()}
    probe = encode(w, torch.linspace(.05, .95, 160, device=DEVICE).view(1, 10, 16),
                   torch.linspace(.1, .9, 12, device=DEVICE).view(1, 12))
    original = (w['head_w'], w['head_b'])
    if not torch.allclose(F.linear(probe, *original).sigmoid()[0], tensor(base['meta']['parity_sigmoid']), atol=1e-4):
        raise ValueError('Falha de paridade com o modelo original')
    active = original
    if live and live['release'] != 'bundled':
        if hashlib.sha256(live['content'].encode()).hexdigest() != live['release']:
            raise ValueError('Falha de integridade')
        head = json.loads(live['content'])
        if head['backbone'] != BACKBONE:
            raise ValueError('Versão incompatível')
        active = tensor(head['head_w']), tensor(head['head_b'])

    def features(rows):
        parts = []
        for i in range(0, len(rows), 512):
            batch = rows[i:i + 512]
            parts.append(encode(w, tensor([r['seq'] for r in batch]), tensor([r['glob'] for r in batch])))
        styles = torch.tensor([base['styles'].index(r['style']) for r in rows], device=DEVICE)
        return torch.cat(parts), styles[:, None], tensor([r['rating'] for r in rows])

    def loss(batch, weights, bias):
        x, styles, targets = batch
        logits = F.linear(x, weights, bias)
        # Unplayed styles and tempo are not negative labels.
        played = logits.gather(1, styles).flatten()
        return (F.binary_cross_entropy_with_logits(played, targets) +
                F.binary_cross_entropy_with_logits(logits[:, 7], targets)) / 2

    tr, val = features(training), features(validation)
    # One fixed training schedule. No epoch selection on the held-out pairs.
    params = [x.clone().requires_grad_() for x in original]
    optimizer = torch.optim.Adam(params, lr=.003)
    for _ in range(100):
        optimizer.zero_grad()
        objective = loss(tr, *params) + .003 * sum((x - y).square().sum() for x, y in zip(params, original))
        objective.backward()
        optimizer.step()
    with torch.no_grad():
        baseline = min(loss(val, *original).item(), loss(val, *active).item())
        result = loss(val, *params).item()
        print(f'Perda de validação: referência {baseline:.6f} · candidata {result:.6f}')
        if not (0 <= result <= baseline * .99 and baseline >= .001) or any(x.abs().max() > 2 for x in params):
            print('Sem candidata: melhoria menor que 1% ou pesos fora do limite.')
            return None
        dataset = hashlib.sha256()
        for row in training + validation:
            dataset.update(json.dumps(row, sort_keys=True, separators=(',', ':')).encode() + b'\n')
        return dict(backbone=BACKBONE, dataset=dataset.hexdigest(), train=len(training), validation=len(validation),
                    baselineLoss=baseline, loss=result, head_w=params[0].tolist(), head_b=params[1].tolist(),
                    parity=F.linear(probe, *params).sigmoid()[0].tolist())


def run(token):
    torch.set_num_threads(2)
    torch.backends.cudnn.allow_tf32 = False
    torch.backends.cuda.matmul.allow_tf32 = False
    model = train(snapshot(token), fetch())
    if model:
        content = json.dumps(model, allow_nan=False, separators=(',', ':')).encode()
        path = Path('automix-candidate.json')
        path.write_bytes(content)
        print(f'{path} · sha256 {hashlib.sha256(content).hexdigest()}')
        return path


if __name__ == '__main__':
    run(os.environ['HEARD_AUTOMIX_TRAINER'])
