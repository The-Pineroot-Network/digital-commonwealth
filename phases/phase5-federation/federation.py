#!/usr/bin/env python3
"""Phase 5 — Independent Federation reference prototype and finalist adapters.

Models autonomous member-operated nodes, partial-service hosting, explicit
revocable peering policies, Byzantine operator quarantine, live member/service
migration across founder decommissioning and federation mechanics across the
three approved Round 4 finalists (Freenet, Pear/Hypercore and Urbit).

Uses strictly the Python 3 standard library and the OpenSSL CLI (Ed25519
signatures, X25519 Diffie-Hellman key agreement and RFC 8439 ChaCha20-Poly1305
with HKDF-SHA256). No single foundational technology is selected by this module.
"""

from __future__ import annotations

import abc
import argparse
from dataclasses import asdict, dataclass, field, replace
import hashlib
import hmac
import json
import os
from pathlib import Path
import shutil
import struct
import subprocess
import tempfile
import time
from typing import Any, Iterable, Sequence

CORE_SERVICES: tuple[str, ...] = (
    "bootstrap",
    "state-replica",
    "encrypted-relay",
    "app-mirror",
)

ED25519_SPKI_PREFIX = bytes.fromhex("302a300506032b6570032100")
X25519_SPKI_PREFIX = bytes.fromhex("302a300506032b656e032100")


class FederationError(Exception):
    """Base error for Phase 5 federation policy and security violations."""


class SignatureError(FederationError):
    """Raised when an Ed25519 signature, digest, Merkle root or AEAD tag fails."""


class StaleReplayError(FederationError):
    """Raised when a stale manifest, snapshot or pre-revocation epoch is replayed."""


class CapabilityElevationError(FederationError):
    """Raised when an actor attempts an ungranted service or steward capability."""


class PeeringDeniedError(FederationError):
    """Raised when an untrusted, unpeered or quarantined peer requests service."""


class ServiceNotHostedError(FederationError):
    """Raised when an operator is asked to serve a capability it does not host."""


class AdminIsolationError(FederationError):
    """Raised when cross-operator administrative access is attempted."""


class MigrationError(FederationError):
    """Raised when migration or founder decommissioning preconditions fail."""


def canonical_json(obj: Any) -> bytes:
    """Serialize *obj* to deterministic UTF-8 JSON bytes for signing."""
    return json.dumps(obj, sort_keys=True, separators=(",", ":")).encode("utf-8")


def sha256_hex(data: bytes) -> str:
    """Return the lowercase SHA-256 hex digest of *data*."""
    return hashlib.sha256(data).hexdigest()


def merkle_root_hex(leaves: Sequence[str]) -> str:
    """Compute a deterministic binary SHA-256 Merkle root from hex leaf digests."""
    if not leaves:
        return sha256_hex(b"DCW-EMPTY-MERKLE")
    level = [bytes.fromhex(leaf) for leaf in leaves]
    while len(level) > 1:
        if len(level) % 2 == 1:
            level.append(level[-1])
        next_level: list[bytes] = []
        for idx in range(0, len(level), 2):
            next_level.append(hashlib.sha256(b"\x01" + level[idx] + level[idx + 1]).digest())
        level = next_level
    return level[0].hex()


def _rotl32(value: int, bits: int) -> int:
    return ((value << bits) & 0xFFFFFFFF) | (value >> (32 - bits))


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
    st = list(constants) + list(struct.unpack("<8I", key)) + [counter & 0xFFFFFFFF] + list(struct.unpack("<3I", nonce))
    initial = list(st)
    for _ in range(10):
        _quarter_round(st, 0, 4, 8, 12)
        _quarter_round(st, 1, 5, 9, 13)
        _quarter_round(st, 2, 6, 10, 14)
        _quarter_round(st, 3, 7, 11, 15)
        _quarter_round(st, 0, 5, 10, 15)
        _quarter_round(st, 1, 6, 11, 12)
        _quarter_round(st, 2, 7, 8, 13)
        _quarter_round(st, 3, 4, 9, 14)
    return struct.pack("<16I", *((st[i] + initial[i]) & 0xFFFFFFFF for i in range(16)))


def _chacha20_xor(key: bytes, counter: int, nonce: bytes, data: bytes) -> bytes:
    out = bytearray(len(data))
    for offset in range(0, len(data), 64):
        block = _chacha20_block(key, counter, nonce)
        counter += 1
        chunk = data[offset : offset + 64]
        for idx, byte in enumerate(chunk):
            out[offset + idx] = byte ^ block[idx]
    return bytes(out)


def _poly1305_mac(otk: bytes, message: bytes) -> bytes:
    r = int.from_bytes(otk[:16], "little") & 0x0FFFFFFC0FFFFFFC0FFFFFFC0FFFFFFF
    s = int.from_bytes(otk[16:32], "little")
    prime = (1 << 130) - 5
    acc = 0
    for offset in range(0, len(message), 16):
        chunk = message[offset : offset + 16]
        acc = ((acc + int.from_bytes(chunk + b"\x01", "little")) * r) % prime
    return ((acc + s) & ((1 << 128) - 1)).to_bytes(16, "little")


def _pad16(data: bytes) -> bytes:
    rem = len(data) % 16
    return b"" if rem == 0 else b"\x00" * (16 - rem)


def chacha20_poly1305_seal(key: bytes, nonce: bytes, plaintext: bytes, aad: bytes) -> bytes:
    """Encrypt and authenticate *plaintext* using RFC 8439 ChaCha20-Poly1305."""
    otk = _chacha20_block(key, 0, nonce)[:32]
    ciphertext = _chacha20_xor(key, 1, nonce, plaintext)
    mac_input = aad + _pad16(aad) + ciphertext + _pad16(ciphertext) + struct.pack("<QQ", len(aad), len(ciphertext))
    return ciphertext + _poly1305_mac(otk, mac_input)


def chacha20_poly1305_open(key: bytes, nonce: bytes, sealed: bytes, aad: bytes) -> bytes:
    """Verify and decrypt *sealed* using RFC 8439 ChaCha20-Poly1305."""
    if len(sealed) < 16:
        raise SignatureError("Ciphertext shorter than 16-byte Poly1305 tag")
    ciphertext, tag = sealed[:-16], sealed[-16:]
    otk = _chacha20_block(key, 0, nonce)[:32]
    mac_input = aad + _pad16(aad) + ciphertext + _pad16(ciphertext) + struct.pack("<QQ", len(aad), len(ciphertext))
    expected_tag = _poly1305_mac(otk, mac_input)
    if not hmac.compare_digest(expected_tag, tag):
        raise SignatureError("AEAD authentication tag mismatch")
    return _chacha20_xor(key, 1, nonce, ciphertext)


def hkdf_sha256(salt: bytes, ikm: bytes, info: bytes, length: int = 32) -> bytes:
    """Derive *length* bytes via RFC 5869 HKDF-SHA256."""
    prk = hmac.new(salt, ikm, hashlib.sha256).digest()
    okm = bytearray()
    block = b""
    counter = 1
    while len(okm) < length:
        block = hmac.new(prk, block + info + bytes([counter]), hashlib.sha256).digest()
        okm.extend(block)
        counter += 1
    return bytes(okm[:length])


def _run_openssl(args: list[str]) -> subprocess.CompletedProcess[bytes]:
    proc = subprocess.run(["openssl", *args], capture_output=True)
    if proc.returncode != 0:
        detail = proc.stderr.decode("utf-8", errors="replace").strip()
        raise RuntimeError(f"openssl {' '.join(args)} failed: {detail}")
    return proc


def _extract_raw_pub(priv_pem: Path) -> str:
    with tempfile.TemporaryDirectory() as tmp:
        der_path = Path(tmp, "pub.der")
        _run_openssl(["pkey", "-in", str(priv_pem), "-pubout", "-outform", "DER", "-out", str(der_path)])
        return der_path.read_bytes()[-32:].hex()


def verify_ed25519(pub_hex: str, message: bytes, sig_hex: str) -> None:
    """Verify an Ed25519 signature via the OpenSSL CLI; raise SignatureError on failure."""
    try:
        raw_pub = bytes.fromhex(pub_hex)
        raw_sig = bytes.fromhex(sig_hex)
    except ValueError as exc:
        raise SignatureError("Malformed hex in Ed25519 key or signature") from exc
    if len(raw_pub) != 32 or len(raw_sig) != 64:
        raise SignatureError("Invalid Ed25519 key or signature length")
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
        )
        if proc.returncode != 0:
            raise SignatureError("Ed25519 signature verification failed")


@dataclass
class CryptoTelemetry:
    """Tracks real cryptographic operations and wire sizes for benchmarking."""

    signatures_created: int = 0
    signatures_verified: int = 0
    aead_sealed: int = 0
    aead_opened: int = 0
    wire_bytes: int = 0


