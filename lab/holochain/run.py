"""Exercise four native Holochain sandboxes with a loopback bootstrap and relay."""

import base64
import json
import os
import re
import shutil
import signal
import subprocess
import tempfile
import time
from contextlib import ExitStack
from pathlib import Path


LAB = Path(__file__).resolve().parent
NAME = 'commonwealth-network-probe'
PASSPHRASE = 'disposable-local-probe'


def call(*command, cwd, input_text=None):
    result = subprocess.run(
        command, cwd=cwd, input=input_text, text=True, capture_output=True, timeout=30,
    )
    if result.returncode:
        raise RuntimeError(f'{" ".join(command)} exited {result.returncode}\n{result.stdout}{result.stderr}')
    return result.stdout.splitlines()[-1]


def stop(process):
    if process.poll() is None:
        os.killpg(process.pid, signal.SIGTERM)
        try:
            process.wait(timeout=5)
        except subprocess.TimeoutExpired:
            os.killpg(process.pid, signal.SIGKILL)
            process.wait()


def launch(stack, directory, label, readiness, *command, input_text=None):
    path = directory / f'{label}.log'
    with path.open('w', encoding='utf-8') as log:
        process = subprocess.Popen(
            command, cwd=directory, stdout=log, stderr=subprocess.STDOUT,
            stdin=subprocess.PIPE if input_text else subprocess.DEVNULL,
            text=True, start_new_session=True,
        )
    stack.callback(stop, process)
    if input_text:
        with process.stdin as stdin:
            stdin.write(input_text)

    deadline = time.monotonic() + 30
    while process.poll() is None and time.monotonic() < deadline:
        output = path.read_text(encoding='utf-8')
        if match := re.search(readiness, output):
            return int(match[1])
        time.sleep(0.2)
    raise RuntimeError(f'{label} did not become ready\n{path.read_text(encoding="utf-8")[-4000:]}')


def start_conductor(stack, root, name, bootstrap, bundle):
    directory = root / name
    directory.mkdir()
    call(
        'hc', 'sandbox', '--piped', 'generate', '--root', str(directory), '-d', 'state',
        '--in-process-lair', '-a', NAME, str(bundle), 'network', '-b', bootstrap,
        'quic', bootstrap, cwd=directory, input_text=PASSPHRASE,
    )
    port = launch(
        stack, directory, 'conductor', r'Conductor launched #!0 \{"admin_port":(\d+)',
        'hc', 'sandbox', '--piped', 'run', '0', input_text=PASSPHRASE,
    )
    return port


def admin(directory, port, *request):
    return json.loads(call('hc', 'client', 'call', '-p', str(port), *request, cwd=directory))


def encode_hash(raw):
    return base64.urlsafe_b64encode(bytes(raw)).decode().rstrip('=')


def integrated_genesis_authors(state):
    authors = set()
    for op in state['integration_dump']['integrated']:
        activity = op.get('ChainOp', {}).get('AgentActivity')
        if activity and activity['data']['data']['type'] == 'Dna':
            authors.add('u' + encode_hash(activity['data']['header']['author']))
    return authors


def check_convergence(client, nodes, dna):
    agents = {agent for _, agent in nodes.values()}
    # Kitsune uses the 32-byte key without Holochain's three-byte type or four-byte location.
    keys = {encode_hash(base64.urlsafe_b64decode(agent[1:])[3:35]) for agent in agents}
    deadline = time.monotonic() + 240
    while True:
        counts = {}
        complete = True
        for name, (port, agent) in nodes.items():
            state = admin(client, port, 'dump-full-state', dna, agent)
            discovered = {peer['kitsune_agent'] for peer in state['peer_dump']['peers']}
            authors = integrated_genesis_authors(state)
            counts[name] = {
                'discovered_agents': len(discovered),
                'integrated_genesis_authors': len(authors),
                'integrated_operations': len(state['integration_dump']['integrated']),
            }
            complete &= discovered == keys and authors == agents
        if complete:
            return counts
        if time.monotonic() >= deadline:
            raise RuntimeError(f'Discovery and genesis integration did not converge: {counts}')
        time.sleep(2)


def main():
    with tempfile.TemporaryDirectory(prefix='dc-hc-', dir='/tmp') as directory, ExitStack() as stack:
        root = Path(directory)
        client = root / 'fresh-admin-client'
        client.mkdir()
        for manifest in ('dna', 'app'):
            shutil.copytree(LAB / manifest, root / manifest)
        call('hc', 'dna', 'pack', 'dna', cwd=root)
        call('hc', 'app', 'pack', 'app', cwd=root)
        bundle = root / 'app' / f'{NAME}.happ'
        dna = call('hc', 'dna', 'hash', f'dna/{NAME}.dna', cwd=root)

        bootstrap_port = launch(
            stack, root, 'bootstrap', r'#kitsune2_bootstrap_srv#listening#127\.0\.0\.1:(\d+)#',
            'kitsune2-bootstrap-srv-iroh-relay', '--listen', '127.0.0.1:0',
            '--quic-bind-addr', '127.0.0.1:0',
        )
        bootstrap = f'http://127.0.0.1:{bootstrap_port}'
        nodes = {}
        phases = {}
        for phase, names in (
            ('initial_network', ('node-a', 'node-b', 'node-c')),
            ('after_fresh_join', ('fresh-node',)),
        ):
            started = time.monotonic()
            for name in names:
                port = start_conductor(stack, root, name, bootstrap, bundle)
                apps = admin(client, port, 'list-apps')
                cells = admin(client, port, 'list-cells')
                if (len(apps) != 1 or apps[0]['installed_app_id'] != NAME
                        or apps[0]['status']['type'] != 'enabled'
                        or len(cells) != 1 or cells[0]['dna_hash'] != dna):
                    raise RuntimeError(f'{name} does not have one enabled probe cell')
                agent = cells[0]['agent_pub_key']
                if any(agent == known_agent for _, known_agent in nodes.values()):
                    raise RuntimeError(f'{name} reused an agent key')
                nodes[name] = port, agent
            counts = check_convergence(client, nodes, dna)
            phases[phase] = {'seconds': round(time.monotonic() - started, 1), 'nodes': counts}

        print(json.dumps({
            'conductor': call('holochain', '--version', cwd=root),
            'cli': call('hc', '--version', cwd=root),
            'bootstrap_and_relay': call('kitsune2-bootstrap-srv-iroh-relay', '--version', cwd=root),
            'dna_hash': dna,
            'phases': phases,
        }, indent=2))


if __name__ == '__main__':
    main()
