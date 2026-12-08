"""Exercise Holochain 0.7.2 Round 3 architectural properties."""

import argparse
import base64
import hashlib
import json
import os
import re
import shutil
import signal
import socket
import struct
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
    ed25519_sign,
    ed25519_verify,
    encode_holohash,
    grant_assigned_capability,
    issue_app_auth_token,
    list_capability_grants,
    open_encrypted_payload,
    seal_encrypted_payload,
    x25519_keypair,
)

LAB = Path(__file__).resolve().parent
ZOMES = LAB / 'zomes'
NAME = 'commonwealth-hello'
ROLE_NAME = 'hello'
ZOME_NAME = 'commonwealth_hello'
PASSPHRASE = 'disposable-local-probe'
PLACEHOLDER_ISSUER_HEX = '0' * 64

GRANTED_ZOME_FUNCTIONS = [
    'create_greeting',
    'get_greeting',
    'list_greetings',
    'setup_cap_grants',
    'revoke_cap_grant',
    'publish_revocation',
    'list_revocations',
    'is_agent_revoked',
    'check_membership',
    'sign_identity_challenge',
    'verify_agent_signature',
    'publish_identity_binding',
    'list_identity_bindings',
    'publish_identity_challenge',
    'list_identity_challenges',
    'publish_recipient_key',
    'list_recipient_keys',
    'publish_encrypted_message',
    'list_encrypted_messages',
    'publish_bundle_manifest',
    'list_bundle_manifests',
]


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


def call_expect_failure(*command, cwd, input_text=None, timeout=60):
    result = subprocess.run(
        command,
        cwd=cwd,
        input=input_text,
        text=True,
        capture_output=True,
        timeout=timeout,
    )
    if result.returncode == 0:
        raise RuntimeError(f'Command unexpectedly succeeded: {" ".join(command)}\n{result.stdout}')
    return (result.stdout + '\n' + result.stderr).strip()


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


