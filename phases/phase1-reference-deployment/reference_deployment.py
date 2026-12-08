#!/usr/bin/env python3
"""Phase 1 reference deployment tooling for the Digital Commonwealth.

Provides reproducible, hosting-agnostic multi-operator deployment bundle
generation, signed DNS-free contact bundle handoff, authenticated encrypted
off-host cold backup and restore, secret hygiene auditing and founder
decommissioning preflight checks across the three approved finalists:
Freenet, Pear / Hypercore and Urbit.

Uses only the Python 3 standard library and the OpenSSL CLI.
"""

from __future__ import annotations

import argparse
import hashlib
import hmac
import io
import ipaddress
import json
import os
import re
import stat
import struct
import subprocess
import sys
import tarfile
import tempfile
import zlib
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

ED25519_SPKI_PREFIX = bytes.fromhex("302a300506032b6570032100")
X25519_SPKI_PREFIX = bytes.fromhex("302a300506032b656e032100")

CONTACT_DOMAIN_PREFIX = b"DC-CONTACT-BUNDLE-V1\n"
BACKUP_MANIFEST_DOMAIN_PREFIX = b"DC-BACKUP-MANIFEST-V1\n"
BACKUP_MAGIC = b"DCBAK001"
BACKUP_VERSION = 1
BACKUP_HEADER_FMT = ">8sHIII16s12sQ"
BACKUP_HEADER_SIZE = struct.calcsize(BACKUP_HEADER_FMT)
BACKUP_SCRYPT_N = 16384
BACKUP_SCRYPT_R = 8
BACKUP_SCRYPT_P = 1
BACKUP_HKDF_INFO = b"DC-PHASE1-BACKUP-CHACHA20-POLY1305-V1"

CANDIDATES = ("freenet", "pear", "urbit")

OPERATOR_ROLES = ("founder-a", "operator-b", "operator-c")
CLIENT_ROLES = ("clean-client-d", "post-founder-client-e")
ALL_ROLES = OPERATOR_ROLES + CLIENT_ROLES

CANDIDATE_SPECS: dict[str, dict[str, Any]] = {
    "freenet": {
        "profile": "Profile A1 Freenet v0.2.172",
        "track": "Track A — Adopt",
        "artifacts": [
            {
                "name": "freenet",
                "version": "v0.2.172",
                "asset": "freenet-x86_64-unknown-linux-musl.tar.gz",
                "url": "https://github.com/freenet/freenet-core/releases/download/v0.2.172/freenet-x86_64-unknown-linux-musl.tar.gz",
                "sha256": "7529fab43b1e8a7797241c5eacdaf16da4b80597867a5d8a87093dbd1558065c",
                "license": "AGPL-3.0",
            },
            {
                "name": "fdev",
                "version": "v0.2.172",
                "asset": "fdev-x86_64-unknown-linux-musl.tar.gz",
                "url": "https://github.com/freenet/freenet-core/releases/download/v0.2.172/fdev-x86_64-unknown-linux-musl.tar.gz",
                "sha256": "d106173b51d1a26dc776dd52cdadce701c8d7f898d00f6c98507366c8614f689",
                "license": "AGPL-3.0",
            },
        ],
        "base_port": 31371,
        "ws_base_port": 7501,
    },
    "pear": {
        "profile": "Profile B1 Pear v3.8.0 / Hypercore 11.41.2",
        "track": "Track B — Compose",
        "artifacts": [
            {
                "name": "pear",
                "version": "v3.8.0",
                "asset": "pear-linux-x64.zip",
                "url": "https://github.com/holepunchto/pear/releases/download/v3.8.0/pear-linux-x64.zip",
                "sha256": "1c496c52c1802dbcd9436b3d789f508aa36fc55740de0c4cd7f6d9a8f8ba063b",
                "license": "Apache-2.0",
            },
            {
                "name": "bare",
                "version": "v1.40.0",
                "asset": "bare-runtime-linux-x64-1.40.0.tgz",
                "url": "https://github.com/holepunchto/bare-runtime/releases/download/v1.40.0/bare-runtime-linux-x64-1.40.0.tgz",
                "sha256": "f1a693c4111f24d61301d4401c2b18ed739b71002b5fe3dde743260ea6269cbf",
                "license": "Apache-2.0",
            },
        ],
        "hypercore_version": "11.41.2",
        "base_port": 49737,
        "seed_base_port": 49837,
    },
    "urbit": {
        "profile": "Profile C Urbit Vere v4.6",
        "track": "Track C — Ecosystem (explicit exception)",
        "artifacts": [
            {
                "name": "vere",
                "version": "vere-v4.6",
                "asset": "linux-x86_64.tgz",
                "url": "https://github.com/urbit/vere/releases/download/vere-v4.6/linux-x86_64.tgz",
                "sha256": "f332e96d66cb767f847fbf15e04b4f953fd078e610b449fbbc26629ea312a3ae",
                "license": "MIT",
            },
            {
                "name": "urbit-pill",
                "version": "v4.6",
                "asset": "urbit-v4.6.pill",
                "url": "https://bootstrap.urbit.org/urbit-v4.6.pill",
                "sha256": "f8b08c53dd6d0aa9c4f7654f0a7bcd11e94089222888a3c99c0a10eedcbb377b",
                "license": "MIT",
            },
        ],
        "base_port": 34321,
        "lens_base_port": 12321,
        "rpc_base_port": 8545,
        "ships": {
            "founder-a": "~zod",
            "operator-b": "~marzod",
            "operator-c": "~wanzod",
            "clean-client-d": "~samzod-client-d",
            "post-founder-client-e": "~sutzod-client-e",
        },
    },
}

DEFAULT_OPERATOR_DOMAINS: dict[str, dict[str, str]] = {
    "founder-a": {
        "os_user": "dc-founder-a",
        "asn": "AS64512",
        "jurisdiction": "jurisdiction-1-de",
        "admin_domain": "admin-domain-a",
    },
    "operator-b": {
        "os_user": "dc-operator-b",
        "asn": "AS64513",
        "jurisdiction": "jurisdiction-2-ch",
        "admin_domain": "admin-domain-b",
    },
    "operator-c": {
        "os_user": "dc-operator-c",
        "asn": "AS64514",
        "jurisdiction": "jurisdiction-3-is",
        "admin_domain": "admin-domain-c",
    },
}

DEFAULT_CLIENT_DOMAINS: dict[str, dict[str, str]] = {
    "clean-client-d": {
        "os_user": "dc-client-d",
        "asn": "AS64520",
        "jurisdiction": "residential-d",
        "admin_domain": "member-endpoint-d",
    },
    "post-founder-client-e": {
        "os_user": "dc-client-e",
        "asn": "AS64521",
        "jurisdiction": "residential-e",
        "admin_domain": "member-endpoint-e",
    },
}

FORBIDDEN_PRIVATE_MARKERS = (
    b"-----BEGIN PRIVATE KEY-----",
    b"-----BEGIN ENCRYPTED PRIVATE KEY-----",
    b"-----BEGIN OPENSSH PRIVATE KEY-----",
    b"-----BEGIN RSA PRIVATE KEY-----",
    b"-----BEGIN EC PRIVATE KEY-----",
)

FORBIDDEN_SECRET_SUFFIXES = (
    "_priv.pem",
    ".key",
    ".secret",
    ".seed",
)

FORBIDDEN_SECRET_FILENAMES = (
    "transport-key",
    "passphrase",
    "passphrase.txt",
    "master-ticket",
    "code.txt",
)


def canonical_json_bytes(data: Any) -> bytes:
    """Serialize data to deterministic canonical UTF-8 JSON bytes."""
    return json.dumps(data, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode("utf-8")


def write_canonical_json(path: Path, data: Any, mode: int = 0o644) -> None:
    """Write formatted deterministic JSON with sorted keys."""
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, indent=2, sort_keys=True, ensure_ascii=False) + "\n", encoding="utf-8")
    os.chmod(path, mode)


def utc_now() -> datetime:
    """Return current UTC datetime truncated to whole seconds."""
    return datetime.now(timezone.utc).replace(microsecond=0)


def format_utc(dt: datetime) -> str:
    """Format a UTC datetime as ISO-8601 Z string."""
    return dt.astimezone(timezone.utc).replace(microsecond=0).strftime("%Y-%m-%dT%H:%M:%SZ")


def parse_utc(text: str) -> datetime:
    """Parse an ISO-8601 UTC timestamp string."""
    normalized = text.strip()
    if normalized.endswith("Z"):
        normalized = normalized[:-1] + "+00:00"
    dt = datetime.fromisoformat(normalized)
    if dt.tzinfo is None:
        raise ValueError(f"Timestamp must include UTC timezone: {text!r}")
    return dt.astimezone(timezone.utc)


