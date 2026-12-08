#!/usr/bin/env python3
"""Helper for the Commonwealth Hello Freenet contract fixture.

Uses Python standard library plus the OpenSSL CLI (Ed25519, X25519) and
RFC 8439 ChaCha20-Poly1305 with HKDF-SHA256.
"""

import argparse
import hashlib
import hmac
import json
import os
from pathlib import Path
import struct
import subprocess
import sys
import tempfile

ED25519_SPKI_PREFIX = bytes.fromhex("302a300506032b6570032100")
X25519_SPKI_PREFIX = bytes.fromhex("302a300506032b656e032100")


def _rotl32(v: int, c: int) -> int:
    return ((v << c) & 0xFFFFFFFF) | (v >> (32 - c))


def _quarter_round(st: list[int], a: int, b: int, c: int, d: int) -> None:
    st[a] = (st[a] + st[b]) & 0xFFFFFFFF
    st[d] = _rotl32(st[d] ^ st[a], 16)
    st[c] = (st[c] + st[d]) & 0xFFFFFFFF
    st[b] = _rotl32(st[b] ^ st[c], 12)
    st[a] = (st[a] + st[b]) & 0xFFFFFFFF
    st[d] = _rotl32(st[d] ^ st[a], 8)
    st[c] = (st[c] + st[d]) & 0xFFFFFFFF
    st[b] = _rotl32(st[b] ^ st[c], 7)


def _chacha20_block(key: bytes, counter: int, nonce: bytes) -> bytes:
    if len(key) != 32 or len(nonce) != 12:
        raise ValueError("ChaCha20 requires 32-byte key and 12-byte nonce")
    constants = (0x61707865, 0x3320646E, 0x79622D32, 0x6B206574)
    key_words = struct.unpack("<8I", key)
    nonce_words = struct.unpack("<3I", nonce)
    initial = list(constants) + list(key_words) + [counter & 0xFFFFFFFF] + list(nonce_words)
    st = list(initial)
    for _ in range(10):
        _quarter_round(st, 0, 4, 8, 12)
        _quarter_round(st, 1, 5, 9, 13)
        _quarter_round(st, 2, 6, 10, 14)
        _quarter_round(st, 3, 7, 11, 15)
        _quarter_round(st, 0, 5, 10, 15)
        _quarter_round(st, 1, 6, 11, 12)
        _quarter_round(st, 2, 7, 8, 13)
        _quarter_round(st, 3, 4, 9, 14)
    out = [(st[i] + initial[i]) & 0xFFFFFFFF for i in range(16)]
    return struct.pack("<16I", *out)


def _chacha20_xor(key: bytes, counter: int, nonce: bytes, data: bytes) -> bytes:
    out = bytearray(len(data))
    for offset in range(0, len(data), 64):
        block = _chacha20_block(key, counter, nonce)
        counter += 1
        chunk = data[offset : offset + 64]
        for i, byte in enumerate(chunk):
            out[offset + i] = byte ^ block[i]
    return bytes(out)


def _poly1305_mac(otk: bytes, msg: bytes) -> bytes:
    r = int.from_bytes(otk[:16], "little") & 0x0FFFFFFC0FFFFFFC0FFFFFFC0FFFFFFF
    s = int.from_bytes(otk[16:32], "little")
    p = (1 << 130) - 5
    acc = 0
    for offset in range(0, len(msg), 16):
        chunk = msg[offset : offset + 16]
        n = int.from_bytes(chunk + b"\x01", "little")
        acc = ((acc + n) * r) % p
    return ((acc + s) & ((1 << 128) - 1)).to_bytes(16, "little")


def _pad16(data: bytes) -> bytes:
    rem = len(data) % 16
    return b"" if rem == 0 else b"\x00" * (16 - rem)