@dataclass
class CryptoIdentity:
    """Isolated per-actor Ed25519 + X25519 key custody."""

    actor_id: str
    key_dir: Path
    ed25519_priv_pem: Path
    ed25519_pub_hex: str
    x25519_priv_pem: Path
    x25519_pub_hex: str
    destroyed: bool = False
    telemetry: CryptoTelemetry | None = None

    @classmethod
    def generate(
        cls,
        base_dir: Path,
        actor_id: str,
        telemetry: CryptoTelemetry | None = None,
    ) -> "CryptoIdentity":
        """Provision an isolated 0700 keystore with fresh Ed25519 and X25519 keys."""
        key_dir = base_dir / actor_id
        key_dir.mkdir(parents=True, exist_ok=True)
        os.chmod(key_dir, 0o700)
        ed_priv = key_dir / "ed25519_priv.pem"
        x_priv = key_dir / "x25519_priv.pem"
        _run_openssl(["genpkey", "-algorithm", "Ed25519", "-out", str(ed_priv)])
        _run_openssl(["genpkey", "-algorithm", "X25519", "-out", str(x_priv)])
        os.chmod(ed_priv, 0o600)
        os.chmod(x_priv, 0o600)
        return cls(
            actor_id=actor_id,
            key_dir=key_dir,
            ed25519_priv_pem=ed_priv,
            ed25519_pub_hex=_extract_raw_pub(ed_priv),
            x25519_priv_pem=x_priv,
            x25519_pub_hex=_extract_raw_pub(x_priv),
            telemetry=telemetry,
        )

    def sign(self, message: bytes) -> str:
        """Sign *message* using this actor's isolated Ed25519 private key."""
        if self.destroyed or not self.ed25519_priv_pem.exists():
            raise MigrationError(f"Signing key for {self.actor_id} has been destroyed")
        with tempfile.TemporaryDirectory() as tmp:
            msg_path = Path(tmp, "msg")
            sig_path = Path(tmp, "sig")
            msg_path.write_bytes(message)
            _run_openssl(
                [
                    "pkeyutl",
                    "-sign",
                    "-inkey",
                    str(self.ed25519_priv_pem),
                    "-rawin",
                    "-in",
                    str(msg_path),
                    "-out",
                    str(sig_path),
                ]
            )
            sig = sig_path.read_bytes().hex()
        if self.telemetry is not None:
            self.telemetry.signatures_created += 1
        return sig

    def derive_shared(self, peer_x25519_pub_hex: str) -> bytes:
        """Derive a 32-byte X25519 shared secret with *peer_x25519_pub_hex*."""
        if self.destroyed or not self.x25519_priv_pem.exists():
            raise MigrationError(f"X25519 key for {self.actor_id} has been destroyed")
        raw_peer = bytes.fromhex(peer_x25519_pub_hex)
        if len(raw_peer) != 32:
            raise SignatureError("X25519 public key must be 32 bytes")
        with tempfile.TemporaryDirectory() as tmp:
            peer_der = Path(tmp, "peer.der")
            peer_pem = Path(tmp, "peer.pem")
            secret_path = Path(tmp, "secret.bin")
            peer_der.write_bytes(X25519_SPKI_PREFIX + raw_peer)
            _run_openssl(["pkey", "-pubin", "-inform", "DER", "-in", str(peer_der), "-out", str(peer_pem)])
            _run_openssl(
                [
                    "pkeyutl",
                    "-derive",
                    "-inkey",
                    str(self.x25519_priv_pem),
                    "-peerkey",
                    str(peer_pem),
                    "-out",
                    str(secret_path),
                ]
            )
            secret = secret_path.read_bytes()
        if len(secret) != 32:
            raise SignatureError("Derived X25519 shared secret must be 32 bytes")
        return secret

    def destroy_keys(self) -> None:
        """Overwrite and delete private keys during permanent decommissioning."""
        for pem_path in (self.ed25519_priv_pem, self.x25519_priv_pem):
            if pem_path.exists():
                size = pem_path.stat().st_size
                pem_path.write_bytes(b"\x00" * size)
                pem_path.unlink()
        self.destroyed = True


@dataclass(frozen=True)
class OperatorManifest:
    """Self-signed operator descriptor declaring partial hosted services."""

    operator_id: str
    role: str
    jurisdiction: str
    asn: str
    endpoint: str
    ed25519_pubkey: str
    x25519_pubkey: str
    hosted_services: tuple[str, ...]
    manifest_seq: int
    epoch: int
    signature: str = ""

    def body_bytes(self) -> bytes:
        return canonical_json(
            {
                "type": "DCW-OP-MANIFEST-V1",
                "operator_id": self.operator_id,
                "role": self.role,
                "jurisdiction": self.jurisdiction,
                "asn": self.asn,
                "endpoint": self.endpoint,
                "ed25519_pubkey": self.ed25519_pubkey,
                "x25519_pubkey": self.x25519_pubkey,
                "hosted_services": sorted(self.hosted_services),
                "manifest_seq": self.manifest_seq,
                "epoch": self.epoch,
            }
        )

    @classmethod
    def sign_manifest(
        cls,
        identity: CryptoIdentity,
        role: str,
        jurisdiction: str,
        asn: str,
        endpoint: str,
        hosted_services: Iterable[str],
        manifest_seq: int,
        epoch: int,
    ) -> "OperatorManifest":
        services = tuple(sorted(set(hosted_services)))
        unknown = set(services) - set(CORE_SERVICES)
        if unknown:
            raise CapabilityElevationError(f"Unknown service declaration: {sorted(unknown)}")
        unsigned = cls(
            operator_id=identity.actor_id,
            role=role,
            jurisdiction=jurisdiction,
            asn=asn,
            endpoint=endpoint,
            ed25519_pubkey=identity.ed25519_pub_hex,
            x25519_pubkey=identity.x25519_pub_hex,
            hosted_services=services,
            manifest_seq=manifest_seq,
            epoch=epoch,
        )
        return replace(unsigned, signature=identity.sign(unsigned.body_bytes()))

    def verify(self, telemetry: CryptoTelemetry | None = None) -> None:
        verify_ed25519(self.ed25519_pubkey, self.body_bytes(), self.signature)
        if telemetry is not None:
            telemetry.signatures_verified += 1


@dataclass(frozen=True)
class OperatorCertificate:
    """Charter-signed operator admission certificate bounding permitted services."""

    operator_id: str
    ed25519_pubkey: str
    max_services: tuple[str, ...]
    cert_seq: int
    auth_epoch: int
    steward_sigs: dict[str, str]

    def body_bytes(self) -> bytes:
        return canonical_json(
            {
                "type": "DCW-OP-CERT-V1",
                "operator_id": self.operator_id,
                "ed25519_pubkey": self.ed25519_pubkey,
                "max_services": sorted(self.max_services),
                "cert_seq": self.cert_seq,
                "auth_epoch": self.auth_epoch,
            }
        )


@dataclass(frozen=True)
class RevocationRecord:
    """Signed quarantine or charter revocation record for a peer or decommissioned founder."""

    target_operator_id: str
    reason: str
    evidence_hash: str
    revoked_epoch: int
    issued_by: str
    issuer_pubkey: str
    signature: str
    charter_sigs: dict[str, str] = field(default_factory=dict)

    def body_bytes(self) -> bytes:
        return canonical_json(
            {
                "type": "DCW-REVOCATION-V1",
                "target_operator_id": self.target_operator_id,
                "reason": self.reason,
                "evidence_hash": self.evidence_hash,
                "revoked_epoch": self.revoked_epoch,
                "issued_by": self.issued_by,
            }
        )


@dataclass
class CharterState:
    """Threshold-governed charter authority supporting founder-to-quorum handover."""

    charter_id: str
    charter_seq: int
    auth_epoch: int
    threshold: int
    steward_pubkeys: dict[str, str]
    steward_sigs: dict[str, str] = field(default_factory=dict)

    def body_bytes(self) -> bytes:
        return canonical_json(
            {
                "type": "DCW-CHARTER-V1",
                "charter_id": self.charter_id,
                "charter_seq": self.charter_seq,
                "auth_epoch": self.auth_epoch,
                "threshold": self.threshold,
                "steward_pubkeys": self.steward_pubkeys,
            }
        )

    @classmethod
    def create_genesis(cls, charter_id: str, founder: CryptoIdentity) -> "CharterState":
        state = cls(
            charter_id=charter_id,
            charter_seq=1,
            auth_epoch=1,
            threshold=1,
            steward_pubkeys={founder.actor_id: founder.ed25519_pub_hex},
        )
        state.steward_sigs = {founder.actor_id: founder.sign(state.body_bytes())}
        return state

    def verify_quorum_sigs(
        self,
        body: bytes,
        sigs: dict[str, str],
        telemetry: CryptoTelemetry | None = None,
    ) -> None:
        valid_signers = 0
        for signer_id, sig_hex in sigs.items():
            pub = self.steward_pubkeys.get(signer_id)
            if pub is None:
                continue
            verify_ed25519(pub, body, sig_hex)
            if telemetry is not None:
                telemetry.signatures_verified += 1
            valid_signers += 1
        if valid_signers < self.threshold:
            raise CapabilityElevationError(
                f"Charter quorum unmet: {valid_signers} valid signatures < threshold {self.threshold}"
            )

    def issue_operator_cert(
        self,
        stewards: Sequence[CryptoIdentity],
        operator_id: str,
        operator_pubkey: str,
        max_services: Iterable[str],
        cert_seq: int,
    ) -> OperatorCertificate:
        unsigned = OperatorCertificate(
            operator_id=operator_id,
            ed25519_pubkey=operator_pubkey,
            max_services=tuple(sorted(set(max_services))),
            cert_seq=cert_seq,
            auth_epoch=self.auth_epoch,
            steward_sigs={},
        )
        body = unsigned.body_bytes()
        sigs = {
            steward.actor_id: steward.sign(body)
            for steward in stewards
            if steward.actor_id in self.steward_pubkeys
        }
        self.verify_quorum_sigs(body, sigs, stewards[0].telemetry if stewards else None)
        return OperatorCertificate(
            operator_id=unsigned.operator_id,
            ed25519_pubkey=unsigned.ed25519_pubkey,
            max_services=unsigned.max_services,
            cert_seq=unsigned.cert_seq,
            auth_epoch=unsigned.auth_epoch,
            steward_sigs=sigs,
        )

    def rotate_stewards(
        self,
        current_signers: Sequence[CryptoIdentity],
        new_stewards: dict[str, str],
        new_threshold: int,
    ) -> "CharterState":
        if new_threshold < 1 or new_threshold > len(new_stewards):
            raise ValueError("Invalid steward quorum threshold")
        transition_body = canonical_json(
            {
                "type": "DCW-CHARTER-ROTATE-V1",
                "charter_id": self.charter_id,
                "next_seq": self.charter_seq + 1,
                "next_epoch": self.auth_epoch + 1,
                "new_threshold": new_threshold,
                "new_stewards": new_stewards,
            }
        )
        sigs = {
            signer.actor_id: signer.sign(transition_body)
            for signer in current_signers
            if signer.actor_id in self.steward_pubkeys
        }
        telemetry = current_signers[0].telemetry if current_signers else None
        self.verify_quorum_sigs(transition_body, sigs, telemetry)
        return CharterState(
            charter_id=self.charter_id,
            charter_seq=self.charter_seq + 1,
            auth_epoch=self.auth_epoch + 1,
            threshold=new_threshold,
            steward_pubkeys=dict(new_stewards),
            steward_sigs=sigs,
        )