def parse_numeric_endpoint(endpoint: str) -> tuple[str, int]:
    """Validate and split a strictly numeric IPv4 or IPv6 ip:port endpoint.

    Rejects hostnames, URL schemes, empty hosts and out-of-range ports.
    """
    raw = endpoint.strip()
    if not raw or "://" in raw:
        raise ValueError(f"Endpoint must be numeric ip:port without scheme: {endpoint!r}")
    if raw.startswith("["):
        match = re.fullmatch(r"\[([^\]]+)\]:(\d+)", raw)
        if not match:
            raise ValueError(f"Invalid bracketed IPv6 endpoint: {endpoint!r}")
        host_str, port_str = match.group(1), match.group(2)
    else:
        if raw.count(":") != 1:
            raise ValueError(f"Endpoint must be ip:port or [ipv6]:port: {endpoint!r}")
        host_str, port_str = raw.split(":", 1)
    try:
        ip_obj = ipaddress.ip_address(host_str)
    except ValueError as exc:
        raise ValueError(f"Non-numeric or DNS host rejected in endpoint {endpoint!r}") from exc
    if not port_str.isdigit():
        raise ValueError(f"Invalid port in endpoint {endpoint!r}")
    port = int(port_str)
    if port < 1 or port > 65535:
        raise ValueError(f"Port out of range in endpoint {endpoint!r}")
    return str(ip_obj), port


def format_numeric_endpoint(ip_str: str, port: int) -> str:
    """Format a validated numeric IP and port into ip:port or [ipv6]:port."""
    ip_obj = ipaddress.ip_address(ip_str)
    if port < 1 or port > 65535:
        raise ValueError(f"Port out of range: {port}")
    if ip_obj.version == 6:
        return f"[{ip_obj}]:{port}"
    return f"{ip_obj}:{port}"


# ---------------------------------------------------------------------------
# RFC 8439 ChaCha20-Poly1305 AEAD + HKDF-SHA256 + scrypt (pure Python stdlib)
# ---------------------------------------------------------------------------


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
        chunk_len = len(chunk)
        if chunk_len == 64:
            xored = int.from_bytes(chunk, "little") ^ int.from_bytes(block, "little")
            out[offset : offset + 64] = xored.to_bytes(64, "little")
        else:
            for i in range(chunk_len):
                out[offset + i] = chunk[i] ^ block[i]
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
    """Encrypt and authenticate plaintext using RFC 8439 ChaCha20-Poly1305."""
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
    """Verify Poly1305 tag and decrypt ciphertext using RFC 8439 ChaCha20-Poly1305."""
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
    """Derive key material using RFC 5869 HKDF-SHA256."""
    prk = hmac.new(salt, ikm, hashlib.sha256).digest()
    okm = bytearray()
    block = b""
    counter = 1
    while len(okm) < length:
        block = hmac.new(prk, block + info + bytes([counter]), hashlib.sha256).digest()
        okm.extend(block)
        counter += 1
    return bytes(okm[:length])


def derive_backup_key(
    passphrase: str,
    salt: bytes,
    n: int = BACKUP_SCRYPT_N,
    r: int = BACKUP_SCRYPT_R,
    p: int = BACKUP_SCRYPT_P,
) -> bytes:
    """Derive 32-byte ChaCha20-Poly1305 key from passphrase via scrypt + HKDF-SHA256."""
    if not passphrase:
        raise ValueError("Backup passphrase must not be empty")
    scrypt_ikm = hashlib.scrypt(passphrase.encode("utf-8"), salt=salt, n=n, r=r, p=p, dklen=32)
    return hkdf_sha256(salt=salt, ikm=scrypt_ikm, info=BACKUP_HKDF_INFO, length=32)


# ---------------------------------------------------------------------------
# OpenSSL CLI Ed25519 / X25519 primitives
# ---------------------------------------------------------------------------


def _run_openssl(args: list[str]) -> subprocess.CompletedProcess[str]:
    proc = subprocess.run(["openssl", *args], capture_output=True, text=True)
    if proc.returncode != 0:
        raise RuntimeError(proc.stderr.strip() or proc.stdout.strip() or "openssl command failed")
    return proc


def generate_keypair(algorithm: str, priv_pem: Path, pub_hex_path: Path | None = None) -> str:
    """Generate an Ed25519 or X25519 keypair via OpenSSL CLI and return 64-char pub hex."""
    priv_pem.parent.mkdir(parents=True, exist_ok=True)
    os.chmod(priv_pem.parent, 0o700)
    _run_openssl(["genpkey", "-algorithm", algorithm, "-out", str(priv_pem)])
    os.chmod(priv_pem, 0o600)
    with tempfile.TemporaryDirectory() as tmp:
        der_path = Path(tmp, "pub.der")
        _run_openssl(["pkey", "-in", str(priv_pem), "-pubout", "-outform", "DER", "-out", str(der_path)])
        raw_pub = der_path.read_bytes()[-32:]
    pub_hex = raw_pub.hex()
    if pub_hex_path is not None:
        pub_hex_path.parent.mkdir(parents=True, exist_ok=True)
        pub_hex_path.write_text(pub_hex + "\n", encoding="utf-8")
        os.chmod(pub_hex_path, 0o644)
    return pub_hex


def ed25519_pub_hex_from_priv(priv_pem: Path) -> str:
    """Extract the 32-byte raw Ed25519 public key hex from a private key PEM."""
    with tempfile.TemporaryDirectory() as tmp:
        der_path = Path(tmp, "pub.der")
        _run_openssl(["pkey", "-in", str(priv_pem), "-pubout", "-outform", "DER", "-out", str(der_path)])
        return der_path.read_bytes()[-32:].hex()


def extract_raw_priv_hex(priv_pem: Path) -> str:
    """Extract the 32-byte raw private key seed hex from a PKCS#8 PEM via OpenSSL."""
    with tempfile.TemporaryDirectory() as tmp:
        der_path = Path(tmp, "priv.der")
        _run_openssl(["pkcs8", "-topk8", "-nocrypt", "-in", str(priv_pem), "-outform", "DER", "-out", str(der_path)])
        return der_path.read_bytes()[-32:].hex()


def ed25519_sign(priv_pem: Path, message: bytes) -> str:
    """Sign raw message bytes with Ed25519 via OpenSSL CLI and return 128-char sig hex."""
    with tempfile.TemporaryDirectory() as tmp:
        msg_path = Path(tmp, "msg")
        sig_path = Path(tmp, "sig")
        msg_path.write_bytes(message)
        _run_openssl([
            "pkeyutl",
            "-sign",
            "-inkey",
            str(priv_pem),
            "-rawin",
            "-in",
            str(msg_path),
            "-out",
            str(sig_path),
        ])
        return sig_path.read_bytes().hex()


def ed25519_verify(pub_hex: str, message: bytes, sig_hex: str) -> None:
    """Verify an Ed25519 signature via OpenSSL CLI; raise ValueError on failure."""
    try:
        raw_pub = bytes.fromhex(pub_hex)
        raw_sig = bytes.fromhex(sig_hex)
    except ValueError as exc:
        raise ValueError("Invalid hex in Ed25519 public key or signature") from exc
    if len(raw_pub) != 32 or len(raw_sig) != 64:
        raise ValueError("Ed25519 public key must be 32 bytes and signature 64 bytes")
    with tempfile.TemporaryDirectory() as tmp:
        pub_der = Path(tmp, "pub.der")
        msg_path = Path(tmp, "msg")
        sig_path = Path(tmp, "sig")
        pub_der.write_bytes(ED25519_SPKI_PREFIX + raw_pub)
        msg_path.write_bytes(message)
        sig_path.write_bytes(raw_sig)
        proc = subprocess.run(
            [
                "openssl",
                "pkeyutl",
                "-verify",
                "-pubin",
                "-keyform",
                "DER",
                "-rawin",
                "-inkey",
                str(pub_der),
                "-in",
                str(msg_path),
                "-sigfile",
                str(sig_path),
            ],
            capture_output=True,
            text=True,
        )
        if proc.returncode != 0:
            raise ValueError(proc.stderr.strip() or proc.stdout.strip() or "Ed25519 verification failed")


def verify_rfc8032_test_vector() -> None:
    """Verify OpenSSL Ed25519 against RFC 8032 Section 7.1 TEST 2 (1-byte message 0x72)."""
    pub_hex = "3d4017c3e843895a92b70aa74d1b7ebc9c982ccf2ec4968cc0cd55f12af4660c"
    sig_hex = (
        "92a009a9f0d4cab8720e820b5f642540a2b27b5416503f8fb3762223ebdb69da"
        "085ac1e43e15996e458f3613d0f11d8c387b2eaeb4302aeeb00d291612bb0c00"
    )
    ed25519_verify(pub_hex, b"\x72", sig_hex)


