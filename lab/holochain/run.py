"""Exercise Holochain 0.7.2 DHT continuity, founder removal and scoped capability grants."""

import argparse
import base64
import json
import os
import re
import shutil
import signal
import socket
import subprocess
import tempfile
import time
from contextlib import ExitStack
from pathlib import Path

from hc_ws import (
    AppClient,
    WireError,
    attach_app_interface,
    decode_holohash,
    ed25519_keypair,
    encode_holohash,
    grant_assigned_capability,
    issue_app_auth_token,
    list_capability_grants,
)

LAB = Path(__file__).resolve().parent
ZOMES = LAB / 'zomes'
NAME = 'commonwealth-hello'
ROLE_NAME = 'hello'
ZOME_NAME = 'commonwealth_hello'
PASSPHRASE = 'disposable-local-probe'


def call(*command, cwd, input_text=None, env=None, timeout=60):
    result = subprocess.run(
        command,
        cwd=cwd,
        input=input_text,
        text=True,
        capture_output=True,
        timeout=timeout,
        env=env,
    )
    if result.returncode:
        raise RuntimeError(
            f'{" ".join(command)} exited {result.returncode}\n{result.stdout}{result.stderr}'
        )
    lines = result.stdout.splitlines()
    return lines[-1] if lines else ''


def stop(process):
    pgid = process.pid
    try:
        os.killpg(pgid, signal.SIGTERM)
    except ProcessLookupError:
        return
    if process.poll() is None:
        try:
            process.wait(timeout=5)
        except subprocess.TimeoutExpired:
            pass
    deadline = time.monotonic() + 5
    while time.monotonic() < deadline:
        try:
            os.killpg(pgid, 0)
        except ProcessLookupError:
            return
        time.sleep(0.1)
    try:
        os.killpg(pgid, signal.SIGKILL)
    except ProcessLookupError:
        return
    deadline = time.monotonic() + 5
    while time.monotonic() < deadline:
        try:
            os.killpg(pgid, 0)
        except ProcessLookupError:
            return
        time.sleep(0.1)


def launch(stack, directory, label, readiness, *command, input_text=None):
    path = directory / f'{label}.log'
    with path.open('w', encoding='utf-8') as log:
        process = subprocess.Popen(
            command,
            cwd=directory,
            stdout=log,
            stderr=subprocess.STDOUT,
            stdin=subprocess.PIPE if input_text else subprocess.DEVNULL,
            text=True,
            start_new_session=True,
        )
    stack.callback(stop, process)
    if input_text:
        with process.stdin as stdin:
            stdin.write(input_text)

    deadline = time.monotonic() + 30
    while process.poll() is None and time.monotonic() < deadline:
        output = path.read_text(encoding='utf-8')
        if match := re.search(readiness, output):
            return int(match[1]), process
        time.sleep(0.2)
    raise RuntimeError(
        f'{label} did not become ready\n{path.read_text(encoding="utf-8")[-4000:]}'
    )


def start_conductor(stack, root, name, bootstrap, bundle):
    directory = root / name
    directory.mkdir()
    call(
        'hc', 'sandbox', '--piped', 'generate', '--root', str(directory), '-d', 'state',
        '--in-process-lair', '-a', NAME, str(bundle), 'network', '-b', bootstrap,
        'quic', bootstrap, cwd=directory, input_text=PASSPHRASE,
    )
    port, process = launch(
        stack, directory, 'conductor', r'Conductor launched #!0 \{"admin_port":(\d+)',
        'hc', 'sandbox', '--piped', 'run', '0', input_text=PASSPHRASE,
    )
    return port, process, directory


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


def kitsune_key(agent_pub_key):
    return encode_hash(base64.urlsafe_b64decode(agent_pub_key[1:])[3:35])


def check_convergence(client, active_nodes, dna, required_authors=None):
    active_agents = {info['agent'] for info in active_nodes.values()}
    active_keys = {kitsune_key(agent) for agent in active_agents}
    expected_authors = required_authors if required_authors is not None else active_agents
    deadline = time.monotonic() + 240
    while True:
        counts = {}
        complete = True
        for name, info in active_nodes.items():
            state = admin(client, info['admin_port'], 'dump-full-state', dna, info['agent'])
            discovered = {peer['kitsune_agent'] for peer in state['peer_dump']['peers']}
            authors = integrated_genesis_authors(state)
            counts[name] = {
                'discovered_agents': len(discovered),
                'integrated_genesis_authors': len(authors),
                'integrated_operations': len(state['integration_dump']['integrated']),
            }
            complete &= active_keys.issubset(discovered) and expected_authors.issubset(authors)
        if complete:
            return counts
        if time.monotonic() >= deadline:
            raise RuntimeError(f'Discovery and genesis integration did not converge: {counts}')
        time.sleep(4)


