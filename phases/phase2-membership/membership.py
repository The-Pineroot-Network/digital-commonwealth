#!/usr/bin/env python3
"""Digital Commonwealth Phase 2 — Membership Infrastructure.

Implements cryptographic membership, M-of-N threshold steward governance,
invitation-only pseudonymous enrollment, multi-device delegation, compromised-device
and root key rotation, GF(256) Shamir secret recovery, scoped capability grants,
independent identity survival after charter revocation and deterministic state
adapters for the three Round 4 finalists (Freenet, Pear / Hypercore and Urbit).

Uses only the Python 3 standard library and the OpenSSL CLI.
No foundational technology has been selected by this prototype.
"""

from __future__ import annotations

import argparse
from dataclasses import asdict, dataclass, field
import hashlib
import json
import os
from pathlib import Path
import re
import secrets
import subprocess
import sys
import tempfile
import time
from typing import Any


# ASN.1 DER prefixes for Ed25519 keys (RFC 8410)
_ED25519_PKCS8_PREFIX = bytes.fromhex("302e020100300506032b657004220420")
_ED25519_SPKI_PREFIX = bytes.fromhex("302a300506032b6570032100")

_IDENT_RE = re.compile(r"^[A-Za-z0-9._:-]{1,64}$")
_FORBIDDEN_PII_KEYS = frozenset(
    {
        "legal_name",
        "full_name",
        "real_name",
        "phone",
        "phone_number",
        "email",
        "email_address",
        "corporate_account",
        "ssn",
        "passport",
    }
)


class MembershipError(Exception):
    """Base error for Phase 2 membership operations."""


class CryptoError(MembershipError):
    """Raised on key generation, signature or format failures."""


class GovernanceError(MembershipError):
    """Raised when threshold governance invariants are violated."""


class InvitationError(MembershipError):
    """Raised when invitation issuance or redemption fails."""


class DelegationError(MembershipError):
    """Raised on invalid device delegation, rotation or revocation."""


class RecoveryError(MembershipError):
    """Raised when GF(256) Shamir secret splitting or recovery fails."""


class AuthorizationError(MembershipError):
    """Raised when scoped capability checks fail."""


class AdapterError(MembershipError):
    """Raised when finalist state adapter serialization or verification fails."""


def _validate_ident(value: str, label: str) -> str:
    if not isinstance(value, str) or not _IDENT_RE.fullmatch(value):
        raise MembershipError(
            f"{label} must match [A-Za-z0-9._:-]{{1,64}}; got {value!r}"
        )
    return value


def _validate_no_pii_metadata(metadata: dict[str, Any] | None) -> dict[str, Any]:
    if metadata is None:
        return {}
    if not isinstance(metadata, dict):
        raise MembershipError("Metadata must be a dictionary")
    lowered = {str(k).lower() for k in metadata}
    forbidden = lowered & _FORBIDDEN_PII_KEYS
    if forbidden:
        raise InvitationError(
            f"Personal or corporate identity fields are forbidden: {sorted(forbidden)}"
        )
    return dict(metadata)


def canonical_json_bytes(obj: Any) -> bytes:
    """Serialize obj into deterministic UTF-8 JSON bytes."""
    return json.dumps(
        obj, sort_keys=True, separators=(",", ":"), ensure_ascii=False
    ).encode("utf-8")


def sha256_hex(data: bytes | str) -> str:
    """Return lowercase SHA-256 hex digest."""
    raw = data.encode("utf-8") if isinstance(data, str) else data
    return hashlib.sha256(raw).hexdigest()


def domain_payload(domain: str, body: Any) -> bytes:
    """Construct a domain-separated canonical byte payload for signing."""
    return f"{domain}\n".encode("utf-8") + canonical_json_bytes(body)


def _run_openssl(args: list[str]) -> bytes:
    proc = subprocess.run(["openssl", *args], capture_output=True)
    if proc.returncode != 0:
        err = proc.stderr.decode("utf-8", errors="replace").strip()
        raise CryptoError(err or f"openssl {' '.join(args)} failed")
    return proc.stdout


@dataclass(frozen=True)
class KeyPair:
    """Ed25519 keypair backed by OpenSSL CLI and a 32-byte raw seed."""

    label: str
    pubkey_hex: str
    seed_hex: str | None = None

    @property
    def key_id(self) -> str:
        return sha256_hex(bytes.fromhex(self.pubkey_hex))[:16]

    def public_only(self) -> KeyPair:
        return KeyPair(label=self.label, pubkey_hex=self.pubkey_hex, seed_hex=None)

    def sign(self, message: bytes) -> str:
        if self.seed_hex is None:
            raise CryptoError(f"KeyPair {self.label!r} has no private seed")
        return ed25519_sign(bytes.fromhex(self.seed_hex), message)

    def sign_domain(self, domain: str, body: Any) -> str:
        return self.sign(domain_payload(domain, body))


def keypair_from_seed(seed: bytes, label: str = "recovered") -> KeyPair:
    """Derive an Ed25519 KeyPair deterministically from a 32-byte private seed."""
    if len(seed) != 32:
        raise CryptoError(f"Ed25519 seed must be 32 bytes, got {len(seed)}")
    pkcs8_der = _ED25519_PKCS8_PREFIX + seed
    with tempfile.TemporaryDirectory() as tmp:
        priv_path = Path(tmp, "priv.der")
        pub_path = Path(tmp, "pub.der")
        priv_path.write_bytes(pkcs8_der)
        os.chmod(priv_path, 0o600)
        _run_openssl(
            [
                "pkey",
                "-inform",
                "DER",
                "-in",
                str(priv_path),
                "-pubout",
                "-outform",
                "DER",
                "-out",
                str(pub_path),
            ]
        )
        pub_der = pub_path.read_bytes()
    if not pub_der.startswith(_ED25519_SPKI_PREFIX) or len(pub_der) != 44:
        raise CryptoError("Unexpected Ed25519 SPKI DER output from OpenSSL")
    return KeyPair(
        label=label,
        pubkey_hex=pub_der[-32:].hex(),
        seed_hex=seed.hex(),
    )


def generate_keypair(label: str = "ed25519") -> KeyPair:
    """Generate a fresh Ed25519 KeyPair using OpenSSL."""
    _validate_ident(label, "key label")
    with tempfile.TemporaryDirectory() as tmp:
        priv_path = Path(tmp, "priv.der")
        _run_openssl(
            [
                "genpkey",
                "-algorithm",
                "ed25519",
                "-outform",
                "DER",
                "-out",
                str(priv_path),
            ]
        )
        os.chmod(priv_path, 0o600)
        priv_der = priv_path.read_bytes()
    if not priv_der.startswith(_ED25519_PKCS8_PREFIX) or len(priv_der) != 48:
        raise CryptoError("Unexpected Ed25519 PKCS#8 DER output from OpenSSL")
    return keypair_from_seed(priv_der[-32:], label=label)


def ed25519_sign(seed: bytes, message: bytes) -> str:
    """Sign raw message bytes with a 32-byte Ed25519 seed via OpenSSL."""
    if len(seed) != 32:
        raise CryptoError("Ed25519 seed must be 32 bytes")
    with tempfile.TemporaryDirectory() as tmp:
        priv_path = Path(tmp, "priv.der")
        msg_path = Path(tmp, "msg.bin")
        sig_path = Path(tmp, "sig.bin")
        priv_path.write_bytes(_ED25519_PKCS8_PREFIX + seed)
        os.chmod(priv_path, 0o600)
        msg_path.write_bytes(message)
        _run_openssl(
            [
                "pkeyutl",
                "-sign",
                "-keyform",
                "DER",
                "-inkey",
                str(priv_path),
                "-rawin",
                "-in",
                str(msg_path),
                "-out",
                str(sig_path),
            ]
        )
        sig = sig_path.read_bytes()
    if len(sig) != 64:
        raise CryptoError(f"Expected 64-byte Ed25519 signature, got {len(sig)}")
    return sig.hex()


def ed25519_verify(pubkey_hex: str, message: bytes, sig_hex: str) -> bool:
    """Verify an Ed25519 signature using OpenSSL. Returns True iff valid."""
    try:
        raw_pub = bytes.fromhex(pubkey_hex)
        raw_sig = bytes.fromhex(sig_hex)
    except ValueError:
        return False
    if len(raw_pub) != 32 or len(raw_sig) != 64:
        return False
    with tempfile.TemporaryDirectory() as tmp:
        pub_path = Path(tmp, "pub.der")
        msg_path = Path(tmp, "msg.bin")
        sig_path = Path(tmp, "sig.bin")
        pub_path.write_bytes(_ED25519_SPKI_PREFIX + raw_pub)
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
                "-inkey",
                str(pub_path),
                "-rawin",
                "-in",
                str(msg_path),
                "-sigfile",
                str(sig_path),
            ],
            capture_output=True,
        )
        return proc.returncode == 0


# ---------------------------------------------------------------------------
# Pure-Python GF(256) Shamir Secret Sharing
# ---------------------------------------------------------------------------