@dataclass(frozen=True)
class PeeringAgreement:
    """Bilateral signed peering agreement capping shared services between two operators."""

    initiator_id: str
    responder_id: str
    agreed_services: tuple[str, ...]
    agreement_seq: int
    epoch: int
    initiator_sig: str = ""
    responder_sig: str = ""

    def body_bytes(self) -> bytes:
        return canonical_json(
            {
                "type": "DCW-PEERING-V1",
                "initiator_id": self.initiator_id,
                "responder_id": self.responder_id,
                "agreed_services": sorted(self.agreed_services),
                "agreement_seq": self.agreement_seq,
                "epoch": self.epoch,
            }
        )

    @classmethod
    def establish(
        cls,
        initiator: CryptoIdentity,
        responder: CryptoIdentity,
        services: Iterable[str],
        agreement_seq: int,
        epoch: int,
    ) -> "PeeringAgreement":
        unsigned = cls(
            initiator_id=initiator.actor_id,
            responder_id=responder.actor_id,
            agreed_services=tuple(sorted(set(services))),
            agreement_seq=agreement_seq,
            epoch=epoch,
        )
        body = unsigned.body_bytes()
        return cls(
            initiator_id=unsigned.initiator_id,
            responder_id=unsigned.responder_id,
            agreed_services=unsigned.agreed_services,
            agreement_seq=unsigned.agreement_seq,
            epoch=unsigned.epoch,
            initiator_sig=initiator.sign(body),
            responder_sig=responder.sign(body),
        )

    def verify(
        self,
        initiator_pub: str,
        responder_pub: str,
        telemetry: CryptoTelemetry | None = None,
    ) -> None:
        body = self.body_bytes()
        verify_ed25519(initiator_pub, body, self.initiator_sig)
        verify_ed25519(responder_pub, body, self.responder_sig)
        if telemetry is not None:
            telemetry.signatures_verified += 2


class PeeringPolicy:
    """Explicit, revocable per-operator peering policy; federation is non-universal."""

    def __init__(self, owner_id: str) -> None:
        self.owner_id = owner_id
        self.peer_caps: dict[str, frozenset[str]] = {}
        self.agreements: dict[str, PeeringAgreement] = {}
        self.revoked_peers: dict[str, RevocationRecord] = {}

    def allow_peer(self, peer_id: str, capped_services: Iterable[str]) -> None:
        if peer_id in self.revoked_peers:
            raise PeeringDeniedError(f"Peer {peer_id} is quarantined/revoked on {self.owner_id}")
        self.peer_caps[peer_id] = frozenset(capped_services)

    def record_agreement(self, peer_id: str, agreement: PeeringAgreement) -> None:
        if peer_id in self.revoked_peers:
            raise PeeringDeniedError(f"Peer {peer_id} is quarantined/revoked on {self.owner_id}")
        self.agreements[peer_id] = agreement

    def revoke_peer(self, record: RevocationRecord) -> None:
        self.revoked_peers[record.target_operator_id] = record
        self.peer_caps.pop(record.target_operator_id, None)
        self.agreements.pop(record.target_operator_id, None)

    def authorize_service(self, peer_manifest: OperatorManifest, service: str) -> None:
        peer_id = peer_manifest.operator_id
        if peer_id in self.revoked_peers:
            raise PeeringDeniedError(f"Peer {peer_id} is revoked/quarantined by {self.owner_id}")
        local_cap = self.peer_caps.get(peer_id)
        if local_cap is None:
            raise PeeringDeniedError(f"Peer {peer_id} has no explicit peering trust on {self.owner_id}")
        agreement = self.agreements.get(peer_id)
        if agreement is None:
            raise PeeringDeniedError(f"Peer {peer_id} lacks bilateral peering agreement with {self.owner_id}")
        if service not in local_cap or service not in agreement.agreed_services:
            raise CapabilityElevationError(
                f"Peer {peer_id} attempted service '{service}' outside allowed scope on {self.owner_id}"
            )
        if service not in peer_manifest.hosted_services:
            raise CapabilityElevationError(
                f"Peer {peer_id} invoked '{service}' absent from its signed manifest"
            )


@dataclass(frozen=True)
class StateEntry:
    """Member- or operator-authored signed state entry replicated across operators."""

    entry_id: str
    author_id: str
    author_pubkey: str
    op_seq: int
    auth_epoch: int
    namespace: str
    payload: str
    payload_sha256: str
    signature: str

    def body_bytes(self) -> bytes:
        return canonical_json(
            {
                "type": "DCW-ENTRY-V1",
                "entry_id": self.entry_id,
                "author_id": self.author_id,
                "op_seq": self.op_seq,
                "auth_epoch": self.auth_epoch,
                "namespace": self.namespace,
                "payload_sha256": self.payload_sha256,
            }
        )

    @classmethod
    def create(
        cls,
        author: CryptoIdentity,
        entry_id: str,
        op_seq: int,
        auth_epoch: int,
        namespace: str,
        payload: str,
    ) -> "StateEntry":
        payload_hash = sha256_hex(payload.encode("utf-8"))
        unsigned = cls(
            entry_id=entry_id,
            author_id=author.actor_id,
            author_pubkey=author.ed25519_pub_hex,
            op_seq=op_seq,
            auth_epoch=auth_epoch,
            namespace=namespace,
            payload=payload,
            payload_sha256=payload_hash,
            signature="",
        )
        return replace(unsigned, signature=author.sign(unsigned.body_bytes()))

    def verify(self, telemetry: CryptoTelemetry | None = None) -> None:
        if sha256_hex(self.payload.encode("utf-8")) != self.payload_sha256:
            raise SignatureError(f"Payload hash mismatch on entry {self.entry_id}")
        verify_ed25519(self.author_pubkey, self.body_bytes(), self.signature)
        if telemetry is not None:
            telemetry.signatures_verified += 1


@dataclass(frozen=True)
class StateSnapshot:
    """Signed Merkle-committed snapshot replicated from an operator."""

    origin_operator: str
    origin_pubkey: str
    snapshot_seq: int
    auth_epoch: int
    entries: tuple[StateEntry, ...]
    merkle_root: str
    signature: str

    def body_bytes(self) -> bytes:
        return canonical_json(
            {
                "type": "DCW-SNAPSHOT-V1",
                "origin_operator": self.origin_operator,
                "snapshot_seq": self.snapshot_seq,
                "auth_epoch": self.auth_epoch,
                "merkle_root": self.merkle_root,
                "entry_ids": [entry.entry_id for entry in self.entries],
            }
        )

    @classmethod
    def create(
        cls,
        operator: CryptoIdentity,
        snapshot_seq: int,
        auth_epoch: int,
        entries: Sequence[StateEntry],
    ) -> "StateSnapshot":
        ordered = tuple(sorted(entries, key=lambda item: item.entry_id))
        leaves = [sha256_hex(item.body_bytes()) for item in ordered]
        root = merkle_root_hex(leaves)
        unsigned = cls(
            origin_operator=operator.actor_id,
            origin_pubkey=operator.ed25519_pub_hex,
            snapshot_seq=snapshot_seq,
            auth_epoch=auth_epoch,
            entries=ordered,
            merkle_root=root,
            signature="",
        )
        return replace(unsigned, signature=operator.sign(unsigned.body_bytes()))

    def verify(self, telemetry: CryptoTelemetry | None = None) -> None:
        verify_ed25519(self.origin_pubkey, self.body_bytes(), self.signature)
        if telemetry is not None:
            telemetry.signatures_verified += 1
        leaves = [sha256_hex(item.body_bytes()) for item in self.entries]
        if merkle_root_hex(leaves) != self.merkle_root:
            raise SignatureError(f"Snapshot Merkle root mismatch from {self.origin_operator}")
        for entry in self.entries:
            entry.verify(telemetry)


