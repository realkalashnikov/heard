"""Measure the real search and a local control in an opted-in Apple debug bundle.

The app reports levels from its active stereo output. Keep screenshots and numeric
results only. A direct output that cannot be measured does not pass this check.
"""
import argparse
import json
import os
from pathlib import Path
import re
import subprocess
from tempfile import TemporaryDirectory
from time import monotonic, sleep


BUNDLE = 'io.github.realkalashnikov.heard.playbackcheck'
TRACE = re.compile(r'heardstream-check \d+ (?:start probe=(?:true|false) method=(?:GET|HEAD|OPTIONS) range=(?:true|false)|end status=\d{3} reason=[a-z-]+)')
STAGES = ['start', 'seek', 'pause', 'restore', 'resume', 'done']


def run(args, source, log):
    device = args.simulator
    simctl = ['xcrun', 'simctl']
    platform = 'ios' if device else 'macos'
    env = dict(os.environ)
    prefix = 'SIMCTL_CHILD_' if device else ''
    env[prefix + 'HEARD_CHECK_APPLE_SOURCE'] = source
    if source == 'search':
        env[prefix + 'HEARD_TRACE_RECORDING'] = 'c-sSVY8axz8'
    command = [*simctl, 'launch', '--console', device, BUNDLE] if device else [args.executable]
    passed = False
    seen = []
    with log.open('wb') as output:
        child = subprocess.Popen(command, stdout=output, stderr=output, env=env)
        try:
            with log.open(encoding='utf-8', errors='replace') as stream:
                until = monotonic() + 170
                while monotonic() < until:
                    line = stream.readline()
                    if not line:
                        if child.poll() is not None:
                            break
                        sleep(.1)
                        continue
                    if not line.startswith('heard-apple-check '):
                        continue
                    sample = json.loads(line.removeprefix('heard-apple-check '))
                    print(platform, source, sample, flush=True)
                    if sample['result'] != 'ok':
                        break
                    stage = sample['stage']
                    seen.append(stage)
                    if stage == 'done':
                        passed = seen == STAGES
                        break
            result = 'resumed' if passed else 'interrupted'
            capture = args.captures / f'heard-{platform}-{source}-{result}.png'
            screenshot = [*simctl, 'io', device, 'screenshot', capture] if device else ['screencapture', '-x', capture]
            subprocess.run(screenshot, check=True, timeout=20)
            if not passed:
                print(f'{platform}: {source} incompleto; etapas aprovadas: {seen}', flush=True)
        finally:
            if device:
                subprocess.run([*simctl, 'terminate', device, BUNDLE], capture_output=True, timeout=15)
            if child.poll() is None:
                child.terminate()
            try:
                child.wait(timeout=8)
            except subprocess.TimeoutExpired:
                child.kill()
                child.wait()
            if source == 'search':
                for line in log.read_text(encoding='utf-8', errors='replace').splitlines():
                    if TRACE.fullmatch(line):
                        print(line, flush=True)
    return passed


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    host = parser.add_mutually_exclusive_group(required=True)
    host.add_argument('--simulator', help='Booted device with the diagnostic bundle installed')
    host.add_argument('--executable', type=Path, help='macOS binary inside the diagnostic .app')
    parser.add_argument('--captures', type=Path, required=True)
    args = parser.parse_args()
    passed = True
    with TemporaryDirectory() as tmp:
        for source in ('search', 'file'):
            try:
                ok = run(args, source, Path(tmp) / f'{source}.log')
            except (OSError, ValueError, subprocess.SubprocessError) as error:
                print(f'{source}: não foi possível concluir a execução ({type(error).__name__}).', flush=True)
                ok = False
            passed = passed and ok
    raise SystemExit(0 if passed else 1)