# ---------------------------------------------------------------------------
# Signed DNS-free contact bundle handoff
# ---------------------------------------------------------------------------


def validate_operator_records(operators: list[dict[str, Any]], require_distinct_topology: bool = True) -> None:
    """Validate operator entries for numeric endpoints, key separation and distinct domains."""
    if not operators:
        raise ValueError("Contact bundle must declare at least one operator")
    seen_roles: set[str] = set()
    seen_endpoints: set[str] = set()
    seen_steward_keys: set[str] = set()
    seen_transport_keys: set[str] = set()
    seen_asns: set[str] = set()
    seen_jurisdictions: set[str] = set()

    for op in operators:
        role = op.get("role", "")
        if not role or role in seen_roles:
            raise ValueError(f"Duplicate or missing operator role: {role!r}")
        seen_roles.add(role)

        ip_str, port = parse_numeric_endpoint(op.get("endpoint", ""))
        canonical_ep = format_numeric_endpoint(ip_str, port)
        if canonical_ep in seen_endpoints:
            raise ValueError(f"Duplicate operator endpoint: {canonical_ep}")
        seen_endpoints.add(canonical_ep)

        steward_pub = op.get("steward_pubkey", "")
        transport_pub = op.get("transport_pubkey", "")
        if len(steward_pub) != 64 or len(transport_pub) != 64:
            raise ValueError(f"Invalid 32-byte hex keys for operator {role!r}")
        bytes.fromhex(steward_pub)
        bytes.fromhex(transport_pub)
        if steward_pub in seen_steward_keys:
            raise ValueError(f"Shared steward signing key detected for {role!r}")
        if transport_pub in seen_transport_keys:
            raise ValueError(f"Shared transport key detected for {role!r}")
        seen_steward_keys.add(steward_pub)
        seen_transport_keys.add(transport_pub)

        asn = op.get("asn", "").strip()
        jurisdiction = op.get("jurisdiction", "").strip()
        if not asn or not jurisdiction:
            raise ValueError(f"Missing ASN or jurisdiction for operator {role!r}")
        if require_distinct_topology:
            if asn in seen_asns:
                raise ValueError(f"Duplicate ASN {asn!r} across independent operators")
            if jurisdiction in seen_jurisdictions:
                raise ValueError(f"Duplicate jurisdiction {jurisdiction!r} across independent operators")
        seen_asns.add(asn)
        seen_jurisdictions.add(jurisdiction)


def create_contact_bundle_payload(
    *,
    candidate: str,
    app_id: str,
    charter_verifying_key: str,
    operators: list[dict[str, Any]],
    sequence: int = 1,
    issued_at: datetime | None = None,
    ttl_hours: int = 168,
    retired_operators: list[str] | None = None,
) -> dict[str, Any]:
    """Construct an unsigned contact bundle payload and validate all invariants."""
    if candidate not in CANDIDATES:
        raise ValueError(f"Unsupported finalist candidate: {candidate!r}")
    if len(bytes.fromhex(charter_verifying_key)) != 32:
        raise ValueError("charter_verifying_key must be 32-byte hex")
    validate_operator_records(operators, require_distinct_topology=True)
    retired = list(retired_operators or [])
    active_roles = {op["role"] for op in operators}
    overlap = active_roles & set(retired)
    if overlap:
        raise ValueError(f"Retired operators must not appear in active list: {sorted(overlap)}")

    issued_dt = (issued_at or utc_now()).astimezone(timezone.utc).replace(microsecond=0)
    expires_dt = issued_dt + timedelta(hours=ttl_hours)
    return {
        "schema": "dc-contact-bundle-v1",
        "candidate": candidate,
        "profile": CANDIDATE_SPECS[candidate]["profile"],
        "app_id": app_id,
        "charter_verifying_key": charter_verifying_key,
        "sequence": sequence,
        "issued_at": format_utc(issued_dt),
        "expires_at": format_utc(expires_dt),
        "retired_operators": retired,
        "operators": operators,
    }


def sign_contact_bundle(payload: dict[str, Any], priv_pem: Path, signer_pubkey: str | None = None) -> dict[str, Any]:
    """Sign a canonicalized contact bundle payload with Ed25519."""
    derived_pub = ed25519_pub_hex_from_priv(priv_pem)
    if signer_pubkey is not None and signer_pubkey != derived_pub:
        raise ValueError("Provided signer_pubkey does not match private key")
    validate_operator_records(payload["operators"], require_distinct_topology=True)
    message = CONTACT_DOMAIN_PREFIX + canonical_json_bytes(payload)
    signature = ed25519_sign(priv_pem, message)
    return {
        "payload": payload,
        "signer_pubkey": derived_pub,
        "signature": signature,
    }


def verify_contact_bundle(
    bundle: dict[str, Any],
    trusted_pubkeys: set[str],
    *,
    now: datetime | None = None,
    require_founder_retired: bool = False,
) -> dict[str, Any]:
    """Verify Ed25519 signature, signer trust, numeric endpoints and expiry on a contact bundle."""
    if not isinstance(bundle, dict) or "payload" not in bundle:
        raise ValueError("Malformed contact bundle envelope")
    payload = bundle["payload"]
    signer_pubkey = bundle.get("signer_pubkey", "")
    signature = bundle.get("signature", "")

    if signer_pubkey not in trusted_pubkeys:
        raise ValueError(f"Untrusted contact bundle signer key: {signer_pubkey!r}")
    if payload.get("schema") != "dc-contact-bundle-v1":
        raise ValueError(f"Unexpected contact bundle schema: {payload.get('schema')!r}")
    if payload.get("candidate") not in CANDIDATES:
        raise ValueError(f"Unsupported candidate in contact bundle: {payload.get('candidate')!r}")

    charter_key = payload.get("charter_verifying_key", "")
    if len(bytes.fromhex(charter_key)) != 32:
        raise ValueError("Invalid charter_verifying_key")

    message = CONTACT_DOMAIN_PREFIX + canonical_json_bytes(payload)
    ed25519_verify(signer_pubkey, message, signature)

    issued_dt = parse_utc(payload["issued_at"])
    expires_dt = parse_utc(payload["expires_at"])
    if expires_dt <= issued_dt:
        raise ValueError("Contact bundle expires_at must be after issued_at")
    check_now = (now or utc_now()).astimezone(timezone.utc)
    if check_now >= expires_dt:
        raise ValueError(f"Contact bundle expired at {payload['expires_at']}")

    operators = payload.get("operators", [])
    validate_operator_records(operators, require_distinct_topology=True)
    retired = set(payload.get("retired_operators", []))
    active_roles = {op["role"] for op in operators}
    if active_roles & retired:
        raise ValueError("Contact bundle contains a retired operator in active endpoints")

    if require_founder_retired:
        if "founder-a" in active_roles:
            raise ValueError("Founder A is still active in post-founder contact bundle")
        if "founder-a" not in retired:
            raise ValueError("Founder A missing from retired_operators list")
        if not {"operator-b", "operator-c"}.issubset(active_roles):
            raise ValueError("Surviving operators B and C must remain active")

    return payload


def retire_founder_from_bundle(
    bundle: dict[str, Any],
    trusted_pubkeys: set[str],
    signing_priv_pem: Path,
    *,
    retired_role: str = "founder-a",
    now: datetime | None = None,
    ttl_hours: int = 168,
) -> dict[str, Any]:
    """Verify an existing contact bundle, retire an operator and re-sign for survivors."""
    verified_payload = verify_contact_bundle(bundle, trusted_pubkeys, now=now)
    surviving_ops = [op for op in verified_payload["operators"] if op["role"] != retired_role]
    if len(surviving_ops) < 2:
        raise ValueError("At least two surviving operators must remain after retirement")
    retired = list(verified_payload.get("retired_operators", []))
    if retired_role not in retired:
        retired.append(retired_role)

    updated_payload = create_contact_bundle_payload(
        candidate=verified_payload["candidate"],
        app_id=verified_payload["app_id"],
        charter_verifying_key=verified_payload["charter_verifying_key"],
        operators=surviving_ops,
        sequence=int(verified_payload["sequence"]) + 1,
        issued_at=now or utc_now(),
        ttl_hours=ttl_hours,
        retired_operators=retired,
    )
    return sign_contact_bundle(updated_payload, signing_priv_pem)


# ---------------------------------------------------------------------------
# Multi-operator topology & finalist profile generator
# ---------------------------------------------------------------------------