_GF256_POLY = 0x11B  # AES irreducible polynomial x^8 + x^4 + x^3 + x + 1


def _gf_mul(a: int, b: int) -> int:
    res = 0
    while b:
        if b & 1:
            res ^= a
        a <<= 1
        if a & 0x100:
            a ^= _GF256_POLY
        b >>= 1
    return res & 0xFF


def _gf_pow(a: int, exp: int) -> int:
    res = 1
    base = a & 0xFF
    while exp > 0:
        if exp & 1:
            res = _gf_mul(res, base)
        base = _gf_mul(base, base)
        exp >>= 1
    return res


def _gf_inv(a: int) -> int:
    if a == 0:
        raise RecoveryError("Zero has no multiplicative inverse in GF(256)")
    return _gf_pow(a, 254)


def _gf_eval_poly(coeffs: list[int], x: int) -> int:
    # Horner's method with coeffs[0] as constant term
    acc = 0
    for coeff in reversed(coeffs):
        acc = _gf_mul(acc, x) ^ coeff
    return acc


def _gf_lagrange_zero(points: list[tuple[int, int]]) -> int:
    secret_byte = 0
    for i, (xi, yi) in enumerate(points):
        num = 1
        den = 1
        for j, (xj, _) in enumerate(points):
            if i == j:
                continue
            num = _gf_mul(num, xj)
            den = _gf_mul(den, xi ^ xj)
        lagrange = _gf_mul(num, _gf_inv(den))
        secret_byte ^= _gf_mul(yi, lagrange)
    return secret_byte


@dataclass(frozen=True)
class RecoveryShare:
    """Single custodian share produced by GF(256) Shamir secret splitting."""

    version: str
    split_id: str
    x: int
    threshold: int
    total: int
    secret_len: int
    share_hex: str
    share_tag: str
    secret_tag: str

    def compute_share_tag(self) -> str:
        body = {
            "version": self.version,
            "split_id": self.split_id,
            "x": self.x,
            "threshold": self.threshold,
            "total": self.total,
            "secret_len": self.secret_len,
            "share_hex": self.share_hex,
            "secret_tag": self.secret_tag,
        }
        return sha256_hex(domain_payload("DC-PHASE2-SHAMIR-SHARE-V1", body))

    def verify_integrity(self) -> None:
        if self.version != "gf256-shamir-v1":
            raise RecoveryError(f"Unsupported share version: {self.version!r}")
        if not (1 <= self.x <= 255):
            raise RecoveryError(f"Invalid share coordinate x={self.x}")
        if not (2 <= self.threshold <= self.total <= 255):
            raise RecoveryError("Invalid Shamir threshold/total parameters")
        try:
            raw = bytes.fromhex(self.share_hex)
        except ValueError as exc:
            raise RecoveryError("Share payload is not valid hex") from exc
        if len(raw) != self.secret_len:
            raise RecoveryError("Share byte length mismatch")
        if self.share_tag != self.compute_share_tag():
            raise RecoveryError(f"Share x={self.x} failed SHA-256 integrity tag check")

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> RecoveryShare:
        return cls(**data)


def _secret_commitment_tag(split_id: str, secret: bytes) -> str:
    return sha256_hex(b"DC-PHASE2-SHAMIR-COMMIT-V1|" + split_id.encode("utf-8") + b"|" + secret)


def split_recovery_secret(
    secret: bytes, threshold: int = 2, total: int = 3, split_id: str | None = None
) -> list[RecoveryShare]:
    """Split a recovery secret into N GF(256) shares requiring K shares to recover."""
    if not isinstance(secret, (bytes, bytearray)) or len(secret) == 0:
        raise RecoveryError("Secret must be non-empty bytes")
    secret_bytes = bytes(secret)
    if threshold < 2:
        raise RecoveryError("Threshold K must be at least 2 for custodian-free recovery")
    if total < threshold or total > 255:
        raise RecoveryError(f"Total shares N must satisfy {threshold} <= N <= 255")

    sid = split_id or secrets.token_hex(12)
    _validate_ident(sid, "split_id")
    secret_tag = _secret_commitment_tag(sid, secret_bytes)

    polys = [
        [byte] + [secrets.randbelow(256) for _ in range(threshold - 1)]
        for byte in secret_bytes
    ]

    shares: list[RecoveryShare] = []
    for x in range(1, total + 1):
        y_bytes = bytes(_gf_eval_poly(poly, x) for poly in polys)
        unsigned = RecoveryShare(
            version="gf256-shamir-v1",
            split_id=sid,
            x=x,
            threshold=threshold,
            total=total,
            secret_len=len(secret_bytes),
            share_hex=y_bytes.hex(),
            share_tag="",
            secret_tag=secret_tag,
        )
        shares.append(
            RecoveryShare(
                version=unsigned.version,
                split_id=unsigned.split_id,
                x=unsigned.x,
                threshold=unsigned.threshold,
                total=unsigned.total,
                secret_len=unsigned.secret_len,
                share_hex=unsigned.share_hex,
                share_tag=unsigned.compute_share_tag(),
                secret_tag=unsigned.secret_tag,
            )
        )
    return shares


def recover_secret(shares: list[RecoveryShare]) -> bytes:
    """Reconstruct a secret from >= K verified GF(256) shares."""
    if not shares:
        raise RecoveryError("No recovery shares provided")
    first = shares[0]
    for share in shares:
        share.verify_integrity()
        if (
            share.split_id != first.split_id
            or share.threshold != first.threshold
            or share.total != first.total
            or share.secret_len != first.secret_len
            or share.secret_tag != first.secret_tag
        ):
            raise RecoveryError("Shares belong to incompatible split ceremonies")

    unique: dict[int, bytes] = {}
    for share in shares:
        if share.x in unique:
            raise RecoveryError(f"Duplicate share coordinate x={share.x}")
        unique[share.x] = bytes.fromhex(share.share_hex)

    if len(unique) < first.threshold:
        raise RecoveryError(
            f"Insufficient recovery shares: need {first.threshold}, got {len(unique)}"
        )

    chosen = sorted(unique.items())[: first.threshold]
    recovered = bytes(
        _gf_lagrange_zero([(x, payload[idx]) for x, payload in chosen])
        for idx in range(first.secret_len)
    )
    if _secret_commitment_tag(first.split_id, recovered) != first.secret_tag:
        raise RecoveryError("Recovered secret failed SHA-256 commitment verification")
    return recovered


# ---------------------------------------------------------------------------
# Multi-Device Delegation, Key Rotation and Historical Attribution
# ---------------------------------------------------------------------------


@dataclass(frozen=True)
class DeviceDelegationCert:
    """Root-signed certificate binding a device subkey to a member identity."""

    member_id: str
    root_pubkey: str
    device_id: str
    device_pubkey: str
    issued_at: int
    expires_at: int
    allowed_actions: tuple[str, ...]
    identity_seq: int
    root_signature: str

    def canonical_body(self) -> dict[str, Any]:
        return {
            "member_id": self.member_id,
            "root_pubkey": self.root_pubkey,
            "device_id": self.device_id,
            "device_pubkey": self.device_pubkey,
            "issued_at": self.issued_at,
            "expires_at": self.expires_at,
            "allowed_actions": list(self.allowed_actions),
            "identity_seq": self.identity_seq,
        }

    def verify(self) -> bool:
        if self.expires_at <= self.issued_at:
            return False
        return ed25519_verify(
            self.root_pubkey,
            domain_payload("DC-PHASE2-DEVICE-DELEGATE-V1", self.canonical_body()),
            self.root_signature,
        )


@dataclass(frozen=True)
class DeviceRevocationCert:
    """Root-signed revocation of a lost or compromised device subkey."""

    member_id: str
    root_pubkey: str
    device_id: str
    device_pubkey: str
    revoked_at: int
    identity_seq: int
    reason: str
    root_signature: str

    def canonical_body(self) -> dict[str, Any]:
        return {
            "member_id": self.member_id,
            "root_pubkey": self.root_pubkey,
            "device_id": self.device_id,
            "device_pubkey": self.device_pubkey,
            "revoked_at": self.revoked_at,
            "identity_seq": self.identity_seq,
            "reason": self.reason,
        }

    def verify(self) -> bool:
        return ed25519_verify(
            self.root_pubkey,
            domain_payload("DC-PHASE2-DEVICE-REVOKE-V1", self.canonical_body()),
            self.root_signature,
        )


@dataclass(frozen=True)
class KeyRotationCert:
    """Dual-signed certificate rotating a member's root Ed25519 identity key."""

    member_id: str
    old_root_pubkey: str
    new_root_pubkey: str
    rotated_at: int
    identity_seq: int
    reason: str
    old_root_signature: str
    new_root_signature: str

    def canonical_body(self) -> dict[str, Any]:
        return {
            "member_id": self.member_id,
            "old_root_pubkey": self.old_root_pubkey,
            "new_root_pubkey": self.new_root_pubkey,
            "rotated_at": self.rotated_at,
            "identity_seq": self.identity_seq,
            "reason": self.reason,
        }

    def verify(self) -> bool:
        if self.old_root_pubkey == self.new_root_pubkey:
            return False
        msg = domain_payload("DC-PHASE2-ROOT-ROTATE-V1", self.canonical_body())
        return ed25519_verify(self.old_root_pubkey, msg, self.old_root_signature) and ed25519_verify(
            self.new_root_pubkey, msg, self.new_root_signature
        )


