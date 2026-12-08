"""Exercise Nostr continuity, key portability, gift wrapping and relay admission boundaries."""
import json
import os
import secrets
import shutil
import socket
import subprocess
import sys
import time
from contextlib import ExitStack
from pathlib import Path


def command(role, *args):
    """Build a nak CLI invocation isolated to one role directory."""
    config = Path.cwd() / role
    config.mkdir(exist_ok=True, mode=0o700)
    return ["./nak", "--config-path", str(config), *args]


def run(role, *args, value=None, key=None, check=True):
    """Execute a nak subcommand with optional stdin and secret key."""
    env = {"PATH": os.environ["PATH"]}
    if key:
        env["NOSTR_SECRET_KEY"] = key
    result = subprocess.run(
        command(role, *args),
        input=value or "",
        env=env,
        capture_output=True,
        text=True,
        timeout=30,
    )
    if check and result.returncode:
        raise RuntimeError(f"nak operation failed for {role}: {result.stderr}")
    return result


def write_secret(role, secret):
    """Persist a secret key inside one role profile directory."""
    profile = Path.cwd() / role
    profile.mkdir(exist_ok=True, mode=0o700)
    key_file = profile / "secret.key"
    key_file.write_text(secret + "\n", encoding="utf-8")
    os.chmod(key_file, 0o600)
    return key_file


def read_secret(role):
    """Read a secret key from one role profile directory."""
    return (Path.cwd() / role / "secret.key").read_text(encoding="utf-8").strip()