def start_empty_conductor(stack, root, name, bootstrap):
    directory = root / name
    directory.mkdir()
    call(
        'hc', 'sandbox', '--piped', 'create', '--root', str(directory), '-d', 'state',
        '--in-process-lair', 'network', '-b', bootstrap, 'quic', bootstrap,
        cwd=directory, input_text=PASSPHRASE,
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


def prepare_bundle(root, wasms, issuer_pk):
    for manifest in ('dna', 'app'):
        shutil.copytree(LAB / manifest, root / manifest)
    dna_yaml = root / 'dna' / 'dna.yaml'
    yaml_text = dna_yaml.read_text(encoding='utf-8')
    if PLACEHOLDER_ISSUER_HEX not in yaml_text:
        raise RuntimeError('Placeholder issuer_pubkey missing in dna/dna.yaml')
    dna_yaml.write_text(yaml_text.replace(PLACEHOLDER_ISSUER_HEX, issuer_pk.hex()), encoding='utf-8')

    wasm_dest = root / 'zomes' / 'target' / 'wasm32-unknown-unknown' / 'release'
    wasm_dest.mkdir(parents=True)
    for path in wasms.values():
        shutil.copy2(path, wasm_dest / path.name)
    call('hc', 'dna', 'pack', 'dna', cwd=root)
    call('hc', 'app', 'pack', 'app', cwd=root)
    bundle = root / 'app' / f'{NAME}.happ'
    dna = call('hc', 'dna', 'hash', f'dna/{NAME}.dna', cwd=root)
    return bundle, dna, decode_holohash(dna)


def issue_membrane_proof(issuer_seed, issuer_pk, dna_bytes, agent_bytes, member_label):
    label_bytes = member_label.encode('utf-8')
    msg = b'commonwealth-membrane-v1:' + dna_bytes + agent_bytes + label_bytes
    return ed25519_sign(issuer_seed, issuer_pk, msg) + label_bytes


def install_with_membrane_proof(client, directory, admin_port, bundle, agent, proof_bytes, app_id=NAME):
    args = [
        'hc', 'client', 'call', '-p', str(admin_port),
        'install-app', '--app-id', app_id, '--agent-key', agent,
    ]
    proof_path = directory / f'{app_id}-membrane.bin'
    if proof_bytes is not None:
        proof_path.write_bytes(proof_bytes)
        args.extend(['--membrane-proof', f'{ROLE_NAME}={proof_path}'])
    args.append(str(bundle))
    call(*args, cwd=client)
    call('hc', 'client', 'call', '-p', str(admin_port), 'enable-app', app_id, cwd=client)


def connect_node(client, root, stack, name, bootstrap, bundle, dna, dna_bytes, issuer_seed, issuer_pk, known_agents):
    admin_port, process, directory = start_empty_conductor(stack, root, name, bootstrap)
    agent = admin(client, admin_port, 'new-agent')
    if agent in known_agents:
        raise RuntimeError(f'{name} reused an agent key')
    proof = issue_membrane_proof(issuer_seed, issuer_pk, dna_bytes, decode_holohash(agent), name)
    install_with_membrane_proof(client, directory, admin_port, bundle, agent, proof, app_id=NAME)

    apps = admin(client, admin_port, 'list-apps')
    cells = admin(client, admin_port, 'list-cells')
    if (
        len(apps) != 1
        or apps[0]['installed_app_id'] != NAME
        or apps[0]['status']['type'] != 'enabled'
        or len(cells) != 1
        or cells[0]['dna_hash'] != dna
        or cells[0]['agent_pub_key'] != agent
    ):
        raise RuntimeError(f'{name} does not have one enabled probe cell')

    app_port = attach_app_interface(admin_port, NAME)
    token = issue_app_auth_token(admin_port, NAME)
    op_seed, op_pk = ed25519_keypair()
    _, op_secret = grant_assigned_capability(
        admin_port,
        dna,
        agent,
        ZOME_NAME,
        GRANTED_ZOME_FUNCTIONS,
        op_pk,
    )
    app_client = stack.enter_context(AppClient(app_port, token))
    return {
        'name': name,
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


def wait_for_zome_match(node, dna, fn_name, predicate, label, timeout_s=150):
    deadline = time.monotonic() + timeout_s
    while True:
        items = call_op(node, dna, fn_name, None)
        matched = predicate(items)
        if matched is not None:
            return matched
        if time.monotonic() >= deadline:
            raise RuntimeError(f'Timed out waiting for {label} on {node["name"]}')
        time.sleep(2)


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


def test_rogue_admission(client, root, stack, bootstrap, bundle, dna_bytes):
    admin_port, process, directory = start_empty_conductor(stack, root, 'rogue-node', bootstrap)
    rogue_agent = admin(client, admin_port, 'new-agent')
    rogue_bytes = decode_holohash(rogue_agent)

    missing_err = call_expect_failure(
        'hc', 'client', 'call', '-p', str(admin_port),
        'install-app', '--app-id', 'rogue-missing', '--agent-key', rogue_agent, str(bundle),
        cwd=client,
    )
    if 'Missing charter membrane_proof' not in missing_err and 'genesis_self_check' not in missing_err.lower():
        raise RuntimeError(f'Unexpected error for missing membrane proof: {missing_err}')

    wrong_seed, wrong_pk = ed25519_keypair()
    forged_proof = issue_membrane_proof(wrong_seed, wrong_pk, dna_bytes, rogue_bytes, 'rogue-forged')
    forged_path = directory / 'forged-membrane.bin'
    forged_path.write_bytes(forged_proof)
    forged_err = call_expect_failure(
        'hc', 'client', 'call', '-p', str(admin_port),
        'install-app', '--app-id', 'rogue-forged', '--agent-key', rogue_agent,
        '--membrane-proof', f'{ROLE_NAME}={forged_path}', str(bundle),
        cwd=client,
    )
    if 'Invalid charter membrane_proof signature' not in forged_err and 'genesis_self_check' not in forged_err.lower():
        raise RuntimeError(f'Unexpected error for forged membrane proof: {forged_err}')

    apps_after = admin(client, admin_port, 'list-apps')
    if apps_after:
        raise RuntimeError(f'Rogue conductor unexpectedly installed apps: {apps_after}')

    stop(process)
    verify_port_closed(admin_port)
    shutil.rmtree(directory)
    return {
        'missing_proof_rejected': True,
        'missing_proof_error_excerpt': missing_err.splitlines()[-1][:500],
        'forged_proof_rejected': True,
        'forged_proof_error_excerpt': forged_err.splitlines()[-1][:500],
        'installed_apps_on_rogue': len(apps_after),
    }


def sign_bundle(bundle_path, publisher_seed, publisher_pk):
    raw = bundle_path.read_bytes()
    digest = hashlib.sha256(raw).digest()
    msg = b'commonwealth-happ-v1:' + bundle_path.name.encode('utf-8') + b':' + digest + struct.pack('<Q', len(raw))
    sig = ed25519_sign(publisher_seed, publisher_pk, msg)
    return {
        'bundle_name': bundle_path.name,
        'bundle_sha256': digest,
        'byte_len': len(raw),
        'publisher_pubkey': publisher_pk,
        'publisher_signature': sig,
    }


def verify_bundle_bytes(bundle_path, expected_publisher_pk, manifest):
    raw = bundle_path.read_bytes()
    digest = hashlib.sha256(raw).digest()
    if len(raw) != manifest['byte_len']:
        raise ValueError(f'Bundle byte length mismatch: {len(raw)} != {manifest["byte_len"]}')
    if digest != manifest['bundle_sha256']:
        raise ValueError('Bundle SHA-256 digest mismatch')
    if manifest['publisher_pubkey'] != expected_publisher_pk:
        raise ValueError('Bundle publisher key mismatch')
    msg = (
        b'commonwealth-happ-v1:'
        + manifest['bundle_name'].encode('utf-8')
        + b':'
        + digest
        + struct.pack('<Q', len(raw))
    )
    if not ed25519_verify(expected_publisher_pk, msg, manifest['publisher_signature']):
        raise ValueError('Bundle Ed25519 signature verification failed')
    return digest


def sign_identity_binding_entry(dna_bytes, member_seed, member_pk, device_agent_bytes, sequence, supersedes, label):
    msg = bytearray(b'commonwealth-identity-v1:')
    msg.extend(dna_bytes)
    msg.extend(member_pk)
    msg.extend(device_agent_bytes)
    msg.extend(struct.pack('<Q', sequence))
    if supersedes is None:
        msg.append(0)
    else:
        msg.append(1)
        msg.extend(supersedes)
    msg.extend(label.encode('utf-8'))
    sig = ed25519_sign(member_seed, member_pk, bytes(msg))
    return {
        'member_pubkey': list(member_pk),
        'device_agent': device_agent_bytes,
        'sequence': sequence,
        'label': label,
        'supersedes': supersedes,
        'member_signature': list(sig),
    }


def sign_identity_challenge_entry(dna_bytes, member_seed, member_pk, device_agent_bytes, run_id, challenge_text):
    msg = (
        b'commonwealth-challenge-v1:'
        + dna_bytes
        + member_pk
        + device_agent_bytes
        + run_id.encode('utf-8')
        + b':'
        + challenge_text.encode('utf-8')
    )
    sig = ed25519_sign(member_seed, member_pk, msg)
    return {
        'member_pubkey': list(member_pk),
        'device_agent': device_agent_bytes,
        'run_id': run_id,
        'challenge': challenge_text,
        'member_signature': list(sig),
    }, msg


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

    call_op(node_b, dna, 'revoke_cap_grant', alpha_hash)
    all_grants = list_capability_grants(node_b['admin_port'], NAME, include_revoked=True)
    revoked_tags = {
        g['cap_grant']['tag']: g.get('revoked_at')
        for _, cell_grants in all_grants
        for g in cell_grants
    }
    if revoked_tags.get('alpha-publish') is None or revoked_tags.get('control-read') is not None:
        raise RuntimeError(f'Unexpected revocation state: {revoked_tags}')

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


def exercise_encrypted_correspondence(client, nodes, dna, dna_bytes, run_id):
    bob_x_sk, bob_x_pk = x25519_keypair()
    intermediary_x_sk, intermediary_x_pk = x25519_keypair()

    bob_key_hash = call_op(
        nodes['node-c'], dna, 'publish_recipient_key',
        {'label': f'bob-x25519-{run_id}', 'x25519_pubkey': list(bob_x_pk)},
    )
    bob_key_view = wait_for_zome_match(
        nodes['node-a'], dna, 'list_recipient_keys',
        lambda items: next((v for v in items if v['action_hash'] == bob_key_hash), None),
        'Bob recipient X25519 key on node-a',
    )
    fetched_bob_pk = bytes(bob_key_view['item']['x25519_pubkey'])
    if fetched_bob_pk != bob_x_pk:
        raise RuntimeError('Fetched Bob X25519 public key mismatch')

    secret_plaintext = f'Commonwealth private correspondence {run_id} {os.urandom(8).hex()}'.encode('utf-8')
    aad = dna_bytes + nodes['node-c']['agent_bytes']
    eph_pk, nonce, ciphertext, tag = seal_encrypted_payload(fetched_bob_pk, secret_plaintext, aad=aad)
    enc_hash = call_op(
        nodes['node-a'], dna, 'publish_encrypted_message',
        {
            'run_id': run_id,
            'recipient_agent': nodes['node-c']['agent_bytes'],
            'recipient_x25519_pk': list(fetched_bob_pk),
            'ephemeral_x25519_pk': list(eph_pk),
            'nonce': list(nonce),
            'ciphertext': list(ciphertext),
            'tag': list(tag),
        },
    )

    # Confirm intermediary node-b integrates the encrypted DHT operation and inspect dump-full-state.
    wait_for_zome_match(
        nodes['node-b'], dna, 'list_encrypted_messages',
        lambda items: next((v for v in items if v['action_hash'] == enc_hash), None),
        'encrypted message replication on intermediary node-b',
    )
    run_id_seq = json.dumps(list(run_id.encode('utf-8')))[1:-1]
    plaintext_str = secret_plaintext.decode('utf-8')
    matching_entry_ops = []
    node_b_state = None
    deadline = time.monotonic() + 30
    while time.monotonic() < deadline:
        node_b_state = admin(client, nodes['node-b']['admin_port'], 'dump-full-state', dna, nodes['node-b']['agent'])
        integrated_ops = node_b_state['integration_dump']['integrated']
        matching_entry_ops = []
        for op in integrated_ops:
            chain_op = op.get('ChainOp', {})
            for op_kind, op_body in chain_op.items():
                if op_kind not in ('CreateEntry', 'CreateRecord'):
                    continue
                if run_id_seq in json.dumps(op_body):
                    matching_entry_ops.append(op_kind)
        if matching_entry_ops:
            break
        time.sleep(2)
    if not matching_entry_ops:
        raise RuntimeError('Intermediary node-b dump-full-state did not integrate encrypted entry op')
    state_json = json.dumps(node_b_state)
    plaintext_seq = json.dumps(list(secret_plaintext))[1:-1]
    plaintext_b64 = base64.b64encode(secret_plaintext).decode('ascii')
    if plaintext_str in state_json or plaintext_seq in state_json or plaintext_b64 in state_json:
        raise RuntimeError('Plaintext leaked into intermediary node-b dump-full-state')

    enc_b64 = base64.b64encode(ciphertext).decode('ascii')
    enc_hash_str = encode_holohash(enc_hash)
    stored_ops_count = len(node_b_state['integration_dump']['integrated'])

    # Confirm intermediary node-b cannot decrypt the payload.
    intermediary_decrypt_failed = False
    try:
        open_encrypted_payload(
            intermediary_x_sk, intermediary_x_pk, eph_pk, nonce, ciphertext, tag, aad=aad,
        )
    except ValueError:
        intermediary_decrypt_failed = True
    if not intermediary_decrypt_failed:
        raise RuntimeError('Intermediary unexpectedly decrypted correspondence')

    # Confirm recipient Bob (node-c) retrieves and decrypts the exact plaintext.
    bob_view = wait_for_zome_match(
        nodes['node-c'], dna, 'list_encrypted_messages',
        lambda items: next((v for v in items if v['action_hash'] == enc_hash), None),
        'encrypted message on recipient node-c',
    )
    msg = bob_view['item']
    decrypted = open_encrypted_payload(
        bob_x_sk,
        bob_x_pk,
        bytes(msg['ephemeral_x25519_pk']),
        bytes(msg['nonce']),
        bytes(msg['ciphertext']),
        bytes(msg['tag']),
        aad=aad,
    )
    if decrypted != secret_plaintext:
        raise RuntimeError('Bob decrypted payload did not match Alice plaintext')

    return {
        'mechanism': 'X25519 + HKDF-SHA256 + ChaCha20-Poly1305',
        'recipient_key_action_hash': encode_holohash(bob_key_hash),
        'encrypted_message_action_hash': enc_hash_str,
        'ciphertext_bytes': len(ciphertext),
        'intermediary_node': 'node-b',
        'intermediary_integrated_ops_observed': stored_ops_count,
        'intermediary_matching_encrypted_ops': matching_entry_ops,
        'intermediary_plaintext_absent_in_dump_full_state': True,
        'intermediary_ciphertext_b64_prefix': enc_b64[:16],
        'intermediary_decrypt_rejected': intermediary_decrypt_failed,
        'recipient_node': 'node-c',
        'recipient_decrypted_exact_match': True,
    }


def exercise_membership_revocation(nodes, fresh_node, dna, dna_bytes, issuer_seed, issuer_pk, run_id):
    revoked_node = nodes['node-c']
    issued_at = int(time.time())
    reason = f'charter-revocation-{run_id}'
    revoke_msg = (
        b'commonwealth-revoke-v1:'
        + dna_bytes
        + revoked_node['agent_bytes']
        + struct.pack('<Q', issued_at)
        + reason.encode('utf-8')
    )
    issuer_sig = ed25519_sign(issuer_seed, issuer_pk, revoke_msg)
    rev_hash = call_op(
        nodes['node-b'], dna, 'publish_revocation',
        {
            'revoked_agent': revoked_node['agent_bytes'],
            'reason': reason,
            'issued_at_secs': issued_at,
            'issuer_signature': list(issuer_sig),
        },
    )

    started = time.monotonic()
    for watcher_name, watcher in (('node-b', nodes['node-b']), ('node-c', revoked_node), ('fresh-node', fresh_node)):
        wait_for_zome_match(
            watcher, dna, 'list_revocations',
            lambda items: next((v for v in items if v['action_hash'] == rev_hash), None),
            f'MembershipRevocation replication on {watcher_name}',
        )
    propagation_s = round(time.monotonic() - started, 2)

    if call_op(revoked_node, dna, 'check_membership', None) is not False:
        raise RuntimeError('Revoked node-c check_membership did not return False')
    if call_op(fresh_node, dna, 'is_agent_revoked', revoked_node['agent_bytes']) is not True:
        raise RuntimeError('fresh-node did not report node-c as revoked')
    if call_op(nodes['node-b'], dna, 'check_membership', None) is not True:
        raise RuntimeError('Active survivor node-b unexpectedly reported revoked')

    revoked_write_error = None
    try:
        call_op(
            revoked_node, dna, 'create_greeting',
            {'run_id': run_id, 'label': 'post-revocation', 'message': 'Must be denied'},
        )
        raise RuntimeError('Revoked node-c create_greeting unexpectedly succeeded')
    except WireError as exc:
        err_text = repr(exc.payload)
        if 'membership_revoked' not in err_text:
            raise RuntimeError(f'Unexpected error on revoked write: {err_text}') from exc
        revoked_write_error = 'membership_revoked'

    # Positive control: active survivor fresh-node can still write.
    control_hash = call_op(
        fresh_node, dna, 'create_greeting',
        {'run_id': run_id, 'label': 'active-member-control', 'message': 'Active member post-revocation write'},
    )
    wait_for_greeting(
        nodes['node-b'], dna, control_hash, fresh_node['agent_bytes'],
        {'run_id': run_id, 'label': 'active-member-control', 'message': 'Active member post-revocation write'},
    )

    # Reauthenticate revoked agent's Ed25519 identity separately after revocation.
    challenge_bytes = f'post-revocation-identity-reauth-{run_id}'.encode('utf-8')
    lair_sig = call_op(revoked_node, dna, 'sign_identity_challenge', list(challenge_bytes))
    zome_verified = call_op(
        fresh_node, dna, 'verify_agent_signature',
        {
            'agent': revoked_node['agent_bytes'],
            'signature': lair_sig,
            'data': list(challenge_bytes),
        },
    )
    revoked_ed25519_pk = revoked_node['agent_bytes'][3:35]
    python_verified = ed25519_verify(revoked_ed25519_pk, challenge_bytes, lair_sig)
    if not zome_verified or not python_verified:
        raise RuntimeError(
            f'Post-revocation identity signature verification failed: zome={zome_verified}, py={python_verified}'
        )

    return {
        'revocation_action_hash': encode_holohash(rev_hash),
        'revoked_agent_prefix': revoked_node['agent'][:12],
        'propagation_seconds': propagation_s,
        'revoked_node_check_membership': False,
        'fresh_node_reports_revoked': True,
        'revoked_write_rejection': revoked_write_error,
        'active_survivor_control_write_hash': encode_holohash(control_hash),
        'post_revocation_identity_verified_by_zome': zome_verified,
        'post_revocation_identity_verified_by_ed25519': python_verified,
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
    issuer_seed, issuer_pk = ed25519_keypair()
    publisher_seed, publisher_pk = ed25519_keypair()
    alice_member_seed, alice_member_pk = ed25519_keypair()

    with tempfile.TemporaryDirectory(prefix='dc-hc-', dir='/tmp') as directory, ExitStack() as stack:
        root = Path(directory)
        client = root / 'fresh-admin-client'
        client.mkdir()
        bundle, dna, dna_bytes = prepare_bundle(root, wasms, issuer_pk)
        bundle_manifest = sign_bundle(bundle, publisher_seed, publisher_pk)

        bootstrap_port, _ = launch(
            stack, root, 'bootstrap', r'#kitsune2_bootstrap_srv#listening#127\.0\.0\.1:(\d+)#',
            'kitsune2-bootstrap-srv-iroh-relay', '--listen', '127.0.0.1:0',
            '--quic-bind-addr', '127.0.0.1:0',
        )
        bootstrap = f'http://127.0.0.1:{bootstrap_port}'
        nodes = {}
        phases = {}

        # Phase 1: Charter-admitted 3-node network + rogue admission rejection (Test 07).
        started = time.monotonic()
        for name in ('node-a', 'node-b', 'node-c'):
            nodes[name] = connect_node(
                client, root, stack, name, bootstrap, bundle, dna, dna_bytes,
                issuer_seed, issuer_pk, {info['agent'] for info in nodes.values()},
            )
        rogue_summary = test_rogue_admission(client, root, stack, bootstrap, bundle, dna_bytes)
        counts = check_convergence(client, nodes, dna)
        phases['initial_network'] = {'seconds': round(time.monotonic() - started, 1), 'nodes': counts}

        # Phase 2: Founder greeting (Test 11), Alice portable Device 1 binding (Test 05),
        # encrypted correspondence (Test 06) and surviving operator B bundle distribution prep (Test 10).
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

        # Test 05 Device 1 binding on node-a.
        device1_binding = sign_identity_binding_entry(
            dna_bytes, alice_member_seed, alice_member_pk, nodes['node-a']['agent_bytes'],
            1, None, f'alice-device-1-{run_id}',
        )
        device1_binding_hash = call_op(nodes['node-a'], dna, 'publish_identity_binding', device1_binding)
        for survivor in ('node-b', 'node-c'):
            wait_for_zome_match(
                nodes[survivor], dna, 'list_identity_bindings',
                lambda items: next((v for v in items if v['action_hash'] == device1_binding_hash), None),
                f'Alice Device 1 IdentityBinding on {survivor}',
            )

        # Test 06 Encrypted correspondence across intermediary node-b.
        e2ee_summary = exercise_encrypted_correspondence(client, nodes, dna, dna_bytes, run_id)

        # Test 10 Operator B stores replicated bundle artifact and publishes signed BundleManifest on DHT.
        mirror_dir = root / 'operator-b-mirror'
        mirror_dir.mkdir()
        shutil.copy2(bundle, mirror_dir / bundle.name)
        manifest_entry_hash = call_op(
            nodes['node-b'], dna, 'publish_bundle_manifest',
            {
                'bundle_name': bundle_manifest['bundle_name'],
                'bundle_sha256': list(bundle_manifest['bundle_sha256']),
                'byte_len': bundle_manifest['byte_len'],
                'publisher_pubkey': list(bundle_manifest['publisher_pubkey']),
                'publisher_signature': list(bundle_manifest['publisher_signature']),
            },
        )
        wait_for_zome_match(
            nodes['node-c'], dna, 'list_bundle_manifests',
            lambda items: next((v for v in items if v['action_hash'] == manifest_entry_hash), None),
            'BundleManifest on node-c',
        )

        # Phase 3: Native scoped capability grants and revocation (Test 09) on node-b.
        cap_result = exercise_scoped_capabilities(
            client, nodes['node-b'], dna, run_id,
            founder_action_hash, founder_greeting, nodes['node-a']['agent_bytes'],
        )

        # Phase 4: Founder removal, sandbox deletion (Test 04) and disabling original bundle path (Test 10).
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

        # Disable original bundle distribution directory before fresh-node installation.
        shutil.rmtree(root / 'app')
        shutil.rmtree(root / 'dna')
        if bundle.exists():
            raise RuntimeError('Original distribution bundle still exists after disabling path')

        # Test 10: Clean installer obtains signed bundle from operator B, rejects 1-byte tampered copy,
        # and verifies authentic copy before fresh-node installation.
        installer_dir = root / 'clean-installer'
        installer_dir.mkdir()
        fetched_bundle = installer_dir / bundle.name
        shutil.copy2(mirror_dir / bundle.name, fetched_bundle)
        dht_manifest_view = wait_for_zome_match(
            nodes['node-b'], dna, 'list_bundle_manifests',
            lambda items: next((v for v in items if v['action_hash'] == manifest_entry_hash), None),
            'BundleManifest on surviving node-b',
        )
        dht_manifest = {
            'bundle_name': dht_manifest_view['item']['bundle_name'],
            'bundle_sha256': bytes(dht_manifest_view['item']['bundle_sha256']),
            'byte_len': dht_manifest_view['item']['byte_len'],
            'publisher_pubkey': bytes(dht_manifest_view['item']['publisher_pubkey']),
            'publisher_signature': bytes(dht_manifest_view['item']['publisher_signature']),
        }

        tampered_bundle = installer_dir / f'tampered-{bundle.name}'
        raw_bytes = bytearray(fetched_bundle.read_bytes())
        raw_bytes[len(raw_bytes) // 2] ^= 0x01
        tampered_bundle.write_bytes(bytes(raw_bytes))
        tampered_rejected = False
        try:
            verify_bundle_bytes(tampered_bundle, publisher_pk, dht_manifest)
        except ValueError:
            tampered_rejected = True
        if not tampered_rejected:
            raise RuntimeError('Tampered 1-byte modified bundle unexpectedly passed verification')

        verified_digest = verify_bundle_bytes(fetched_bundle, publisher_pk, dht_manifest)

        # Phase 5: Fresh client D joins empty using verified operator-B bundle & charter proof.
        started = time.monotonic()
        fresh_node = connect_node(
            client, root, stack, 'fresh-node', bootstrap, fetched_bundle, dna, dna_bytes,
            issuer_seed, issuer_pk, all_four_expected,
        )
        active_nodes['fresh-node'] = fresh_node
        all_four_expected.add(fresh_node['agent'])
        counts = check_convergence(client, active_nodes, dna, required_authors=all_four_expected)
        phases['after_founder_removal_and_fresh_join'] = {
            'seconds': round(time.monotonic() - started, 1),
            'nodes': counts,
        }

        # Fresh client retrieves founder greeting by hash and anchor (Test 11).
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

        # Test 05: Portable Alice member identity recovery onto replacement device (fresh-node).
        if fresh_node['agent_bytes'] == founder_agent_bytes:
            raise RuntimeError('Replacement device unexpectedly shared Device 1 Lair agent key')
        device2_binding = sign_identity_binding_entry(
            dna_bytes, alice_member_seed, alice_member_pk, fresh_node['agent_bytes'],
            2, device1_binding_hash, f'alice-device-2-{run_id}',
        )
        device2_binding_hash = call_op(fresh_node, dna, 'publish_identity_binding', device2_binding)
        challenge_text = f'alice-recovery-challenge-{run_id}'
        challenge_entry, challenge_msg = sign_identity_challenge_entry(
            dna_bytes, alice_member_seed, alice_member_pk, fresh_node['agent_bytes'],
            run_id, challenge_text,
        )
        challenge_hash = call_op(fresh_node, dna, 'publish_identity_challenge', challenge_entry)

        for verifier_name in ('node-b', 'node-c'):
            bindings = wait_for_zome_match(
                active_nodes[verifier_name], dna, 'list_identity_bindings',
                lambda items: items if {v['action_hash'] for v in items}.issuperset({device1_binding_hash, device2_binding_hash}) else None,
                f'Alice IdentityBinding chain on {verifier_name}',
            )
            alice_bindings = [v for v in bindings if bytes(v['item']['member_pubkey']) == alice_member_pk]
            if len(alice_bindings) != 2:
                raise RuntimeError(f'Unexpected Alice binding count on {verifier_name}: {len(alice_bindings)}')
            chal_view = wait_for_zome_match(
                active_nodes[verifier_name], dna, 'list_identity_challenges',
                lambda items: next((v for v in items if v['action_hash'] == challenge_hash), None),
                f'Alice IdentityChallenge on {verifier_name}',
            )
            if not ed25519_verify(alice_member_pk, challenge_msg, bytes(chal_view['item']['member_signature'])):
                raise RuntimeError(f'Challenge verification failed on {verifier_name}')

        # Phase 6: Membership revocation and post-revocation identity verification (Test 07).
        revocation_summary = exercise_membership_revocation(
            nodes, fresh_node, dna, dna_bytes, issuer_seed, issuer_pk, run_id,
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
            'membership_authorization': {
                'charter_issuer_pubkey_prefix': issuer_pk.hex()[:16],
                'admitted_nodes': ['node-a', 'node-b', 'node-c', 'fresh-node'],
                'rogue_admission': rogue_summary,
                'revocation': revocation_summary,
            },
            'portable_identity': {
                'portable_member_pubkey_prefix': alice_member_pk.hex()[:16],
                'device_1_node': 'node-a',
                'device_1_lair_agent_prefix': founder_agent[:12],
                'device_1_binding_hash': encode_holohash(device1_binding_hash),
                'device_1_deleted_before_recovery': True,
                'device_2_node': 'fresh-node',
                'device_2_lair_agent_prefix': fresh_node['agent'][:12],
                'device_2_binding_hash': encode_holohash(device2_binding_hash),
                'device_2_challenge_hash': encode_holohash(challenge_hash),
                'lair_agent_keys_distinct': founder_agent != fresh_node['agent'],
                'survivors_verified_portable_identity': ['node-b', 'node-c'],
            },
            'encrypted_correspondence': e2ee_summary,
            'independent_distribution': {
                'publisher_pubkey_prefix': publisher_pk.hex()[:16],
                'bundle_manifest_action_hash': encode_holohash(manifest_entry_hash),
                'bundle_sha256': verified_digest.hex(),
                'bundle_byte_len': dht_manifest['byte_len'],
                'original_bundle_path_deleted': True,
                'tampered_one_byte_copy_rejected': tampered_rejected,
                'verified_bundle_installed_on_fresh_node': True,
            },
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