def probe_environment():
    addr = subprocess.run(
        ['ip', '-brief', 'address'],
        text=True,
        capture_output=True,
        timeout=5,
        check=True,
    )
    interfaces = [line.split()[0] for line in addr.stdout.splitlines() if line.strip()]
    route = subprocess.run(
        ['ip', 'route', 'show', 'default'],
        text=True,
        capture_output=True,
        timeout=5,
        check=True,
    )
    dns_check = subprocess.run(
        ['timeout', '3', 'getent', 'ahosts', 'example.net'],
        text=True,
        capture_output=True,
        timeout=10,
    )
    return {
        'network_interfaces': interfaces,
        'has_default_route': bool(route.stdout.strip()),
        'dns_example_net_exit_code': dns_check.returncode,
        'dns_denied': dns_check.returncode != 0,
    }


def build_zomes(offline=False):
    cmd = [
        'cargo', 'build', '--locked', '--release', '--target', 'wasm32-unknown-unknown',
    ]
    if offline:
        cmd.append('--offline')
    result = subprocess.run(cmd, cwd=ZOMES, text=True, capture_output=True, timeout=300)
    if result.returncode:
        raise RuntimeError(f'{" ".join(cmd)} exited {result.returncode}\n{result.stdout}{result.stderr}')
    release_dir = ZOMES / 'target' / 'wasm32-unknown-unknown' / 'release'
    wasms = {
        'integrity': release_dir / 'commonwealth_hello_integrity.wasm',
        'coordinator': release_dir / 'commonwealth_hello.wasm',
    }
    for path in wasms.values():
        if not path.exists():
            raise RuntimeError(f'Missing compiled WASM: {path}')
    return wasms


def prepare_bundle(root, wasms):
    for manifest in ('dna', 'app'):
        shutil.copytree(LAB / manifest, root / manifest)
    wasm_dest = root / 'zomes' / 'target' / 'wasm32-unknown-unknown' / 'release'
    wasm_dest.mkdir(parents=True)
    for path in wasms.values():
        shutil.copy2(path, wasm_dest / path.name)
    call('hc', 'dna', 'pack', 'dna', cwd=root)
    call('hc', 'app', 'pack', 'app', cwd=root)
    bundle = root / 'app' / f'{NAME}.happ'
    dna = call('hc', 'dna', 'hash', f'dna/{NAME}.dna', cwd=root)
    return bundle, dna


def connect_node(client, root, stack, name, bootstrap, bundle, dna, known_agents):
    admin_port, process, directory = start_conductor(stack, root, name, bootstrap, bundle)
    apps = admin(client, admin_port, 'list-apps')
    cells = admin(client, admin_port, 'list-cells')
    if (
        len(apps) != 1
        or apps[0]['installed_app_id'] != NAME
        or apps[0]['status']['type'] != 'enabled'
        or len(cells) != 1
        or cells[0]['dna_hash'] != dna
    ):
        raise RuntimeError(f'{name} does not have one enabled probe cell')
    agent = cells[0]['agent_pub_key']
    if agent in known_agents:
        raise RuntimeError(f'{name} reused an agent key')
    app_port = attach_app_interface(admin_port, NAME)
    token = issue_app_auth_token(admin_port, NAME)
    op_seed, op_pk = ed25519_keypair()
    _, op_secret = grant_assigned_capability(
        admin_port,
        dna,
        agent,
        ZOME_NAME,
        [
            'create_greeting',
            'get_greeting',
            'list_greetings',
            'setup_cap_grants',
            'revoke_cap_grant',
        ],
        op_pk,
    )
    app_client = stack.enter_context(AppClient(app_port, token))
    return {
        'admin_port': admin_port,
        'app_port': app_port,
        'process': process,
        'directory': directory,
        'agent': agent,
        'agent_bytes': decode_holohash(agent),
        'app': app_client,
        'op_seed': op_seed,
        'op_pk': op_pk,
        'op_secret': op_secret,
    }


def call_op(node, dna, fn_name, payload):
    return node['app'].call_zome(
        dna, node['agent'], ZOME_NAME, fn_name, payload,
        node['op_seed'], node['op_pk'], cap_secret=node['op_secret'],
    )