@dataclass(frozen=True)
class SignedMemberRecord:
    """A signed artifact produced by a member root key or delegated device subkey."""

    member_id: str
    signer_pubkey: str
    device_id: str | None
    identity_seq: int
    issued_at: int
    action: str
    payload: str
    signature: str

    def canonical_body(self) -> dict[str, Any]:
        return {
            "member_id": self.member_id,
            "signer_pubkey": self.signer_pubkey,
            "device_id": self.device_id,
            "identity_seq": self.identity_seq,
            "issued_at": self.issued_at,
            "action": self.action,
            "payload": self.payload,
        }

    def verify_signature(self) -> bool:
        return ed25519_verify(
            self.signer_pubkey,
            domain_payload("DC-PHASE2-MEMBER-RECORD-V1", self.canonical_body()),
            self.signature,
        )


@dataclass
class DeviceState:
    """Tracked device subkey delegation state within a member identity."""

    device_id: str
    device_pubkey: str
    delegation: DeviceDelegationCert
    revoked: bool = False
    revocation: DeviceRevocationCert | None = None
    revoked_at_seq: int | None = None


@dataclass
class MemberIdentity:
    """Self-sovereign pseudonymous member identity with multi-device and rotation state."""

    member_id: str
    genesis_root_pubkey: str
    current_root_pubkey: str
    identity_seq: int = 0
    root_history: list[tuple[int, str]] = field(default_factory=list)
    rotations: list[KeyRotationCert] = field(default_factory=list)
    devices: dict[str, DeviceState] = field(default_factory=dict)
    retired_devices: list[DeviceState] = field(default_factory=list)

    @classmethod
    def create(cls, member_id: str, root_keypair: KeyPair) -> MemberIdentity:
        _validate_ident(member_id, "member_id")
        return cls(
            member_id=member_id,
            genesis_root_pubkey=root_keypair.pubkey_hex,
            current_root_pubkey=root_keypair.pubkey_hex,
            identity_seq=0,
            root_history=[(0, root_keypair.pubkey_hex)],
        )

    def public_record(self) -> MemberIdentity:
        """Return a copy suitable for sharing without private key material."""
        def _copy_dev(v: DeviceState) -> DeviceState:
            return DeviceState(
                device_id=v.device_id,
                device_pubkey=v.device_pubkey,
                delegation=v.delegation,
                revoked=v.revoked,
                revocation=v.revocation,
                revoked_at_seq=v.revoked_at_seq,
            )

        return MemberIdentity(
            member_id=self.member_id,
            genesis_root_pubkey=self.genesis_root_pubkey,
            current_root_pubkey=self.current_root_pubkey,
            identity_seq=self.identity_seq,
            root_history=list(self.root_history),
            rotations=list(self.rotations),
            devices={k: _copy_dev(v) for k, v in self.devices.items()},
            retired_devices=[_copy_dev(v) for v in self.retired_devices],
        )

    def delegate_device(
        self,
        root_keypair: KeyPair,
        device_id: str,
        device_pubkey: str,
        *,
        issued_at: int | None = None,
        ttl_seconds: int = 86400 * 30,
        allowed_actions: tuple[str, ...] = ("sign", "publish", "mail"),
    ) -> DeviceDelegationCert:
        _validate_ident(device_id, "device_id")
        if root_keypair.pubkey_hex != self.current_root_pubkey:
            raise DelegationError("Only the current root key may delegate a device")
        existing = self.devices.get(device_id)
        if existing is not None and not existing.revoked:
            raise DelegationError(f"Active device {device_id!r} already exists; revoke or rotate first")
        now = int(time.time()) if issued_at is None else issued_at
        next_seq = self.identity_seq + 1
        body = {
            "member_id": self.member_id,
            "root_pubkey": self.current_root_pubkey,
            "device_id": device_id,
            "device_pubkey": device_pubkey,
            "issued_at": now,
            "expires_at": now + ttl_seconds,
            "allowed_actions": list(allowed_actions),
            "identity_seq": next_seq,
        }
        sig = root_keypair.sign_domain("DC-PHASE2-DEVICE-DELEGATE-V1", body)
        cert = DeviceDelegationCert(
            member_id=self.member_id,
            root_pubkey=self.current_root_pubkey,
            device_id=device_id,
            device_pubkey=device_pubkey,
            issued_at=now,
            expires_at=now + ttl_seconds,
            allowed_actions=tuple(allowed_actions),
            identity_seq=next_seq,
            root_signature=sig,
        )
        self.apply_device_delegation(cert)
        return cert

    def apply_device_delegation(self, cert: DeviceDelegationCert) -> None:
        if cert.member_id != self.member_id:
            raise DelegationError("Device delegation member_id mismatch")
        if cert.root_pubkey != self.current_root_pubkey:
            raise DelegationError("Device delegation not signed by current root key")
        if cert.identity_seq != self.identity_seq + 1:
            raise DelegationError("Non-monotonic identity sequence on device delegation")
        if not cert.verify():
            raise DelegationError("Invalid device delegation signature or window")
        previous = self.devices.get(cert.device_id)
        if previous is not None:
            if not previous.revoked:
                raise DelegationError(f"Active device {cert.device_id!r} already exists")
            self.retired_devices.append(previous)
        self.identity_seq = cert.identity_seq
        self.devices[cert.device_id] = DeviceState(
            device_id=cert.device_id,
            device_pubkey=cert.device_pubkey,
            delegation=cert,
            revoked=False,
            revocation=None,
            revoked_at_seq=None,
        )

    def rotate_device_key(
        self,
        root_keypair: KeyPair,
        device_id: str,
        new_device_pubkey: str,
        *,
        reason: str = "device_key_rotation",
        rotated_at: int | None = None,
        ttl_seconds: int = 86400 * 30,
        allowed_actions: tuple[str, ...] = ("sign", "publish", "mail"),
    ) -> tuple[DeviceRevocationCert, DeviceDelegationCert]:
        """Revoke an existing device key and delegate a replacement key for device_id."""
        now = int(time.time()) if rotated_at is None else rotated_at
        rev_cert = self.revoke_device(root_keypair, device_id, reason=reason, revoked_at=now)
        del_cert = self.delegate_device(
            root_keypair,
            device_id,
            new_device_pubkey,
            issued_at=now,
            ttl_seconds=ttl_seconds,
            allowed_actions=allowed_actions,
        )
        return rev_cert, del_cert

    def revoke_device(
        self,
        root_keypair: KeyPair,
        device_id: str,
        *,
        reason: str = "device_compromised",
        revoked_at: int | None = None,
    ) -> DeviceRevocationCert:
        if root_keypair.pubkey_hex != self.current_root_pubkey:
            raise DelegationError("Only the current root key may revoke a device")
        state = self.devices.get(device_id)
        if state is None or state.revoked:
            raise DelegationError(f"No active device {device_id!r} to revoke")
        now = int(time.time()) if revoked_at is None else revoked_at
        next_seq = self.identity_seq + 1
        body = {
            "member_id": self.member_id,
            "root_pubkey": self.current_root_pubkey,
            "device_id": device_id,
            "device_pubkey": state.device_pubkey,
            "revoked_at": now,
            "identity_seq": next_seq,
            "reason": reason,
        }
        sig = root_keypair.sign_domain("DC-PHASE2-DEVICE-REVOKE-V1", body)
        cert = DeviceRevocationCert(
            member_id=self.member_id,
            root_pubkey=self.current_root_pubkey,
            device_id=device_id,
            device_pubkey=state.device_pubkey,
            revoked_at=now,
            identity_seq=next_seq,
            reason=reason,
            root_signature=sig,
        )
        self.apply_device_revocation(cert)
        return cert

    def apply_device_revocation(self, cert: DeviceRevocationCert) -> None:
        if cert.member_id != self.member_id:
            raise DelegationError("Device revocation member_id mismatch")
        if cert.root_pubkey != self.current_root_pubkey:
            raise DelegationError("Device revocation not signed by current root key")
        if cert.identity_seq != self.identity_seq + 1:
            raise DelegationError("Non-monotonic identity sequence on device revocation")
        state = self.devices.get(cert.device_id)
        if state is None or state.revoked or state.device_pubkey != cert.device_pubkey:
            raise DelegationError("Device revocation target mismatch")
        if not cert.verify():
            raise DelegationError("Invalid device revocation signature")
        self.identity_seq = cert.identity_seq
        state.revoked = True
        state.revocation = cert
        state.revoked_at_seq = cert.identity_seq

    def rotate_root_key(
        self,
        old_root_keypair: KeyPair,
        new_root_keypair: KeyPair,
        *,
        reason: str = "compromised_or_scheduled_rotation",
        rotated_at: int | None = None,
    ) -> KeyRotationCert:
        if old_root_keypair.pubkey_hex != self.current_root_pubkey:
            raise DelegationError("Old root key does not match current root key")
        now = int(time.time()) if rotated_at is None else rotated_at
        next_seq = self.identity_seq + 1
        body = {
            "member_id": self.member_id,
            "old_root_pubkey": old_root_keypair.pubkey_hex,
            "new_root_pubkey": new_root_keypair.pubkey_hex,
            "rotated_at": now,
            "identity_seq": next_seq,
            "reason": reason,
        }
        old_sig = old_root_keypair.sign_domain("DC-PHASE2-ROOT-ROTATE-V1", body)
        new_sig = new_root_keypair.sign_domain("DC-PHASE2-ROOT-ROTATE-V1", body)
        cert = KeyRotationCert(
            member_id=self.member_id,
            old_root_pubkey=old_root_keypair.pubkey_hex,
            new_root_pubkey=new_root_keypair.pubkey_hex,
            rotated_at=now,
            identity_seq=next_seq,
            reason=reason,
            old_root_signature=old_sig,
            new_root_signature=new_sig,
        )
        self.apply_root_rotation(cert)
        return cert

    def apply_root_rotation(self, cert: KeyRotationCert) -> None:
        if cert.member_id != self.member_id:
            raise DelegationError("Root rotation member_id mismatch")
        if cert.old_root_pubkey != self.current_root_pubkey:
            raise DelegationError("Root rotation old_root_pubkey mismatch")
        if cert.identity_seq != self.identity_seq + 1:
            raise DelegationError("Non-monotonic identity sequence on root rotation")
        if not cert.verify():
            raise DelegationError("Invalid dual signature on root rotation certificate")
        self.identity_seq = cert.identity_seq
        self.current_root_pubkey = cert.new_root_pubkey
        self.root_history.append((cert.identity_seq, cert.new_root_pubkey))
        self.rotations.append(cert)

    def sign_record(
        self,
        signing_keypair: KeyPair,
        action: str,
        payload: str,
        *,
        device_id: str | None = None,
        issued_at: int | None = None,
    ) -> SignedMemberRecord:
        now = int(time.time()) if issued_at is None else issued_at
        body = {
            "member_id": self.member_id,
            "signer_pubkey": signing_keypair.pubkey_hex,
            "device_id": device_id,
            "identity_seq": self.identity_seq,
            "issued_at": now,
            "action": action,
            "payload": payload,
        }
        sig = signing_keypair.sign_domain("DC-PHASE2-MEMBER-RECORD-V1", body)
        return SignedMemberRecord(
            member_id=self.member_id,
            signer_pubkey=signing_keypair.pubkey_hex,
            device_id=device_id,
            identity_seq=self.identity_seq,
            issued_at=now,
            action=action,
            payload=payload,
            signature=sig,
        )

    def _root_pubkey_at_seq(self, seq: int) -> str:
        active = self.genesis_root_pubkey
        for rot_seq, pubkey in self.root_history:
            if rot_seq <= seq:
                active = pubkey
        return active

    def verify_record(
        self,
        record: SignedMemberRecord,
        *,
        historical: bool = False,
        now: int | None = None,
    ) -> bool:
        """Verify a signed record under current-active or historical-attribution rules."""
        if record.member_id != self.member_id or not record.verify_signature():
            return False

        check_time = record.issued_at if historical else (int(time.time()) if now is None else now)

        if record.device_id is None:
            if historical:
                return record.signer_pubkey == self._root_pubkey_at_seq(record.identity_seq)
            return record.signer_pubkey == self.current_root_pubkey

        candidates: list[DeviceState] = []
        current_dev = self.devices.get(record.device_id)
        if historical:
            if current_dev is not None:
                candidates.append(current_dev)
            candidates.extend(
                d for d in self.retired_devices if d.device_id == record.device_id
            )
            for dev in candidates:
                if (
                    dev.device_pubkey == record.signer_pubkey
                    and dev.delegation.verify()
                    and (dev.delegation.issued_at <= check_time < dev.delegation.expires_at)
                    and record.action in dev.delegation.allowed_actions
                    and record.identity_seq >= dev.delegation.identity_seq
                    and (dev.revoked_at_seq is None or record.identity_seq < dev.revoked_at_seq)
                ):
                    return True
            return False

        dev = current_dev
        if dev is None or dev.device_pubkey != record.signer_pubkey:
            return False
        if not dev.delegation.verify():
            return False
        if not (dev.delegation.issued_at <= check_time < dev.delegation.expires_at):
            return False
        if record.action not in dev.delegation.allowed_actions:
            return False
        return not dev.revoked


