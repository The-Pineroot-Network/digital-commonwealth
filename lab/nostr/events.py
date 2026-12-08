"""Exercise signed publication and gift wrapping using local, memory-only relays."""
import json
import os
import secrets
import socket
import subprocess
import time
from contextlib import ExitStack
from pathlib import Path


def command(role, *args):
    config = Path.cwd() / role
    config.mkdir(exist_ok=True, mode=0o700)
    return ["./nak", "--config-path", str(config), *args]


def run(role, *args, value=None, key=None, check=True):
    env = {"PATH": os.environ["PATH"]}
    if key:
        env["NOSTR_SECRET_KEY"] = key
    result = subprocess.run(command(role, *args), input=value or "", env=env,
                            capture_output=True, text=True, timeout=30)
    if check and result.returncode:
        raise RuntimeError(f"nak operation failed for {role}: {result.stderr}")
    return result


def start_relay(stack, role, port):
    proc = stack.enter_context(subprocess.Popen(
        command(role, "serve", "--hostname", "127.0.0.1", "--port", str(port), "--negentropy"),
        env={"PATH": os.environ["PATH"]}, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL))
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


def experiment(stack):
    assert [name for _, name in socket.if_nameindex()] == ["lo"]
    founder, a = start_relay(stack, "founder", 10547)
    _, b = start_relay(stack, "survivor-b", 10548)
    _, c = start_relay(stack, "survivor-c", 10549)
    alice, bob, operator = (run(role, "key", "generate").stdout.strip()
                            for role in ("alice", "bob", "operator"))
    bob_pub = run("bob", "key", "public", value=bob).stdout.strip()
    marker = secrets.token_hex(16)
    greeting = json.loads(run("alice", "event", "--github", "-c", marker, a, key=alice).stdout)
    run("replicator", "sync", "-i", greeting["id"], a, b)
    before = run("control", "req", "-i", greeting["id"], b, value="{}").stdout
    assert json.loads(before) == greeting
    founder.terminate()
    founder.wait(timeout=5)
    run("replicator", "sync", "-i", greeting["id"], b, c)
    fetched = run("new-reader", "req", "-i", greeting["id"], c, value="{}").stdout
    run("new-reader", "verify", value=fetched)
    assert json.loads(fetched) == greeting and greeting["content"] == marker
    print("Verified signed event from C after origin shutdown and B-to-C synchronization")

    payload = secrets.token_hex(24)
    rumor = run("alice", "event", "--github", "-k", "14", "-p", bob_pub, "-c", payload, key=alice)
    wrap = run("alice", "gift", "wrap", "--use-our-identity-key", "--use-their-identity-key",
               "-p", bob_pub, value=rumor.stdout, key=alice)
    run("alice", "event", b, value=wrap.stdout, key=alice)
    visible = run("relay-observer", "req", "-p", bob_pub, "-k", "1059", b, value="{}").stdout
    envelope = json.loads(visible)
    assert envelope == json.loads(wrap.stdout) and payload not in visible
    wrong = run("operator", "gift", "unwrap", value=visible, key=operator, check=False)
    assert wrong.returncode and "failed to decrypt seal" in wrong.stderr and not wrong.stdout.strip()
    recovered = json.loads(run("bob", "gift", "unwrap", value=visible, key=bob).stdout)
    assert recovered["content"] == payload and recovered["pubkey"] == greeting["pubkey"]
    print("Relay exposed the recipient tag and envelope. Unrelated key failed; Bob recovered Alice's payload.")


if __name__ == "__main__":
    with ExitStack() as resources:
        experiment(resources)