def _build_role_manifest(
    *,
    candidate: str,
    role: str,
    os_user: str,
    endpoint: str | None,
    secondary_port: int | None,
    rpc_port: int | None,
    all_operators: list[dict[str, Any]],
    role_dir: Path,
    app_id: str,
) -> dict[str, Any]:
    """Build deterministic container-agnostic and systemd run manifest for a role."""
    is_post_founder_client = role == "post-founder-client-e"
    visible_operators = (
        [op for op in all_operators if op["role"] != "founder-a"]
        if is_post_founder_client
        else list(all_operators)
    )
    survivor_peers = [op for op in all_operators if op["role"] not in (role, "founder-a")]
    initial_peers = [op for op in all_operators if op["role"] != role]

    state_dir = role_dir / "state"
    secrets_dir = role_dir / "secrets"
    public_dir = role_dir / "public"
    spec = CANDIDATE_SPECS[candidate]

    if candidate == "freenet":
        ws_port = secondary_port or 7599
        if role in OPERATOR_ROLES:
            ip_str, port = parse_numeric_endpoint(endpoint or "")
            gateway_peers = survivor_peers if role != "founder-a" else initial_peers
            argv = [
                "freenet",
                "network",
                "--is-gateway",
                "--skip-load-from-network",
                "--disable-auto-update",
                "--otel-telemetry-enabled=false",
                "--config-dir",
                str(state_dir / "config"),
                "--data-dir",
                str(state_dir / "data"),
                "--log-dir",
                str(state_dir / "log"),
                "--network-address",
                ip_str,
                "--network-port",
                str(port),
                "--public-network-address",
                ip_str,
                "--public-network-port",
                str(port),
                "--ws-api-address",
                "127.0.0.1",
                "--ws-api-port",
                str(ws_port),
                "--transport-keypair",
                str(secrets_dir / "transport-key"),
            ]
            for peer in gateway_peers:
                argv.extend(["--gateway", f"{peer['endpoint']},{peer['transport_pubkey']}"])
        else:
            argv = [
                "freenet",
                "network",
                "--skip-load-from-network",
                "--disable-auto-update",
                "--otel-telemetry-enabled=false",
                "--config-dir",
                str(state_dir / "config"),
                "--data-dir",
                str(state_dir / "data"),
                "--log-dir",
                str(state_dir / "log"),
                "--ws-api-address",
                "127.0.0.1",
                "--ws-api-port",
                str(ws_port),
            ]
            for peer in visible_operators:
                argv.extend(["--gateway", f"{peer['endpoint']},{peer['transport_pubkey']}"])
        runtime_notes = [
            "Local WebSocket API stays bound to 127.0.0.1.",
            "Remote gateway index loading and automatic updates are disabled.",
        ]

    elif candidate == "pear":
        bootstrap_list = ",".join(
            op["endpoint"]
            for op in (
                visible_operators
                if role in CLIENT_ROLES
                else (survivor_peers if role != "founder-a" else all_operators)
            )
        )
        if role in OPERATOR_ROLES:
            ip_str, port = parse_numeric_endpoint(endpoint or "")
            argv = [
                "hyperdht",
                "--bootstrap",
                "--host",
                ip_str,
                "--port",
                str(port),
            ]
            seed_argv = [
                "pear",
                "seed",
                f"pear://{app_id}",
                "--dht-bootstrap",
                bootstrap_list,
            ]
        else:
            argv = [
                "pear",
                "install",
                f"pear://{app_id}",
                "--dht-bootstrap",
                bootstrap_list,
                "--to",
                str(state_dir / "app"),
            ]
            seed_argv = []
        runtime_notes = [
            "Sidecar restart is required whenever --dht-bootstrap endpoints change.",
            "Hypercore 11.41.2 co-steward authority replication uses 2-of-3 quorum.",
        ]

    else:  # urbit
        pill_info = spec["artifacts"][1]
        ship_name = spec["ships"][role]
        pill_path = public_dir / "artifacts" / pill_info["asset"]
        galaxy_source = (
            visible_operators
            if is_post_founder_client
            else [op for op in all_operators if op["role"] != "founder-a"]
            if role != "founder-a"
            else all_operators
        )
        galaxy_override = ",".join(
            f"{op['candidate_meta']['ship']}={op['endpoint']}" for op in galaxy_source
        )
        rpc_target = galaxy_source[0]
        rpc_ip, _ = parse_numeric_endpoint(rpc_target["endpoint"])
        rpc_url = f"http://{rpc_ip}:{rpc_target['candidate_meta']['azimuth_rpc_port']}"
        lens_port = secondary_port or 12329
        if role in OPERATOR_ROLES:
            _, ames_port = parse_numeric_endpoint(endpoint or "")
        else:
            ames_port = (rpc_port or 34330)
        argv = [
            "vere-v4.6-linux-x86_64",
            "-B",
            str(pill_path),
            "-e",
            rpc_url,
            "-H",
            galaxy_override,
            "-p",
            str(ames_port),
            "--http-port",
            str(lens_port),
            str(state_dir / ship_name.lstrip("~")),
        ]
        seed_argv = []
        runtime_notes = [
            f"Pre-verified bootstrap pill SHA-256: {pill_info['sha256']}",
            "Self-hosted Azimuth JSON-RPC (-e) and explicit galaxy overrides (-H) replace bootstrap.urbit.org and roller.urbit.org.",
        ]

    manifest: dict[str, Any] = {
        "schema": "dc-run-manifest-v1",
        "candidate": candidate,
        "profile": spec["profile"],
        "role": role,
        "os_user": os_user,
        "app_id": app_id,
        "dns_free_bootstrap": True,
        "bootstrap_endpoints": [op["endpoint"] for op in (visible_operators if role in CLIENT_ROLES else (survivor_peers if role != "founder-a" else all_operators))],
        "exec_argv": argv,
        "environment": {
            "LC_ALL": "C",
            "TZ": "UTC",
            "DC_DNS_MODE": "files-only-empty-resolv",
            "DC_STATE_DIR": str(state_dir),
        },
        "runtime_notes": runtime_notes,
    }
    if candidate == "pear" and seed_argv:
        manifest["seed_argv"] = seed_argv
    if candidate == "urbit":
        manifest["pill_sha256"] = spec["artifacts"][1]["sha256"]
        manifest["ship"] = spec["ships"][role]
    return manifest


def _render_systemd_unit(manifest: dict[str, Any]) -> str:
    """Render a deterministic systemd unit template from a run manifest."""
    exec_cmd = " ".join(manifest["exec_argv"])
    lines = [
        "[Unit]",
        f"Description=Digital Commonwealth {manifest['profile']} ({manifest['role']})",
        "After=network-online.target",
        "",
        "[Service]",
        "Type=simple",
        f"User={manifest['os_user']}",
        f"WorkingDirectory={manifest['environment']['DC_STATE_DIR']}",
        f"ExecStart={exec_cmd}",
        "Restart=on-failure",
        "RestartSec=5",
        "UMask=0077",
        "NoNewPrivileges=yes",
        "PrivateTmp=yes",
        "ProtectSystem=strict",
        f"ReadWritePaths={manifest['environment']['DC_STATE_DIR']}",
        "",
        "[Install]",
        "WantedBy=multi-user.target",
        "",
    ]
    return "\n".join(lines)


def _render_env_check_script(candidate: str, manifest: dict[str, Any]) -> str:
    """Render a deterministic POSIX shell environment and DNS-denial check script."""
    endpoints = " ".join(manifest["bootstrap_endpoints"])
    artifacts = CANDIDATE_SPECS[candidate]["artifacts"]
    digest_checks = "\n".join(
        f"printf '%s  %s\\n' '{art['sha256']}' '{art['asset']}'"
        for art in artifacts
    )
    return "\n".join([
        "#!/usr/bin/env sh",
        "set -eu",
        f"# Environment verification for {manifest['profile']} ({manifest['role']})",
        "if getent ahosts example.com >/dev/null 2>&1; then",
        "  echo 'FAIL: DNS resolution unexpectedly succeeded in DNS-free check' >&2",
        "  exit 1",
        "fi",
        f"for ep in {endpoints}; do",
        "  case \"$ep\" in",
        "    *[!0-9.:\\[\\]]*) echo \"FAIL: non-numeric endpoint $ep\" >&2; exit 1 ;;",
        "  esac",
        "done",
        "cat <<'EOF' > /dev/null",
        digest_checks,
        "EOF",
        "echo 'OK: DNS-denial control and numeric bootstrap endpoints verified'",
        "",
    ])


