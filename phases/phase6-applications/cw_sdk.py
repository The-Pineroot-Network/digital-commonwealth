#!/usr/bin/env python3
"""Digital Commonwealth Phase 6 Reference 8-Capability Builder SDK (cw_sdk).

ADR 0001 ratifies Pear / Hypercore as the primary foundation (with an optional
Urbit %commonwealth companion bridge), while all three finalist adapters remain
active in this reference SDK for portability and regression testing. No hosting
provider, legal structure or permanent member application has been selected.

Dependencies: Python 3 standard library and the OpenSSL CLI only.
"""

from __future__ import annotations

import base64
from dataclasses import dataclass, field
from datetime import datetime, timezone
import hashlib
import hmac
import io
import json
import os
from pathlib import Path
import struct
import subprocess
import tarfile
import tempfile
from typing import Any, Callable
import uuid


SDK_VERSION = "0.6.0-poc"
API_VERSION = "v1"
FOUNDATION_STATUS = "RATIFIED_PEAR_HYPERCORE_ADR_0001"

ED25519_SPKI_PREFIX = bytes.fromhex("302a300506032b6570032100")
X25519_SPKI_PREFIX = bytes.fromhex("302a300506032b656e032100")

ALL_CAPABILITY_APIS = (
    "IdentityAPI",
    "AuthorizationAPI",
    "StorageAPI",
    "CommunicationsAPI",
    "PublishingAPI",
    "FederationAPI",
    "EventAPI",
    "ApplicationDiscoveryAPI",
)


class CommonwealthSDKError(Exception):
    """Base error raised by the Phase 6 Reference Builder SDK."""


class PermissionDeniedError(CommonwealthSDKError):
    """Raised when an application lacks or lost a required capability grant."""


class UserConsentRequiredError(PermissionDeniedError):
    """Raised when sensitive authorization is attempted without user approval."""


class NamespaceViolationError(PermissionDeniedError):
    """Raised when an application attempts to cross its storage sandbox."""


class SignatureVerificationError(CommonwealthSDKError):
    """Raised when Ed25519 signature or digest verification fails."""


class DecryptionError(CommonwealthSDKError):
    """Raised when AEAD decryption or key derivation fails."""


class IdentityNotFoundError(CommonwealthSDKError):
    """Raised when a federated member identity cannot be resolved."""


class FederationUnavailableError(CommonwealthSDKError):
    """Raised when no surviving operator node can serve the request."""


class SecurityPolicyError(CommonwealthSDKError):
    """Raised when an application or extension policy invariant is violated."""


def utc_now_iso() -> str:
    """Return the current UTC timestamp in ISO-8601 format."""
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat()


def canonical_json(data: Any) -> bytes:
    """Serialize data into deterministic canonical UTF-8 JSON bytes."""
    return json.dumps(
        data,
        sort_keys=True,
        separators=(",", ":"),
        ensure_ascii=False,
    ).encode("utf-8")


def sha256_hex(data: bytes) -> str:
    """Compute lowercase hexadecimal SHA-256 digest."""
    return hashlib.sha256(data).hexdigest()


# ---------------------------------------------------------------------------
# RFC 8439 ChaCha20-Poly1305 + RFC 5869 HKDF-SHA256 + OpenSSL Ed25519/X25519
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
        raise ValueError("ChaCha20 requires a 32-byte key and 12-byte nonce")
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
        for idx, byte in enumerate(chunk):
            out[offset + idx] = byte ^ block[idx]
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
    """Encrypt and authenticate plaintext with RFC 8439 ChaCha20-Poly1305."""
    otk = _chacha20_block(key, 0, nonce)[:32]
    ciphertext = _chacha20_xor(key, 1, nonce, plaintext)
    mac_input = (
        aad
        + _pad16(aad)
        + ciphertext
        + _pad16(ciphertext)
        + struct.pack("<QQ", len(aad), len(ciphertext))
    )
    return ciphertext + _poly1305_mac(otk, mac_input)


def chacha20_poly1305_open(key: bytes, nonce: bytes, sealed: bytes, aad: bytes) -> bytes:
    """Verify Poly1305 tag and decrypt RFC 8439 ChaCha20-Poly1305 ciphertext."""
    if len(sealed) < 16:
        raise DecryptionError("Ciphertext shorter than 16-byte Poly1305 tag")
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
        raise DecryptionError("AEAD authentication tag mismatch")
    return _chacha20_xor(key, 1, nonce, ciphertext)


def hkdf_sha256(salt: bytes, ikm: bytes, info: bytes, length: int = 32) -> bytes:
    """Derive key material using RFC 5869 HKDF-SHA256."""
    actual_salt = salt if salt else b"\x00" * 32
    prk = hmac.new(actual_salt, ikm, hashlib.sha256).digest()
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


def openssl_generate_keypair(algorithm: str, priv_pem: Path) -> str:
    """Generate an Ed25519 or X25519 keypair via OpenSSL CLI; return raw 32-byte pubkey hex."""
    priv_pem.parent.mkdir(parents=True, exist_ok=True)
    _run_openssl(["genpkey", "-algorithm", algorithm, "-out", str(priv_pem)])
    os.chmod(priv_pem, 0o600)
    with tempfile.TemporaryDirectory() as tmp:
        der_path = Path(tmp, "pub.der")
        _run_openssl(["pkey", "-in", str(priv_pem), "-pubout", "-outform", "DER", "-out", str(der_path)])
        raw_pub = der_path.read_bytes()[-32:]
        if len(raw_pub) != 32:
            raise RuntimeError(f"Unexpected {algorithm} public key length")
        return raw_pub.hex()


def openssl_ed25519_sign(priv_pem: Path, message: bytes) -> str:
    """Sign raw bytes with Ed25519 private PEM using OpenSSL CLI."""
    with tempfile.TemporaryDirectory() as tmp:
        msg_path = Path(tmp, "msg.bin")
        sig_path = Path(tmp, "sig.bin")
        msg_path.write_bytes(message)
        _run_openssl([
            "pkeyutl", "-sign", "-inkey", str(priv_pem), "-rawin",
            "-in", str(msg_path), "-out", str(sig_path),
        ])
        return sig_path.read_bytes().hex()


def openssl_ed25519_verify(pub_hex: str, message: bytes, sig_hex: str) -> None:
    """Verify Ed25519 signature over raw bytes using OpenSSL CLI."""
    try:
        raw_pub = bytes.fromhex(pub_hex)
        raw_sig = bytes.fromhex(sig_hex)
    except ValueError as exc:
        raise SignatureVerificationError("Malformed Ed25519 hex encoding") from exc
    if len(raw_pub) != 32 or len(raw_sig) != 64:
        raise SignatureVerificationError("Invalid Ed25519 key or signature length")
    with tempfile.TemporaryDirectory() as tmp:
        pub_der = Path(tmp, "pub.der")
        msg_path = Path(tmp, "msg.bin")
        sig_path = Path(tmp, "sig.bin")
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
            raise SignatureVerificationError(
                proc.stderr.strip() or proc.stdout.strip() or "Ed25519 verification failed"
            )


def openssl_x25519_derive(priv_pem: Path, peer_pub_hex: str) -> bytes:
    """Derive 32-byte X25519 shared secret using OpenSSL CLI."""
    try:
        raw_peer = bytes.fromhex(peer_pub_hex)
    except ValueError as exc:
        raise DecryptionError("Malformed X25519 public key hex") from exc
    if len(raw_peer) != 32:
        raise DecryptionError("X25519 public key must be 32 bytes")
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
            raise DecryptionError("Derived X25519 secret must be 32 bytes")
        return secret


def _strip_sig(payload: dict[str, Any]) -> dict[str, Any]:
    return {k: v for k, v in payload.items() if k != "signature"}