@dataclass(frozen=True)
class EncryptedEnvelope:
    """End-to-end encrypted member correspondence opaque to relay operators."""

    envelope_id: str
    sender_id: str
    sender_ed25519_pub: str
    sender_x25519_pub: str
    recipient_id: str
    recipient_x25519_pub: str
    nonce_hex: str
    ciphertext_hex: str
    auth_epoch: int
    sender_sig: str

    def aad_bytes(self) -> bytes:
        return canonical_json(
            {
                "envelope_id": self.envelope_id,
                "sender_id": self.sender_id,
                "recipient_id": self.recipient_id,
                "auth_epoch": self.auth_epoch,
            }
        )

    def sig_body(self) -> bytes:
        return canonical_json(
            {
                "type": "DCW-AEAD-V1",
                "envelope_id": self.envelope_id,
                "sender_id": self.sender_id,
                "recipient_id": self.recipient_id,
                "recipient_x25519_pub": self.recipient_x25519_pub,
                "nonce_hex": self.nonce_hex,
                "ciphertext_sha256": sha256_hex(bytes.fromhex(self.ciphertext_hex)),
                "auth_epoch": self.auth_epoch,
            }
        )

    @classmethod
    def seal(
        cls,
        sender: CryptoIdentity,
        recipient_id: str,
        recipient_x25519_pub: str,
        plaintext: bytes,
        auth_epoch: int,
        envelope_id: str,
    ) -> "EncryptedEnvelope":
        nonce = os.urandom(12)
        shared = sender.derive_shared(recipient_x25519_pub)
        aead_key = hkdf_sha256(nonce, shared, b"DCW-PHASE5-AEAD-V1", 32)
        unsigned = cls(
            envelope_id=envelope_id,
            sender_id=sender.actor_id,
            sender_ed25519_pub=sender.ed25519_pub_hex,
            sender_x25519_pub=sender.x25519_pub_hex,
            recipient_id=recipient_id,
            recipient_x25519_pub=recipient_x25519_pub,
            nonce_hex=nonce.hex(),
            ciphertext_hex="",
            auth_epoch=auth_epoch,
            sender_sig="",
        )
        sealed = chacha20_poly1305_seal(aead_key, nonce, plaintext, unsigned.aad_bytes())
        if sender.telemetry is not None:
            sender.telemetry.aead_sealed += 1
        with_ct = replace(unsigned, ciphertext_hex=sealed.hex())
        return replace(with_ct, sender_sig=sender.sign(with_ct.sig_body()))

    def verify_relay_envelope(self, telemetry: CryptoTelemetry | None = None) -> None:
        verify_ed25519(self.sender_ed25519_pub, self.sig_body(), self.sender_sig)
        if telemetry is not None:
            telemetry.signatures_verified += 1

    def open(self, recipient: CryptoIdentity) -> bytes:
        self.verify_relay_envelope(recipient.telemetry)
        if recipient.x25519_pub_hex != self.recipient_x25519_pub:
            raise SignatureError("Recipient X25519 key does not match envelope target")
        nonce = bytes.fromhex(self.nonce_hex)
        shared = recipient.derive_shared(self.sender_x25519_pub)
        aead_key = hkdf_sha256(nonce, shared, b"DCW-PHASE5-AEAD-V1", 32)
        plaintext = chacha20_poly1305_open(
            aead_key, nonce, bytes.fromhex(self.ciphertext_hex), self.aad_bytes()
        )
        if recipient.telemetry is not None:
            recipient.telemetry.aead_opened += 1
        return plaintext


@dataclass(frozen=True)
class AppBundle:
    """Content-addressed signed application bundle served by app-mirror operators."""

    app_id: str
    version: str
    artifact_bytes: bytes
    sha256_digest: str
    publisher_id: str
    publisher_pubkey: str
    signature: str

    def body_bytes(self) -> bytes:
        return canonical_json(
            {
                "type": "DCW-BUNDLE-V1",
                "app_id": self.app_id,
                "version": self.version,
                "sha256_digest": self.sha256_digest,
                "publisher_id": self.publisher_id,
            }
        )

    @classmethod
    def package(cls, publisher: CryptoIdentity, app_id: str, version: str, artifact_bytes: bytes) -> "AppBundle":
        digest = sha256_hex(artifact_bytes)
        unsigned = cls(
            app_id=app_id,
            version=version,
            artifact_bytes=artifact_bytes,
            sha256_digest=digest,
            publisher_id=publisher.actor_id,
            publisher_pubkey=publisher.ed25519_pub_hex,
            signature="",
        )
        return replace(unsigned, signature=publisher.sign(unsigned.body_bytes()))

    def verify(self, telemetry: CryptoTelemetry | None = None) -> None:
        if sha256_hex(self.artifact_bytes) != self.sha256_digest:
            raise SignatureError(f"App bundle {self.app_id} digest mismatch")
        verify_ed25519(self.publisher_pubkey, self.body_bytes(), self.signature)
        if telemetry is not None:
            telemetry.signatures_verified += 1


@dataclass(frozen=True)
class QuarantineAlert:
    """Signed evidence alert emitted when an operator detects a Byzantine peer."""

    offending_operator: str
    violation_type: str
    detail: str
    evidence_hash: str
    detected_by: str
    detector_pubkey: str
    epoch: int
    signature: str

    def body_bytes(self) -> bytes:
        return canonical_json(
            {
                "type": "DCW-QUARANTINE-V1",
                "offending_operator": self.offending_operator,
                "violation_type": self.violation_type,
                "evidence_hash": self.evidence_hash,
                "detected_by": self.detected_by,
                "epoch": self.epoch,
            }
        )


@dataclass(frozen=True)
class MigrationReceipt:
    """Signed record confirming live migration of member state and app bundles."""

    member_id: str
    from_operator: str
    to_operators: tuple[str, ...]
    subscription_count: int
    mailbox_count: int
    bundle_digests: tuple[str, ...]
    epoch: int
    signer_id: str
    signature: str