def wait_for_greeting(node, dna, action_hash, expected_author_bytes, expected_greeting, timeout_s=150):
    deadline = time.monotonic() + timeout_s
    while True:
        view = call_op(node, dna, 'get_greeting', action_hash)
        if view is not None:
            if view['action_hash'] != action_hash:
                raise RuntimeError('Greeting action_hash mismatch')
            if view['author'] != expected_author_bytes:
                raise RuntimeError(
                    f'Author mismatch: got {encode_holohash(view["author"])}, '
                    f'expected {encode_holohash(expected_author_bytes)}'
                )
            if view['greeting'] != expected_greeting:
                raise RuntimeError(f'Greeting payload mismatch: {view["greeting"]}')
            return view
        if time.monotonic() >= deadline:
            log_tail = (node['directory'] / 'conductor.log').read_text(encoding='utf-8')[-2000:]
            raise RuntimeError(
                f'Timed out waiting for greeting {encode_holohash(action_hash)} on {node["agent"]}\n{log_tail}'
            )
        time.sleep(2)


def wait_for_anchor_greetings(node, dna, expected_items, timeout_s=150):
    deadline = time.monotonic() + timeout_s
    while True:
        views = call_op(node, dna, 'list_greetings', None)
        by_hash = {v['action_hash']: v for v in views}
        if all(
            ah in by_hash
            and by_hash[ah]['author'] == author_bytes
            and by_hash[ah]['greeting'] == greeting
            for ah, author_bytes, greeting in expected_items
        ):
            return views
        if time.monotonic() >= deadline:
            raise RuntimeError(
                f'Anchor list_greetings missing expected items on {node["agent"]}: found {len(views)}'
            )
        time.sleep(1)


def verify_port_closed(port, timeout_s=10):
    deadline = time.monotonic() + timeout_s
    while True:
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
            sock.settimeout(1)
            if sock.connect_ex(('127.0.0.1', port)) != 0:
                return
        if time.monotonic() >= deadline:
            raise RuntimeError(f'Stopped conductor port {port} is still accepting connections')
        time.sleep(0.2)


def exercise_scoped_capabilities(client, node_b, dna, run_id, founder_action_hash, founder_greeting, founder_agent_bytes):
    grants = call_op(node_b, dna, 'setup_cap_grants', None)
    alpha_hash = grants['alpha_grant_hash']
    alpha_secret = grants['alpha_secret']
    control_hash = grants['control_grant_hash']
    control_secret = grants['control_secret']

    active_grants = admin(client, node_b['admin_port'], 'list-capability-grants', NAME)
    tags_active = {
        g['cap_grant']['tag']: g
        for _, cell_grants in active_grants
        for g in cell_grants
    }
    if 'alpha-publish' not in tags_active or 'control-read' not in tags_active:
        raise RuntimeError(f'Expected active grants missing: {list(tags_active)}')

    # Separate external caller key with zero admin-assigned grants.
    caller_seed, caller_pk = ed25519_keypair()
    alpha_greeting = {
        'run_id': run_id,
        'label': 'cap-alpha',
        'message': 'Authorized via transferable alpha secret',
    }
    alpha_entry_hash = node_b['app'].call_zome(
        dna, node_b['agent'], ZOME_NAME, 'publish_alpha', alpha_greeting,
        caller_seed, caller_pk, cap_secret=alpha_secret,
    )
    wait_for_greeting(node_b, dna, alpha_entry_hash, node_b['agent_bytes'], alpha_greeting)

    # Same secret against out-of-scope publish_beta must be rejected natively.
    beta_greeting = {
        'run_id': run_id,
        'label': 'cap-beta',
        'message': 'Must be rejected by Holochain capability check',
    }
    try:
        node_b['app'].call_zome(
            dna, node_b['agent'], ZOME_NAME, 'publish_beta', beta_greeting,
            caller_seed, caller_pk, cap_secret=alpha_secret,
        )
        raise RuntimeError('Out-of-scope publish_beta unexpectedly succeeded')
    except WireError as exc:
        if exc.payload.get('type') != 'zome_call_unauthorized':
            raise RuntimeError(f'Unexpected error for publish_beta: {exc.payload}') from exc
        out_of_scope_error = exc.payload['type']

    # Unrelated control grant must succeed before revocation.
    ctrl_before = node_b['app'].call_zome(
        dna, node_b['agent'], ZOME_NAME, 'read_control', founder_action_hash,
        caller_seed, caller_pk, cap_secret=control_secret,
    )
    if (
        not ctrl_before
        or ctrl_before['author'] != founder_agent_bytes
        or ctrl_before['greeting'] != founder_greeting
    ):
        raise RuntimeError('Control read_control failed before revocation')

    # Revoke alpha grant via native delete_cap_grant.
    call_op(node_b, dna, 'revoke_cap_grant', alpha_hash)
    all_grants = list_capability_grants(node_b['admin_port'], NAME, include_revoked=True)
    revoked_tags = {
        g['cap_grant']['tag']: g.get('revoked_at')
        for _, cell_grants in all_grants
        for g in cell_grants
    }
    if revoked_tags.get('alpha-publish') is None or revoked_tags.get('control-read') is not None:
        raise RuntimeError(f'Unexpected revocation state: {revoked_tags}')

    # Retrying publish_alpha with revoked secret must now fail.
    try:
        node_b['app'].call_zome(
            dna, node_b['agent'], ZOME_NAME, 'publish_alpha', alpha_greeting,
            caller_seed, caller_pk, cap_secret=alpha_secret,
        )
        raise RuntimeError('Revoked publish_alpha unexpectedly succeeded')
    except WireError as exc:
        if exc.payload.get('type') != 'zome_call_unauthorized':
            raise RuntimeError(f'Unexpected error after revocation: {exc.payload}') from exc
        revoked_error = exc.payload['type']

    # Unrelated control grant must remain valid after alpha revocation.
    ctrl_after = node_b['app'].call_zome(
        dna, node_b['agent'], ZOME_NAME, 'read_control', founder_action_hash,
        caller_seed, caller_pk, cap_secret=control_secret,
    )
    if (
        not ctrl_after
        or ctrl_after['author'] != founder_agent_bytes
        or ctrl_after['greeting'] != founder_greeting
    ):
        raise RuntimeError('Control read_control failed after alpha revocation')

    return {
        'alpha_entry_hash': encode_holohash(alpha_entry_hash),
        'alpha_greeting': alpha_greeting,
        'alpha_entry_bytes': alpha_entry_hash,
        'summary': {
            'alpha_grant_action_hash': encode_holohash(alpha_hash),
            'control_grant_action_hash': encode_holohash(control_hash),
            'authorized_alpha_call': 'succeeded',
            'authorized_alpha_entry_hash': encode_holohash(alpha_entry_hash),
            'out_of_scope_beta_call': out_of_scope_error,
            'control_read_before_revocation': 'succeeded',
            'revoked_alpha_retry': revoked_error,
            'control_read_after_revocation': 'succeeded',
        },
    }