# ---------------------------------------------------------------------------
# Pluggable Finalist Backend Adapters (Freenet, Pear / Hypercore, Urbit)
# ---------------------------------------------------------------------------


@dataclass
class OperatorNodeState:
    """Isolated state held by one autonomous operator node."""

    operator_id: str
    endpoint: str
    is_founder: bool = False
    online: bool = True
    identities: dict[str, dict[str, Any]] = field(default_factory=dict)
    storage: dict[str, dict[str, Any]] = field(default_factory=dict)
    mailboxes: dict[str, list[dict[str, Any]]] = field(default_factory=dict)
    publications: dict[str, dict[str, Any]] = field(default_factory=dict)
    artifacts: dict[str, dict[str, Any]] = field(default_factory=dict)
    manifests: dict[str, dict[str, Any]] = field(default_factory=dict)
    attestations: dict[str, list[dict[str, Any]]] = field(default_factory=dict)


class BackendAdapter:
    """Abstract substrate interface for the three approved Round 4 finalists."""

    name: str = "abstract"
    track: str = "unassigned"
    foundation_status: str = FOUNDATION_STATUS
    minimum_surviving_nodes: int = 1

    def __init__(self, state_dir: Path, operators: list[dict[str, Any]] | None = None) -> None:
        self.state_dir = Path(state_dir)
        self.state_dir.mkdir(parents=True, exist_ok=True)
        self.nodes: dict[str, OperatorNodeState] = {}
        default_ops = operators or [
            {"operator_id": "operator-a", "endpoint": "10.60.1.11:9001", "is_founder": True},
            {"operator_id": "operator-b", "endpoint": "10.60.2.12:9002", "is_founder": False},
            {"operator_id": "operator-c", "endpoint": "10.60.3.13:9003", "is_founder": False},
        ]
        for op in default_ops:
            self.register_operator(
                operator_id=op["operator_id"],
                endpoint=op["endpoint"],
                is_founder=bool(op.get("is_founder", False)),
            )

    def register_operator(self, operator_id: str, endpoint: str, is_founder: bool = False) -> dict[str, Any]:
        node = OperatorNodeState(operator_id=operator_id, endpoint=endpoint, is_founder=is_founder)
        # Seed from an online peer if joining an existing federation.
        peers = self._online_nodes()
        if peers:
            donor = peers[0]
            node.identities = json.loads(json.dumps(donor.identities))
            node.storage = json.loads(json.dumps(donor.storage))
            node.mailboxes = json.loads(json.dumps(donor.mailboxes))
            node.publications = json.loads(json.dumps(donor.publications))
            node.artifacts = json.loads(json.dumps(donor.artifacts))
            node.manifests = json.loads(json.dumps(donor.manifests))
            node.attestations = json.loads(json.dumps(donor.attestations))
        self.nodes[operator_id] = node
        self._persist_node(node)
        return self.describe_operator(operator_id)

    def set_operator_status(self, operator_id: str, online: bool) -> None:
        if operator_id not in self.nodes:
            raise FederationUnavailableError(f"Unknown operator {operator_id}")
        self.nodes[operator_id].online = online

    def remove_operator(self, operator_id: str) -> None:
        """Simulate permanent loss of an operator (for example founder removal)."""
        if operator_id not in self.nodes:
            raise FederationUnavailableError(f"Unknown operator {operator_id}")
        del self.nodes[operator_id]
        node_file = self.state_dir / f"{self.name}_{operator_id}.json"
        if node_file.exists():
            node_file.unlink()

    def _online_nodes(self) -> list[OperatorNodeState]:
        return [node for node in self.nodes.values() if node.online]

    def _require_survivors(self) -> list[OperatorNodeState]:
        online = self._online_nodes()
        if not online:
            raise FederationUnavailableError(f"No online operators remain on {self.name}")
        return online

    def describe_operator(self, operator_id: str) -> dict[str, Any]:
        node = self.nodes[operator_id]
        return {
            "operator_id": node.operator_id,
            "endpoint": node.endpoint,
            "is_founder": node.is_founder,
            "online": node.online,
            "backend": self.name,
            "track": self.track,
        }

    def list_operators(self) -> list[dict[str, Any]]:
        return [self.describe_operator(op_id) for op_id in sorted(self.nodes)]

    def format_member_address(self, member_id: str, ed25519_pub: str) -> str:
        """Return a substrate-idiomatic member address."""
        return f"{self.name}://{member_id}@{ed25519_pub[:16]}"

    def _wrap_storage_record(self, namespace_key: str, payload: dict[str, Any], seq: int) -> dict[str, Any]:
        return {
            "backend": self.name,
            "namespace_key": namespace_key,
            "seq": seq,
            "payload": payload,
        }

    def _persist_node(self, node: OperatorNodeState) -> None:
        node_path = self.state_dir / f"{self.name}_{node.operator_id}.json"
        snapshot = {
            "operator_id": node.operator_id,
            "endpoint": node.endpoint,
            "is_founder": node.is_founder,
            "identities": node.identities,
            "storage": node.storage,
            "mailboxes": node.mailboxes,
            "publications": node.publications,
            "artifacts": node.artifacts,
            "manifests": node.manifests,
            "attestations": node.attestations,
        }
        node_path.write_text(json.dumps(snapshot, sort_keys=True, indent=2), encoding="utf-8")

    # -- Replicated substrate operations --

    def put_identity(self, record: dict[str, Any]) -> None:
        nodes = self._require_survivors()
        for node in nodes:
            node.identities[record["member_id"]] = json.loads(json.dumps(record))
            self._persist_node(node)

    def get_identity(self, member_id: str, operator_id: str | None = None) -> dict[str, Any] | None:
        node = self._select_read_node(operator_id)
        rec = node.identities.get(member_id)
        return json.loads(json.dumps(rec)) if rec is not None else None

    def list_identities(self, operator_id: str | None = None) -> list[dict[str, Any]]:
        node = self._select_read_node(operator_id)
        return [json.loads(json.dumps(v)) for v in node.identities.values()]

    def put_storage(self, namespace_key: str, payload: dict[str, Any]) -> dict[str, Any]:
        nodes = self._require_survivors()
        existing = nodes[0].storage.get(namespace_key)
        next_seq = (existing["seq"] + 1) if existing else 1
        wrapped = self._wrap_storage_record(namespace_key, json.loads(json.dumps(payload)), next_seq)
        for node in nodes:
            node.storage[namespace_key] = json.loads(json.dumps(wrapped))
            self._persist_node(node)
        return wrapped

    def get_storage(self, namespace_key: str, operator_id: str | None = None) -> dict[str, Any] | None:
        node = self._select_read_node(operator_id)
        rec = node.storage.get(namespace_key)
        return json.loads(json.dumps(rec)) if rec is not None else None

    def list_storage(self, prefix: str, operator_id: str | None = None) -> dict[str, dict[str, Any]]:
        node = self._select_read_node(operator_id)
        return {
            k: json.loads(json.dumps(v))
            for k, v in node.storage.items()
            if k.startswith(prefix)
        }

    def delete_storage(self, namespace_key: str) -> bool:
        nodes = self._require_survivors()
        deleted = False
        for node in nodes:
            if namespace_key in node.storage:
                del node.storage[namespace_key]
                deleted = True
                self._persist_node(node)
        return deleted

    def deliver_message(self, recipient_id: str, envelope: dict[str, Any]) -> None:
        nodes = self._require_survivors()
        for node in nodes:
            box = node.mailboxes.setdefault(recipient_id, [])
            box.append(json.loads(json.dumps(envelope)))
            self._persist_node(node)

    def fetch_messages(self, recipient_id: str, operator_id: str | None = None) -> list[dict[str, Any]]:
        node = self._select_read_node(operator_id)
        return json.loads(json.dumps(node.mailboxes.get(recipient_id, [])))

    def publish_item(self, pub_id: str, item: dict[str, Any]) -> None:
        nodes = self._require_survivors()
        for node in nodes:
            node.publications[pub_id] = json.loads(json.dumps(item))
            self._persist_node(node)

    def get_publication(self, pub_id: str, operator_id: str | None = None) -> dict[str, Any] | None:
        node = self._select_read_node(operator_id)
        item = node.publications.get(pub_id)
        return json.loads(json.dumps(item)) if item is not None else None

    def list_publications(self, operator_id: str | None = None) -> list[dict[str, Any]]:
        node = self._select_read_node(operator_id)
        return [json.loads(json.dumps(v)) for v in node.publications.values()]

    def publish_artifact(self, artifact_id: str, artifact: dict[str, Any]) -> None:
        nodes = self._require_survivors()
        for node in nodes:
            node.artifacts[artifact_id] = json.loads(json.dumps(artifact))
            self._persist_node(node)

    def get_artifact(self, artifact_id: str, operator_id: str | None = None) -> dict[str, Any] | None:
        node = self._select_read_node(operator_id)
        art = node.artifacts.get(artifact_id)
        return json.loads(json.dumps(art)) if art is not None else None

    def publish_manifest(self, manifest_id: str, manifest: dict[str, Any]) -> None:
        nodes = self._require_survivors()
        for node in nodes:
            node.manifests[manifest_id] = json.loads(json.dumps(manifest))
            self._persist_node(node)

    def list_manifests(self, operator_id: str | None = None) -> list[dict[str, Any]]:
        node = self._select_read_node(operator_id)
        return [json.loads(json.dumps(v)) for v in node.manifests.values()]

    def add_attestation(self, manifest_id: str, attestation: dict[str, Any]) -> None:
        nodes = self._require_survivors()
        for node in nodes:
            node.attestations.setdefault(manifest_id, []).append(json.loads(json.dumps(attestation)))
            self._persist_node(node)

    def list_attestations(self, manifest_id: str, operator_id: str | None = None) -> list[dict[str, Any]]:
        node = self._select_read_node(operator_id)
        return json.loads(json.dumps(node.attestations.get(manifest_id, [])))

    def sync_peer(self, source_operator_id: str, target_operator_id: str) -> dict[str, int]:
        """Synchronize state from one online survivor to another."""
        src = self.nodes.get(source_operator_id)
        dst = self.nodes.get(target_operator_id)
        if not src or not src.online or not dst or not dst.online:
            raise FederationUnavailableError("Both source and target operators must be online to sync")
        dst.identities.update(json.loads(json.dumps(src.identities)))
        dst.storage.update(json.loads(json.dumps(src.storage)))
        dst.publications.update(json.loads(json.dumps(src.publications)))
        dst.artifacts.update(json.loads(json.dumps(src.artifacts)))
        dst.manifests.update(json.loads(json.dumps(src.manifests)))
        for k, v in src.mailboxes.items():
            existing_ids = {m.get("message_id") for m in dst.mailboxes.get(k, [])}
            for msg in v:
                if msg.get("message_id") not in existing_ids:
                    dst.mailboxes.setdefault(k, []).append(json.loads(json.dumps(msg)))
        self._persist_node(dst)
        return {
            "identities": len(dst.identities),
            "storage_records": len(dst.storage),
            "publications": len(dst.publications),
            "manifests": len(dst.manifests),
        }

    def inspect_operator_raw_view(self, operator_id: str) -> dict[str, Any]:
        """Return raw intermediary-visible state on an operator node (for privacy audits)."""
        if operator_id not in self.nodes:
            raise FederationUnavailableError(f"Unknown operator {operator_id}")
        node = self.nodes[operator_id]
        return {
            "operator_id": node.operator_id,
            "backend": self.name,
            "storage": json.loads(json.dumps(node.storage)),
            "mailboxes": json.loads(json.dumps(node.mailboxes)),
            "publications": json.loads(json.dumps(node.publications)),
        }

    def _select_read_node(self, operator_id: str | None) -> OperatorNodeState:
        if operator_id is not None:
            node = self.nodes.get(operator_id)
            if node is None or not node.online:
                raise FederationUnavailableError(f"Operator {operator_id} is unavailable")
            return node
        return self._require_survivors()[0]