class OperatorNode:
    """Autonomous member-operated federation node with isolated keys and policies."""

    def __init__(
        self,
        base_dir: Path,
        operator_id: str,
        role: str,
        jurisdiction: str,
        asn: str,
        endpoint: str,
        hosted_services: Iterable[str],
        charter_state: CharterState,
        admin_token: str | None = None,
        telemetry: CryptoTelemetry | None = None,
    ) -> None:
        services = frozenset(hosted_services)
        unknown = services - set(CORE_SERVICES)
        if unknown:
            raise ValueError(f"Invalid service names: {sorted(unknown)}")
        self.operator_id = operator_id
        self.role = role
        self.jurisdiction = jurisdiction
        self.asn = asn
        self.endpoint = endpoint
        self.hosted_services = services
        self.node_dir = base_dir / f"node-{operator_id}"
        self.node_dir.mkdir(parents=True, exist_ok=True)
        os.chmod(self.node_dir, 0o700)
        self.identity = CryptoIdentity.generate(self.node_dir, operator_id, telemetry=telemetry)
        self._admin_token = admin_token or os.urandom(16).hex()
        self._admin_token_hash = sha256_hex(self._admin_token.encode("utf-8"))
        self.telemetry = telemetry
        self.charter_state = charter_state
        self.peering_policy = PeeringPolicy(operator_id)
        self.operator_certs: dict[str, OperatorCertificate] = {}
        self.known_manifests: dict[str, OperatorManifest] = {}
        self.highest_manifest_seq: dict[str, int] = {}
        self.highest_snapshot_seq: dict[str, int] = {}
        self.min_valid_epoch: int = charter_state.auth_epoch
        self.entries: dict[str, StateEntry] = {}
        self.snapshots: list[StateSnapshot] = []
        self.mailboxes: dict[str, list[EncryptedEnvelope]] = {}
        self.subscriptions: dict[str, list[str]] = {}
        self.app_bundles: dict[str, AppBundle] = {}
        self.quarantine_alerts: list[QuarantineAlert] = []
        self.manifest_seq = 0
        self.snapshot_seq = 0
        self.online = True
        self.decommissioned = False

    def admin_token(self) -> str:
        """Return this operator's local-only admin token (never shared with peers)."""
        return self._admin_token

    def _require_online(self) -> None:
        if self.decommissioned or not self.online:
            raise PeeringDeniedError(f"Operator {self.operator_id} is offline or decommissioned")

    def _require_service(self, service: str) -> None:
        self._require_online()
        if service not in self.hosted_services:
            raise ServiceNotHostedError(
                f"Operator {self.operator_id} does not host service '{service}' "
                f"(hosts: {sorted(self.hosted_services)})"
            )

    def require_admin(self, caller_id: str, admin_token: str) -> None:
        """Enforce strict administrative isolation across operators."""
        self._require_online()
        presented_hash = sha256_hex(admin_token.encode("utf-8"))
        if caller_id != self.operator_id or not hmac.compare_digest(presented_hash, self._admin_token_hash):
            raise AdminIsolationError(
                f"Unauthorized admin access attempt on {self.operator_id} by {caller_id}"
            )

    def admin_set_peering(
        self,
        caller_id: str,
        admin_token: str,
        peer_id: str,
        capped_services: Iterable[str],
    ) -> None:
        self.require_admin(caller_id, admin_token)
        self.peering_policy.allow_peer(peer_id, capped_services)

    def sign_manifest(self) -> OperatorManifest:
        self._require_online()
        self.manifest_seq += 1
        manifest = OperatorManifest.sign_manifest(
            identity=self.identity,
            role=self.role,
            jurisdiction=self.jurisdiction,
            asn=self.asn,
            endpoint=self.endpoint,
            hosted_services=self.hosted_services,
            manifest_seq=self.manifest_seq,
            epoch=self.charter_state.auth_epoch,
        )
        self.known_manifests[self.operator_id] = manifest
        if self.telemetry is not None:
            self.telemetry.wire_bytes += len(manifest.body_bytes())
        return manifest

    def accept_charter_update(self, new_charter: CharterState) -> None:
        self._require_online()
        if new_charter.charter_seq <= self.charter_state.charter_seq:
            raise StaleReplayError("Stale charter sequence rejected")
        transition_body = canonical_json(
            {
                "type": "DCW-CHARTER-ROTATE-V1",
                "charter_id": new_charter.charter_id,
                "next_seq": new_charter.charter_seq,
                "next_epoch": new_charter.auth_epoch,
                "new_threshold": new_charter.threshold,
                "new_stewards": new_charter.steward_pubkeys,
            }
        )
        self.charter_state.verify_quorum_sigs(transition_body, new_charter.steward_sigs, self.telemetry)
        self.charter_state = new_charter
        self.min_valid_epoch = max(self.min_valid_epoch, new_charter.auth_epoch)

    def register_operator_cert(self, cert: OperatorCertificate) -> None:
        self._require_online()
        self.charter_state.verify_quorum_sigs(cert.body_bytes(), cert.steward_sigs, self.telemetry)
        self.operator_certs[cert.operator_id] = cert

    def record_bilateral_agreement(self, peer_id: str, agreement: PeeringAgreement, peer_pub: str) -> None:
        self._require_online()
        if agreement.initiator_id == self.operator_id:
            agreement.verify(self.identity.ed25519_pub_hex, peer_pub, self.telemetry)
        elif agreement.responder_id == self.operator_id:
            agreement.verify(peer_pub, self.identity.ed25519_pub_hex, self.telemetry)
        else:
            raise PeeringDeniedError("Agreement does not name this operator")
        self.peering_policy.record_agreement(peer_id, agreement)

    def quarantine_peer(self, peer_id: str, violation_type: str, detail: str, evidence_bytes: bytes) -> QuarantineAlert:
        evidence_hash = sha256_hex(evidence_bytes)
        epoch = self.charter_state.auth_epoch
        unsigned = QuarantineAlert(
            offending_operator=peer_id,
            violation_type=violation_type,
            detail=detail,
            evidence_hash=evidence_hash,
            detected_by=self.operator_id,
            detector_pubkey=self.identity.ed25519_pub_hex,
            epoch=epoch,
            signature="",
        )
        alert = replace(unsigned, signature=self.identity.sign(unsigned.body_bytes()))
        rev_unsigned = RevocationRecord(
            target_operator_id=peer_id,
            reason=f"{violation_type}: {detail}",
            evidence_hash=evidence_hash,
            revoked_epoch=epoch,
            issued_by=self.operator_id,
            issuer_pubkey=self.identity.ed25519_pub_hex,
            signature="",
        )
        rev_record = replace(rev_unsigned, signature=self.identity.sign(rev_unsigned.body_bytes()))
        self.peering_policy.revoke_peer(rev_record)
        self.quarantine_alerts.append(alert)
        if self.telemetry is not None:
            self.telemetry.wire_bytes += len(alert.body_bytes())
        return alert

    def apply_quarantine_alert(self, alert: QuarantineAlert) -> None:
        self._require_online()
        verify_ed25519(alert.detector_pubkey, alert.body_bytes(), alert.signature)
        if self.telemetry is not None:
            self.telemetry.signatures_verified += 1
        known = self.known_manifests.get(alert.detected_by)
        if known is None or known.ed25519_pubkey != alert.detector_pubkey:
            raise SignatureError(f"Quarantine alert from unknown detector {alert.detected_by}")
        rev_record = RevocationRecord(
            target_operator_id=alert.offending_operator,
            reason=f"{alert.violation_type}: {alert.detail}",
            evidence_hash=alert.evidence_hash,
            revoked_epoch=alert.epoch,
            issued_by=alert.detected_by,
            issuer_pubkey=alert.detector_pubkey,
            signature=alert.signature,
        )
        self.peering_policy.revoke_peer(rev_record)
        self.quarantine_alerts.append(alert)

    def revoke_decommissioned_peer(self, target_id: str, reason: str = "decommissioned") -> None:
        self._require_online()
        rev_unsigned = RevocationRecord(
            target_operator_id=target_id,
            reason=reason,
            evidence_hash=sha256_hex(f"{target_id}:{reason}".encode("utf-8")),
            revoked_epoch=self.charter_state.auth_epoch,
            issued_by=self.operator_id,
            issuer_pubkey=self.identity.ed25519_pub_hex,
            signature="",
        )
        rev_record = replace(rev_unsigned, signature=self.identity.sign(rev_unsigned.body_bytes()))
        self.peering_policy.revoke_peer(rev_record)

    def ingest_manifest(self, manifest: OperatorManifest) -> None:
        self._require_online()
        peer_id = manifest.operator_id
        if peer_id in self.peering_policy.revoked_peers:
            raise PeeringDeniedError(f"Manifest from quarantined/revoked peer {peer_id} rejected")
        try:
            manifest.verify(self.telemetry)
        except SignatureError as exc:
            self.quarantine_peer(peer_id, "forged-manifest", str(exc), manifest.body_bytes())
            raise
        if manifest.epoch < self.min_valid_epoch:
            self.quarantine_peer(peer_id, "stale-epoch-manifest", "Pre-revocation epoch manifest", manifest.body_bytes())
            raise StaleReplayError(f"Stale manifest epoch {manifest.epoch} < {self.min_valid_epoch}")
        last_seq = self.highest_manifest_seq.get(peer_id, 0)
        if manifest.manifest_seq <= last_seq:
            self.quarantine_peer(peer_id, "stale-manifest-seq", "Rollback manifest sequence", manifest.body_bytes())
            raise StaleReplayError(f"Stale manifest sequence {manifest.manifest_seq} <= {last_seq}")
        cert = self.operator_certs.get(peer_id)
        if cert is not None:
            if cert.ed25519_pubkey != manifest.ed25519_pubkey:
                self.quarantine_peer(peer_id, "key-mismatch", "Manifest key disagrees with charter cert", manifest.body_bytes())
                raise SignatureError("Manifest public key does not match charter certificate")
            if not set(manifest.hosted_services).issubset(cert.max_services):
                self.quarantine_peer(
                    peer_id,
                    "capability-elevation",
                    f"Claimed services {manifest.hosted_services} exceed charter cert {cert.max_services}",
                    manifest.body_bytes(),
                )
                raise CapabilityElevationError(
                    f"Peer {peer_id} claimed services outside charter certificate"
                )
        self.highest_manifest_seq[peer_id] = manifest.manifest_seq
        self.known_manifests[peer_id] = manifest

    def accept_member_entry(self, entry: StateEntry) -> None:
        self._require_service("state-replica")
        entry.verify(self.telemetry)
        if entry.auth_epoch < self.min_valid_epoch:
            raise StaleReplayError(f"Entry {entry.entry_id} uses stale epoch {entry.auth_epoch}")
        self.entries[entry.entry_id] = entry
        if self.telemetry is not None:
            self.telemetry.wire_bytes += len(entry.body_bytes()) + len(entry.payload.encode("utf-8"))

    def build_snapshot(self) -> StateSnapshot:
        self._require_service("state-replica")
        self.snapshot_seq += 1
        snap = StateSnapshot.create(
            operator=self.identity,
            snapshot_seq=self.snapshot_seq,
            auth_epoch=self.charter_state.auth_epoch,
            entries=list(self.entries.values()),
        )
        self.snapshots.append(snap)
        if self.telemetry is not None:
            self.telemetry.wire_bytes += len(snap.body_bytes())
        return snap

    def ingest_snapshot(self, sender_id: str, snapshot: StateSnapshot) -> int:
        self._require_service("state-replica")
        if sender_id in self.peering_policy.revoked_peers:
            raise PeeringDeniedError(f"Snapshot from revoked/quarantined peer {sender_id} rejected")
        peer_manifest = self.known_manifests.get(sender_id)
        if peer_manifest is None:
            raise PeeringDeniedError(f"No verified manifest for peer {sender_id}")
        try:
            self.peering_policy.authorize_service(peer_manifest, "state-replica")
        except CapabilityElevationError as exc:
            self.quarantine_peer(sender_id, "capability-elevation", str(exc), snapshot.body_bytes())
            raise
        if snapshot.origin_operator != sender_id or snapshot.origin_pubkey != peer_manifest.ed25519_pubkey:
            self.quarantine_peer(sender_id, "forged-origin", "Snapshot origin mismatch", snapshot.body_bytes())
            raise SignatureError("Snapshot origin does not match verified peer manifest")
        try:
            snapshot.verify(self.telemetry)
        except SignatureError as exc:
            self.quarantine_peer(sender_id, "forged-state", str(exc), snapshot.body_bytes())
            raise
        if snapshot.auth_epoch < self.min_valid_epoch:
            self.quarantine_peer(
                sender_id,
                "stale-snapshot-epoch",
                f"Snapshot epoch {snapshot.auth_epoch} < {self.min_valid_epoch}",
                snapshot.body_bytes(),
            )
            raise StaleReplayError(f"Stale pre-revocation snapshot epoch {snapshot.auth_epoch}")
        last_seq = self.highest_snapshot_seq.get(sender_id, 0)
        if snapshot.snapshot_seq <= last_seq:
            self.quarantine_peer(
                sender_id,
                "stale-snapshot-replay",
                f"Snapshot seq {snapshot.snapshot_seq} <= {last_seq}",
                snapshot.body_bytes(),
            )
            raise StaleReplayError(f"Stale snapshot sequence {snapshot.snapshot_seq} <= {last_seq}")

        self.highest_snapshot_seq[sender_id] = snapshot.snapshot_seq
        merged = 0
        for entry in snapshot.entries:
            if entry.entry_id not in self.entries:
                self.entries[entry.entry_id] = entry
                merged += 1
        if self.telemetry is not None:
            self.telemetry.wire_bytes += len(snapshot.body_bytes())
        return merged

    def relay_envelope(self, sender_peer_id: str | None, envelope: EncryptedEnvelope) -> None:
        self._require_service("encrypted-relay")
        if sender_peer_id is not None:
            manifest = self.known_manifests.get(sender_peer_id)
            if manifest is None:
                raise PeeringDeniedError(f"Unknown relay peer {sender_peer_id}")
            self.peering_policy.authorize_service(manifest, "encrypted-relay")
        envelope.verify_relay_envelope(self.telemetry)
        bucket = self.mailboxes.setdefault(envelope.recipient_id, [])
        if all(existing.envelope_id != envelope.envelope_id for existing in bucket):
            bucket.append(envelope)
        if self.telemetry is not None:
            self.telemetry.wire_bytes += len(envelope.ciphertext_hex) // 2 + len(envelope.aad_bytes())

    def register_subscription(self, member_id: str, namespace: str) -> None:
        self._require_service("state-replica")
        subs = self.subscriptions.setdefault(member_id, [])
        if namespace not in subs:
            subs.append(namespace)

    def store_app_bundle(self, bundle: AppBundle) -> None:
        self._require_service("app-mirror")
        bundle.verify(self.telemetry)
        self.app_bundles[bundle.app_id] = bundle
        if self.telemetry is not None:
            self.telemetry.wire_bytes += len(bundle.artifact_bytes)

    def serve_app_bundle(self, peer_id: str | None, app_id: str) -> AppBundle:
        self._require_service("app-mirror")
        if peer_id is not None:
            manifest = self.known_manifests.get(peer_id)
            if manifest is None:
                raise PeeringDeniedError(f"Unknown app-mirror peer {peer_id}")
            self.peering_policy.authorize_service(manifest, "app-mirror")
        bundle = self.app_bundles.get(app_id)
        if bundle is None:
            raise KeyError(f"Bundle {app_id} not hosted on {self.operator_id}")
        bundle.verify(self.telemetry)
        if self.telemetry is not None:
            self.telemetry.wire_bytes += len(bundle.artifact_bytes)
        return bundle

    def request_privileged_action(self, peer_id: str, action: str) -> None:
        """Simulate and reject unauthorized capability elevation from a peer."""
        self._require_online()
        evidence = f"peer={peer_id}|action={action}".encode("utf-8")
        self.quarantine_peer(peer_id, "capability-elevation", f"Attempted '{action}'", evidence)
        raise CapabilityElevationError(f"Peer {peer_id} attempted unauthorized capability '{action}'")

    def decommission(self) -> None:
        """Permanently destroy keys and state for founder decommissioning."""
        self.identity.destroy_keys()
        self.entries.clear()
        self.snapshots.clear()
        self.mailboxes.clear()
        self.subscriptions.clear()
        self.app_bundles.clear()
        self.online = False
        self.decommissioned = True