# ---------------------------------------------------------------------------
# M-of-N Threshold Charter Governance, Invitations & Scoped Authorization
# ---------------------------------------------------------------------------


@dataclass(frozen=True)
class StewardSignature:
    """Single steward Ed25519 co-signature on a governance operation or token."""

    steward_id: str
    pubkey_hex: str
    signature_hex: str


@dataclass(frozen=True)
class GovernanceOp:
    """M-of-N co-signed governance state transition."""

    seq: int
    action: str
    params: dict[str, Any]
    issued_at: int
    signatures: tuple[StewardSignature, ...]

    def canonical_body(self) -> dict[str, Any]:
        return {
            "seq": self.seq,
            "action": self.action,
            "params": self.params,
            "issued_at": self.issued_at,
        }

    def signing_bytes(self) -> bytes:
        return domain_payload("DC-PHASE2-GOV-V1", self.canonical_body())

    def to_dict(self) -> dict[str, Any]:
        return {
            "seq": self.seq,
            "action": self.action,
            "params": self.params,
            "issued_at": self.issued_at,
            "signatures": [asdict(s) for s in self.signatures],
        }


@dataclass(frozen=True)
class InvitationToken:
    """Single-use, time-bounded, M-of-N steward-signed pseudonymous invitation."""

    invite_id: str
    charter_id: str
    steward_epoch: int
    issued_at: int
    expires_at: int
    initial_scopes: tuple[str, ...]
    signatures: tuple[StewardSignature, ...]

    def canonical_body(self) -> dict[str, Any]:
        return {
            "invite_id": self.invite_id,
            "charter_id": self.charter_id,
            "steward_epoch": self.steward_epoch,
            "issued_at": self.issued_at,
            "expires_at": self.expires_at,
            "initial_scopes": list(self.initial_scopes),
        }

    def signing_bytes(self) -> bytes:
        return domain_payload("DC-PHASE2-INVITE-V1", self.canonical_body())


@dataclass(frozen=True)
class InvitationRedemption:
    """Member-signed redemption binding a self-generated root key to an invitation."""

    invite_id: str
    member_id: str
    root_pubkey: str
    redeemed_at: int
    member_signature: str
    metadata: dict[str, Any] = field(default_factory=dict)

    def canonical_body(self) -> dict[str, Any]:
        return {
            "invite_id": self.invite_id,
            "member_id": self.member_id,
            "root_pubkey": self.root_pubkey,
            "redeemed_at": self.redeemed_at,
            "metadata": self.metadata,
        }

    def verify_member_signature(self) -> bool:
        return ed25519_verify(
            self.root_pubkey,
            domain_payload("DC-PHASE2-REDEEM-V1", self.canonical_body()),
            self.member_signature,
        )


@dataclass(frozen=True)
class AuthorizationDecision:
    """Outcome of checking whether an identity holds a scoped capability."""

    allowed: bool
    reason: str
    active_member: bool
    granted_scopes: tuple[str, ...]


@dataclass
class CharterMemberEntry:
    """Charter membership and capability state for an enrolled identity."""

    identity: MemberIdentity
    active: bool
    admitted_via_invite: str | None
    admitted_at: int
    revoked_at: int | None = None
    revocation_reason: str | None = None
    scopes: set[str] = field(default_factory=set)