def generate_topology_bundle(
    candidate: str,
    output_dir: Path,
    *,
    base_ip: str = "127.0.0.1",
    app_id: str = "commonwealth-hello",
    issued_at: datetime | None = None,
    ttl_hours: int = 168,
) -> dict[str, Any]:
    """Generate a credential-isolated multi-operator bundle for a finalist candidate."""
    if candidate not in CANDIDATES:
        raise ValueError(f"Unsupported finalist candidate: {candidate!r}")
    ipaddress.ip_address(base_ip)
    output_dir.mkdir(parents=True, exist_ok=True)
    spec = CANDIDATE_SPECS[candidate]

    charter_secrets = output_dir / "charter-secrets"
    charter_secrets.mkdir(parents=True, exist_ok=True)
    os.chmod(charter_secrets, 0o700)
    charter_priv = charter_secrets / "charter_ed25519_priv.pem"
    charter_pub_hex = generate_keypair(
        "Ed25519", charter_priv, output_dir / "charter_verifying_key.hex"
    )

    operators: list[dict[str, Any]] = []
    operator_role_dirs: dict[str, Path] = {}
    base_port = int(spec["base_port"])

    for idx, role in enumerate(OPERATOR_ROLES):
        role_dir = output_dir / role
        secrets_dir = role_dir / "secrets"
        public_dir = role_dir / "public"
        state_dir = role_dir / "state"
        for d, mode in ((role_dir, 0o755), (secrets_dir, 0o700), (public_dir, 0o755), (state_dir, 0o700)):
            d.mkdir(parents=True, exist_ok=True)
            os.chmod(d, mode)

        steward_priv = secrets_dir / "steward_ed25519_priv.pem"
        steward_pub = generate_keypair("Ed25519", steward_priv, public_dir / "steward_ed25519_pub.hex")
        admin_ssh_priv = secrets_dir / "admin_ssh_ed25519_priv.pem"
        admin_ssh_pub = generate_keypair("Ed25519", admin_ssh_priv, public_dir / "admin_ssh_pub.hex")
        admin_fingerprint = hashlib.sha256(bytes.fromhex(admin_ssh_pub)).hexdigest()[:16]

        if candidate == "freenet":
            transport_priv = secrets_dir / "transport_x25519_priv.pem"
            transport_pub = generate_keypair("X25519", transport_priv, public_dir / "transport_x25519_pub.hex")
            raw_transport_hex = extract_raw_priv_hex(transport_priv)
            transport_key_file = secrets_dir / "transport-key"
            transport_key_file.write_text(raw_transport_hex + "\n", encoding="utf-8")
            os.chmod(transport_key_file, 0o600)
            secondary_port = int(spec["ws_base_port"]) + idx
            rpc_port = None
        elif candidate == "pear":
            transport_priv = secrets_dir / "dht_ed25519_priv.pem"
            transport_pub = generate_keypair("Ed25519", transport_priv, public_dir / "dht_ed25519_pub.hex")
            auth_priv = secrets_dir / "authority_feed_ed25519_priv.pem"
            auth_pub = generate_keypair("Ed25519", auth_priv, public_dir / "authority_feed_pub.hex")
            secondary_port = int(spec["seed_base_port"]) + idx
            rpc_port = None
        else:  # urbit
            transport_priv = secrets_dir / "ship_network_ed25519_priv.pem"
            transport_pub = generate_keypair("Ed25519", transport_priv, public_dir / "ship_network_pub.hex")
            az_priv = secrets_dir / "azimuth_operator_ed25519_priv.pem"
            az_pub = generate_keypair("Ed25519", az_priv, public_dir / "azimuth_operator_pub.hex")
            secondary_port = int(spec["lens_base_port"]) + idx
            rpc_port = int(spec["rpc_base_port"]) + idx

        endpoint = format_numeric_endpoint(base_ip, base_port + idx)
        domain = DEFAULT_OPERATOR_DOMAINS[role]
        candidate_meta: dict[str, Any] = {}
        if candidate == "freenet":
            candidate_meta = {
                "gateway_descriptor": f"{endpoint},{transport_pub}",
                "ws_api_endpoint": format_numeric_endpoint("127.0.0.1", secondary_port),
            }
        elif candidate == "pear":
            candidate_meta = {
                "authority_feed_pubkey": auth_pub,
                "hypercore_version": spec["hypercore_version"],
                "sidecar_restart_on_bootstrap_change": True,
            }
        else:
            candidate_meta = {
                "ship": spec["ships"][role],
                "pill_sha256": spec["artifacts"][1]["sha256"],
                "azimuth_rpc_port": rpc_port,
                "lens_port": secondary_port,
            }

        op_record = {
            "role": role,
            "os_user": domain["os_user"],
            "admin_domain": domain["admin_domain"],
            "asn": domain["asn"],
            "jurisdiction": domain["jurisdiction"],
            "endpoint": endpoint,
            "steward_pubkey": steward_pub,
            "transport_pubkey": transport_pub,
            "admin_ssh_fingerprint": admin_fingerprint,
            "candidate_meta": candidate_meta,
        }
        operators.append(op_record)
        operator_role_dirs[role] = role_dir

    validate_operator_records(operators, require_distinct_topology=True)

    initial_payload = create_contact_bundle_payload(
        candidate=candidate,
        app_id=app_id,
        charter_verifying_key=charter_pub_hex,
        operators=operators,
        sequence=1,
        issued_at=issued_at,
        ttl_hours=ttl_hours,
        retired_operators=[],
    )
    initial_bundle = sign_contact_bundle(initial_payload, charter_priv)
    write_canonical_json(output_dir / "contact-bundle-v1.json", initial_bundle)

    post_founder_bundle = retire_founder_from_bundle(
        initial_bundle,
        {charter_pub_hex},
        charter_priv,
        retired_role="founder-a",
        now=issued_at,
        ttl_hours=ttl_hours,
    )
    write_canonical_json(output_dir / "contact-bundle-post-founder-v2.json", post_founder_bundle)

    # Write operator public manifests, systemd units, env checks and initial state
    for idx, op in enumerate(operators):
        role = op["role"]
        role_dir = operator_role_dirs[role]
        public_dir = role_dir / "public"
        state_dir = role_dir / "state"
        if candidate == "freenet":
            sec_port = int(spec["ws_base_port"]) + idx
            rpc_p = None
        elif candidate == "pear":
            sec_port = int(spec["seed_base_port"]) + idx
            rpc_p = None
        else:
            sec_port = int(spec["lens_base_port"]) + idx
            rpc_p = int(spec["rpc_base_port"]) + idx

        manifest = _build_role_manifest(
            candidate=candidate,
            role=role,
            os_user=op["os_user"],
            endpoint=op["endpoint"],
            secondary_port=sec_port,
            rpc_port=rpc_p,
            all_operators=operators,
            role_dir=role_dir,
            app_id=app_id,
        )
        write_canonical_json(public_dir / "role-descriptor.json", op)
        write_canonical_json(public_dir / "artifacts.json", {"profile": spec["profile"], "artifacts": spec["artifacts"]})
        write_canonical_json(public_dir / "run-manifest.json", manifest)
        write_canonical_json(public_dir / "contact-bundle.json", initial_bundle)
        if role != "founder-a":
            write_canonical_json(public_dir / "contact-bundle-post-founder.json", post_founder_bundle)

        systemd_dir = public_dir / "systemd"
        systemd_dir.mkdir(parents=True, exist_ok=True)
        unit_path = systemd_dir / f"{role}-{candidate}.service"
        unit_path.write_text(_render_systemd_unit(manifest), encoding="utf-8")

        env_script = public_dir / "env-check.sh"
        env_script.write_text(_render_env_check_script(candidate, manifest), encoding="utf-8")
        os.chmod(env_script, 0o755)

        write_canonical_json(
            state_dir / "node-config.json",
            {
                "role": role,
                "candidate": candidate,
                "profile": spec["profile"],
                "endpoint": op["endpoint"],
                "steward_pubkey": op["steward_pubkey"],
                "transport_pubkey": op["transport_pubkey"],
            },
            mode=0o600,
        )

    # Write clean clients (zero operator credentials, empty state/)
    client_summaries: list[dict[str, Any]] = []
    for c_idx, c_role in enumerate(CLIENT_ROLES):
        role_dir = output_dir / c_role
        secrets_dir = role_dir / "secrets"
        public_dir = role_dir / "public"
        state_dir = role_dir / "state"
        for d, mode in ((role_dir, 0o755), (secrets_dir, 0o700), (public_dir, 0o755), (state_dir, 0o700)):
            d.mkdir(parents=True, exist_ok=True)
            os.chmod(d, mode)

        member_priv = secrets_dir / "member_ed25519_priv.pem"
        member_pub = generate_keypair("Ed25519", member_priv, public_dir / "member_ed25519_pub.hex")
        c_domain = DEFAULT_CLIENT_DOMAINS[c_role]
        sec_port = (
            int(spec["ws_base_port"]) + 10 + c_idx
            if candidate == "freenet"
            else (int(spec["seed_base_port"]) + 10 + c_idx if candidate == "pear" else int(spec["lens_base_port"]) + 10 + c_idx)
        )
        rpc_port = base_port + 10 + c_idx if candidate == "urbit" else None

        manifest = _build_role_manifest(
            candidate=candidate,
            role=c_role,
            os_user=c_domain["os_user"],
            endpoint=None,
            secondary_port=sec_port,
            rpc_port=rpc_port,
            all_operators=operators,
            role_dir=role_dir,
            app_id=app_id,
        )
        c_descriptor = {
            "role": c_role,
            "os_user": c_domain["os_user"],
            "admin_domain": c_domain["admin_domain"],
            "asn": c_domain["asn"],
            "jurisdiction": c_domain["jurisdiction"],
            "member_pubkey": member_pub,
            "has_operator_credentials": False,
        }
        write_canonical_json(public_dir / "role-descriptor.json", c_descriptor)
        write_canonical_json(public_dir / "artifacts.json", {"profile": spec["profile"], "artifacts": spec["artifacts"]})
        write_canonical_json(public_dir / "run-manifest.json", manifest)
        bundle_for_client = post_founder_bundle if c_role == "post-founder-client-e" else initial_bundle
        write_canonical_json(public_dir / "contact-bundle.json", bundle_for_client)

        systemd_dir = public_dir / "systemd"
        systemd_dir.mkdir(parents=True, exist_ok=True)
        (systemd_dir / f"{c_role}-{candidate}.service").write_text(_render_systemd_unit(manifest), encoding="utf-8")

        env_script = public_dir / "env-check.sh"
        env_script.write_text(_render_env_check_script(candidate, manifest), encoding="utf-8")
        os.chmod(env_script, 0o755)
        client_summaries.append(c_descriptor)

    topology = {
        "schema": "dc-topology-v1",
        "candidate": candidate,
        "profile": spec["profile"],
        "track": spec["track"],
        "app_id": app_id,
        "charter_verifying_key": charter_pub_hex,
        "operators": operators,
        "clients": client_summaries,
        "artifacts": spec["artifacts"],
        "isolation_invariants": {
            "shared_admin_keys": False,
            "shared_transport_keys": False,
            "dns_free_numeric_only": True,
            "distinct_asns": len({op["asn"] for op in operators}) == len(operators),
            "distinct_jurisdictions": len({op["jurisdiction"] for op in operators}) == len(operators),
        },
    }
    write_canonical_json(output_dir / "topology.json", topology)
    return topology