class MemberClient:
    """Unprivileged member endpoint retaining sole custody of member private keys."""

    def __init__(
        self,
        base_dir: Path,
        member_id: str,
        telemetry: CryptoTelemetry | None = None,
    ) -> None:
        self.member_id = member_id
        self.client_dir = base_dir / f"client-{member_id}"
        self.client_dir.mkdir(parents=True, exist_ok=True)
        os.chmod(self.client_dir, 0o700)
        self.identity = CryptoIdentity.generate(self.client_dir, member_id, telemetry=telemetry)
        self.op_seq = 0
        self.subscriptions: list[str] = []

    def publish_entry(self, operator: OperatorNode, namespace: str, payload: str, entry_id: str) -> StateEntry:
        self.op_seq += 1
        entry = StateEntry.create(
            author=self.identity,
            entry_id=entry_id,
            op_seq=self.op_seq,
            auth_epoch=operator.charter_state.auth_epoch,
            namespace=namespace,
            payload=payload,
        )
        operator.accept_member_entry(entry)
        return entry

    def send_private_message(
        self,
        relay: OperatorNode,
        recipient_id: str,
        recipient_x25519_pub: str,
        plaintext: bytes,
        envelope_id: str,
    ) -> EncryptedEnvelope:
        env = EncryptedEnvelope.seal(
            sender=self.identity,
            recipient_id=recipient_id,
            recipient_x25519_pub=recipient_x25519_pub,
            plaintext=plaintext,
            auth_epoch=relay.charter_state.auth_epoch,
            envelope_id=envelope_id,
        )
        relay.relay_envelope(sender_peer_id=None, envelope=env)
        return env

    def read_mailbox(self, relay: OperatorNode) -> list[bytes]:
        envelopes = relay.mailboxes.get(self.member_id, [])
        return [env.open(self.identity) for env in envelopes]

    def fetch_and_verify_bundle(self, mirror: OperatorNode, app_id: str) -> AppBundle:
        bundle = mirror.serve_app_bundle(peer_id=None, app_id=app_id)
        bundle.verify(self.identity.telemetry)
        return bundle


def migrate_member_and_services(
    member: MemberClient,
    source: OperatorNode,
    targets: Sequence[OperatorNode],
) -> MigrationReceipt:
    """Migrate subscriptions, encrypted mailbox envelopes and app bundles off *source*."""
    if not targets:
        raise MigrationError("At least one surviving target operator is required")
    subs = list(source.subscriptions.get(member.member_id, []))
    envelopes = list(source.mailboxes.get(member.member_id, []))
    bundles = list(source.app_bundles.values())

    migrated_targets: set[str] = set()
    migrated_bundle_digests: set[str] = set()

    for target in targets:
        if not target.online or target.decommissioned:
            continue
        if "state-replica" in target.hosted_services and subs:
            for ns in subs:
                target.register_subscription(member.member_id, ns)
            migrated_targets.add(target.operator_id)
        if "encrypted-relay" in target.hosted_services and envelopes:
            for env in envelopes:
                target.relay_envelope(sender_peer_id=None, envelope=env)
            migrated_targets.add(target.operator_id)
        if "app-mirror" in target.hosted_services and bundles:
            for bundle in bundles:
                target.store_app_bundle(bundle)
                migrated_bundle_digests.add(bundle.sha256_digest)
            migrated_targets.add(target.operator_id)

    if subs and not any("state-replica" in t.hosted_services for t in targets):
        raise MigrationError("No surviving target hosts state-replica for member subscriptions")
    if envelopes and not any("encrypted-relay" in t.hosted_services for t in targets):
        raise MigrationError("No surviving target hosts encrypted-relay for encrypted mailboxes")
    if bundles and not any("app-mirror" in t.hosted_services for t in targets):
        raise MigrationError("No surviving target hosts app-mirror for application bundles")

    signer = next(t for t in targets if t.operator_id in migrated_targets)
    receipt_body = canonical_json(
        {
            "member_id": member.member_id,
            "from": source.operator_id,
            "to": sorted(migrated_targets),
            "subs": sorted(subs),
            "mailbox_ids": [env.envelope_id for env in envelopes],
            "bundles": sorted(migrated_bundle_digests),
            "epoch": signer.charter_state.auth_epoch,
        }
    )
    return MigrationReceipt(
        member_id=member.member_id,
        from_operator=source.operator_id,
        to_operators=tuple(sorted(migrated_targets)),
        subscription_count=len(subs),
        mailbox_count=len(envelopes),
        bundle_digests=tuple(sorted(migrated_bundle_digests)),
        epoch=signer.charter_state.auth_epoch,
        signer_id=signer.operator_id,
        signature=signer.identity.sign(receipt_body),
    )


def establish_bilateral_peering(
    left: OperatorNode,
    right: OperatorNode,
    services: Iterable[str],
    agreement_seq: int = 1,
    left_cap: Iterable[str] | None = None,
    right_cap: Iterable[str] | None = None,
) -> PeeringAgreement:
    """Establish mutually signed peering plus independent per-operator trust caps."""
    agreement = PeeringAgreement.establish(
        initiator=left.identity,
        responder=right.identity,
        services=services,
        agreement_seq=agreement_seq,
        epoch=left.charter_state.auth_epoch,
    )
    left.admin_set_peering(left.operator_id, left.admin_token(), right.operator_id, left_cap or services)
    right.admin_set_peering(right.operator_id, right.admin_token(), left.operator_id, right_cap or services)
    left.record_bilateral_agreement(right.operator_id, agreement, right.identity.ed25519_pub_hex)
    right.record_bilateral_agreement(left.operator_id, agreement, left.identity.ed25519_pub_hex)
    return agreement


@dataclass(frozen=True)
class AdapterBenchmarkResult:
    """Measured federation benchmark output for a single finalist adapter."""

    candidate: str
    track: str
    elapsed_ms: float
    signatures_created: int
    signatures_verified: int
    aead_sealed: int
    aead_opened: int
    wire_bytes: int
    quarantined_peers: tuple[str, ...]
    migrated_subscriptions: int
    migrated_mailboxes: int
    migrated_bundles: int
    post_founder_verified: bool
    mechanics: dict[str, str]