class FreenetBackendAdapter(BackendAdapter):
    """Track A Finalist adapter modeling Freenet WASM contract state slots."""

    name = "freenet"
    track = "Track A — Adopt"
    minimum_surviving_nodes = 2

    def format_member_address(self, member_id: str, ed25519_pub: str) -> str:
        return f"freenet:delegate:{member_id}:{ed25519_pub[:16]}"

    def _wrap_storage_record(self, namespace_key: str, payload: dict[str, Any], seq: int) -> dict[str, Any]:
        contract_id = sha256_hex(f"freenet-wasm-contract:{namespace_key}".encode("utf-8"))[:32]
        return {
            "backend": self.name,
            "contract_id": contract_id,
            "public_get_readable": True,
            "namespace_key": namespace_key,
            "seq": seq,
            "payload": payload,
        }


class PearBackendAdapter(BackendAdapter):
    """Track B Finalist adapter modeling Pear / Hypercore 2-of-3 co-steward feeds."""

    name = "pear"
    track = "Track B — Compose"
    minimum_surviving_nodes = 2

    def format_member_address(self, member_id: str, ed25519_pub: str) -> str:
        feed_key = sha256_hex(f"hypercore:{member_id}:{ed25519_pub}".encode("utf-8"))[:32]
        return f"pear://{feed_key}/{member_id}"

    def _wrap_storage_record(self, namespace_key: str, payload: dict[str, Any], seq: int) -> dict[str, Any]:
        hypercore_key = sha256_hex(f"hypercore-ns:{namespace_key}".encode("utf-8"))[:32]
        merkle_leaf = sha256_hex(canonical_json({"seq": seq, "payload": payload}))
        return {
            "backend": self.name,
            "hypercore_key": hypercore_key,
            "steward_quorum": "2-of-3",
            "merkle_leaf": merkle_leaf,
            "namespace_key": namespace_key,
            "seq": seq,
            "payload": payload,
        }


class UrbitBackendAdapter(BackendAdapter):
    """Track C Finalist adapter modeling Urbit ship/Clay/Gall/Ames semantics."""

    name = "urbit"
    track = "Track C — Explicit Exception"
    minimum_surviving_nodes = 1

    _SYLLABLES = (
        "zod", "nec", "bud", "wes", "sev", "per", "sut", "let",
        "ful", "pen", "syt", "dur", "wep", "ser", "wyl", "sun",
    )

    def format_member_address(self, member_id: str, ed25519_pub: str) -> str:
        digest = hashlib.sha256(f"{member_id}:{ed25519_pub}".encode("utf-8")).digest()
        p1 = self._SYLLABLES[digest[0] % len(self._SYLLABLES)]
        p2 = self._SYLLABLES[digest[1] % len(self._SYLLABLES)]
        p3 = self._SYLLABLES[digest[2] % len(self._SYLLABLES)]
        return f"~{p1}{p2}-{p3}{digest[3]:02x}"

    def _wrap_storage_record(self, namespace_key: str, payload: dict[str, Any], seq: int) -> dict[str, Any]:
        return {
            "backend": self.name,
            "clay_desk_path": f"/cw/{namespace_key.replace(':', '/')}",
            "azimuth_rpc": "self-hosted-local",
            "urbit_org_dependency": False,
            "namespace_key": namespace_key,
            "seq": seq,
            "payload": payload,
        }