def run_experiment(require_isolated=False, offline_build=False):
    env_probe = probe_environment()
    if require_isolated and (
        not env_probe['dns_denied']
        or env_probe['has_default_route']
        or env_probe['network_interfaces'] != ['lo']
    ):
        raise RuntimeError(f'Isolation requirement not met: {env_probe}')

    wasms = build_zomes(offline=offline_build)
    run_id = f'commonwealth-hello-{int(time.time())}-{os.urandom(4).hex()}'

    with tempfile.TemporaryDirectory(prefix='dc-hc-', dir='/tmp') as directory, ExitStack() as stack:
        root = Path(directory)
        client = root / 'fresh-admin-client'
        client.mkdir()
        bundle, dna = prepare_bundle(root, wasms)

        bootstrap_port, _ = launch(
            stack, root, 'bootstrap', r'#kitsune2_bootstrap_srv#listening#127\.0\.0\.1:(\d+)#',
            'kitsune2-bootstrap-srv-iroh-relay', '--listen', '127.0.0.1:0',
            '--quic-bind-addr', '127.0.0.1:0',
        )
        bootstrap = f'http://127.0.0.1:{bootstrap_port}'
        nodes = {}
        phases = {}

        # Phase 1: Initial 3-node network.
        started = time.monotonic()
        for name in ('node-a', 'node-b', 'node-c'):
            nodes[name] = connect_node(
                client, root, stack, name, bootstrap, bundle, dna,
                {info['agent'] for info in nodes.values()},
            )
        counts = check_convergence(client, nodes, dna)
        phases['initial_network'] = {'seconds': round(time.monotonic() - started, 1), 'nodes': counts}

        # Phase 2: Founder node-a publishes signed greeting; node-b and node-c integrate it.
        founder_greeting = {
            'run_id': run_id,
            'label': 'founder-pre-shutdown',
            'message': 'Commonwealth Hello from founder node-a',
        }
        founder_action_hash = call_op(nodes['node-a'], dna, 'create_greeting', founder_greeting)
        wait_for_greeting(
            nodes['node-a'], dna, founder_action_hash, nodes['node-a']['agent_bytes'], founder_greeting,
            timeout_s=15,
        )
        for survivor in ('node-b', 'node-c'):
            wait_for_greeting(
                nodes[survivor], dna, founder_action_hash, nodes['node-a']['agent_bytes'], founder_greeting,
            )

        # Phase 3: Native scoped capability grants and revocation (Test 09) on node-b.
        cap_result = exercise_scoped_capabilities(
            client, nodes['node-b'], dna, run_id,
            founder_action_hash, founder_greeting, nodes['node-a']['agent_bytes'],
        )

        # Phase 4: Founder removal and full sandbox deletion (Test 04).
        pre_stop_apps = admin(client, nodes['node-a']['admin_port'], 'list-apps')
        if len(pre_stop_apps) != 1 or pre_stop_apps[0]['status']['type'] != 'enabled':
            raise RuntimeError('Founder node-a was not serving before shutdown')
        nodes['node-a']['app'].close()
        stop(nodes['node-a']['process'])
        verify_port_closed(nodes['node-a']['admin_port'])
        founder_dir = nodes['node-a']['directory']
        shutil.rmtree(founder_dir)
        if founder_dir.exists():
            raise RuntimeError('Founder sandbox directory still exists after deletion')
        founder_agent = nodes['node-a']['agent']
        founder_agent_bytes = nodes['node-a']['agent_bytes']
        all_four_expected = {nodes['node-a']['agent'], nodes['node-b']['agent'], nodes['node-c']['agent']}
        active_nodes = {'node-b': nodes['node-b'], 'node-c': nodes['node-c']}

        # Phase 5: Fresh client D joins empty, verifies Test 11 data continuity & Test 04 write continuity.
        started = time.monotonic()
        fresh_node = connect_node(
            client, root, stack, 'fresh-node', bootstrap, bundle, dna,
            all_four_expected,
        )
        active_nodes['fresh-node'] = fresh_node
        all_four_expected.add(fresh_node['agent'])
        counts = check_convergence(client, active_nodes, dna, required_authors=all_four_expected)
        phases['after_founder_removal_and_fresh_join'] = {
            'seconds': round(time.monotonic() - started, 1),
            'nodes': counts,
        }

        # Fresh client retrieves founder greeting by hash and by anchor (Test 11).
        wait_for_greeting(fresh_node, dna, founder_action_hash, founder_agent_bytes, founder_greeting)
        anchor_views = wait_for_anchor_greetings(
            fresh_node,
            dna,
            [
                (founder_action_hash, founder_agent_bytes, founder_greeting),
                (cap_result['alpha_entry_bytes'], nodes['node-b']['agent_bytes'], cap_result['alpha_greeting']),
            ],
        )

        # Surviving node-b publishes a new post-founder greeting; fresh-node and node-c verify it (Test 04).
        post_founder_greeting = {
            'run_id': run_id,
            'label': 'survivor-post-founder',
            'message': 'Commonwealth Hello from surviving node-b after founder removal',
        }
        post_founder_hash = call_op(nodes['node-b'], dna, 'create_greeting', post_founder_greeting)
        for reader_name in ('fresh-node', 'node-c'):
            wait_for_greeting(
                active_nodes[reader_name], dna, post_founder_hash,
                nodes['node-b']['agent_bytes'], post_founder_greeting,
            )

        return {
            'conductor': call('holochain', '--version', cwd=root),
            'cli': call('hc', '--version', cwd=root),
            'bootstrap_and_relay': call('kitsune2-bootstrap-srv-iroh-relay', '--version', cwd=root),
            'dna_hash': dna,
            'run_id': run_id,
            'isolation_control': env_probe,
            'phases': phases,
            'data_continuity': {
                'founder_agent_stopped_and_deleted': True,
                'founder_greeting_hash': encode_holohash(founder_action_hash),
                'founder_author_verified_on_survivors': True,
                'founder_author_verified_on_fresh_node': True,
                'fresh_node_anchor_greetings_observed': len(anchor_views),
                'post_founder_greeting_hash': encode_holohash(post_founder_hash),
                'post_founder_author_verified_on_fresh_node_and_node_c': True,
                'founder_agent_key_prefix': founder_agent[:12],
            },
            'scoped_capabilities': cap_result['summary'],
        }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        '--require-isolated',
        action='store_true',
        help='Fail unless running with only loopback network and denied conventional DNS.',
    )
    parser.add_argument(
        '--offline-build',
        action='store_true',
        help='Pass --offline to cargo build when dependencies are already cached.',
    )
    args = parser.parse_args()
    summary = run_experiment(
        require_isolated=args.require_isolated,
        offline_build=args.offline_build,
    )
    print(json.dumps(summary, indent=2))


if __name__ == '__main__':
    main()