# ---------------------------------------------------------------------------
# Deterministic tar + AEAD encrypted off-host cold backup and restore
# ---------------------------------------------------------------------------


def build_deterministic_tar(state_dir: Path) -> tuple[bytes, list[dict[str, Any]]]:
    """Package state_dir into deterministic tar bytes and a sorted file manifest."""
    if not state_dir.is_dir():
        raise ValueError(f"State directory does not exist: {state_dir}")

    entries: list[tuple[str, Path, bool, int]] = []
    for root, dirs, files in os.walk(state_dir, followlinks=False):
        root_path = Path(root)
        dirs.sort()
        files.sort()
        for name in dirs:
            full = root_path / name
            if full.is_symlink():
                raise ValueError(f"Symlinks are not permitted in deterministic state backup: {full}")
            rel = full.relative_to(state_dir).as_posix()
            entries.append((rel, full, True, stat.S_IMODE(full.stat().st_mode)))
        for name in files:
            full = root_path / name
            if full.is_symlink():
                raise ValueError(f"Symlinks are not permitted in deterministic state backup: {full}")
            st = full.stat()
            if not stat.S_ISREG(st.st_mode):
                raise ValueError(f"Unsupported non-regular file in state backup: {full}")
            rel = full.relative_to(state_dir).as_posix()
            entries.append((rel, full, False, stat.S_IMODE(st.st_mode)))

    entries.sort(key=lambda item: item[0])

    buf = io.BytesIO()
    file_records: list[dict[str, Any]] = []
    with tarfile.open(fileobj=buf, mode="w", format=tarfile.PAX_FORMAT) as tf:
        for rel, full, is_dir, mode in entries:
            info = tarfile.TarInfo(name=rel)
            info.uid = 0
            info.gid = 0
            info.uname = ""
            info.gname = ""
            info.mtime = 0
            info.mode = mode
            if is_dir:
                info.type = tarfile.DIRTYPE
                info.size = 0
                tf.addfile(info)
                file_records.append({"path": rel, "type": "dir", "mode": oct(mode), "size": 0, "sha256": ""})
            else:
                data = full.read_bytes()
                info.type = tarfile.REGTYPE
                info.size = len(data)
                tf.addfile(info, io.BytesIO(data))
                file_records.append({
                    "path": rel,
                    "type": "file",
                    "mode": oct(mode),
                    "size": len(data),
                    "sha256": hashlib.sha256(data).hexdigest(),
                })
    return buf.getvalue(), file_records


def backup_store(
    *,
    state_dir: Path,
    output_file: Path,
    passphrase: str,
    operator_priv_pem: Path,
    operator_id: str,
    candidate: str,
    created_at: datetime | None = None,
) -> dict[str, Any]:
    """Create an AEAD-encrypted, Ed25519-signed deterministic cold backup snapshot."""
    if candidate not in CANDIDATES:
        raise ValueError(f"Unsupported candidate: {candidate!r}")
    tar_bytes, file_records = build_deterministic_tar(state_dir)
    archive_sha256 = hashlib.sha256(tar_bytes).hexdigest()
    operator_pub = ed25519_pub_hex_from_priv(operator_priv_pem)

    manifest = {
        "schema": "dc-cold-backup-manifest-v1",
        "operator_id": operator_id,
        "candidate": candidate,
        "created_at": format_utc(created_at or utc_now()),
        "archive_sha256": archive_sha256,
        "archive_size": len(tar_bytes),
        "files": file_records,
    }
    manifest_sig = ed25519_sign(
        operator_priv_pem, BACKUP_MANIFEST_DOMAIN_PREFIX + canonical_json_bytes(manifest)
    )
    inner_meta = canonical_json_bytes({
        "manifest": manifest,
        "operator_pubkey": operator_pub,
        "signature": manifest_sig,
    })
    inner_plain = zlib.compress(struct.pack(">I", len(inner_meta)) + inner_meta + tar_bytes, level=6)

    salt = os.urandom(16)
    nonce = os.urandom(12)
    aead_key = derive_backup_key(passphrase, salt)
    sealed_len = len(inner_plain) + 16
    header = struct.pack(
        BACKUP_HEADER_FMT,
        BACKUP_MAGIC,
        BACKUP_VERSION,
        BACKUP_SCRYPT_N,
        BACKUP_SCRYPT_R,
        BACKUP_SCRYPT_P,
        salt,
        nonce,
        sealed_len,
    )
    sealed = chacha20_poly1305_seal(aead_key, nonce, inner_plain, aad=header)

    output_file.parent.mkdir(parents=True, exist_ok=True)
    output_file.write_bytes(header + sealed)
    os.chmod(output_file, 0o600)

    return {
        "snapshot_file": str(output_file),
        "snapshot_bytes": len(header) + len(sealed),
        "operator_id": operator_id,
        "operator_pubkey": operator_pub,
        "archive_sha256": archive_sha256,
        "file_count": sum(1 for item in file_records if item["type"] == "file"),
    }


def _safe_extract_tar(tar_bytes: bytes, target_dir: Path) -> None:
    """Safely extract deterministic tar entries into an empty clean directory."""
    resolved_root = target_dir.resolve()
    with tarfile.open(fileobj=io.BytesIO(tar_bytes), mode="r:*") as tf:
        for member in tf.getmembers():
            rel_path = Path(member.name)
            if rel_path.is_absolute() or ".." in rel_path.parts:
                raise ValueError(f"Unsafe tar entry path rejected: {member.name!r}")
            dest = (resolved_root / rel_path).resolve()
            if dest != resolved_root and not dest.is_relative_to(resolved_root):
                raise ValueError(f"Tar path traversal rejected: {member.name!r}")
            if member.isdir():
                dest.mkdir(parents=True, exist_ok=True)
                os.chmod(dest, member.mode & 0o777)
            elif member.isfile():
                dest.parent.mkdir(parents=True, exist_ok=True)
                extracted = tf.extractfile(member)
                if extracted is None:
                    raise ValueError(f"Missing file stream for {member.name!r}")
                dest.write_bytes(extracted.read())
                os.chmod(dest, member.mode & 0o777)
            else:
                raise ValueError(f"Unsupported tar entry type for {member.name!r}")