def chacha20_poly1305_seal(key: bytes, nonce: bytes, plaintext: bytes, aad: bytes) -> bytes:
    otk = _chacha20_block(key, 0, nonce)[:32]
    ciphertext = _chacha20_xor(key, 1, nonce, plaintext)
    mac_input = (
        aad
        + _pad16(aad)
        + ciphertext
        + _pad16(ciphertext)
        + struct.pack("<QQ", len(aad), len(ciphertext))
    )
    tag = _poly1305_mac(otk, mac_input)
    return ciphertext + tag


def chacha20_poly1305_open(key: bytes, nonce: bytes, sealed: bytes, aad: bytes) -> bytes:
    if len(sealed) < 16:
        raise ValueError("Ciphertext shorter than 16-byte Poly1305 tag")
    ciphertext, tag = sealed[:-16], sealed[-16:]
    otk = _chacha20_block(key, 0, nonce)[:32]
    mac_input = (
        aad
        + _pad16(aad)
        + ciphertext
        + _pad16(ciphertext)
        + struct.pack("<QQ", len(aad), len(ciphertext))
    )
    expected_tag = _poly1305_mac(otk, mac_input)
    if not hmac.compare_digest(expected_tag, tag):
        raise ValueError("AEAD authentication tag mismatch")
    return _chacha20_xor(key, 1, nonce, ciphertext)


def hkdf_sha256(salt: bytes, ikm: bytes, info: bytes, length: int = 32) -> bytes:
    prk = hmac.new(salt, ikm, hashlib.sha256).digest()
    okm = bytearray()
    block = b""
    counter = 1
    while len(okm) < length:
        block = hmac.new(prk, block + info + bytes([counter]), hashlib.sha256).digest()
        okm.extend(block)
        counter += 1
    return bytes(okm[:length])


def _run_openssl(args: list[str]) -> subprocess.CompletedProcess[str]:
    proc = subprocess.run(["openssl", *args], capture_output=True, text=True)
    if proc.returncode != 0:
        raise RuntimeError(proc.stderr.strip() or proc.stdout.strip() or "openssl failed")
    return proc


def gen_keypair(algorithm: str, priv_pem: Path, pub_bin: Path, pub_hex: Path, pub_pem: Path | None = None) -> str:
    _run_openssl(["genpkey", "-algorithm", algorithm, "-out", str(priv_pem)])
    os.chmod(priv_pem, 0o600)
    with tempfile.TemporaryDirectory() as tmp:
        der_path = Path(tmp, "pub.der")
        _run_openssl(["pkey", "-in", str(priv_pem), "-pubout", "-outform", "DER", "-out", str(der_path)])
        der_bytes = der_path.read_bytes()
        raw_pub = der_bytes[-32:]
    if pub_pem is not None:
        _run_openssl(["pkey", "-in", str(priv_pem), "-pubout", "-out", str(pub_pem)])
    pub_bin.write_bytes(raw_pub)
    pub_hex_str = raw_pub.hex()
    pub_hex.write_text(pub_hex_str + "\n")
    return pub_hex_str


def ed25519_pub_hex_from_priv(priv_pem: Path) -> str:
    with tempfile.TemporaryDirectory() as tmp:
        der_path = Path(tmp, "pub.der")
        _run_openssl(["pkey", "-in", str(priv_pem), "-pubout", "-outform", "DER", "-out", str(der_path)])
        return der_path.read_bytes()[-32:].hex()


def ed25519_sign(priv_pem: Path, message: bytes) -> str:
    with tempfile.TemporaryDirectory() as tmp:
        msg_path = Path(tmp, "msg")
        sig_path = Path(tmp, "sig")
        msg_path.write_bytes(message)
        _run_openssl([
            "pkeyutl", "-sign", "-inkey", str(priv_pem), "-rawin",
            "-in", str(msg_path), "-out", str(sig_path),
        ])
        return sig_path.read_bytes().hex()