class CharterLedger:
    """M-of-N threshold steward charter ledger with independent identity survival."""

    def __init__(
        self,
        charter_id: str,
        stewards: dict[str, str],
        threshold: int = 2,
    ) -> None:
        _validate_ident(charter_id, "charter_id")
        if len(stewards) < 2:
            raise GovernanceError("Genesis ceremony requires at least 2 co-stewards")
        if not (2 <= threshold <= len(stewards)):
            raise GovernanceError(
                f"Threshold M={threshold} must satisfy 2 <= M <= N ({len(stewards)})"
            )
        cleaned: dict[str, str] = {}
        for sid, pub in stewards.items():
            _validate_ident(sid, "steward_id")
            if len(bytes.fromhex(pub)) != 32:
                raise GovernanceError(f"Invalid Ed25519 pubkey for steward {sid!r}")
            cleaned[sid] = pub

        self.charter_id = charter_id
        self.genesis_stewards = dict(cleaned)
        self.genesis_threshold = threshold
        self.stewards: dict[str, str] = dict(cleaned)
        self.threshold: int = threshold
        self.steward_epoch: int = 1
        self.steward_epochs: dict[int, tuple[int, dict[str, str]]] = {
            1: (threshold, dict(cleaned))
        }
        self.gov_seq: int = 0
        self.governance_log: list[GovernanceOp] = []
        self.members: dict[str, CharterMemberEntry] = {}
        self.used_invitations: dict[str, str] = {}
        self.redemptions: list[InvitationRedemption] = []

    @classmethod
    def genesis_ceremony(
        cls,
        charter_id: str,
        steward_keypairs: dict[str, KeyPair],
        threshold: int = 2,
    ) -> CharterLedger:
        """Create a new CharterLedger from N initial steward keypairs."""
        pubkeys = {sid: kp.pubkey_hex for sid, kp in steward_keypairs.items()}
        return cls(charter_id=charter_id, stewards=pubkeys, threshold=threshold)

    def _verify_threshold_signatures(
        self,
        message: bytes,
        signatures: tuple[StewardSignature, ...] | list[StewardSignature],
        *,
        epoch: int | None = None,
    ) -> None:
        if epoch is None:
            req_threshold = self.threshold
            eligible = self.stewards
        else:
            if epoch not in self.steward_epochs:
                raise GovernanceError(f"Unknown steward epoch {epoch}")
            req_threshold, eligible = self.steward_epochs[epoch]

        valid_signers: set[str] = set()
        for sig in signatures:
            expected_pub = eligible.get(sig.steward_id)
            if expected_pub is None:
                raise GovernanceError(
                    f"Signer {sig.steward_id!r} is not an active steward for epoch"
                )
            if sig.pubkey_hex != expected_pub:
                raise GovernanceError(
                    f"Steward {sig.steward_id!r} pubkey mismatch"
                )
            if sig.steward_id in valid_signers:
                raise GovernanceError(
                    f"Duplicate co-signature from steward {sig.steward_id!r}"
                )
            if not ed25519_verify(expected_pub, message, sig.signature_hex):
                raise GovernanceError(
                    f"Invalid Ed25519 signature from steward {sig.steward_id!r}"
                )
            valid_signers.add(sig.steward_id)

        if len(valid_signers) < req_threshold:
            raise GovernanceError(
                f"Threshold not met: required {req_threshold} distinct co-steward "
                f"signatures, got {len(valid_signers)}"
            )

    def sign_governance_op(
        self,
        action: str,
        params: dict[str, Any],
        signers: dict[str, KeyPair],
        *,
        seq: int | None = None,
        issued_at: int | None = None,
    ) -> GovernanceOp:
        """Build and co-sign a GovernanceOp using the supplied steward keypairs."""
        op_seq = self.gov_seq + 1 if seq is None else seq
        now = int(time.time()) if issued_at is None else issued_at
        unsigned = GovernanceOp(
            seq=op_seq,
            action=action,
            params=params,
            issued_at=now,
            signatures=(),
        )
        msg = unsigned.signing_bytes()
        sigs = tuple(
            StewardSignature(
                steward_id=sid,
                pubkey_hex=kp.pubkey_hex,
                signature_hex=kp.sign(msg),
            )
            for sid, kp in sorted(signers.items())
        )
        return GovernanceOp(
            seq=op_seq,
            action=action,
            params=params,
            issued_at=now,
            signatures=sigs,
        )

    def apply_governance_op(self, op: GovernanceOp) -> None:
        """Verify M-of-N steward co-signatures and apply a governance transition."""
        if op.seq != self.gov_seq + 1:
            raise GovernanceError(
                f"Expected governance seq {self.gov_seq + 1}, got {op.seq}"
            )
        self._verify_threshold_signatures(op.signing_bytes(), op.signatures)

        action = op.action
        p = op.params
        if action == "rotate_steward":
            retire_id = _validate_ident(p["retire_steward_id"], "retire_steward_id")
            add_id = _validate_ident(p["add_steward_id"], "add_steward_id")
            add_pub = p["add_pubkey"]
            if len(bytes.fromhex(add_pub)) != 32:
                raise GovernanceError("Invalid replacement steward pubkey")
            if retire_id not in self.stewards:
                raise GovernanceError(f"Retiring steward {retire_id!r} is not active")
            if add_id in self.stewards and add_id != retire_id:
                raise GovernanceError(f"Steward {add_id!r} already exists")
            del self.stewards[retire_id]
            self.stewards[add_id] = add_pub
            self.steward_epoch += 1
            self.steward_epochs[self.steward_epoch] = (
                self.threshold,
                dict(self.stewards),
            )

        elif action == "revoke_member":
            member_id = _validate_ident(p["member_id"], "member_id")
            entry = self.members.get(member_id)
            if entry is None:
                raise GovernanceError(f"Unknown member {member_id!r}")
            if not entry.active:
                raise GovernanceError(f"Member {member_id!r} is already revoked")
            entry.active = False
            entry.revoked_at = op.issued_at
            entry.revocation_reason = str(p.get("reason", "charter_revocation"))

        elif action == "grant_scope":
            member_id = _validate_ident(p["member_id"], "member_id")
            scope = _validate_ident(p["scope"], "scope")
            entry = self.members.get(member_id)
            if entry is None or not entry.active:
                raise GovernanceError(f"Cannot grant scope to non-active member {member_id!r}")
            entry.scopes.add(scope)

        elif action == "revoke_scope":
            member_id = _validate_ident(p["member_id"], "member_id")
            scope = _validate_ident(p["scope"], "scope")
            entry = self.members.get(member_id)
            if entry is None:
                raise GovernanceError(f"Unknown member {member_id!r}")
            entry.scopes.discard(scope)

        else:
            raise GovernanceError(f"Unsupported governance action: {action!r}")

        self.gov_seq = op.seq
        self.governance_log.append(op)

    def issue_invitation(
        self,
        signers: dict[str, KeyPair],
        *,
        invite_id: str | None = None,
        issued_at: int | None = None,
        ttl_seconds: int = 3600,
        initial_scopes: tuple[str, ...] = (),
    ) -> InvitationToken:
        """Issue a single-use, time-bounded, M-of-N co-signed invitation token."""
        if ttl_seconds <= 0:
            raise InvitationError("Invitation ttl_seconds must be positive")
        iid = invite_id or f"inv-{secrets.token_hex(8)}"
        _validate_ident(iid, "invite_id")
        for sc in initial_scopes:
            _validate_ident(sc, "scope")
        now = int(time.time()) if issued_at is None else issued_at
        unsigned = InvitationToken(
            invite_id=iid,
            charter_id=self.charter_id,
            steward_epoch=self.steward_epoch,
            issued_at=now,
            expires_at=now + ttl_seconds,
            initial_scopes=tuple(sorted(set(initial_scopes))),
            signatures=(),
        )
        msg = unsigned.signing_bytes()
        sigs = tuple(
            StewardSignature(
                steward_id=sid,
                pubkey_hex=kp.pubkey_hex,
                signature_hex=kp.sign(msg),
            )
            for sid, kp in sorted(signers.items())
        )
        token = InvitationToken(
            invite_id=unsigned.invite_id,
            charter_id=unsigned.charter_id,
            steward_epoch=unsigned.steward_epoch,
            issued_at=unsigned.issued_at,
            expires_at=unsigned.expires_at,
            initial_scopes=unsigned.initial_scopes,
            signatures=sigs,
        )
        # Validate immediately so insufficient co-signatures fail at issuance too.
        try:
            self._verify_threshold_signatures(token.signing_bytes(), token.signatures)
        except GovernanceError as exc:
            raise InvitationError(str(exc)) from exc
        return token

    def build_redemption(
        self,
        token: InvitationToken,
        member_id: str,
        root_keypair: KeyPair,
        *,
        redeemed_at: int | None = None,
        metadata: dict[str, Any] | None = None,
    ) -> InvitationRedemption:
        """Construct a member-signed redemption credential for an invitation."""
        _validate_ident(member_id, "member_id")
        clean_meta = _validate_no_pii_metadata(metadata)
        now = int(time.time()) if redeemed_at is None else redeemed_at
        body = {
            "invite_id": token.invite_id,
            "member_id": member_id,
            "root_pubkey": root_keypair.pubkey_hex,
            "redeemed_at": now,
            "metadata": clean_meta,
        }
        sig = root_keypair.sign_domain("DC-PHASE2-REDEEM-V1", body)
        return InvitationRedemption(
            invite_id=token.invite_id,
            member_id=member_id,
            root_pubkey=root_keypair.pubkey_hex,
            redeemed_at=now,
            member_signature=sig,
            metadata=clean_meta,
        )

    def redeem_invitation(
        self,
        token: InvitationToken,
        redemption: InvitationRedemption,
        *,
        now: int | None = None,
    ) -> CharterMemberEntry:
        """Redeem a valid single-use invitation against a self-generated member root key."""
        if token.charter_id != self.charter_id:
            raise InvitationError("Invitation charter_id mismatch")
        if token.invite_id != redemption.invite_id:
            raise InvitationError("Redemption invite_id does not match token")
        _validate_ident(redemption.member_id, "member_id")
        _validate_no_pii_metadata(redemption.metadata)

        if token.invite_id in self.used_invitations:
            raise InvitationError(f"Invitation {token.invite_id!r} has already been redeemed")
        if redemption.member_id in self.members:
            raise InvitationError(f"Member {redemption.member_id!r} is already enrolled")

        check_time = redemption.redeemed_at if now is None else now
        if not (token.issued_at <= check_time <= token.expires_at):
            raise InvitationError("Invitation is expired or not yet valid")
        if token.steward_epoch != self.steward_epoch:
            raise InvitationError(
                f"Invitation issued in retired steward epoch {token.steward_epoch}; "
                f"current epoch is {self.steward_epoch}"
            )

        try:
            self._verify_threshold_signatures(
                token.signing_bytes(), token.signatures, epoch=token.steward_epoch
            )
        except GovernanceError as exc:
            raise InvitationError(str(exc)) from exc

        if not redemption.verify_member_signature():
            raise InvitationError("Invalid member root signature on invitation redemption")

        pub_only = KeyPair(label=redemption.member_id, pubkey_hex=redemption.root_pubkey)
        identity = MemberIdentity.create(redemption.member_id, pub_only)
        entry = CharterMemberEntry(
            identity=identity,
            active=True,
            admitted_via_invite=token.invite_id,
            admitted_at=redemption.redeemed_at,
            scopes=set(token.initial_scopes),
        )
        self.used_invitations[token.invite_id] = redemption.member_id
        self.redemptions.append(redemption)
        self.members[redemption.member_id] = entry
        return entry

    def sync_member_device_delegation(self, cert: DeviceDelegationCert) -> None:
        """Record a member-signed device delegation without requiring steward approval."""
        entry = self.members.get(cert.member_id)
        if entry is None:
            raise DelegationError(f"Unknown member {cert.member_id!r}")
        entry.identity.apply_device_delegation(cert)

    def sync_member_device_revocation(self, cert: DeviceRevocationCert) -> None:
        """Record a member-signed device revocation."""
        entry = self.members.get(cert.member_id)
        if entry is None:
            raise DelegationError(f"Unknown member {cert.member_id!r}")
        entry.identity.apply_device_revocation(cert)

    def sync_member_root_rotation(self, cert: KeyRotationCert) -> None:
        """Record a member-signed root key rotation while preserving membership and scopes."""
        entry = self.members.get(cert.member_id)
        if entry is None:
            raise DelegationError(f"Unknown member {cert.member_id!r}")
        entry.identity.apply_root_rotation(cert)

    def check_authorization(self, member_id: str, scope: str) -> AuthorizationDecision:
        """Check whether member_id is active and holds an explicit scoped grant."""
        entry = self.members.get(member_id)
        if entry is None:
            return AuthorizationDecision(
                allowed=False,
                reason="unknown_member",
                active_member=False,
                granted_scopes=(),
            )
        scopes = tuple(sorted(entry.scopes))
        if not entry.active:
            return AuthorizationDecision(
                allowed=False,
                reason="membership_revoked",
                active_member=False,
                granted_scopes=scopes,
            )
        if scope not in entry.scopes:
            return AuthorizationDecision(
                allowed=False,
                reason="scope_not_granted",
                active_member=True,
                granted_scopes=scopes,
            )
        return AuthorizationDecision(
            allowed=True,
            reason="authorized",
            active_member=True,
            granted_scopes=scopes,
        )

    def verify_member_action(
        self,
        record: SignedMemberRecord,
        *,
        required_scope: str | None = None,
        now: int | None = None,
    ) -> bool:
        """Verify an active member operation against identity keys, membership and scope."""
        entry = self.members.get(record.member_id)
        if entry is None or not entry.active:
            return False
        if not entry.identity.verify_record(record, historical=False, now=now):
            return False
        if required_scope is not None:
            return self.check_authorization(record.member_id, required_scope).allowed
        return True

    def verify_independent_identity_survival(
        self, member_id: str, challenge: str, signature_hex: str
    ) -> bool:
        """Verify a member's cryptographic identity independently of charter membership."""
        entry = self.members.get(member_id)
        if entry is None:
            return False
        return ed25519_verify(
            entry.identity.current_root_pubkey,
            domain_payload(
                "DC-PHASE2-IDENTITY-CHALLENGE-V1",
                {"member_id": member_id, "challenge": challenge},
            ),
            signature_hex,
        )

    def export_personal_identity_bundle(self, member_id: str) -> dict[str, Any]:
        """Export a portable cryptographic identity bundle that remains valid after revocation."""
        entry = self.members.get(member_id)
        if entry is None:
            raise MembershipError(f"Unknown member {member_id!r}")
        return {
            "member_id": entry.identity.member_id,
            "genesis_root_pubkey": entry.identity.genesis_root_pubkey,
            "current_root_pubkey": entry.identity.current_root_pubkey,
            "identity_seq": entry.identity.identity_seq,
            "root_history": [list(item) for item in entry.identity.root_history],
            "rotations": [asdict(r) for r in entry.identity.rotations],
            "devices": {
                dev_id: {
                    "device_pubkey": ds.device_pubkey,
                    "revoked": ds.revoked,
                    "delegation": asdict(ds.delegation),
                    "revocation": asdict(ds.revocation) if ds.revocation else None,
                }
                for dev_id, ds in sorted(entry.identity.devices.items())
            },
            "retired_devices": [
                {
                    "device_id": ds.device_id,
                    "device_pubkey": ds.device_pubkey,
                    "revoked": ds.revoked,
                    "revoked_at_seq": ds.revoked_at_seq,
                    "delegation": asdict(ds.delegation),
                    "revocation": asdict(ds.revocation) if ds.revocation else None,
                }
                for ds in entry.identity.retired_devices
            ],
            "charter_status": "active" if entry.active else "revoked",
        }

    def canonical_snapshot(self) -> dict[str, Any]:
        """Return a deterministic JSON-serializable snapshot of charter ledger state."""
        raw = {
            "schema": "digital-commonwealth.phase2.charter.v1",
            "charter_id": self.charter_id,
            "genesis_threshold": self.genesis_threshold,
            "genesis_stewards": dict(sorted(self.genesis_stewards.items())),
            "steward_epoch": self.steward_epoch,
            "threshold": self.threshold,
            "stewards": dict(sorted(self.stewards.items())),
            "gov_seq": self.gov_seq,
            "governance_log": [op.to_dict() for op in self.governance_log],
            "used_invitations": dict(sorted(self.used_invitations.items())),
            "members": {
                mid: {
                    "member_id": entry.identity.member_id,
                    "active": entry.active,
                    "admitted_via_invite": entry.admitted_via_invite,
                    "admitted_at": entry.admitted_at,
                    "revoked_at": entry.revoked_at,
                    "revocation_reason": entry.revocation_reason,
                    "scopes": sorted(entry.scopes),
                    "genesis_root_pubkey": entry.identity.genesis_root_pubkey,
                    "current_root_pubkey": entry.identity.current_root_pubkey,
                    "identity_seq": entry.identity.identity_seq,
                    "root_history": [list(h) for h in entry.identity.root_history],
                    "rotations": [asdict(r) for r in entry.identity.rotations],
                    "devices": {
                        did: {
                            "device_pubkey": ds.device_pubkey,
                            "revoked": ds.revoked,
                            "revoked_at_seq": ds.revoked_at_seq,
                            "delegation": asdict(ds.delegation),
                            "revocation": asdict(ds.revocation) if ds.revocation else None,
                        }
                        for did, ds in sorted(entry.identity.devices.items())
                    },
                    "retired_devices": [
                        {
                            "device_id": ds.device_id,
                            "device_pubkey": ds.device_pubkey,
                            "revoked": ds.revoked,
                            "revoked_at_seq": ds.revoked_at_seq,
                            "delegation": asdict(ds.delegation),
                            "revocation": asdict(ds.revocation) if ds.revocation else None,
                        }
                        for ds in entry.identity.retired_devices
                    ],
                }
                for mid, entry in sorted(self.members.items())
            },
        }
        return json.loads(canonical_json_bytes(raw))