def restore_store(
    *,
    snapshot_file: Path,
    target_dir: Path,
    passphrase: str,
    trusted_operator_pubkeys: set[str],
) -> dict[str, Any]:
    """Authenticate, decrypt, signature-verify and cold-restore an encrypted backup onto a clean directory."""
    raw = snapshot_file.read_bytes()
    if len(raw) < BACKUP_HEADER_SIZE + 16:
        raise ValueError("Encrypted backup file is truncated")
    header = raw[:BACKUP_HEADER_SIZE]
    magic, version, n, r, p, salt, nonce, sealed_len = struct.unpack(BACKUP_HEADER_FMT, header)
    if magic != BACKUP_MAGIC or version != BACKUP_VERSION:
        raise ValueError("Invalid encrypted backup header magic or version")
    sealed = raw[BACKUP_HEADER_SIZE:]
    if len(sealed) != sealed_len:
        raise ValueError("Encrypted backup payload length mismatch")

    aead_key = derive_backup_key(passphrase, salt, n=n, r=r, p=p)
    compressed_plain = chacha20_poly1305_open(aead_key, nonce, sealed, aad=header)
    try:
        inner_plain = zlib.decompress(compressed_plain)
    except zlib.error as exc:
        raise ValueError("Corrupt compressed payload inside backup") from exc

    if len(inner_plain) < 4:
        raise ValueError("Corrupt backup frame")
    (meta_len,) = struct.unpack(">I", inner_plain[:4])
    if len(inner_plain) < 4 + meta_len:
        raise ValueError("Corrupt backup metadata frame")
    meta = json.loads(inner_plain[4 : 4 + meta_len].decode("utf-8"))
    tar_bytes = inner_plain[4 + meta_len :]

    manifest = meta["manifest"]
    operator_pubkey = meta["operator_pubkey"]
    signature = meta["signature"]
    if operator_pubkey not in trusted_operator_pubkeys:
        raise ValueError(f"Untrusted backup manifest signer: {operator_pubkey!r}")
    ed25519_verify(operator_pubkey, BACKUP_MANIFEST_DOMAIN_PREFIX + canonical_json_bytes(manifest), signature)

    actual_tar_sha256 = hashlib.sha256(tar_bytes).hexdigest()
    if actual_tar_sha256 != manifest["archive_sha256"]:
        raise ValueError("Decrypted archive SHA-256 mismatch against signed manifest")

    if target_dir.exists():
        if not target_dir.is_dir():
            raise ValueError(f"Target restore path is not a directory: {target_dir}")
        if any(target_dir.iterdir()):
            raise ValueError(f"Target cold-restore directory must be empty: {target_dir}")
    else:
        target_dir.mkdir(parents=True, exist_ok=True)
    os.chmod(target_dir, 0o700)

    _safe_extract_tar(tar_bytes, target_dir)

    restored_tar_bytes, restored_records = build_deterministic_tar(target_dir)
    restored_sha256 = hashlib.sha256(restored_tar_bytes).hexdigest()
    if restored_sha256 != manifest["archive_sha256"] or restored_records != manifest["files"]:
        raise ValueError("Post-restore verification mismatch against signed manifest")

    return {
        "restored_dir": str(target_dir),
        "operator_id": manifest["operator_id"],
        "candidate": manifest["candidate"],
        "archive_sha256": restored_sha256,
        "verified_byte_identical": True,
        "file_count": sum(1 for item in restored_records if item["type"] == "file"),
    }


def verify_zero_plaintext_leakage(
    snapshot_file: Path,
    state_dir: Path,
    extra_forbidden_tokens: list[str] | None = None,
) -> dict[str, Any]:
    """Scan an encrypted snapshot file to verify zero plaintext paths or state strings leak."""
    blob = snapshot_file.read_bytes()
    forbidden: list[bytes] = [
        b"dc-cold-backup-manifest-v1",
        b"archive_sha256",
        b"operator_pubkey",
    ]
    for token in extra_forbidden_tokens or []:
        if len(token) >= 6:
            forbidden.append(token.encode("utf-8"))

    for root, _, files in os.walk(state_dir, followlinks=False):
        for name in files:
            full = Path(root) / name
            rel = full.relative_to(state_dir).as_posix()
            if len(rel) >= 6:
                forbidden.append(rel.encode("utf-8"))
            raw_content = full.read_bytes()
            if len(raw_content) >= 8:
                forbidden.append(raw_content[:32])
                for line in raw_content.splitlines():
                    stripped = line.strip()
                    if len(stripped) >= 8:
                        forbidden.append(stripped)

    leaked = [item.decode("utf-8", errors="replace") for item in forbidden if item and item in blob]
    if leaked:
        raise ValueError(f"Plaintext leakage detected in encrypted snapshot: {leaked}")
    return {"snapshot_file": str(snapshot_file), "checked_tokens": len(forbidden), "plaintext_leakage": False}


# ---------------------------------------------------------------------------
# Secret hygiene & isolation auditor
# ---------------------------------------------------------------------------


def _collect_secret_materials(secrets_dir: Path) -> list[bytes]:
    """Extract secret PEM lines and raw hex key material from secrets_dir for leak scanning."""
    materials: list[bytes] = []
    if not secrets_dir.is_dir():
        return materials
    for path in sorted(secrets_dir.rglob("*")):
        if not path.is_file():
            continue
        raw = path.read_bytes()
        for line in raw.splitlines():
            stripped = line.strip()
            if len(stripped) >= 24 and not stripped.startswith(b"-----"):
                materials.append(stripped)
        if path.suffix == ".pem":
            try:
                raw_hex = extract_raw_priv_hex(path).encode("utf-8")
                materials.append(raw_hex)
            except Exception:
                pass
    return materials


def audit_operator_dir(operator_dir: Path, public_dir: Path | None = None) -> dict[str, Any]:
    """Audit an operator or client bundle for mode 0700 secret separation and zero private-key leakage."""
    findings: list[str] = []
    secrets_dir = operator_dir / "secrets"
    target_public = public_dir or (operator_dir / "public")

    if secrets_dir.exists():
        sec_mode = stat.S_IMODE(secrets_dir.stat().st_mode)
        if sec_mode != 0o700:
            findings.append(f"Secret directory {secrets_dir} has mode {oct(sec_mode)}, expected 0o700")
        for item in sorted(secrets_dir.rglob("*")):
            if item.is_file():
                fmode = stat.S_IMODE(item.stat().st_mode)
                if fmode & 0o077:
                    findings.append(f"Secret file {item} has overly permissive mode {oct(fmode)}")

    if not target_public.is_dir():
        findings.append(f"Public export directory missing: {target_public}")
        raise ValueError("; ".join(findings))

    pub_mode = stat.S_IMODE(target_public.stat().st_mode)
    if pub_mode & 0o002:
        findings.append(f"Public directory {target_public} is world-writable ({oct(pub_mode)})")

    secret_materials = _collect_secret_materials(secrets_dir)
    scanned_files = 0

    for item in sorted(target_public.rglob("*")):
        if item.is_symlink():
            findings.append(f"Symlink prohibited inside public export bundle: {item}")
            continue
        if not item.is_file():
            continue
        scanned_files += 1
        name_lower = item.name.lower()
        if name_lower in FORBIDDEN_SECRET_FILENAMES or any(name_lower.endswith(suf) for suf in FORBIDDEN_SECRET_SUFFIXES):
            findings.append(f"Secret-named file leaked into public export bundle: {item}")
        data = item.read_bytes()
        for marker in FORBIDDEN_PRIVATE_MARKERS:
            if marker in data:
                findings.append(f"Private key PEM header ({marker.decode()}) leaked in {item}")
        for material in secret_materials:
            if material in data:
                findings.append(f"Private key byte/hex material leaked in {item}")

    if findings:
        raise ValueError("Secret hygiene audit failed: " + "; ".join(findings))

    return {
        "operator_dir": str(operator_dir),
        "public_dir": str(target_public),
        "secrets_mode_0700": secrets_dir.exists(),
        "scanned_public_files": scanned_files,
        "status": "PASS",
    }


# ---------------------------------------------------------------------------
# Founder-decommissioning preflight check
# ---------------------------------------------------------------------------