# ---------------------------------------------------------------------------
# 8 Shared Application Capability APIs (02 §VI)
# ---------------------------------------------------------------------------


@dataclass
class GrantRecord:
    """Explicitly approved narrow capability grant for (member_id, app_id)."""

    member_id: str
    app_id: str
    scopes: list[str]
    approved_by_user: bool
    granted_at: str
    revoked: bool = False
    revoked_at: str | None = None


class AuthorizationAPI:
    """Capability 2: Narrowly scoped, user-approved, immediately revocable grants."""

    def __init__(self, runtime: CommonwealthRuntime, member_id: str, app_id: str) -> None:
        self._runtime = runtime
        self._member_id = member_id
        self._app_id = app_id

    def check_grant(self, scope: str) -> bool:
        """Return True iff the bound (member_id, app_id) holds an active grant for scope."""
        return self._runtime._has_active_grant(self._member_id, self._app_id, scope)

    def require_grant(self, scope: str) -> None:
        """Raise PermissionDeniedError unless the active grant covers scope."""
        if not self.check_grant(scope):
            raise PermissionDeniedError(
                f"App '{self._app_id}' for member '{self._member_id}' lacks active scope '{scope}'"
            )

    def list_active_scopes(self) -> list[str]:
        """Return sorted active scopes granted to this application."""
        return self._runtime._get_active_scopes(self._member_id, self._app_id)

    def request_permissions(self, scopes: list[str], approved_by_user: bool = False) -> GrantRecord:
        """Request permissions; explicit user consent is mandatory."""
        if not approved_by_user:
            raise UserConsentRequiredError(
                f"Explicit user approval is required to grant {scopes} to '{self._app_id}'"
            )
        return self._runtime.approve_app_permissions(
            self._member_id, self._app_id, scopes, user_confirmed=True
        )