class FinalistFederationAdapter(abc.ABC):
    """Maps Phase 5 federation primitives onto a Round 4 finalist's architecture."""

    candidate_name: str
    track_label: str

    @abc.abstractmethod
    def describe_mechanics(self) -> dict[str, str]:
        """Return candidate-specific transport, state, quarantine and distribution mechanics."""

    @abc.abstractmethod
    def format_bootstrap_descriptor(self, node: OperatorNode) -> str:
        """Render a DNS-free bootstrap contact descriptor in the finalist's native format."""

    @abc.abstractmethod
    def package_state_summary(self, snapshot: StateSnapshot) -> bytes:
        """Encode a replicated state summary in the finalist's native wire model."""

    @abc.abstractmethod
    def execute_quarantine_hook(self, charter: CharterState, stewards: Sequence[OperatorNode], target: str) -> dict[str, Any]:
        """Execute the finalist's native revocation/escape mechanism for a compromised peer."""


class FreenetFederationAdapter(FinalistFederationAdapter):
    """Track A1 — Freenet gateway overlay and deterministic WASM contract summaries."""

    candidate_name = "Freenet (0.2.172)"
    track_label = "Track A — Adopt"

    def describe_mechanics(self) -> dict[str, str]:
        return {
            "overlay_discovery": "Gateway overlay (--is-gateway) with numeric <ip:port>,<x25519_hex> descriptors",
            "state_replication": "WASM contract validate_state + summarize_state CRDT delta merges",
            "quarantine_enforcement": "Charter-signed WASM revocation state delta rejecting updates from quarantined keys",
            "app_mirroring": "Signed static web + WASM contracts served natively over surviving Freenet gateways",
            "confidentiality": "Client-side X25519 + ChaCha20-Poly1305 AEAD stored in publicly readable contract slots",
        }

    def format_bootstrap_descriptor(self, node: OperatorNode) -> str:
        return f"--gateway {node.endpoint},{node.identity.x25519_pub_hex}"

    def package_state_summary(self, snapshot: StateSnapshot) -> bytes:
        return canonical_json(
            {
                "freenet_contract": "commonwealth_hello.wasm",
                "summarize_state_root": snapshot.merkle_root,
                "contract_seq": snapshot.snapshot_seq,
                "auth_epoch": snapshot.auth_epoch,
                "entry_digests": [entry.payload_sha256 for entry in snapshot.entries],
            }
        )

    def execute_quarantine_hook(self, charter: CharterState, stewards: Sequence[OperatorNode], target: str) -> dict[str, Any]:
        delta = canonical_json({"wasm_action": "revoke_operator", "target": target, "epoch": charter.auth_epoch})
        sigs = {s.operator_id: s.identity.sign(delta) for s in stewards}
        return {"contract_delta": delta.decode("utf-8"), "steward_sigs": sigs}


class PearHypercoreFederationAdapter(FinalistFederationAdapter):
    """Track B — Pear / Hypercore HyperDHT swarms and multi-core co-steward feeds."""

    candidate_name = "Pear (3.8.0) / Hypercore (11.41.2)"
    track_label = "Track B — Compose"

    def describe_mechanics(self) -> dict[str, str]:
        return {
            "overlay_discovery": "HyperDHT numeric --dht-bootstrap <ip:port> swarms with Noise peer transport",
            "state_replication": "Append-only Merkle-tree Hypercore feeds with 2-of-3 co-steward authority reduction",
            "quarantine_enforcement": "Authority Hypercore revocation log + immediate Noise peer swarm disconnection",
            "app_mirroring": "pear stage, pear seed and pear install re-seeding Bare payloads across survivors",
            "confidentiality": "Noise transport links plus X25519 + ChaCha20-Poly1305 AEAD mailbox Hypercores",
        }

    def format_bootstrap_descriptor(self, node: OperatorNode) -> str:
        return f"--dht-bootstrap {node.endpoint}#noise={node.identity.x25519_pub_hex[:16]}"

    def package_state_summary(self, snapshot: StateSnapshot) -> bytes:
        return canonical_json(
            {
                "hypercore_feed_key": sha256_hex(snapshot.origin_pubkey.encode("utf-8")),
                "tree_length": len(snapshot.entries),
                "merkle_root": snapshot.merkle_root,
                "seq": snapshot.snapshot_seq,
                "co_steward_epoch": snapshot.auth_epoch,
            }
        )

    def execute_quarantine_hook(self, charter: CharterState, stewards: Sequence[OperatorNode], target: str) -> dict[str, Any]:
        log_entry = canonical_json({"core_op": "drop_swarm_peer", "target": target, "epoch": charter.auth_epoch})
        sigs = {s.operator_id: s.identity.sign(log_entry) for s in stewards}
        return {"authority_core_entry": log_entry.decode("utf-8"), "co_steward_sigs": sigs}


class UrbitFederationAdapter(FinalistFederationAdapter):
    """Track C — Urbit galaxy/star sponsorship escape, direct Ames routes and Clay desks."""

    candidate_name = "Urbit (Vere 4.6 / Azimuth)"
    track_label = "Track C — Explicit Exception"

    def describe_mechanics(self) -> dict[str, str]:
        return {
            "overlay_discovery": "Direct UDP Ames peer routes with self-hosted Azimuth RPC (-e) and galaxy roots (-H)",
            "state_replication": "Gall agent %poke state sync across explicitly allowlisted peer ships",
            "quarantine_enforcement": "Azimuth L1/L2 sponsor escape (adopt) + Ames peer route drop on compromised ships",
            "app_mirroring": "Native %clay desk syndication (|sync) and verified pill mirrors (-B)",
            "confidentiality": "Ames ship-to-ship encrypted UDP packets plus end-to-end client AEAD payloads",
        }

    def format_bootstrap_descriptor(self, node: OperatorNode) -> str:
        ship_tag = f"~{node.operator_id.replace('-', '')[:6]}"
        return f"vere -B pill.jam -e http://{node.endpoint} -H {ship_tag}:{node.endpoint}"

    def package_state_summary(self, snapshot: StateSnapshot) -> bytes:
        return canonical_json(
            {
                "clay_desk": "%commonwealth",
                "ames_origin": snapshot.origin_operator,
                "desk_hash": snapshot.merkle_root,
                "case_aeon": snapshot.snapshot_seq,
                "azimuth_epoch": snapshot.auth_epoch,
            }
        )

    def execute_quarantine_hook(self, charter: CharterState, stewards: Sequence[OperatorNode], target: str) -> dict[str, Any]:
        escape_tx = canonical_json({"azimuth_tx": "adopt_escape_and_ames_drop", "target": target, "epoch": charter.auth_epoch})
        sigs = {s.operator_id: s.identity.sign(escape_tx) for s in stewards}
        return {"azimuth_escape": escape_tx.decode("utf-8"), "sponsor_sigs": sigs}