def preflight_decommission(
    deployment_dir: Path,
    *,
    trusted_pubkeys: set[str] | None = None,
    now: datetime | None = None,
) -> dict[str, Any]:
    """Verify multi-operator readiness to permanently decommission Founder A."""
    topology_path = deployment_dir / "topology.json"
    topology = json.loads(topology_path.read_text(encoding="utf-8"))
    charter_key = topology["charter_verifying_key"]
    trusted = set(trusted_pubkeys or {charter_key})

    # 1. Verify secret hygiene across all generated roles
    audits = [audit_operator_dir(deployment_dir / role) for role in ALL_ROLES]

    # 2. Verify post-founder signed contact bundle excludes Founder A and keeps B & C
    post_bundle_path = deployment_dir / "contact-bundle-post-founder-v2.json"
    post_bundle = json.loads(post_bundle_path.read_text(encoding="utf-8"))
    verified_post = verify_contact_bundle(
        post_bundle, trusted, now=now, require_founder_retired=True
    )

    # 3. Verify post-founder-client-e has zero references to Founder A endpoints or keys
    founder_op = next(op for op in topology["operators"] if op["role"] == "founder-a")
    forbidden_founder_tokens = [
        founder_op["endpoint"],
        founder_op["steward_pubkey"],
        founder_op["transport_pubkey"],
        founder_op["admin_ssh_fingerprint"],
    ]
    if "ship" in founder_op.get("candidate_meta", {}):
        forbidden_founder_tokens.append(founder_op["candidate_meta"]["ship"])

    client_e_public = deployment_dir / "post-founder-client-e" / "public"
    for item in sorted(client_e_public.rglob("*")):
        if item.is_file():
            text = item.read_text(encoding="utf-8", errors="replace")
            for tok in forbidden_founder_tokens:
                if tok in text:
                    raise ValueError(
                        f"Post-founder client {item} still references retired Founder A token {tok!r}"
                    )

    # 4. Verify surviving operator B and C run manifests bootstrap without Founder A
    for survivor in ("operator-b", "operator-c"):
        manifest = json.loads(
            (deployment_dir / survivor / "public" / "run-manifest.json").read_text(encoding="utf-8")
        )
        if founder_op["endpoint"] in manifest["bootstrap_endpoints"]:
            raise ValueError(f"Surviving {survivor} still lists Founder A endpoint in bootstrap_endpoints")

    return {
        "candidate": topology["candidate"],
        "profile": topology["profile"],
        "surviving_operators": [op["role"] for op in verified_post["operators"]],
        "retired_operators": verified_post["retired_operators"],
        "audited_roles": len(audits),
        "post_founder_client_isolated": True,
        "decommission_ready": True,
    }


# ---------------------------------------------------------------------------
# CLI entrypoint
# ---------------------------------------------------------------------------


def _resolve_passphrase(args: argparse.Namespace) -> str:
    if getattr(args, "passphrase_file", None):
        return Path(args.passphrase_file).read_text(encoding="utf-8").rstrip("\r\n")
    if getattr(args, "passphrase_env", None):
        val = os.environ.get(args.passphrase_env)
        if not val:
            raise ValueError(f"Environment variable {args.passphrase_env!r} is unset or empty")
        return val
    if getattr(args, "passphrase", None):
        return args.passphrase
    raise ValueError("Provide --passphrase, --passphrase-file or --passphrase-env")


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="reference_deployment.py",
        description="Digital Commonwealth Phase 1 reference deployment CLI",
    )
    sub = parser.add_subparsers(dest="command", required=True)

    p_gen = sub.add_parser("generate-topology", help="Generate multi-operator deployment bundles")
    p_gen.add_argument("--candidate", required=True, choices=CANDIDATES)
    p_gen.add_argument("--output-dir", required=True, type=Path)
    p_gen.add_argument("--base-ip", default="127.0.0.1")
    p_gen.add_argument("--app-id", default="commonwealth-hello")

    p_sign = sub.add_parser("sign-contact-bundle", help="Sign a contact bundle payload JSON")
    p_sign.add_argument("--input", required=True, type=Path)
    p_sign.add_argument("--privkey", required=True, type=Path)
    p_sign.add_argument("--output", required=True, type=Path)

    p_ver = sub.add_parser("verify-contact-bundle", help="Verify a signed contact bundle JSON")
    p_ver.add_argument("--bundle", required=True, type=Path)
    p_ver.add_argument("--trusted-key", required=True, action="append", dest="trusted_keys")
    p_ver.add_argument("--now", default=None)
    p_ver.add_argument("--require-founder-retired", action="store_true")

    p_retire = sub.add_parser("retire-founder-bundle", help="Retire Founder A and re-sign bundle")
    p_retire.add_argument("--bundle", required=True, type=Path)
    p_retire.add_argument("--trusted-key", required=True, action="append", dest="trusted_keys")
    p_retire.add_argument("--privkey", required=True, type=Path)
    p_retire.add_argument("--output", required=True, type=Path)
    p_retire.add_argument("--retire-role", default="founder-a")
    p_retire.add_argument("--now", default=None)
    p_retire.add_argument("--ttl-hours", type=int, default=168)

    p_bak = sub.add_parser("backup-store", help="Create encrypted signed cold backup of state directory")
    p_bak.add_argument("--state-dir", required=True, type=Path)
    p_bak.add_argument("--output", required=True, type=Path)
    p_bak.add_argument("--privkey", required=True, type=Path)
    p_bak.add_argument("--operator-id", required=True)
    p_bak.add_argument("--candidate", required=True, choices=CANDIDATES)
    p_bak.add_argument("--passphrase", default=None)
    p_bak.add_argument("--passphrase-file", default=None)
    p_bak.add_argument("--passphrase-env", default=None)

    p_res = sub.add_parser("restore-store", help="Verify and cold-restore encrypted backup onto clean directory")
    p_res.add_argument("--snapshot", required=True, type=Path)
    p_res.add_argument("--target-dir", required=True, type=Path)
    p_res.add_argument("--trusted-key", required=True, action="append", dest="trusted_keys")
    p_res.add_argument("--passphrase", default=None)
    p_res.add_argument("--passphrase-file", default=None)
    p_res.add_argument("--passphrase-env", default=None)

    p_aud = sub.add_parser("audit-operator-dir", help="Audit mode 0700 secret isolation and public export hygiene")
    p_aud.add_argument("--operator-dir", required=True, type=Path)
    p_aud.add_argument("--public-dir", default=None, type=Path)

    p_pre = sub.add_parser("preflight-decommission", help="Run founder-decommissioning preflight checks")
    p_pre.add_argument("--deployment-dir", required=True, type=Path)
    p_pre.add_argument("--now", default=None)

    return parser


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    try:
        if args.command == "generate-topology":
            result = generate_topology_bundle(
                args.candidate, args.output_dir, base_ip=args.base_ip, app_id=args.app_id
            )
        elif args.command == "sign-contact-bundle":
            payload = json.loads(args.input.read_text(encoding="utf-8"))
            signed = sign_contact_bundle(payload, args.privkey)
            write_canonical_json(args.output, signed)
            result = {"signed_bundle": str(args.output), "signer_pubkey": signed["signer_pubkey"]}
        elif args.command == "verify-contact-bundle":
            bundle = json.loads(args.bundle.read_text(encoding="utf-8"))
            now_dt = parse_utc(args.now) if args.now else None
            verified = verify_contact_bundle(
                bundle,
                set(args.trusted_keys),
                now=now_dt,
                require_founder_retired=args.require_founder_retired,
            )
            result = {
                "verified": True,
                "candidate": verified["candidate"],
                "sequence": verified["sequence"],
                "operators": [op["role"] for op in verified["operators"]],
                "retired_operators": verified["retired_operators"],
            }
        elif args.command == "retire-founder-bundle":
            bundle = json.loads(args.bundle.read_text(encoding="utf-8"))
            now_dt = parse_utc(args.now) if args.now else None
            updated = retire_founder_from_bundle(
                bundle,
                set(args.trusted_keys),
                args.privkey,
                retired_role=args.retire_role,
                now=now_dt,
                ttl_hours=args.ttl_hours,
            )
            write_canonical_json(args.output, updated)
            result = {
                "updated_bundle": str(args.output),
                "sequence": updated["payload"]["sequence"],
                "surviving_operators": [op["role"] for op in updated["payload"]["operators"]],
                "retired_operators": updated["payload"]["retired_operators"],
            }
        elif args.command == "backup-store":
            passphrase = _resolve_passphrase(args)
            result = backup_store(
                state_dir=args.state_dir,
                output_file=args.output,
                passphrase=passphrase,
                operator_priv_pem=args.privkey,
                operator_id=args.operator_id,
                candidate=args.candidate,
            )
        elif args.command == "restore-store":
            passphrase = _resolve_passphrase(args)
            result = restore_store(
                snapshot_file=args.snapshot,
                target_dir=args.target_dir,
                passphrase=passphrase,
                trusted_operator_pubkeys=set(args.trusted_keys),
            )
        elif args.command == "audit-operator-dir":
            result = audit_operator_dir(args.operator_dir, public_dir=args.public_dir)
        elif args.command == "preflight-decommission":
            now_dt = parse_utc(args.now) if args.now else None
            result = preflight_decommission(args.deployment_dir, now=now_dt)
        else:
            parser.error(f"Unknown command: {args.command}")
            return 2
    except Exception as exc:
        print(json.dumps({"error": str(exc)}, sort_keys=True), file=sys.stderr)
        return 1

    print(json.dumps(result, indent=2, sort_keys=True))
    return 0


if __name__ == "__main__":
    sys.exit(main())