def launch_process(stack, role, cmd, port):
    """Start a background relay process and wait for its loopback TCP port."""
    proc = stack.enter_context(
        subprocess.Popen(
            cmd,
            env={"PATH": os.environ["PATH"]},
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
    )
    stack.callback(proc.terminate)
    for _ in range(100):
        if proc.poll() is not None:
            raise RuntimeError(f"{role} exited before accepting connections")
        try:
            with socket.create_connection(("127.0.0.1", port), timeout=0.2):
                return proc, f"ws://127.0.0.1:{port}"
        except OSError:
            time.sleep(0.05)
    raise TimeoutError(role)


def start_relay(stack, role, port):
    """Start an isolated in-memory nak relay on loopback."""
    return launch_process(
        stack,
        role,
        command(role, "serve", "--hostname", "127.0.0.1", "--port", str(port), "--negentropy"),
        port,
    )


def start_auth_relay(stack, role, port, root_pubkey):
    """Start a SQLite-backed NIP-42 authorizing relay on loopback."""
    role_dir = Path.cwd() / role
    role_dir.mkdir(exist_ok=True, mode=0o700)
    relay_script = Path(__file__).resolve().parent / "auth_relay.py"
    return launch_process(
        stack,
        role,
        [
            sys.executable,
            str(relay_script),
            "--port",
            str(port),
            "--db",
            str(role_dir / "relay.db"),
            "--root",
            root_pubkey,
            "--nak",
            "./nak",
        ],
        port,
    )


def verify_isolation_controls():
    """Verify Test 02 DNS and external route isolation before relay startup."""
    interfaces = [name for _, name in socket.if_nameindex()]
    assert interfaces == ["lo"], f"unexpected interfaces: {interfaces}"

    v4_routes = subprocess.run(["ip", "-4", "route", "show"], capture_output=True, text=True, check=True).stdout.strip()
    v6_routes = subprocess.run(["ip", "-6", "route", "show"], capture_output=True, text=True, check=True).stdout.strip()
    assert not v4_routes and not v6_routes, f"unexpected routes: v4={v4_routes!r} v6={v6_routes!r}"

    v4_get = subprocess.run(["ip", "-4", "route", "get", "1.1.1.1"], capture_output=True, text=True)
    v6_get = subprocess.run(["ip", "-6", "route", "get", "2606:4700:4700::1111"], capture_output=True, text=True)
    assert v4_get.returncode != 0 and v6_get.returncode != 0

    nsswitch = Path("/etc/nsswitch.conf").read_text(encoding="utf-8").strip()
    resolv_bytes = Path("/etc/resolv.conf").stat().st_size
    assert nsswitch == "hosts: files", f"unexpected nsswitch.conf: {nsswitch!r}"
    assert resolv_bytes == 0, f"expected empty resolv.conf, got {resolv_bytes} bytes"

    dns_probe = subprocess.run(["getent", "ahosts", "example.com"], capture_output=True, text=True)
    assert dns_probe.returncode != 0, "getent unexpectedly resolved example.com"

    gai_failed = False
    try:
        socket.getaddrinfo("example.com", None)
    except socket.gaierror:
        gai_failed = True
    assert gai_failed, "socket.getaddrinfo unexpectedly resolved example.com"

    return {
        "test_ids": ["02"],
        "rating": "Partial",
        "interfaces": interfaces,
        "ipv4_routes": [],
        "ipv6_routes": [],
        "ipv4_route_get_failed": True,
        "ipv6_route_get_failed": True,
        "nsswitch_conf": nsswitch,
        "resolv_conf_bytes": resolv_bytes,
        "getent_example_com_returncode": dns_probe.returncode,
        "python_getaddrinfo_failed": gai_failed,
    }


def port_unavailable(port):
    """Confirm no listener remains on a terminated relay port."""
    try:
        with socket.create_connection(("127.0.0.1", port), timeout=0.2):
            return False
    except OSError:
        return True


def experiment(stack):
    """Execute the Nostr verification trials and return a sanitized JSON summary."""
    isolation = verify_isolation_controls()

    founder, a = start_relay(stack, "founder", 10547)
    _, b = start_relay(stack, "survivor-b", 10548)
    _, c = start_relay(stack, "survivor-c", 10549)

    alice, bob, operator = (
        run(role, "key", "generate").stdout.strip()
        for role in ("alice", "bob", "operator")
    )
    write_secret("alice", alice)
    (Path.cwd() / "alice" / "initial-state.txt").write_text("device-local-session\n", encoding="utf-8")
    alice_pub = run("alice", "key", "public", value=alice).stdout.strip()
    bob_pub = run("bob", "key", "public", value=bob).stdout.strip()

    # Tests 04 & 11: Publication, replication, founder shutdown and recovery at survivor C.
    marker = secrets.token_hex(16)
    greeting = json.loads(run("alice", "event", "--github", "-c", marker, a, key=read_secret("alice")).stdout)
    assert greeting["pubkey"] == alice_pub
    run("replicator", "sync", "-i", greeting["id"], a, b)
    before = run("control", "req", "-i", greeting["id"], b, value="{}").stdout
    assert json.loads(before) == greeting

    founder.terminate()
    founder.wait(timeout=5)
    shutil.rmtree(Path.cwd() / "founder")
    assert not (Path.cwd() / "founder").exists()
    assert port_unavailable(10547)

    run("replicator", "sync", "-i", greeting["id"], b, c)
    fetched = run("new-reader", "req", "-i", greeting["id"], c, value="{}").stdout
    run("new-reader", "verify", value=fetched)
    assert json.loads(fetched) == greeting and greeting["content"] == marker

    # Test 05: Export only Alice's secret key to a clean replacement profile after founder removal.
    exported_secret = read_secret("alice")
    write_secret("alice-replacement", exported_secret)
    replacement_files = sorted(p.name for p in (Path.cwd() / "alice-replacement").iterdir())
    assert replacement_files == ["secret.key"]
    assert not (Path.cwd() / "alice-replacement" / "initial-state.txt").exists()

    challenge = secrets.token_hex(16)
    portable_event = json.loads(
        run(
            "alice-replacement",
            "event",
            "--github",
            "-c",
            challenge,
            c,
            key=read_secret("alice-replacement"),
        ).stdout
    )
    fetched_portable = run("portable-reader", "req", "-i", portable_event["id"], c, value="{}").stdout
    run("portable-reader", "verify", value=fetched_portable)
    verified_portable = json.loads(fetched_portable)
    assert verified_portable == portable_event
    assert verified_portable["content"] == challenge
    assert verified_portable["pubkey"] == alice_pub == greeting["pubkey"]

    # Test 06: NIP-59 gift-wrapped private payload via survivor B.
    payload = secrets.token_hex(24)
    rumor = run("alice", "event", "--github", "-k", "14", "-p", bob_pub, "-c", payload, key=alice)
    wrap = run(
        "alice",
        "gift",
        "wrap",
        "--use-our-identity-key",
        "--use-their-identity-key",
        "-p",
        bob_pub,
        value=rumor.stdout,
        key=alice,
    )
    wrap_event = json.loads(wrap.stdout)
    run("alice", "event", b, value=wrap.stdout, key=alice)
    visible = run("relay-observer", "req", "-p", bob_pub, "-k", "1059", b, value="{}").stdout
    envelope = json.loads(visible)
    assert envelope == wrap_event and payload not in visible
    assert ["p", bob_pub] in envelope["tags"]
    wrong = run("operator", "gift", "unwrap", value=visible, key=operator, check=False)
    assert wrong.returncode and "failed to decrypt seal" in wrong.stderr and not wrong.stdout.strip()
    recovered = json.loads(run("bob", "gift", "unwrap", value=visible, key=bob).stdout)
    assert recovered["content"] == payload and recovered["pubkey"] == alice_pub

    # Tests 07 / 09 boundary observation: NIP-09 deletion on B vs uncustomized admission on C.
    target_marker = secrets.token_hex(16)
    target_event = json.loads(run("alice", "event", "--github", "-c", target_marker, b, key=alice).stdout)
    before_del = run("revocation-reader-before", "req", "-i", target_event["id"], b, value="{}").stdout.strip()
    assert json.loads(before_del) == target_event

    deletion_event = json.loads(
        run(
            "alice",
            "event",
            "--github",
            "-k",
            "5",
            "-e",
            target_event["id"],
            "-c",
            "revocation-boundary-check",
            b,
            key=alice,
        ).stdout
    )
    after_del_target = run("revocation-reader-after", "req", "-i", target_event["id"], b, value="{}").stdout.strip()
    after_del_kind5 = run("revocation-reader-after", "req", "-i", deletion_event["id"], b, value="{}").stdout.strip()
    assert not after_del_target
    assert json.loads(after_del_kind5) == deletion_event

    post_del_marker = secrets.token_hex(16)
    post_del_event = json.loads(
        run("alice-replacement", "event", "--github", "-c", post_del_marker, c, key=read_secret("alice-replacement")).stdout
    )
    fetched_post_del = run("boundary-reader", "req", "-i", post_del_event["id"], c, value="{}").stdout
    run("boundary-reader", "verify", value=fetched_post_del)
    assert json.loads(fetched_post_del) == post_del_event
    assert post_del_event["pubkey"] == alice_pub and post_del_event["content"] == post_del_marker

    auth_summary = exercise_authorizing_relays(stack)

    return {
        "tool": "nak",
        "version": "v0.22.3",
        "isolation_control": isolation,
        "relays": {
            "founder_a": a,
            "survivor_b": b,
            "survivor_c": c,
        },
        "continuity_and_founder_failure": {
            "test_ids": ["04", "11"],
            "rating": "Partial",
            "alice_pubkey": alice_pub,
            "greeting_event_id": greeting["id"],
            "replicated_to_b_before_stop": True,
            "founder_terminated_and_removed": True,
            "founder_port_unavailable": True,
            "synced_b_to_c_after_stop": True,
            "verified_by_clean_reader_at_c": True,
        },
        "portable_identity": {
            "test_ids": ["05"],
            "rating": "Partial",
            "source_profile": "alice",
            "replacement_profile": "alice-replacement",
            "only_secret_key_exported": True,
            "source_state_excluded": True,
            "founder_removed_before_sign": True,
            "challenge_event_id": portable_event["id"],
            "replacement_pubkey": verified_portable["pubkey"],
            "pubkey_matches_original": verified_portable["pubkey"] == alice_pub,
            "verified_by_clean_reader_at_c": True,
        },
        "encrypted_correspondence": {
            "test_ids": ["06"],
            "rating": "Partial",
            "recipient_pubkey": bob_pub,
            "wrap_event_id": wrap_event["id"],
            "wrap_kind": wrap_event["kind"],
            "intermediary_relay": "survivor-b",
            "payload_absent_from_relay_view": True,
            "recipient_tag_visible_to_relay": True,
            "operator_decrypt_failed": True,
            "bob_recovered_payload": True,
            "recovered_sender_matches_alice_pubkey": recovered["pubkey"] == alice_pub,
        },
        "revocation_and_relay_boundary": {
            "test_ids": ["07", "09"],
            "rating": "Untested (boundary observation)",
            "target_event_id": target_event["id"],
            "deletion_request_id": deletion_event["id"],
            "deletion_request_kind": deletion_event["kind"],
            "target_present_before_kind5": True,
            "target_removed_by_nak_serve_after_kind5": not bool(after_del_target),
            "deletion_request_stored_on_b": bool(after_del_kind5),
            "post_deletion_event_id_on_c": post_del_event["id"],
            "alice_published_new_event_to_uncustomized_c": True,
            "verified_by_clean_reader_at_c": True,
            "boundary_note": (
                "NIP-09 deletion hid the referenced event on survivor B, while Alice's key retained "
                "write admission on uncustomized survivor C; membership revocation and scoped write "
                "permissions require custom NIP-42 authentication and relay admission policy."
            ),
        },
        "persistent_authorizing_relays": auth_summary,
    }


def new_identity(role):
    """Generate a keypair in an isolated role profile and return (secret, pubkey)."""
    sec = run(role, "key", "generate").stdout.strip()
    pub = run(role, "key", "public", value=sec).stdout.strip()
    return sec, pub


def assert_publish_rejected(role, relay_url, key, content, *tag_args):
    """Assert that publishing an unauthorized event via NIP-42 fails with a policy rejection."""
    res = run(
        role,
        "event",
        "--github",
        "--auth",
        "-c",
        content,
        *tag_args,
        relay_url,
        key=key,
        check=False,
    )
    assert "restricted:" in res.stderr, (
        f"expected policy rejection for {role} at {relay_url}: rc={res.returncode} stdout={res.stdout!r} stderr={res.stderr!r}"
    )
    return res


def exercise_authorizing_relays(stack):
    """Verify SQLite cold-restart persistence and NIP-42 charter authorization across relays."""
    relay_lines = (Path(__file__).resolve().parent / "auth_relay.py").read_text(encoding="utf-8").splitlines()
    non_empty_lines = sum(1 for line in relay_lines if line.strip())

    founder_sec, founder_pub = new_identity("founder-a-steward")
    steward_b_sec, steward_b_pub = new_identity("steward-b")
    alice_sec, alice_pub = new_identity("auth-alice")
    bob_sec, bob_pub = new_identity("auth-bob")
    charlie_sec, charlie_pub = new_identity("charlie-clean")

    founder_proc, founder_url = start_relay(stack, "founder-a", 10550)
    auth_b_proc, auth_b_url = start_auth_relay(stack, "survivor-auth-b", 10551, founder_pub)
    _, auth_c_url = start_auth_relay(stack, "survivor-auth-c", 10552, founder_pub)

    def sign_and_replicate(role, signer_key, kind, targets, *tag_args):
        ev_raw = run(
            role,
            "event",
            "--github",
            "-k",
            str(kind),
            "-c",
            "",
            *tag_args,
            key=signer_key,
        ).stdout
        for target in targets:
            auth_flag = ["--auth"] if target != founder_url else []
            run(f"{role}-repl", "event", *auth_flag, target, value=ev_raw, key=signer_key)
        return json.loads(ev_raw)

    # 1. Delegate steward B and invite Alice (resource:alpha, resource:control) + Bob (resource:control).
    steward_grant = sign_and_replicate(
        "founder-a-steward", founder_sec, 4201,
        (founder_url, auth_b_url, auth_c_url),
        "-p", steward_b_pub,
    )
    alice_invite = sign_and_replicate(
        "founder-a-steward", founder_sec, 4202,
        (founder_url, auth_b_url, auth_c_url),
        "-p", alice_pub, "-t", "t=resource:alpha", "-t", "t=resource:control",
    )
    bob_invite = sign_and_replicate(
        "founder-a-steward", founder_sec, 4202,
        (founder_url, auth_b_url, auth_c_url),
        "-p", bob_pub, "-t", "t=resource:control",
    )

    # 2. Scoped admission: resource:alpha accepted, resource:beta rejected.
    alpha_marker = secrets.token_hex(16)
    alpha_ev = json.loads(
        run(
            "auth-alice", "event", "--github", "--auth",
            "-c", alpha_marker, "-t", "t=resource:alpha", auth_b_url, key=alice_sec,
        ).stdout
    )
    assert_publish_rejected("auth-alice", auth_b_url, alice_sec, secrets.token_hex(8), "-t", "t=resource:beta")

    # 3. Cold restart of survivor-auth-b from SQLite disk store (Test 11).
    auth_b_proc.terminate()
    auth_b_proc.wait(timeout=5)
    assert port_unavailable(10551)
    assert (Path.cwd() / "survivor-auth-b" / "relay.db").is_file()
    auth_b_proc, auth_b_url = start_auth_relay(stack, "survivor-auth-b", 10551, founder_pub)

    cold_fetched = run(
        "cold-restart-reader", "req", "--auth", "-i", alpha_ev["id"], auth_b_url, value="{}", key=bob_sec
    ).stdout
    run("cold-restart-reader", "verify", value=cold_fetched)
    assert json.loads(cold_fetched) == alpha_ev and alpha_ev["content"] == alpha_marker

    # 4. Replicate scope revocation for resource:alpha while preserving resource:control (Test 09).
    scope_revoke = sign_and_replicate(
        "founder-a-steward", founder_sec, 4203,
        (founder_url, auth_b_url, auth_c_url),
        "-p", alice_pub, "-t", "t=resource:alpha",
    )
    assert_publish_rejected("auth-alice", auth_b_url, alice_sec, secrets.token_hex(8), "-t", "t=resource:alpha")
    assert_publish_rejected("auth-alice", auth_c_url, alice_sec, secrets.token_hex(8), "-t", "t=resource:alpha")

    control_marker = secrets.token_hex(16)
    control_ev = json.loads(
        run(
            "auth-alice", "event", "--github", "--auth",
            "-c", control_marker, "-t", "t=resource:control", auth_c_url, key=alice_sec,
        ).stdout
    )

    # 5. Terminate and remove founder-a (Test 04), revoke Alice's membership (Test 07), admit Charlie (Test 03).
    founder_proc.terminate()
    founder_proc.wait(timeout=5)
    shutil.rmtree(Path.cwd() / "founder-a")
    assert not (Path.cwd() / "founder-a").exists()
    assert port_unavailable(10550)

    membership_revoke = sign_and_replicate(
        "steward-b", steward_b_sec, 4204,
        (auth_b_url, auth_c_url),
        "-p", alice_pub,
    )
    assert_publish_rejected("auth-alice", auth_c_url, alice_sec, secrets.token_hex(8), "-t", "t=resource:control")

    identity_proof = run("auth-alice", "event", "--github", "-c", secrets.token_hex(16), key=alice_sec).stdout
    run("revoked-identity-verifier", "verify", value=identity_proof)
    assert json.loads(identity_proof)["pubkey"] == alice_pub

    charlie_invite = sign_and_replicate(
        "steward-b", steward_b_sec, 4202,
        (auth_b_url, auth_c_url),
        "-p", charlie_pub, "-t", "t=resource:alpha",
    )
    charlie_marker = secrets.token_hex(16)
    charlie_ev = json.loads(
        run(
            "charlie-clean", "event", "--github", "--auth",
            "-c", charlie_marker, "-t", "t=resource:alpha", auth_c_url, key=charlie_sec,
        ).stdout
    )
    charlie_fetched = run(
        "post-founder-reader", "req", "--auth", "-i", charlie_ev["id"], auth_c_url, value="{}", key=bob_sec
    ).stdout
    run("post-founder-reader", "verify", value=charlie_fetched)
    assert json.loads(charlie_fetched) == charlie_ev and charlie_ev["pubkey"] == charlie_pub

    return {
        "test_ids": ["03", "04", "07", "08", "09", "11"],
        "relays": {
            "founder_a": founder_url,
            "survivor_auth_b": auth_b_url,
            "survivor_auth_c": auth_c_url,
        },
        "custom_relay_policy": {
            "path": "lab/nostr/auth_relay.py",
            "total_lines": len(relay_lines),
            "non_empty_lines": non_empty_lines,
            "dependencies": ["python3-stdlib", "sqlite3", "nak-v0.22.3-verify"],
        },
        "governance_event_ids": {
            "steward_grant": steward_grant["id"],
            "alice_invite": alice_invite["id"],
            "bob_invite": bob_invite["id"],
            "scope_revoke": scope_revoke["id"],
            "membership_revoke": membership_revoke["id"],
            "charlie_invite": charlie_invite["id"],
        },
        "cold_restart_durability": {
            "event_id": alpha_ev["id"],
            "restarted_from_sqlite": True,
            "verified_after_restart": True,
        },
        "scoped_permissions": {
            "alpha_accepted": True,
            "beta_rejected": True,
            "revoked_alpha_rejected_on_b_and_c": True,
            "control_preserved_event_id": control_ev["id"],
        },
        "membership_revocation_and_post_founder_enrollment": {
            "founder_a_removed": True,
            "revoked_alice_rejected_at_c": True,
            "alice_standalone_identity_verified": True,
            "charlie_enrolled_post_founder": True,
            "charlie_event_id": charlie_ev["id"],
            "charlie_verified_at_c": True,
        },
    }


if __name__ == "__main__":
    with ExitStack() as resources:
        summary = experiment(resources)
    encoded = json.dumps(summary, indent=2)
    summary_file = os.environ.get("NOSTR_SUMMARY_FILE", "").strip()
    if summary_file:
        Path(summary_file).write_text(encoded + "\n", encoding="utf-8")
    print(encoded)