def ed25519_verify(pub_hex: str, message: bytes, sig_hex: str) -> None:
    raw_pub = bytes.fromhex(pub_hex)
    raw_sig = bytes.fromhex(sig_hex)
    if len(raw_pub) != 32 or len(raw_sig) != 64:
        raise ValueError("Invalid Ed25519 key or signature length")
    with tempfile.TemporaryDirectory() as tmp:
        pub_der = Path(tmp, "pub.der")
        msg_path = Path(tmp, "msg")
        sig_path = Path(tmp, "sig")
        pub_der.write_bytes(ED25519_SPKI_PREFIX + raw_pub)
        msg_path.write_bytes(message)
        sig_path.write_bytes(raw_sig)
        proc = subprocess.run(
            [
                "openssl", "pkeyutl", "-verify", "-pubin", "-keyform", "DER",
                "-rawin", "-inkey", str(pub_der), "-in", str(msg_path), "-sigfile", str(sig_path),
            ],
            capture_output=True,
            text=True,
        )
        if proc.returncode != 0:
            raise ValueError(proc.stderr.strip() or proc.stdout.strip() or "Ed25519 verification failed")


def x25519_derive(priv_pem: Path, peer_pub_hex: str) -> bytes:
    raw_peer = bytes.fromhex(peer_pub_hex)
    if len(raw_peer) != 32:
        raise ValueError("X25519 public key must be 32 bytes")
    with tempfile.TemporaryDirectory() as tmp:
        peer_der = Path(tmp, "peer.der")
        peer_pem = Path(tmp, "peer.pem")
        secret_path = Path(tmp, "secret.bin")
        peer_der.write_bytes(X25519_SPKI_PREFIX + raw_peer)
        _run_openssl(["pkey", "-pubin", "-inform", "DER", "-in", str(peer_der), "-out", str(peer_pem)])
        _run_openssl([
            "pkeyutl", "-derive", "-inkey", str(priv_pem),
            "-peerkey", str(peer_pem), "-out", str(secret_path),
        ])
        secret = secret_path.read_bytes()
        if len(secret) != 32:
            raise ValueError("Derived X25519 secret must be 32 bytes")
        return secret


def canonical_gov_message(seq: int, action: dict) -> bytes:
    kind = action["type"]
    if kind == "admit_member":
        msg = f"CW-HELLO-GOV-V1|seq={seq}|admit|{action['member_pubkey']}|{action['member_id']}"
    elif kind == "revoke_member":
        msg = f"CW-HELLO-GOV-V1|seq={seq}|revoke_member|{action['member_pubkey']}"
    elif kind == "grant_scope":
        msg = f"CW-HELLO-GOV-V1|seq={seq}|grant_scope|{action['member_pubkey']}|{action['resource']}"
    elif kind == "revoke_scope":
        msg = f"CW-HELLO-GOV-V1|seq={seq}|revoke_scope|{action['member_pubkey']}|{action['resource']}"
    else:
        raise ValueError(f"Unknown governance action type: {kind}")
    return msg.encode("utf-8")


def canonical_op_message(op: dict) -> bytes:
    payload_sha = hashlib.sha256(op["payload"].encode("utf-8")).hexdigest()
    msg = (
        f"CW-HELLO-OP-V1|op_seq={op['op_seq']}|gov_seq={op['gov_seq']}"
        f"|author={op['author_pubkey']}|kind={op['kind']}"
        f"|resource={op['resource']}|payload_sha256={payload_sha}"
    )
    return msg.encode("utf-8")


def expected_op_id(op: dict) -> str:
    return f"{op['author_pubkey']}:{op['op_seq']:016x}"