class IdentityAPI:
    """Capability 1: Federated cryptographic identity, signing and E2EE key operations."""

    def __init__(self, runtime: CommonwealthRuntime, member_id: str, app_id: str) -> None:
        self._runtime = runtime
        self._member_id = member_id
        self._app_id = app_id

    @property
    def member_id(self) -> str:
        return self._member_id

    def get_self_profile(self) -> dict[str, Any]:
        """Return public identity profile for the bound member."""
        rec = self._runtime.backend.get_identity(self._member_id)
        if rec is None:
            raise IdentityNotFoundError(f"Member '{self._member_id}' not found")
        return rec

    def resolve_member(self, member_id: str, operator_id: str | None = None) -> dict[str, Any]:
        """Resolve a federated member's public identity from a surviving operator."""
        rec = self._runtime.backend.get_identity(member_id, operator_id=operator_id)
        if rec is None:
            raise IdentityNotFoundError(f"Federated member '{member_id}' not found")
        return rec

    def list_members(self, operator_id: str | None = None) -> list[dict[str, Any]]:
        """List federated member public identities known to a surviving operator."""
        return self._runtime.backend.list_identities(operator_id=operator_id)

    def sign_bytes(self, message: bytes) -> str:
        """Sign bytes using the member's Ed25519 identity key (requires identity:sign)."""
        self._runtime._require(self._member_id, self._app_id, "identity:sign")
        priv = self._runtime._vault_path(self._member_id, "ed25519.pem")
        return openssl_ed25519_sign(priv, message)

    def sign_json(self, payload: dict[str, Any]) -> dict[str, Any]:
        """Return a copy of payload with an Ed25519 signature over canonical JSON."""
        self._runtime._require(self._member_id, self._app_id, "identity:sign")
        profile = self.get_self_profile()
        unsigned = _strip_sig(payload)
        unsigned.setdefault("author_id", self._member_id)
        unsigned.setdefault("author_pubkey", profile["ed25519_pub"])
        sig = self.sign_bytes(canonical_json(unsigned))
        signed = dict(unsigned)
        signed["signature"] = sig
        return signed

    def verify_json(self, payload: dict[str, Any], expected_pubkey: str | None = None) -> str:
        """Verify Ed25519 signature on a signed JSON object; return signer pubkey hex."""
        pub_hex = expected_pubkey or payload.get("author_pubkey") or payload.get("sender_pubkey")
        sig_hex = payload.get("signature")
        if not pub_hex or not sig_hex:
            raise SignatureVerificationError("Missing public key or signature")
        openssl_ed25519_verify(pub_hex, canonical_json(_strip_sig(payload)), sig_hex)
        return pub_hex

    def verify_bytes(self, pub_hex: str, message: bytes, sig_hex: str) -> None:
        """Verify an Ed25519 signature over arbitrary bytes."""
        openssl_ed25519_verify(pub_hex, message, sig_hex)

    def encrypt_for_member(
        self,
        recipient_id: str,
        plaintext: bytes,
        aad_context: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        """Encrypt and sign a payload for recipient using X25519+HKDF-SHA256+ChaCha20-Poly1305."""
        self._runtime._require(self._member_id, self._app_id, "identity:sign")
        sender = self.get_self_profile()
        recipient = self.resolve_member(recipient_id)
        return self._seal_x25519(sender, recipient["x25519_pub"], plaintext, aad_context or {})

    def decrypt_from_member(self, envelope: dict[str, Any]) -> bytes:
        """Verify sender Ed25519 signature and decrypt an X25519+ChaCha20-Poly1305 envelope."""
        self._runtime._require(self._member_id, self._app_id, "identity:decrypt")
        sender = self.resolve_member(envelope["sender_id"])
        if sender["ed25519_pub"] != envelope.get("sender_pubkey"):
            raise SignatureVerificationError("Envelope sender_pubkey does not match federated identity")
        openssl_ed25519_verify(
            sender["ed25519_pub"],
            canonical_json(_strip_sig(envelope)),
            envelope["signature"],
        )
        me = self.get_self_profile()
        if envelope.get("recipient_x25519") != me["x25519_pub"]:
            raise DecryptionError("Envelope not addressed to this member's X25519 key")
        priv = self._runtime._vault_path(self._member_id, "x25519.pem")
        shared = openssl_x25519_derive(priv, envelope["ephemeral_x25519"])
        salt = bytes.fromhex(envelope["ephemeral_x25519"]) + bytes.fromhex(me["x25519_pub"])
        aead_key = hkdf_sha256(salt, shared, b"CW-SDK-X25519-CHACHA20POLY1305-V1", 32)
        aad = canonical_json({
            "aad_context": envelope.get("aad_context", {}),
            "ephemeral_x25519": envelope["ephemeral_x25519"],
            "recipient_x25519": envelope["recipient_x25519"],
            "sender_id": envelope["sender_id"],
        })
        nonce = bytes.fromhex(envelope["nonce_hex"])
        sealed = base64.b64decode(envelope["ciphertext_b64"])
        return chacha20_poly1305_open(aead_key, nonce, sealed, aad)

    def generate_symmetric_key(self) -> bytes:
        """Generate a fresh 32-byte ChaCha20-Poly1305 key (requires identity:sign)."""
        self._runtime._require(self._member_id, self._app_id, "identity:sign")
        return os.urandom(32)

    def seal_symmetric(
        self,
        key: bytes,
        plaintext: bytes,
        aad_context: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        """AEAD-encrypt plaintext under a 32-byte symmetric key and sign metadata."""
        self._runtime._require(self._member_id, self._app_id, "identity:sign")
        sender = self.get_self_profile()
        nonce = os.urandom(12)
        aad_obj = aad_context or {}
        sealed = chacha20_poly1305_seal(key, nonce, plaintext, canonical_json(aad_obj))
        envelope = {
            "scheme": "ChaCha20-Poly1305+Ed25519",
            "author_id": self._member_id,
            "author_pubkey": sender["ed25519_pub"],
            "nonce_hex": nonce.hex(),
            "aad_context": aad_obj,
            "ciphertext_b64": base64.b64encode(sealed).decode("ascii"),
        }
        return self.sign_json(envelope)

    def open_symmetric(self, key: bytes, envelope: dict[str, Any]) -> bytes:
        """Verify Ed25519 signature and AEAD-decrypt a symmetric-key envelope."""
        self._runtime._require(self._member_id, self._app_id, "identity:decrypt")
        author = self.resolve_member(envelope["author_id"])
        if author["ed25519_pub"] != envelope.get("author_pubkey"):
            raise SignatureVerificationError("Author pubkey mismatch")
        self.verify_json(envelope, expected_pubkey=author["ed25519_pub"])
        nonce = bytes.fromhex(envelope["nonce_hex"])
        sealed = base64.b64decode(envelope["ciphertext_b64"])
        return chacha20_poly1305_open(key, nonce, sealed, canonical_json(envelope.get("aad_context", {})))

    def _seal_x25519(
        self,
        sender: dict[str, Any],
        recipient_x25519_pub: str,
        plaintext: bytes,
        aad_context: dict[str, Any],
    ) -> dict[str, Any]:
        with tempfile.TemporaryDirectory() as tmp:
            eph_priv = Path(tmp, "eph_x25519.pem")
            eph_pub_hex = openssl_generate_keypair("X25519", eph_priv)
            shared = openssl_x25519_derive(eph_priv, recipient_x25519_pub)
        salt = bytes.fromhex(eph_pub_hex) + bytes.fromhex(recipient_x25519_pub)
        aead_key = hkdf_sha256(salt, shared, b"CW-SDK-X25519-CHACHA20POLY1305-V1", 32)
        nonce = os.urandom(12)
        aad = canonical_json({
            "aad_context": aad_context,
            "ephemeral_x25519": eph_pub_hex,
            "recipient_x25519": recipient_x25519_pub,
            "sender_id": sender["member_id"],
        })
        sealed = chacha20_poly1305_seal(aead_key, nonce, plaintext, aad)
        envelope = {
            "scheme": "X25519+HKDF-SHA256+ChaCha20-Poly1305+Ed25519",
            "sender_id": sender["member_id"],
            "sender_pubkey": sender["ed25519_pub"],
            "ephemeral_x25519": eph_pub_hex,
            "recipient_x25519": recipient_x25519_pub,
            "nonce_hex": nonce.hex(),
            "aad_context": aad_context,
            "ciphertext_b64": base64.b64encode(sealed).decode("ascii"),
        }
        ed_priv = self._runtime._vault_path(sender["member_id"], "ed25519.pem")
        envelope["signature"] = openssl_ed25519_sign(ed_priv, canonical_json(envelope))
        return envelope


class StorageAPI:
    """Capability 3: Per-application sandboxed storage with member-key encryption at rest."""

    def __init__(self, runtime: CommonwealthRuntime, member_id: str, app_id: str) -> None:
        self._runtime = runtime
        self._member_id = member_id
        self._app_id = app_id

    def _validate_key(self, key: str) -> str:
        if (
            not key
            or ".." in key
            or "\x00" in key
            or key.startswith("/")
            or key.startswith("ns:")
            or ":" in key
        ):
            raise NamespaceViolationError(
                f"Invalid or cross-namespace storage key '{key}' for app '{self._app_id}'"
            )
        return f"ns:{self._member_id}:{self._app_id}:{key}"

    def put(self, key: str, value: Any, encrypt_at_rest: bool = True) -> dict[str, Any]:
        """Store a record inside the app's private namespace."""
        self._runtime._require(self._member_id, self._app_id, f"storage:write:{self._app_id}")
        ns_key = self._validate_key(key)
        raw = canonical_json(value)
        if encrypt_at_rest:
            app_key = self._runtime._derive_app_storage_key(self._member_id, self._app_id)
            nonce = os.urandom(12)
            aad = ns_key.encode("utf-8")
            sealed = chacha20_poly1305_seal(app_key, nonce, raw, aad)
            stored_payload = {
                "encrypted": True,
                "nonce_hex": nonce.hex(),
                "ciphertext_b64": base64.b64encode(sealed).decode("ascii"),
                "updated_at": utc_now_iso(),
            }
        else:
            stored_payload = {
                "encrypted": False,
                "value": value,
                "updated_at": utc_now_iso(),
            }
        return self._runtime.backend.put_storage(ns_key, stored_payload)

    def get(self, key: str, operator_id: str | None = None) -> Any | None:
        """Read and decrypt a record from the app's private namespace."""
        self._runtime._require(self._member_id, self._app_id, f"storage:read:{self._app_id}")
        ns_key = self._validate_key(key)
        wrapped = self._runtime.backend.get_storage(ns_key, operator_id=operator_id)
        if wrapped is None:
            return None
        return self._decode_payload(ns_key, wrapped["payload"])

    def list_keys(self, prefix: str = "", operator_id: str | None = None) -> list[str]:
        """List logical keys within this app's sandboxed namespace."""
        self._runtime._require(self._member_id, self._app_id, f"storage:read:{self._app_id}")
        ns_prefix = f"ns:{self._member_id}:{self._app_id}:"
        records = self._runtime.backend.list_storage(ns_prefix + prefix, operator_id=operator_id)
        return sorted(k[len(ns_prefix) :] for k in records)

    def delete(self, key: str) -> bool:
        """Delete a key within this app's sandboxed namespace."""
        self._runtime._require(self._member_id, self._app_id, f"storage:write:{self._app_id}")
        ns_key = self._validate_key(key)
        return self._runtime.backend.delete_storage(ns_key)

    def _decode_payload(self, ns_key: str, payload: dict[str, Any]) -> Any:
        if not payload.get("encrypted", False):
            return payload["value"]
        app_key = self._runtime._derive_app_storage_key(self._member_id, self._app_id)
        nonce = bytes.fromhex(payload["nonce_hex"])
        sealed = base64.b64decode(payload["ciphertext_b64"])
        raw = chacha20_poly1305_open(app_key, nonce, sealed, ns_key.encode("utf-8"))
        return json.loads(raw.decode("utf-8"))


class CommunicationsAPI:
    """Capability 4: Authorized message delivery between federated identities and optional gateways."""

    def __init__(self, runtime: CommonwealthRuntime, member_id: str, app_id: str) -> None:
        self._runtime = runtime
        self._member_id = member_id
        self._app_id = app_id

    def send_message(self, recipient_id: str, envelope: dict[str, Any]) -> dict[str, Any]:
        """Deliver an application-scoped envelope to a federated member's mailbox."""
        self._runtime._require(self._member_id, self._app_id, "communications:send")
        self._runtime._require_active_membership(self._member_id)
        if self._runtime.backend.get_identity(recipient_id) is None:
            raise IdentityNotFoundError(f"Federated recipient '{recipient_id}' not found")
        delivery = {
            "message_id": str(uuid.uuid4()),
            "target_app_id": self._app_id,
            "sender_id": self._member_id,
            "recipient_id": recipient_id,
            "boundary": "federated_internal",
            "delivered_at": utc_now_iso(),
            "envelope": envelope,
        }
        self._runtime.backend.deliver_message(recipient_id, delivery)
        return delivery

    def receive_messages(self, operator_id: str | None = None) -> list[dict[str, Any]]:
        """Retrieve messages addressed to this member and scoped strictly to this app_id."""
        self._runtime._require(self._member_id, self._app_id, "communications:receive")
        all_msgs = self._runtime.backend.fetch_messages(self._member_id, operator_id=operator_id)
        return [m for m in all_msgs if m.get("target_app_id") == self._app_id]

    def dispatch_external_gateway(
        self,
        external_address: str,
        gateway_envelope: dict[str, Any],
    ) -> dict[str, Any]:
        """Dispatch an explicitly consented external gateway envelope (auditable relay log)."""
        self._runtime._require(self._member_id, self._app_id, "communications:external_gateway")
        self._runtime._require_active_membership(self._member_id)
        record = {
            "gateway_dispatch_id": str(uuid.uuid4()),
            "app_id": self._app_id,
            "sender_id": self._member_id,
            "external_address": external_address,
            "boundary": "external_conventional_gateway",
            "dispatched_at": utc_now_iso(),
            "gateway_envelope": gateway_envelope,
        }
        self._runtime._record_external_gateway_dispatch(record)
        return record


class PublishingAPI:
    """Capability 5: Signed public content, feeds, opt-in archives and immutable artifacts."""

    def __init__(self, runtime: CommonwealthRuntime, member_id: str, app_id: str) -> None:
        self._runtime = runtime
        self._member_id = member_id
        self._app_id = app_id

    def publish_item(
        self,
        item_id: str,
        kind: str,
        content: dict[str, Any],
        indexable: bool = True,
        ai_training_allowed: bool = False,
    ) -> dict[str, Any]:
        """Publish a signed public item across surviving federated operators."""
        self._runtime._require(self._member_id, self._app_id, f"publishing:write:{self._app_id}")
        self._runtime._require_active_membership(self._member_id)
        if content.get("private_channel") or content.get("non_indexable") is True:
            raise SecurityPolicyError(
                "Private or non-indexable content cannot be published into public feeds"
            )
        identity = self._runtime.backend.get_identity(self._member_id)
        assert identity is not None
        record = {
            "pub_id": item_id,
            "app_id": self._app_id,
            "kind": kind,
            "author_id": self._member_id,
            "author_pubkey": identity["ed25519_pub"],
            "indexable": bool(indexable),
            "ai_training_allowed": bool(ai_training_allowed),
            "published_at": utc_now_iso(),
            "content": content,
        }
        ed_priv = self._runtime._vault_path(self._member_id, "ed25519.pem")
        record["signature"] = openssl_ed25519_sign(ed_priv, canonical_json(record))
        self._runtime.backend.publish_item(item_id, record)
        return record

    def get_item(self, item_id: str, operator_id: str | None = None) -> dict[str, Any] | None:
        """Retrieve a published item from a surviving operator and verify its signature."""
        self._runtime._require(self._member_id, self._app_id, "publishing:read")
        item = self._runtime.backend.get_publication(item_id, operator_id=operator_id)
        if item is None:
            return None
        openssl_ed25519_verify(
            item["author_pubkey"], canonical_json(_strip_sig(item)), item["signature"]
        )
        return item

    def query_items(
        self,
        kind: str | None = None,
        app_id: str | None = None,
        operator_id: str | None = None,
    ) -> list[dict[str, Any]]:
        """List and verify published items from a surviving operator."""
        self._runtime._require(self._member_id, self._app_id, "publishing:read")
        results: list[dict[str, Any]] = []
        for item in self._runtime.backend.list_publications(operator_id=operator_id):
            if kind is not None and item.get("kind") != kind:
                continue
            if app_id is not None and item.get("app_id") != app_id:
                continue
            openssl_ed25519_verify(
                item["author_pubkey"], canonical_json(_strip_sig(item)), item["signature"]
            )
            results.append(item)
        return results

    def publish_artifact(self, artifact_id: str, raw_bytes: bytes, media_type: str) -> dict[str, Any]:
        """Publish an immutable, content-addressed binary artifact (e.g., Git bundle)."""
        self._runtime._require(self._member_id, self._app_id, f"publishing:write:{self._app_id}")
        self._runtime._require_active_membership(self._member_id)
        identity = self._runtime.backend.get_identity(self._member_id)
        assert identity is not None
        digest = sha256_hex(raw_bytes)
        artifact = {
            "artifact_id": artifact_id,
            "app_id": self._app_id,
            "author_id": self._member_id,
            "author_pubkey": identity["ed25519_pub"],
            "media_type": media_type,
            "sha256": digest,
            "size": len(raw_bytes),
            "data_b64": base64.b64encode(raw_bytes).decode("ascii"),
            "published_at": utc_now_iso(),
        }
        ed_priv = self._runtime._vault_path(self._member_id, "ed25519.pem")
        artifact["signature"] = openssl_ed25519_sign(ed_priv, canonical_json(artifact))
        self._runtime.backend.publish_artifact(artifact_id, artifact)
        return artifact

    def get_artifact(self, artifact_id: str, operator_id: str | None = None) -> bytes:
        """Fetch and verify a published binary artifact."""
        self._runtime._require(self._member_id, self._app_id, "publishing:read")
        artifact = self._runtime.backend.get_artifact(artifact_id, operator_id=operator_id)
        if artifact is None:
            raise FileNotFoundError(f"Artifact '{artifact_id}' not found")
        openssl_ed25519_verify(
            artifact["author_pubkey"], canonical_json(_strip_sig(artifact)), artifact["signature"]
        )
        raw = base64.b64decode(artifact["data_b64"])
        if sha256_hex(raw) != artifact["sha256"]:
            raise SignatureVerificationError("Artifact SHA-256 digest mismatch")
        return raw


class FederationAPI:
    """Capability 6: Discover autonomous operators and synchronize state across survivors."""

    def __init__(self, runtime: CommonwealthRuntime, member_id: str, app_id: str) -> None:
        self._runtime = runtime
        self._member_id = member_id
        self._app_id = app_id

    def list_operators(self) -> list[dict[str, Any]]:
        """Return known autonomous operators and their online status."""
        self._runtime._require(self._member_id, self._app_id, "federation:read")
        return self._runtime.backend.list_operators()

    def online_operators(self) -> list[str]:
        """Return online surviving operator IDs."""
        self._runtime._require(self._member_id, self._app_id, "federation:read")
        return [op["operator_id"] for op in self._runtime.backend.list_operators() if op["online"]]

    def sync_operators(self, source_operator_id: str, target_operator_id: str) -> dict[str, int]:
        """Replicate state between two independent online operators."""
        self._runtime._require(self._member_id, self._app_id, "federation:sync")
        return self._runtime.backend.sync_peer(source_operator_id, target_operator_id)

    def backend_metadata(self) -> dict[str, Any]:
        """Return finalist backend classification without exposing private internals."""
        self._runtime._require(self._member_id, self._app_id, "federation:read")
        return {
            "backend": self._runtime.backend.name,
            "track": self._runtime.backend.track,
            "foundation_status": self._runtime.backend.foundation_status,
            "sdk_version": SDK_VERSION,
            "api_version": API_VERSION,
        }


class EventAPI:
    """Capability 7: Scoped event emission and subscription respecting immediate revocation."""

    def __init__(self, runtime: CommonwealthRuntime, member_id: str, app_id: str) -> None:
        self._runtime = runtime
        self._member_id = member_id
        self._app_id = app_id

    def subscribe(self, event_type: str, handler: Callable[[dict[str, Any]], None]) -> str:
        """Subscribe an application handler to an event type (requires events:subscribe)."""
        self._runtime._require(self._member_id, self._app_id, "events:subscribe")
        return self._runtime._register_event_handler(
            self._member_id, self._app_id, event_type, handler
        )

    def emit(self, event_type: str, payload: dict[str, Any]) -> dict[str, Any]:
        """Emit a scoped event (requires events:emit)."""
        self._runtime._require(self._member_id, self._app_id, "events:emit")
        event = {
            "event_id": str(uuid.uuid4()),
            "event_type": event_type,
            "source_member_id": self._member_id,
            "source_app_id": self._app_id,
            "emitted_at": utc_now_iso(),
            "payload": payload,
        }
        self._runtime._dispatch_event(event)
        return event


class ApplicationDiscoveryAPI:
    """Capability 8: Non-gatekept distributed application discovery (02 §VI)."""

    ENDORSEMENT_NOTICE = (
        "Inclusion in distributed discovery is not blanket endorsement by the founding "
        "organization, and no central gatekeeper is required to publish signed manifests."
    )

    def __init__(self, runtime: CommonwealthRuntime, member_id: str, app_id: str) -> None:
        self._runtime = runtime
        self._member_id = member_id
        self._app_id = app_id

    def publish_manifest(
        self,
        target_app_id: str,
        name: str,
        version: str,
        summary: str,
        requested_capabilities: list[str],
        supported_backends: list[str],
        artifact_sha256: str,
    ) -> dict[str, Any]:
        """Sign and publish a third-party application manifest without founder gatekeeping."""
        self._runtime._require(self._member_id, self._app_id, "discovery:publish")
        self._runtime._require_active_membership(self._member_id)
        builder = self._runtime.backend.get_identity(self._member_id)
        assert builder is not None
        manifest_id = f"{target_app_id}@{version}:{self._member_id}"
        manifest = {
            "manifest_id": manifest_id,
            "app_id": target_app_id,
            "name": name,
            "version": version,
            "summary": summary,
            "builder_id": self._member_id,
            "builder_pubkey": builder["ed25519_pub"],
            "requested_capabilities": list(requested_capabilities),
            "supported_backends": list(supported_backends),
            "artifact_sha256": artifact_sha256,
            "endorsed_by_founder": False,
            "gatekeeper_required": False,
            "endorsement_notice": self.ENDORSEMENT_NOTICE,
            "published_at": utc_now_iso(),
        }
        ed_priv = self._runtime._vault_path(self._member_id, "ed25519.pem")
        manifest["signature"] = openssl_ed25519_sign(ed_priv, canonical_json(manifest))
        self._runtime.backend.publish_manifest(manifest_id, manifest)
        return manifest

    def attest_manifest(self, manifest_id: str, verdict: str, note: str = "") -> dict[str, Any]:
        """Attach an optional signed peer attestation to a discovered manifest."""
        self._runtime._require(self._member_id, self._app_id, "discovery:publish")
        reviewer = self._runtime.backend.get_identity(self._member_id)
        assert reviewer is not None
        attestation = {
            "manifest_id": manifest_id,
            "reviewer_id": self._member_id,
            "reviewer_pubkey": reviewer["ed25519_pub"],
            "verdict": verdict,
            "note": note,
            "attested_at": utc_now_iso(),
        }
        ed_priv = self._runtime._vault_path(self._member_id, "ed25519.pem")
        attestation["signature"] = openssl_ed25519_sign(ed_priv, canonical_json(attestation))
        self._runtime.backend.add_attestation(manifest_id, attestation)
        return attestation

    def discover_manifests(
        self,
        backend_filter: str | None = None,
        operator_id: str | None = None,
    ) -> list[dict[str, Any]]:
        """List verified application manifests from a surviving operator, skipping tampered entries."""
        self._runtime._require(self._member_id, self._app_id, "discovery:read")
        verified: list[dict[str, Any]] = []
        for manifest in self._runtime.backend.list_manifests(operator_id=operator_id):
            if backend_filter and backend_filter not in manifest.get("supported_backends", []):
                continue
            try:
                openssl_ed25519_verify(
                    manifest["builder_pubkey"],
                    canonical_json(_strip_sig(manifest)),
                    manifest["signature"],
                )
            except SignatureVerificationError:
                continue
            entry = dict(manifest)
            entry["attestations"] = self._runtime.backend.list_attestations(
                manifest["manifest_id"], operator_id=operator_id
            )
            verified.append(entry)
        return verified


@dataclass
class AppContext:
    """Isolated per-(member_id, app_id) bundle exposing all 8 Shared Application Capabilities."""

    member_id: str
    app_id: str
    sdk_version: str
    api_version: str
    identity: IdentityAPI
    authorization: AuthorizationAPI
    storage: StorageAPI
    communications: CommunicationsAPI
    publishing: PublishingAPI
    federation: FederationAPI
    events: EventAPI
    discovery: ApplicationDiscoveryAPI


class CommonwealthRuntime:
    """Local finalist-portable reference runtime enforcing 02 §VI isolation and export."""

    def __init__(self, backend: BackendAdapter, vault_dir: Path) -> None:
        self.backend = backend
        self.vault_dir = Path(vault_dir)
        self.vault_dir.mkdir(parents=True, exist_ok=True)
        self._grants: dict[tuple[str, str], GrantRecord] = {}
        self._grant_history: list[GrantRecord] = []
        self._event_handlers: list[tuple[str, str, str, Callable[[dict[str, Any]], None]]] = []
        self._event_log: list[dict[str, Any]] = []
        self._external_gateway_log: list[dict[str, Any]] = []

    def _vault_path(self, member_id: str, filename: str) -> Path:
        return self.vault_dir / member_id / filename

    def create_member(
        self,
        member_id: str,
        display_name: str,
        membership_status: str = "admitted",
    ) -> dict[str, Any]:
        """Provision Ed25519 + X25519 keys in the local member vault and register public identity."""
        member_dir = self.vault_dir / member_id
        member_dir.mkdir(parents=True, exist_ok=True)
        ed_pub = openssl_generate_keypair("Ed25519", member_dir / "ed25519.pem")
        x_pub = openssl_generate_keypair("X25519", member_dir / "x25519.pem")
        storage_secret = os.urandom(32)
        (member_dir / "storage_root.bin").write_bytes(storage_secret)
        os.chmod(member_dir / "storage_root.bin", 0o600)

        record = {
            "member_id": member_id,
            "display_name": display_name,
            "ed25519_pub": ed_pub,
            "x25519_pub": x_pub,
            "backend": self.backend.name,
            "backend_address": self.backend.format_member_address(member_id, ed_pub),
            "membership_status": membership_status,
            "created_at": utc_now_iso(),
        }
        self.backend.put_identity(record)
        return record

    def set_membership_status(self, member_id: str, status: str) -> dict[str, Any]:
        """Update charter membership independently of cryptographic key ownership."""
        rec = self.backend.get_identity(member_id)
        if rec is None:
            raise IdentityNotFoundError(f"Unknown member '{member_id}'")
        rec["membership_status"] = status
        rec["membership_updated_at"] = utc_now_iso()
        self.backend.put_identity(rec)
        return rec

    def _require_active_membership(self, member_id: str) -> None:
        rec = self.backend.get_identity(member_id)
        if rec is None:
            raise IdentityNotFoundError(f"Unknown member '{member_id}'")
        if rec.get("membership_status") != "admitted":
            raise PermissionDeniedError(
                f"Member '{member_id}' membership status is '{rec.get('membership_status')}', not admitted"
            )

    def _derive_app_storage_key(self, member_id: str, app_id: str) -> bytes:
        root_secret = (self.vault_dir / member_id / "storage_root.bin").read_bytes()
        return hkdf_sha256(
            salt=member_id.encode("utf-8"),
            ikm=root_secret,
            info=f"CW-STORAGE-NS:{app_id}".encode("utf-8"),
            length=32,
        )

    def approve_app_permissions(
        self,
        member_id: str,
        app_id: str,
        scopes: list[str],
        user_confirmed: bool = True,
    ) -> GrantRecord:
        """Record explicit user approval of narrow capabilities for an application."""
        if not user_confirmed:
            raise UserConsentRequiredError(
                f"User confirmation required before approving '{app_id}'"
            )
        if self.backend.get_identity(member_id) is None:
            raise IdentityNotFoundError(f"Unknown member '{member_id}'")
        existing = self._grants.get((member_id, app_id))
        merged = sorted(set(existing.scopes if existing and not existing.revoked else []) | set(scopes))
        grant = GrantRecord(
            member_id=member_id,
            app_id=app_id,
            scopes=merged,
            approved_by_user=True,
            granted_at=utc_now_iso(),
            revoked=False,
            revoked_at=None,
        )
        self._grants[(member_id, app_id)] = grant
        self._grant_history.append(grant)
        return grant

    def revoke_app_permissions(
        self,
        member_id: str,
        app_id: str,
        scopes: list[str] | None = None,
    ) -> GrantRecord:
        """Immediately revoke all or selected permissions for (member_id, app_id)."""
        existing = self._grants.get((member_id, app_id))
        if existing is None:
            raise PermissionDeniedError(f"No grant exists for ({member_id}, {app_id})")
        now = utc_now_iso()
        if scopes is None:
            revoked_grant = GrantRecord(
                member_id=member_id,
                app_id=app_id,
                scopes=[],
                approved_by_user=existing.approved_by_user,
                granted_at=existing.granted_at,
                revoked=True,
                revoked_at=now,
            )
        else:
            remaining = sorted(set(existing.scopes) - set(scopes))
            revoked_grant = GrantRecord(
                member_id=member_id,
                app_id=app_id,
                scopes=remaining,
                approved_by_user=existing.approved_by_user,
                granted_at=existing.granted_at,
                revoked=(len(remaining) == 0),
                revoked_at=now if not remaining else None,
            )
        self._grants[(member_id, app_id)] = revoked_grant
        self._grant_history.append(revoked_grant)
        return revoked_grant

    def _has_active_grant(self, member_id: str, app_id: str, scope: str) -> bool:
        grant = self._grants.get((member_id, app_id))
        if grant is None or grant.revoked or not grant.approved_by_user:
            return False
        return scope in grant.scopes

    def _get_active_scopes(self, member_id: str, app_id: str) -> list[str]:
        grant = self._grants.get((member_id, app_id))
        if grant is None or grant.revoked:
            return []
        return list(grant.scopes)

    def _require(self, member_id: str, app_id: str, scope: str) -> None:
        if not self._has_active_grant(member_id, app_id, scope):
            raise PermissionDeniedError(
                f"App '{app_id}' for member '{member_id}' lacks active scope '{scope}'"
            )

    def get_app_context(self, member_id: str, app_id: str) -> AppContext:
        """Return an isolated 8-API AppContext bound strictly to (member_id, app_id)."""
        return AppContext(
            member_id=member_id,
            app_id=app_id,
            sdk_version=SDK_VERSION,
            api_version=API_VERSION,
            identity=IdentityAPI(self, member_id, app_id),
            authorization=AuthorizationAPI(self, member_id, app_id),
            storage=StorageAPI(self, member_id, app_id),
            communications=CommunicationsAPI(self, member_id, app_id),
            publishing=PublishingAPI(self, member_id, app_id),
            federation=FederationAPI(self, member_id, app_id),
            events=EventAPI(self, member_id, app_id),
            discovery=ApplicationDiscoveryAPI(self, member_id, app_id),
        )

    def _register_event_handler(
        self,
        member_id: str,
        app_id: str,
        event_type: str,
        handler: Callable[[dict[str, Any]], None],
    ) -> str:
        sub_id = str(uuid.uuid4())
        self._event_handlers.append((member_id, app_id, event_type, handler))
        return sub_id

    def _dispatch_event(self, event: dict[str, Any]) -> None:
        self._event_log.append(event)
        for member_id, app_id, event_type, handler in list(self._event_handlers):
            if event_type not in (event["event_type"], "*"):
                continue
            if not self._has_active_grant(member_id, app_id, "events:subscribe"):
                continue
            handler(event)

    def _record_external_gateway_dispatch(self, record: dict[str, Any]) -> None:
        self._external_gateway_log.append(record)

    def list_external_gateway_dispatches(self) -> list[dict[str, Any]]:
        """Return recorded external gateway envelopes for audit verification."""
        return json.loads(json.dumps(self._external_gateway_log))

    def export_member_data(
        self,
        member_id: str,
        output_dir: Path,
        include_private_keys: bool = False,
    ) -> dict[str, Any]:
        """Export portable JSON and tar.gz archive of a member's identity, grants and app data."""
        identity = self.backend.get_identity(member_id)
        if identity is None:
            raise IdentityNotFoundError(f"Unknown member '{member_id}'")

        out = Path(output_dir)
        out.mkdir(parents=True, exist_ok=True)

        prefix = f"ns:{member_id}:"
        raw_storage = self.backend.list_storage(prefix)
        namespaces: dict[str, dict[str, Any]] = {}
        for full_key, wrapped in raw_storage.items():
            rest = full_key[len(prefix) :]
            app_id, logical_key = rest.split(":", 1)
            storage_api = StorageAPI(self, member_id, app_id)
            decoded = storage_api._decode_payload(full_key, wrapped["payload"])
            namespaces.setdefault(app_id, {})[logical_key] = decoded

        grants_export = [
            {
                "app_id": app_id,
                "scopes": grant.scopes,
                "approved_by_user": grant.approved_by_user,
                "granted_at": grant.granted_at,
                "revoked": grant.revoked,
                "revoked_at": grant.revoked_at,
            }
            for (m_id, app_id), grant in sorted(self._grants.items())
            if m_id == member_id
        ]

        mailbox = self.backend.fetch_messages(member_id)
        publications = [
            p for p in self.backend.list_publications() if p.get("author_id") == member_id
        ]

        bundle: dict[str, Any] = {
            "export_format": "digital-commonwealth-member-export-v1",
            "sdk_version": SDK_VERSION,
            "exported_at": utc_now_iso(),
            "backend": self.backend.name,
            "identity": identity,
            "grants": grants_export,
            "app_namespaces": namespaces,
            "mailbox": mailbox,
            "publications": publications,
        }
        if include_private_keys:
            member_dir = self.vault_dir / member_id
            bundle["private_keys"] = {
                "ed25519_pem": (member_dir / "ed25519.pem").read_text(encoding="utf-8"),
                "x25519_pem": (member_dir / "x25519.pem").read_text(encoding="utf-8"),
                "storage_root_b64": base64.b64encode(
                    (member_dir / "storage_root.bin").read_bytes()
                ).decode("ascii"),
            }

        json_path = out / f"member-export-{member_id}.json"
        tar_path = out / f"member-export-{member_id}.tar.gz"
        json_bytes = json.dumps(bundle, sort_keys=True, indent=2).encode("utf-8")
        json_path.write_bytes(json_bytes)

        with tarfile.open(tar_path, "w:gz") as tf:
            info = tarfile.TarInfo(name=f"{member_id}/manifest.json")
            info.size = len(json_bytes)
            tf.addfile(info, io.BytesIO(json_bytes))
            for app_id, records in sorted(namespaces.items()):
                app_bytes = json.dumps(records, sort_keys=True, indent=2).encode("utf-8")
                app_info = tarfile.TarInfo(name=f"{member_id}/apps/{app_id}.json")
                app_info.size = len(app_bytes)
                tf.addfile(app_info, io.BytesIO(app_bytes))

        return {
            "member_id": member_id,
            "json_path": str(json_path),
            "archive_path": str(tar_path),
            "app_namespaces": sorted(namespaces),
            "grant_count": len(grants_export),
            "publication_count": len(publications),
        }