# ---------------------------------------------------------------------------
# Urbit Noun + Jam/Cue Codec (Pure Python)
# ---------------------------------------------------------------------------

Noun = int | tuple["Noun", "Noun"]


class _BitWriter:
    def __init__(self) -> None:
        self.bits: list[int] = []

    def write_bit(self, bit: int) -> None:
        self.bits.append(bit & 1)

    def write_bits(self, value: int, count: int) -> None:
        for i in range(count):
            self.bits.append((value >> i) & 1)

    def to_bytes(self) -> bytes:
        out = bytearray((len(self.bits) + 7) // 8)
        for idx, bit in enumerate(self.bits):
            if bit:
                out[idx >> 3] |= 1 << (idx & 7)
        return bytes(out)


class _BitReader:
    def __init__(self, data: bytes) -> None:
        self.data = data
        self.pos = 0
        self.total_bits = len(data) * 8

    def read_bit(self) -> int:
        if self.pos >= self.total_bits:
            return 0
        byte = self.data[self.pos >> 3]
        bit = (byte >> (self.pos & 7)) & 1
        self.pos += 1
        return bit

    def read_bits(self, count: int) -> int:
        val = 0
        for i in range(count):
            val |= self.read_bit() << i
        return val


def _mat_bits(writer: _BitWriter, atom: int) -> None:
    if atom == 0:
        writer.write_bit(1)
        return
    b = atom.bit_length()
    c = b.bit_length()
    for _ in range(c):
        writer.write_bit(0)
    writer.write_bit(1)
    writer.write_bits(b, c - 1)
    writer.write_bits(atom, b)


def _rub_bits(reader: _BitReader) -> int:
    zeros = 0
    while reader.read_bit() == 0:
        zeros += 1
        if zeros > 64:
            raise AdapterError("Malformed jam atom length prefix")
    if zeros == 0:
        return 0
    low = reader.read_bits(zeros - 1)
    bit_len = (1 << (zeros - 1)) | low
    return reader.read_bits(bit_len)


def jam_noun(noun: Noun) -> bytes:
    """Serialize an Urbit noun (int atom or 2-tuple cell) into Urbit jam bytes."""
    writer = _BitWriter()
    memo: dict[Any, int] = {}

    def _encode(node: Noun) -> None:
        key = ("atom", node) if isinstance(node, int) else ("cell", id(node))
        if isinstance(node, int) and key in memo:
            ref = memo[key]
            ref_bits = 2 + (1 if ref == 0 else (2 * ref.bit_length().bit_length() + ref.bit_length()))
            direct_bits = 1 + (1 if node == 0 else (2 * node.bit_length().bit_length() + node.bit_length()))
            if ref_bits < direct_bits:
                writer.write_bit(1)
                writer.write_bit(1)
                _mat_bits(writer, ref)
                return

        offset = len(writer.bits)
        if isinstance(node, int):
            if node < 0:
                raise AdapterError("Urbit atoms must be non-negative integers")
            memo[key] = offset
            writer.write_bit(0)
            _mat_bits(writer, node)
        elif isinstance(node, tuple) and len(node) == 2:
            writer.write_bit(1)
            writer.write_bit(0)
            _encode(node[0])
            _encode(node[1])
        else:
            raise AdapterError(f"Unsupported Urbit noun type: {type(node).__name__}")

    _encode(noun)
    return writer.to_bytes()


def cue_noun(data: bytes) -> Noun:
    """Deserialize Urbit jam bytes back into an Urbit noun."""
    reader = _BitReader(data)
    memo: dict[int, Noun] = {}

    def _decode() -> Noun:
        offset = reader.pos
        if reader.read_bit() == 0:
            atom = _rub_bits(reader)
            memo[offset] = atom
            return atom
        if reader.read_bit() == 0:
            head = _decode()
            tail = _decode()
            cell: Noun = (head, tail)
            memo[offset] = cell
            return cell
        ref = _rub_bits(reader)
        if ref not in memo:
            raise AdapterError(f"Unknown jam backreference offset {ref}")
        return memo[ref]

    return _decode()


def bytes_to_cord(raw: bytes) -> int:
    """Encode raw UTF-8 bytes as a little-endian Urbit cord atom (@t)."""
    return int.from_bytes(raw, "little")


def cord_to_bytes(atom: int) -> bytes:
    """Decode a little-endian Urbit cord atom (@t) back to bytes."""
    if atom == 0:
        return b""
    length = (atom.bit_length() + 7) // 8
    return atom.to_bytes(length, "little")


# ---------------------------------------------------------------------------
# Three-Finalist State Adapters (Freenet, Pear/Hypercore, Urbit)
# ---------------------------------------------------------------------------

FINALISTS = ("freenet", "pear", "urbit")


def export_finalist_adapter(ledger: CharterLedger, finalist: str) -> dict[str, Any]:
    """Serialize CharterLedger governance and membership state for a finalist runtime."""
    target = finalist.lower().strip()
    snapshot = ledger.canonical_snapshot()
    snapshot_bytes = canonical_json_bytes(snapshot)
    state_digest = sha256_hex(snapshot_bytes)

    if target == "freenet":
        # Mirrors lab/freenet/contract/src/lib.rs LedgerState + DeltaPayload
        governance_map = {str(op.seq): op.to_dict() for op in ledger.governance_log}
        payload = {
            "format": "freenet.wasm.ledger_state.v1",
            "contract_schema": "digital-commonwealth.phase2.charter.v1",
            "parameters": {
                "charter_id": ledger.charter_id,
                "genesis_threshold": ledger.genesis_threshold,
                "genesis_stewards": snapshot["genesis_stewards"],
            },
            "state": {
                "steward_epoch": ledger.steward_epoch,
                "threshold": ledger.threshold,
                "stewards": snapshot["stewards"],
                "gov_max_seq": ledger.gov_seq,
                "governance": governance_map,
                "used_invitations": snapshot["used_invitations"],
                "members": snapshot["members"],
            },
            "delta": {
                "governance": [op.to_dict() for op in ledger.governance_log],
            },
            "state_digest": state_digest,
        }
        wire_bytes = canonical_json_bytes(payload)
        return {
            "finalist": "freenet",
            "format": payload["format"],
            "state_digest": state_digest,
            "canonical_bytes": len(snapshot_bytes),
            "wire_bytes": len(wire_bytes),
            "wire_payload": wire_bytes.decode("utf-8"),
            "decoded": payload,
        }

    if target == "pear":
        # Mirrors Pear / Hypercore append-only co-steward feed block batch
        blocks = []
        prev_hash = "0" * 64
        for idx, op in enumerate(ledger.governance_log):
            block_body = {
                "feed_seq": idx,
                "prev_block_hash": prev_hash,
                "op": op.to_dict(),
            }
            block_hash = sha256_hex(canonical_json_bytes(block_body))
            merkle_leaf = sha256_hex(b"hypercore:leaf:v1|" + bytes.fromhex(block_hash))
            blocks.append(
                {
                    "feed_seq": idx,
                    "prev_block_hash": prev_hash,
                    "block_hash": block_hash,
                    "merkle_leaf": merkle_leaf,
                    "op": op.to_dict(),
                }
            )
            prev_hash = block_hash

        feed_keys = {
            sid: sha256_hex(f"hypercore:steward-feed:{sid}:{pub}")
            for sid, pub in sorted(ledger.stewards.items())
        }
        payload = {
            "format": "pear.hypercore.steward_batch.v1",
            "charter_id": ledger.charter_id,
            "feed_keys": feed_keys,
            "head_hash": prev_hash,
            "blocks": blocks,
            "checkpoint": snapshot,
            "state_digest": state_digest,
        }
        wire_bytes = canonical_json_bytes(payload)
        return {
            "finalist": "pear",
            "format": payload["format"],
            "state_digest": state_digest,
            "canonical_bytes": len(snapshot_bytes),
            "wire_bytes": len(wire_bytes),
            "wire_payload": wire_bytes.decode("utf-8"),
            "decoded": payload,
        }

    if target == "urbit":
        # Urbit Hoon noun/jam-compatible %commonwealth poke cord:
        # [%commonwealth [%phase2-delta state-cord]]
        poke_tag = bytes_to_cord(b"commonwealth")
        mark_tag = bytes_to_cord(b"phase2-delta")
        state_cord_atom = bytes_to_cord(snapshot_bytes)
        poke_noun: Noun = (poke_tag, (mark_tag, state_cord_atom))
        jam_bytes = jam_noun(poke_noun)
        hoon_cord_text = snapshot_bytes.decode("utf-8").replace("'", "\\'")
        hoon_poke = f":commonwealth &commonwealth-delta '{hoon_cord_text}'"
        return {
            "finalist": "urbit",
            "format": "urbit.hoon.commonwealth_poke_jam.v1",
            "state_digest": state_digest,
            "canonical_bytes": len(snapshot_bytes),
            "wire_bytes": len(jam_bytes),
            "jam_hex": jam_bytes.hex(),
            "hoon_poke": hoon_poke,
        }

    raise AdapterError(f"Unsupported finalist {finalist!r}; expected one of {FINALISTS}")


# Preserve alias matching requested symbol name in specification.
export_finalist_Adapter = export_finalist_adapter


def import_finalist_adapter(artifact: dict[str, Any]) -> dict[str, Any]:
    """Decode and verify a finalist-serialized state artifact back to canonical snapshot."""
    finalist = str(artifact.get("finalist", "")).lower()
    expected_digest = artifact.get("state_digest")

    if finalist == "freenet":
        payload = json.loads(artifact["wire_payload"])
        if payload.get("format") != "freenet.wasm.ledger_state.v1":
            raise AdapterError("Unexpected Freenet adapter format")
        st = payload["state"]
        params = payload["parameters"]
        snapshot = {
            "schema": payload["contract_schema"],
            "charter_id": params["charter_id"],
            "genesis_threshold": params["genesis_threshold"],
            "genesis_stewards": params["genesis_stewards"],
            "steward_epoch": st["steward_epoch"],
            "threshold": st["threshold"],
            "stewards": st["stewards"],
            "gov_seq": st["gov_max_seq"],
            "governance_log": [
                st["governance"][str(k)] for k in sorted(int(x) for x in st["governance"])
            ],
            "used_invitations": st["used_invitations"],
            "members": st["members"],
        }
    elif finalist == "pear":
        payload = json.loads(artifact["wire_payload"])
        if payload.get("format") != "pear.hypercore.steward_batch.v1":
            raise AdapterError("Unexpected Pear adapter format")
        prev_hash = "0" * 64
        for idx, block in enumerate(payload["blocks"]):
            if block["feed_seq"] != idx or block["prev_block_hash"] != prev_hash:
                raise AdapterError(f"Pear Hypercore block chain broken at seq {idx}")
            recomputed = sha256_hex(
                canonical_json_bytes(
                    {
                        "feed_seq": block["feed_seq"],
                        "prev_block_hash": prev_hash,
                        "op": block["op"],
                    }
                )
            )
            if recomputed != block["block_hash"]:
                raise AdapterError(f"Pear Hypercore block hash mismatch at seq {idx}")
            prev_hash = recomputed
        if prev_hash != payload["head_hash"]:
            raise AdapterError("Pear Hypercore head_hash mismatch")
        snapshot = payload["checkpoint"]
    elif finalist == "urbit":
        jam_bytes = bytes.fromhex(artifact["jam_hex"])
        noun = cue_noun(jam_bytes)
        if not (isinstance(noun, tuple) and len(noun) == 2 and isinstance(noun[1], tuple)):
            raise AdapterError("Malformed Urbit %commonwealth poke noun")
        poke_tag, inner = noun
        mark_tag, state_atom = inner
        if not (isinstance(poke_tag, int) and isinstance(mark_tag, int) and isinstance(state_atom, int)):
            raise AdapterError("Urbit poke fields must be cord atoms")
        if cord_to_bytes(poke_tag) != b"commonwealth" or cord_to_bytes(mark_tag) != b"phase2-delta":
            raise AdapterError("Unexpected Urbit poke tags")
        snapshot = json.loads(cord_to_bytes(state_atom).decode("utf-8"))
    else:
        raise AdapterError(f"Unsupported finalist {finalist!r}")

    recovered_digest = sha256_hex(canonical_json_bytes(snapshot))
    if expected_digest and recovered_digest != expected_digest:
        raise AdapterError(
            f"State digest mismatch after {finalist} round-trip: {recovered_digest} != {expected_digest}"
        )
    return snapshot


def measure_finalist_overhead(ledger: CharterLedger) -> dict[str, dict[str, Any]]:
    """Export across all three finalists and measure byte overhead over canonical state."""
    results: dict[str, dict[str, Any]] = {}
    for finalist in FINALISTS:
        artifact = export_finalist_adapter(ledger, finalist)
        recovered = import_finalist_adapter(artifact)
        base = artifact["canonical_bytes"]
        wire = artifact["wire_bytes"]
        overhead = wire - base
        ratio = round(wire / base, 4) if base else 0.0
        results[finalist] = {
            "format": artifact["format"],
            "canonical_bytes": base,
            "wire_bytes": wire,
            "overhead_bytes": overhead,
            "expansion_ratio": ratio,
            "round_trip_verified": recovered["charter_id"] == ledger.charter_id,
        }
    return results


# ---------------------------------------------------------------------------
# End-to-End Demo & CLI
# ---------------------------------------------------------------------------


def run_phase2_demo() -> dict[str, Any]:
    """Execute a complete Phase 2 lifecycle walkthrough and return measured metrics."""
    stewards = {
        "steward-a": generate_keypair("steward-a"),
        "steward-b": generate_keypair("steward-b"),
        "steward-c": generate_keypair("steward-c"),
        "steward-d": generate_keypair("steward-d"),
    }
    ledger = CharterLedger.genesis_ceremony(
        "dc-charter-alpha",
        {k: stewards[k] for k in ("steward-a", "steward-b", "steward-c")},
        threshold=2,
    )

    alice_root = generate_keypair("alice-root")
    invite = ledger.issue_invitation(
        {"steward-a": stewards["steward-a"], "steward-b": stewards["steward-b"]},
        invite_id="inv-alice-001",
        ttl_seconds=3600,
        initial_scopes=("scope:mail:send", "scope:publish:feed"),
    )
    redemption = ledger.build_redemption(invite, "alice", alice_root)
    ledger.redeem_invitation(invite, redemption)

    alice_entry = ledger.members["alice"]
    alice_client = alice_entry.identity.public_record()
    laptop = generate_keypair("alice-laptop")
    phone = generate_keypair("alice-phone")
    cert_laptop = alice_client.delegate_device(alice_root, "device-laptop", laptop.pubkey_hex)
    cert_phone = alice_client.delegate_device(alice_root, "device-phone", phone.pubkey_hex)
    ledger.sync_member_device_delegation(cert_laptop)
    ledger.sync_member_device_delegation(cert_phone)

    old_phone_post = alice_client.sign_record(
        phone, "publish", "hello-before-loss", device_id="device-phone"
    )
    rev_phone = alice_client.revoke_device(alice_root, "device-phone", reason="lost_phone")
    ledger.sync_member_device_revocation(rev_phone)

    # GF(256) Shamir 2-of-3 recovery of Alice's root seed
    shares = split_recovery_secret(bytes.fromhex(alice_root.seed_hex or ""), threshold=2, total=3)
    recovered_seed = recover_secret([shares[0], shares[2]])
    recovered_root = keypair_from_seed(recovered_seed, label="alice-recovered")

    # Root rotation after recovery + steward rotation (retire A, add D)
    alice_new_root = generate_keypair("alice-root-v2")
    rot_cert = alice_client.rotate_root_key(recovered_root, alice_new_root)
    ledger.sync_member_root_rotation(rot_cert)

    op_steward = ledger.sign_governance_op(
        "rotate_steward",
        {
            "retire_steward_id": "steward-a",
            "add_steward_id": "steward-d",
            "add_pubkey": stewards["steward-d"].pubkey_hex,
        },
        {"steward-b": stewards["steward-b"], "steward-c": stewards["steward-c"]},
    )
    ledger.apply_governance_op(op_steward)

    op_revoke_scope = ledger.sign_governance_op(
        "revoke_scope",
        {"member_id": "alice", "scope": "scope:mail:send"},
        {"steward-b": stewards["steward-b"], "steward-d": stewards["steward-d"]},
    )
    ledger.apply_governance_op(op_revoke_scope)

    overhead = measure_finalist_overhead(ledger)
    return {
        "charter_id": ledger.charter_id,
        "steward_epoch": ledger.steward_epoch,
        "active_stewards": sorted(ledger.stewards.keys()),
        "alice_root_rotated": alice_entry.identity.current_root_pubkey == alice_new_root.pubkey_hex,
        "alice_historical_phone_post_valid": alice_entry.identity.verify_record(
            old_phone_post, historical=True
        ),
        "alice_revoked_phone_active_valid": ledger.verify_member_action(old_phone_post),
        "alice_mail_scope_allowed": ledger.check_authorization("alice", "scope:mail:send").allowed,
        "alice_publish_scope_allowed": ledger.check_authorization(
            "alice", "scope:publish:feed"
        ).allowed,
        "finalist_adapters": overhead,
    }


def _build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="Digital Commonwealth Phase 2 membership and finalist adapter CLI"
    )
    sub = parser.add_subparsers(dest="command", required=True)
    sub.add_parser("demo", help="Run full Phase 2 lifecycle demonstration and adapter benchmark")

    split_p = sub.add_parser("shamir-split", help="Split a hex secret via GF(256) Shamir")
    split_p.add_argument("--secret-hex", required=True, help="Hex-encoded secret bytes")
    split_p.add_argument("--threshold", type=int, default=2, help="Threshold K (default: 2)")
    split_p.add_argument("--total", type=int, default=3, help="Total shares N (default: 3)")

    rec_p = sub.add_parser("shamir-recover", help="Recover a hex secret from JSON share files")
    rec_p.add_argument("shares_json", type=Path, help="JSON file containing a list of share dicts")
    return parser


def main(argv: list[str] | None = None) -> int:
    parser = _build_parser()
    args = parser.parse_args(argv)
    if args.command == "demo":
        print(json.dumps(run_phase2_demo(), indent=2, sort_keys=True))
        return 0
    if args.command == "shamir-split":
        shares = split_recovery_secret(
            bytes.fromhex(args.secret_hex), threshold=args.threshold, total=args.total
        )
        print(json.dumps([s.to_dict() for s in shares], indent=2))
        return 0
    if args.command == "shamir-recover":
        raw_list = json.loads(args.shares_json.read_text(encoding="utf-8"))
        shares = [RecoveryShare.from_dict(item) for item in raw_list]
        secret = recover_secret(shares)
        print(json.dumps({"recovered_hex": secret.hex()}, indent=2))
        return 0
    return 1


if __name__ == "__main__":
    sys.exit(main())