def cmd_init_keys(args: argparse.Namespace) -> None:
    out_dir = Path(args.out_dir)
    pub_dir = Path(args.pub_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    os.chmod(out_dir, 0o700)
    pub_dir.mkdir(parents=True, exist_ok=True)

    keys = {
        "issuer": gen_keypair("Ed25519", out_dir / "issuer.pem", out_dir / "issuer.pub.bin", pub_dir / "hello-issuer-public-key.hex"),
        "alice": gen_keypair("Ed25519", out_dir / "alice.pem", out_dir / "alice.pub.bin", pub_dir / "hello-alice-public-key.hex"),
        "bob_x25519": gen_keypair("X25519", out_dir / "bob-x25519.pem", out_dir / "bob-x25519.pub.bin", pub_dir / "hello-bob-x25519-public-key.hex"),
        "unrelated_x25519": gen_keypair("X25519", out_dir / "unrelated-x25519.pem", out_dir / "unrelated-x25519.pub.bin", pub_dir / "hello-unrelated-x25519-public-key.hex"),
    }
    init_state = json.dumps({"governance": {}, "ops": {}}, separators=(",", ":")).encode("utf-8")
    (out_dir / "init.state").write_bytes(init_state)
    print(json.dumps(keys))


def _load_or_new_delta(path: Path, append: bool) -> dict:
    if append and path.exists():
        return json.loads(path.read_text())
    return {"governance": [], "ops": []}


def cmd_sign_gov(args: argparse.Namespace) -> None:
    priv = Path(args.key)
    if args.action == "admit":
        action = {"type": "admit_member", "member_pubkey": args.member_pub_hex, "member_id": args.member_id}
    elif args.action == "revoke-member":
        action = {"type": "revoke_member", "member_pubkey": args.member_pub_hex}
    elif args.action == "grant-scope":
        action = {"type": "grant_scope", "member_pubkey": args.member_pub_hex, "resource": args.resource}
    elif args.action == "revoke-scope":
        action = {"type": "revoke_scope", "member_pubkey": args.member_pub_hex, "resource": args.resource}
    else:
        raise ValueError(f"Unsupported action: {args.action}")

    sig = ed25519_sign(priv, canonical_gov_message(args.seq, action))
    out_path = Path(args.out)
    delta = _load_or_new_delta(out_path, args.append)
    delta["governance"].append({"seq": args.seq, "action": action, "signature": sig})
    out_path.write_text(json.dumps(delta, separators=(",", ":")))


def cmd_sign_op(args: argparse.Namespace) -> None:
    priv = Path(args.key)
    author_pub = ed25519_pub_hex_from_priv(priv)
    op = {
        "op_seq": args.op_seq,
        "gov_seq": args.gov_seq,
        "author_pubkey": author_pub,
        "kind": args.kind,
        "resource": args.resource,
        "payload": args.payload,
        "signature": "",
    }
    op["signature"] = ed25519_sign(priv, canonical_op_message(op))
    out_path = Path(args.out)
    delta = _load_or_new_delta(out_path, args.append)
    delta["ops"].append(op)
    out_path.write_text(json.dumps(delta, separators=(",", ":")))


def cmd_encrypt_op(args: argparse.Namespace) -> None:
    ed_priv = Path(args.ed_key)
    author_pub = ed25519_pub_hex_from_priv(ed_priv)
    recipient_hex = args.recipient_x25519_hex.strip()

    with tempfile.TemporaryDirectory() as tmp:
        eph_priv = Path(tmp, "eph.pem")
        eph_pub_hex = gen_keypair(
            "X25519", eph_priv, Path(tmp, "eph.bin"), Path(tmp, "eph.hex")
        )
        shared = x25519_derive(eph_priv, recipient_hex)

    salt = bytes.fromhex(eph_pub_hex) + bytes.fromhex(recipient_hex)
    aead_key = hkdf_sha256(salt, shared, b"CW-HELLO-X25519-CHACHA20POLY1305-V1", 32)
    nonce = os.urandom(12)
    aad = f"CW-HELLO-ENV-V1|{author_pub}|{recipient_hex}|{args.op_seq}|{args.resource}"
    sealed = chacha20_poly1305_seal(aead_key, nonce, args.plaintext.encode("utf-8"), aad.encode("utf-8"))

    envelope = {
        "alg": "X25519-HKDF-SHA256-CHACHA20POLY1305",
        "ephemeral_x25519": eph_pub_hex,
        "recipient_x25519": recipient_hex,
        "nonce_hex": nonce.hex(),
        "ciphertext_hex": sealed.hex(),
        "aad": aad,
    }
    op = {
        "op_seq": args.op_seq,
        "gov_seq": args.gov_seq,
        "author_pubkey": author_pub,
        "kind": "encrypted_envelope",
        "resource": args.resource,
        "payload": json.dumps(envelope, separators=(",", ":")),
        "signature": "",
    }
    op["signature"] = ed25519_sign(ed_priv, canonical_op_message(op))
    Path(args.out).write_text(json.dumps({"governance": [], "ops": [op]}, separators=(",", ":")))


def cmd_decrypt_op(args: argparse.Namespace) -> None:
    ledger = json.loads(Path(args.state).read_text())
    envelopes = [
        (op_id, op)
        for op_id, op in ledger.get("ops", {}).items()
        if op.get("kind") == "encrypted_envelope" and op.get("resource") == args.resource
    ]
    if not envelopes:
        raise SystemExit(f"No encrypted_envelope found for resource {args.resource}")
    op_id, op = envelopes[-1]
    if op["author_pubkey"] != args.expected_sender_hex.strip():
        raise SystemExit("Sender public key mismatch")
    ed25519_verify(op["author_pubkey"], canonical_op_message(op), op["signature"])

    env = json.loads(op["payload"])
    shared = x25519_derive(Path(args.x25519_key), env["ephemeral_x25519"])
    salt = bytes.fromhex(env["ephemeral_x25519"]) + bytes.fromhex(env["recipient_x25519"])
    aead_key = hkdf_sha256(salt, shared, b"CW-HELLO-X25519-CHACHA20POLY1305-V1", 32)
    try:
        plaintext = chacha20_poly1305_open(
            aead_key,
            bytes.fromhex(env["nonce_hex"]),
            bytes.fromhex(env["ciphertext_hex"]),
            env["aad"].encode("utf-8"),
        ).decode("utf-8")
    except Exception as exc:
        if args.expect_fail:
            print(f"Expected decryption failure for unrelated key on {op_id}: {exc}")
            return
        raise

    if args.expect_fail:
        raise SystemExit("Unrelated key unexpectedly decrypted the envelope")
    if args.expected_plaintext is not None and plaintext != args.expected_plaintext:
        raise SystemExit("Decrypted plaintext does not match expected payload")
    print(f"Verified sender Ed25519 signature and decrypted envelope {op_id} with X25519+HKDF-SHA256+ChaCha20-Poly1305.")


def cmd_inspect_state(args: argparse.Namespace) -> None:
    state_bytes = Path(args.state).read_bytes()
    secret_bytes = args.secret.encode("utf-8")
    if secret_bytes in state_bytes:
        raise SystemExit("Plaintext secret appeared in contract state bytes")

    data_files = []
    for path in sorted(Path(args.data_dir).rglob("*")):
        if path.is_file():
            raw = path.read_bytes()
            if secret_bytes in raw:
                raise SystemExit(f"Plaintext secret appeared in operator store file {path.name}")
            data_files.append({"file": str(path.relative_to(args.data_dir)), "bytes": len(raw)})

    ledger = json.loads(state_bytes)
    envelopes = []
    for op_id, op in ledger.get("ops", {}).items():
        if op.get("kind") == "encrypted_envelope":
            env = json.loads(op["payload"])
            envelopes.append({
                "op_id": op_id,
                "author_pubkey": op["author_pubkey"],
                "resource": op["resource"],
                "gov_seq": op["gov_seq"],
                "alg": env["alg"],
                "ephemeral_x25519": env["ephemeral_x25519"],
                "recipient_x25519": env["recipient_x25519"],
                "nonce_hex": env["nonce_hex"],
                "ciphertext_bytes": len(bytes.fromhex(env["ciphertext_hex"])),
            })

    report = {
        "state_bytes": len(state_bytes),
        "state_sha256": hashlib.sha256(state_bytes).hexdigest(),
        "plaintext_absent_in_state": True,
        "plaintext_absent_in_store_files": True,
        "store_files": data_files,
        "gov_count": len(ledger.get("governance", {})),
        "op_count": len(ledger.get("ops", {})),
        "operator_visible_envelopes": envelopes,
    }
    print(json.dumps(report, indent=2))


def cmd_check_state(args: argparse.Namespace) -> None:
    ledger = json.loads(Path(args.state).read_text())
    gov = ledger.get("governance", {})
    ops = ledger.get("ops", {})
    gov_max = max((int(k) for k in gov.keys()), default=0)
    if args.min_gov_seq is not None and gov_max < args.min_gov_seq:
        raise SystemExit(f"gov_max_seq {gov_max} < {args.min_gov_seq}")
    resources = [op.get("resource") for op in ops.values()]
    for req in args.require_resource or []:
        if req not in resources:
            raise SystemExit(f"Missing required resource {req}")
    for forb in args.forbid_resource or []:
        if forb in resources:
            raise SystemExit(f"Forbidden resource present: {forb}")
    if args.min_ops is not None and len(ops) < args.min_ops:
        raise SystemExit(f"op count {len(ops)} < {args.min_ops}")
    print(f"State check passed: gov_max_seq={gov_max}, ops={len(ops)}")


def cmd_sign_challenge(args: argparse.Namespace) -> None:
    sig = ed25519_sign(Path(args.key), args.challenge.encode("utf-8"))
    print(sig)


def cmd_verify_identity(args: argparse.Namespace) -> None:
    ed25519_verify(args.pub_hex.strip(), args.challenge.encode("utf-8"), args.sig_hex.strip())
    print("Standalone Ed25519 identity signature verified successfully.")


def cmd_self_test(_args: argparse.Namespace) -> None:
    # RFC 8439 Section 2.8.2 AEAD test vector
    key = bytes.fromhex(
        "808182838485868788898a8b8c8d8e8f909192939495969798999a9b9c9d9e9f"
    )
    nonce = bytes.fromhex("070000004041424344454647")
    aad = bytes.fromhex("50515253c0c1c2c3c4c5c6c7")
    pt = b"Ladies and Gentlemen of the class of '99: If I could offer you only one tip for the future, sunscreen would be it."
    expected_ct = bytes.fromhex(
        "d31a8d34648e60db7b86afbc53ef7ec2a4aded51296e08fea9e2b5a736ee62d6"
        "3dbea45e8ca9671282fafb69da92728b1a71de0a9e060b2905d6a5b67ecd3b36"
        "92ddbd7f2d778b8c9803aee328091b58fab324e4fad675945585808b4831d7bc"
        "3ff4def08e4b7a9de576d26586cec64b6116"
    )
    expected_tag = bytes.fromhex("1ae10b594f09e26a7e902ecbd0600691")
    sealed = chacha20_poly1305_seal(key, nonce, pt, aad)
    if sealed != expected_ct + expected_tag:
        raise SystemExit("RFC 8439 Section 2.8.2 seal mismatch")
    opened = chacha20_poly1305_open(key, nonce, sealed, aad)
    if opened != pt:
        raise SystemExit("RFC 8439 Section 2.8.2 open mismatch")
    # RFC 5869 Test Case 1 (HKDF-SHA256)
    ikm = bytes.fromhex("0b" * 22)
    salt = bytes.fromhex("000102030405060708090a0b0c")
    info = bytes.fromhex("f0f1f2f3f4f5f6f7f8f9")
    expected_okm = bytes.fromhex(
        "3cb25f25faacd57a90434f64d0362f2a2d2d0a90cf1a5a4c5db02d56ecc4c5bf34007208d5b887185865"
    )
    if hkdf_sha256(salt, ikm, info, 42) != expected_okm:
        raise SystemExit("RFC 5869 HKDF-SHA256 mismatch")
    print("RFC 8439 ChaCha20-Poly1305 and RFC 5869 HKDF-SHA256 self-test passed.")


def main() -> None:
    parser = argparse.ArgumentParser(description="Commonwealth Hello Freenet helper")
    sub = parser.add_subparsers(dest="cmd", required=True)

    p = sub.add_parser("init-keys")
    p.add_argument("--out-dir", required=True)
    p.add_argument("--pub-dir", required=True)
    p.set_defaults(func=cmd_init_keys)

    p = sub.add_parser("sign-gov")
    p.add_argument("--key", required=True)
    p.add_argument("--seq", type=int, required=True)
    p.add_argument("--action", required=True, choices=["admit", "revoke-member", "grant-scope", "revoke-scope"])
    p.add_argument("--member-pub-hex", required=True)
    p.add_argument("--member-id")
    p.add_argument("--resource")
    p.add_argument("--out", required=True)
    p.add_argument("--append", action="store_true")
    p.set_defaults(func=cmd_sign_gov)

    p = sub.add_parser("sign-op")
    p.add_argument("--key", required=True)
    p.add_argument("--op-seq", type=int, required=True)
    p.add_argument("--gov-seq", type=int, required=True)
    p.add_argument("--kind", required=True, choices=["member_entry", "scoped_publish"])
    p.add_argument("--resource", required=True)
    p.add_argument("--payload", required=True)
    p.add_argument("--out", required=True)
    p.add_argument("--append", action="store_true")
    p.set_defaults(func=cmd_sign_op)

    p = sub.add_parser("encrypt-op")
    p.add_argument("--ed-key", required=True)
    p.add_argument("--recipient-x25519-hex", required=True)
    p.add_argument("--op-seq", type=int, required=True)
    p.add_argument("--gov-seq", type=int, required=True)
    p.add_argument("--resource", required=True)
    p.add_argument("--plaintext", required=True)
    p.add_argument("--out", required=True)
    p.set_defaults(func=cmd_encrypt_op)

    p = sub.add_parser("decrypt-op")
    p.add_argument("--state", required=True)
    p.add_argument("--resource", required=True)
    p.add_argument("--x25519-key", required=True)
    p.add_argument("--expected-sender-hex", required=True)
    p.add_argument("--expected-plaintext")
    p.add_argument("--expect-fail", action="store_true")
    p.set_defaults(func=cmd_decrypt_op)

    p = sub.add_parser("inspect-state")
    p.add_argument("--state", required=True)
    p.add_argument("--secret", required=True)
    p.add_argument("--data-dir", required=True)
    p.set_defaults(func=cmd_inspect_state)

    p = sub.add_parser("check-state")
    p.add_argument("--state", required=True)
    p.add_argument("--min-gov-seq", type=int)
    p.add_argument("--min-ops", type=int)
    p.add_argument("--require-resource", action="append")
    p.add_argument("--forbid-resource", action="append")
    p.set_defaults(func=cmd_check_state)

    p = sub.add_parser("sign-challenge")
    p.add_argument("--key", required=True)
    p.add_argument("--challenge", required=True)
    p.set_defaults(func=cmd_sign_challenge)

    p = sub.add_parser("verify-identity")
    p.add_argument("--pub-hex", required=True)
    p.add_argument("--challenge", required=True)
    p.add_argument("--sig-hex", required=True)
    p.set_defaults(func=cmd_verify_identity)

    p = sub.add_parser("self-test")
    p.set_defaults(func=cmd_self_test)

    args = parser.parse_args()
    args.func(args)


if __name__ == "__main__":
    main()