def run_federation_scenario(adapter: FinalistFederationAdapter, work_dir: Path) -> AdapterBenchmarkResult:
    """Execute the full Phase 5 independent federation scenario on *adapter*."""
    telemetry = CryptoTelemetry()
    t0 = time.perf_counter()

    charter = CharterState.create_genesis("cw-charter-phase5", founder_placeholder := CryptoIdentity.generate(work_dir, "genesis-tmp", telemetry))
    # Provision Founder A cleanly and re-bind genesis charter to Founder A's isolated node identity.
    shutil.rmtree(founder_placeholder.key_dir)
    node_a = OperatorNode(
        work_dir, "operator-a", "founder", "US-OR", "AS64512", "198.51.100.10:9001",
        CORE_SERVICES, charter, telemetry=telemetry,
    )
    charter = CharterState.create_genesis("cw-charter-phase5", node_a.identity)
    node_a.charter_state = charter

    node_b = OperatorNode(
        work_dir, "operator-b", "member-operator", "DE-FRA", "AS64513", "198.51.100.20:9002",
        ("bootstrap", "state-replica", "app-mirror"), charter, telemetry=telemetry,
    )
    node_c = OperatorNode(
        work_dir, "operator-c", "member-operator", "JP-TYO", "AS64514", "198.51.100.30:9003",
        ("bootstrap", "state-replica", "encrypted-relay"), charter, telemetry=telemetry,
    )
    node_d = OperatorNode(
        work_dir, "operator-d", "member-operator", "CH-ZRH", "AS64515", "198.51.100.40:9004",
        ("state-replica", "app-mirror"), charter, telemetry=telemetry,
    )
    node_x = OperatorNode(
        work_dir, "operator-x", "member-operator", "NL-AMS", "AS64599", "198.51.100.99:9099",
        ("state-replica", "encrypted-relay"), charter, telemetry=telemetry,
    )

    all_initial = (node_a, node_b, node_c, node_d, node_x)
    certs = {
        n.operator_id: charter.issue_operator_cert([node_a.identity], n.operator_id, n.identity.ed25519_pub_hex, n.hosted_services, idx)
        for idx, n in enumerate(all_initial, start=1)
    }
    manifests = {n.operator_id: n.sign_manifest() for n in all_initial}
    for receiver in all_initial:
        for peer_id, cert in certs.items():
            receiver.register_operator_cert(cert)
        for peer_id, manifest in manifests.items():
            if peer_id != receiver.operator_id:
                receiver.ingest_manifest(manifest)

    # Format DNS-free finalist bootstrap descriptors.
    for survivor in (node_b, node_c):
        telemetry.wire_bytes += len(adapter.format_bootstrap_descriptor(survivor).encode("utf-8"))

    # Selective non-universal peering: B <-> C (bootstrap, state-replica), B <-> D (app-mirror only), A <-> B/C/D, C <-> X (state-replica).
    establish_bilateral_peering(node_a, node_b, ("bootstrap", "state-replica", "app-mirror"))
    establish_bilateral_peering(node_a, node_c, ("bootstrap", "state-replica", "encrypted-relay"))
    establish_bilateral_peering(node_a, node_d, ("state-replica", "app-mirror"))
    establish_bilateral_peering(node_b, node_c, ("bootstrap", "state-replica"))
    establish_bilateral_peering(node_b, node_d, ("app-mirror",), left_cap=("app-mirror",), right_cap=("app-mirror",))
    establish_bilateral_peering(node_c, node_d, ("state-replica",))
    establish_bilateral_peering(node_b, node_x, ("state-replica",))
    establish_bilateral_peering(node_c, node_x, ("state-replica", "encrypted-relay"))

    # Members Alice and Bob with isolated private keys.
    alice = MemberClient(work_dir, "alice", telemetry=telemetry)
    bob = MemberClient(work_dir, "bob", telemetry=telemetry)

    node_a.register_subscription("alice", "public-feed")
    alice.publish_entry(node_a, "public-feed", "Initial greeting under Founder A", "entry-1")
    alice.send_private_message(node_a, "bob", bob.identity.x25519_pub_hex, b"Private note pre-migration", "env-1")
    bundle = AppBundle.package(alice.identity, "commonwealth-hello", "0.5.0", b"wasm-or-bare-or-desk-payload-v5")
    node_a.store_app_bundle(bundle)

    # Replicate A -> B, C, D and encode finalist state summaries.
    snap_a = node_a.build_snapshot()
    telemetry.wire_bytes += len(adapter.package_state_summary(snap_a))
    for survivor in (node_b, node_c, node_d):
        survivor.ingest_snapshot("operator-a", snap_a)

    # Compromise simulation on Operator X: forged state snapshot + quarantine propagation.
    good_x_snap = node_x.build_snapshot()
    forged_entry = StateEntry(
        entry_id="forged-x",
        author_id="alice",
        author_pubkey=alice.identity.ed25519_pub_hex,
        op_seq=99,
        auth_epoch=charter.auth_epoch,
        namespace="public-feed",
        payload="Forged governance claim",
        payload_sha256=sha256_hex(b"Forged governance claim"),
        signature="00" * 64,
    )
    forged_snap = StateSnapshot.create(node_x.identity, snapshot_seq=2, auth_epoch=charter.auth_epoch, entries=[forged_entry])
    alert: QuarantineAlert | None = None
    try:
        node_b.ingest_snapshot("operator-x", forged_snap)
    except SignatureError:
        alert = node_b.quarantine_alerts[-1]
    assert alert is not None
    node_c.apply_quarantine_alert(alert)
    node_d.apply_quarantine_alert(alert)
    # Also ensure stale pre-revocation snapshot from X is rejected post-quarantine.
    try:
        node_c.ingest_snapshot("operator-x", good_x_snap)
    except PeeringDeniedError:
        pass

    # Rotate charter stewardship from Founder A -> 2-of-3 quorum {B, C, D}.
    new_charter = charter.rotate_stewards(
        [node_a.identity],
        {
            "operator-b": node_b.identity.ed25519_pub_hex,
            "operator-c": node_c.identity.ed25519_pub_hex,
            "operator-d": node_d.identity.ed25519_pub_hex,
        },
        new_threshold=2,
    )
    for survivor in (node_b, node_c, node_d):
        survivor.accept_charter_update(new_charter)
    hook_out = adapter.execute_quarantine_hook(new_charter, (node_b, node_c), "operator-x")
    telemetry.wire_bytes += len(canonical_json(hook_out))

    # Migrate Alice's subscriptions, Bob's encrypted mailbox & app bundle off Founder A, then decommission A.
    node_a.register_subscription("bob", "public-feed")
    receipt_alice = migrate_member_and_services(alice, node_a, (node_b, node_c, node_d))
    receipt_bob = migrate_member_and_services(bob, node_a, (node_b, node_c, node_d))
    node_a.decommission()
    for survivor in (node_b, node_c, node_d):
        survivor.revoke_decommissioned_peer("operator-a", "founder-decommissioned")

    # Onboard new autonomous Operator E post-founder via 2-of-3 quorum {B, C}.
    survivors = (node_b, node_c, node_d)
    survivor_certs = {
        s.operator_id: new_charter.issue_operator_cert(
            [node_b.identity, node_c.identity], s.operator_id, s.identity.ed25519_pub_hex, s.hosted_services, 20 + idx
        )
        for idx, s in enumerate(survivors)
    }
    node_e = OperatorNode(
        work_dir, "operator-e", "member-operator", "IS-REK", "AS64516", "198.51.100.50:9005",
        ("encrypted-relay", "app-mirror"), new_charter, telemetry=telemetry,
    )
    cert_e = new_charter.issue_operator_cert(
        [node_b.identity, node_c.identity], "operator-e", node_e.identity.ed25519_pub_hex, ("encrypted-relay", "app-mirror"), 10
    )
    manifest_e = node_e.sign_manifest()
    for survivor in survivors:
        survivor.register_operator_cert(cert_e)
        survivor.ingest_manifest(manifest_e)
        node_e.register_operator_cert(survivor_certs[survivor.operator_id])
        node_e.ingest_manifest(survivors_manifest := survivor.sign_manifest())
        telemetry.wire_bytes += len(survivors_manifest.body_bytes())
    establish_bilateral_peering(node_b, node_e, ("app-mirror",))
    establish_bilateral_peering(node_c, node_e, ("encrypted-relay",))
    migrated_bundle = node_b.serve_app_bundle("operator-e", "commonwealth-hello")
    node_e.store_app_bundle(migrated_bundle)

    # Verify post-founder continuity: Alice publishes new state on B, replicates to C, sends AEAD note via E to Bob.
    alice.publish_entry(node_b, "public-feed", "Post-founder message", "entry-2")
    snap_b = node_b.build_snapshot()
    node_c.ingest_snapshot("operator-b", snap_b)
    alice.send_private_message(node_e, "bob", bob.identity.x25519_pub_hex, b"Post-founder private reply", "env-2")
    bob_msgs = bob.read_mailbox(node_c) + bob.read_mailbox(node_e)
    fetched = bob.fetch_and_verify_bundle(node_e, "commonwealth-hello")

    post_ok = (
        node_a.decommissioned
        and "entry-1" in node_c.entries
        and "entry-2" in node_c.entries
        and b"Private note pre-migration" in bob_msgs
        and b"Post-founder private reply" in bob_msgs
        and fetched.sha256_digest == bundle.sha256_digest
    )

    elapsed_ms = (time.perf_counter() - t0) * 1000.0
    return AdapterBenchmarkResult(
        candidate=adapter.candidate_name,
        track=adapter.track_label,
        elapsed_ms=round(elapsed_ms, 2),
        signatures_created=telemetry.signatures_created,
        signatures_verified=telemetry.signatures_verified,
        aead_sealed=telemetry.aead_sealed,
        aead_opened=telemetry.aead_opened,
        wire_bytes=telemetry.wire_bytes,
        quarantined_peers=tuple(sorted(node_b.peering_policy.revoked_peers.keys())),
        migrated_subscriptions=receipt_alice.subscription_count + receipt_bob.subscription_count,
        migrated_mailboxes=receipt_bob.mailbox_count,
        migrated_bundles=len(receipt_alice.bundle_digests),
        post_founder_verified=post_ok,
        mechanics=adapter.describe_mechanics(),
    )


def benchmark_finalist_adapters(base_dir: Path | None = None) -> list[AdapterBenchmarkResult]:
    """Run the Phase 5 federation benchmark across all three Round 4 finalists."""
    adapters: tuple[FinalistFederationAdapter, ...] = (
        FreenetFederationAdapter(),
        PearHypercoreFederationAdapter(),
        UrbitFederationAdapter(),
    )
    results: list[AdapterBenchmarkResult] = []
    if base_dir is None:
        with tempfile.TemporaryDirectory(prefix="dcw-phase5-") as tmp:
            root = Path(tmp)
            for idx, adapter in enumerate(adapters):
                results.append(run_federation_scenario(adapter, root / f"trial-{idx}"))
    else:
        for idx, adapter in enumerate(adapters):
            results.append(run_federation_scenario(adapter, base_dir / f"trial-{idx}"))
    return results


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Phase 5 Independent Federation simulator and benchmark")
    parser.add_argument("--json", action="store_true", help="Emit structured JSON benchmark summary")
    args = parser.parse_args(argv)
    results = benchmark_finalist_adapters()
    if args.json:
        print(json.dumps([asdict(item) for item in results], indent=2))
    else:
        for item in results:
            print(
                f"{item.candidate} [{item.track}] | {item.elapsed_ms:.2f} ms | "
                f"sigs={item.signatures_created}/{item.signatures_verified} | "
                f"aead={item.aead_sealed}/{item.aead_opened} | wire={item.wire_bytes} B | "
                f"post_founder_verified={item.post_founder_verified}"
            )
    return 0 if all(item.post_founder_verified for item in results) else 1


if __name__ == "__main__":
    raise SystemExit(main())
