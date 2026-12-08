#!/usr/bin/env python3
"""Phase 4 — Founding Community core primitives.

Implements four research-stage mechanisms supporting the Digital Commonwealth
founding cohort across the three approved finalists (Freenet, Pear / Hypercore
and Urbit):

1. Portable Base64URL/JSON invitation packets (`OnboardingPacket`) with signed
   contact bundles, single-use tokens, integrity checksums and plain-English
   nontechnical recovery hints.
2. Unlinkable cryptographic persona derivation (`derive_persona`) using
   HKDF-SHA256 domain separation (`persona:civic`, `persona:builder`,
   `persona:pseudonymous`) and voluntary zero-leakage ownership proofs.
3. Due-process charter conduct and dissent-protection ledger
   (`DueProcessLedger`) enforcing Document 01 §I and Document 02 §IX invariants.
4. Test 12 consenting member usability recorder and PII anonymizer
   (`UsabilityRecord`) per Document 08 §6.

Uses only the Python 3 standard library and the OpenSSL CLI.
"""

from __future__ import annotations

import base64
from dataclasses import dataclass, field
import hashlib
import hmac
import json
import os
import re
import subprocess
import tempfile
import time
from typing import Any


VALID_FINALISTS: tuple[str, ...] = ("freenet", "pear", "urbit")
INVITE_PREFIX = "cw-invite:v0:"
PERSONA_DOMAINS: tuple[str, ...] = (
    "persona:civic",
    "persona:builder",
    "persona:pseudonymous",
)

PROTECTED_DISSENT_GROUNDS: frozenset[str] = frozenset(
    {
        "ideological_disagreement",
        "founder_criticism",
        "political_opinion",
        "protected_dissent",
    }
)
VALID_MOTION_ACTIONS: tuple[str, ...] = ("suspend", "revoke")

BLOCK_INTERVENTION_THRESHOLD_SECONDS = 300
FORBIDDEN_PII_KEYS: frozenset[str] = frozenset(
    {
        "name",
        "full_name",
        "legal_name",
        "first_name",
        "last_name",
        "email",
        "email_address",
        "ip",
        "ip_address",
        "phone",
        "phone_number",
        "home_dir",
        "home_directory",
        "username",
        "raw_profile",
        "screen_recording",
        "address",
        "street_address",
    }
)

_EMAIL_RE = re.compile(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}")
_IPV4_RE = re.compile(
    r"\b(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}"
    r"(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\b"
)
_IPV6_RE = re.compile(
    r"(?<![A-Za-z0-9:])"
    r"(?:(?:[0-9a-fA-F]{1,4}:){1,7}:[0-9a-fA-F:]{0,30}"
    r"|::(?:[0-9a-fA-F]{1,4}:){0,6}[0-9a-fA-F]{1,4}"
    r"|(?:[0-9a-fA-F]{1,4}:){3,7}[0-9a-fA-F]{1,4})"
    r"(?![A-Za-z0-9:])"
)
_HOME_DIR_RE = re.compile(r"(?:/home/|/Users/|C:\\Users\\)[A-Za-z0-9._-]+")

_ED25519_PKCS8_PREFIX = bytes.fromhex("302e020100300506032b657004220420")
_ED25519_SPKI_PREFIX = bytes.fromhex("302a300506032b6570032100")
_X25519_PKCS8_PREFIX = bytes.fromhex("302e020100300506032b656e04220420")
_X25519_SPKI_PREFIX = bytes.fromhex("302a300506032b656e032100")


class OnboardingError(ValueError):
    """Raised when an invitation packet is malformed, tampered, expired or reused."""

    def __init__(self, code: str, message: str, recovery_hint: str) -> None:
        self.code = code
        self.message = message
        self.recovery_hint = recovery_hint
        super().__init__(f"[{code}] {message} Recovery: {recovery_hint}")


class CharterInvariantViolation(PermissionError):
    """Raised when a governance motion violates Document 01 §I dissent protections."""


class DueProcessError(ValueError):
    """Raised when due-process notice, response window or steward quorum fails."""


class UsabilityValidationError(ValueError):
    """Raised when a Test 12 usability record lacks consent or contains PII."""


def canonical_json(obj: Any) -> bytes:
    """Serialize *obj* to deterministic compact UTF-8 JSON bytes."""
    return json.dumps(obj, sort_keys=True, separators=(",", ":"), ensure_ascii=True).encode("utf-8")


def _b64url_encode(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _b64url_decode(text: str) -> bytes:
    padded = text + "=" * (-len(text) % 4)
    return base64.urlsafe_b64decode(padded.encode("ascii"))


def hkdf_sha256(salt: bytes, ikm: bytes, info: bytes, length: int = 32) -> bytes:
    """Derive *length* bytes via RFC 5869 HKDF-SHA256."""
    if length <= 0 or length > 255 * 32:
        raise ValueError("HKDF length must be between 1 and 8160 bytes")
    effective_salt = salt if salt else b"\x00" * 32
    prk = hmac.new(effective_salt, ikm, hashlib.sha256).digest()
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
        err = proc.stderr.decode("utf-8", errors="replace").strip()
        out = proc.stdout.decode("utf-8", errors="replace").strip()
        raise RuntimeError(err or out or "openssl command failed")
    return proc


def _derive_pubkey_hex_from_pkcs8(priv_der: bytes) -> str:
    with tempfile.TemporaryDirectory() as tmp:
        priv_path = os.path.join(tmp, "priv.der")
        with open(priv_path, "wb") as handle:
            handle.write(priv_der)
        os.chmod(priv_path, 0o600)
        proc = _run_openssl(
            ["pkey", "-inform", "DER", "-in", priv_path, "-pubout", "-outform", "DER"]
        )
        return proc.stdout[-32:].hex()


def ed25519_keypair_from_seed(seed: bytes) -> tuple[bytes, str]:
    """Build an Ed25519 PKCS#8 DER private key and 32-byte hex public key from *seed*."""
    if len(seed) != 32:
        raise ValueError("Ed25519 seed must be 32 bytes")
    priv_der = _ED25519_PKCS8_PREFIX + seed
    return priv_der, _derive_pubkey_hex_from_pkcs8(priv_der)


def x25519_keypair_from_seed(seed: bytes) -> tuple[bytes, str]:
    """Build an X25519 PKCS#8 DER private key and 32-byte hex public key from *seed*."""
    if len(seed) != 32:
        raise ValueError("X25519 seed must be 32 bytes")
    priv_der = _X25519_PKCS8_PREFIX + seed
    return priv_der, _derive_pubkey_hex_from_pkcs8(priv_der)


def generate_ed25519_keypair() -> tuple[bytes, str]:
    """Generate a random Ed25519 PKCS#8 DER private key and hex public key."""
    return ed25519_keypair_from_seed(os.urandom(32))


def ed25519_sign(priv_der: bytes, message: bytes) -> str:
    """Sign *message* with an Ed25519 PKCS#8 DER private key via OpenSSL."""
    with tempfile.TemporaryDirectory() as tmp:
        priv_path = os.path.join(tmp, "priv.der")
        msg_path = os.path.join(tmp, "msg.bin")
        sig_path = os.path.join(tmp, "sig.bin")
        with open(priv_path, "wb") as handle:
            handle.write(priv_der)
        os.chmod(priv_path, 0o600)
        with open(msg_path, "wb") as handle:
            handle.write(message)
        _run_openssl(
            [
                "pkeyutl",
                "-sign",
                "-keyform",
                "DER",
                "-inkey",
                priv_path,
                "-rawin",
                "-in",
                msg_path,
                "-out",
                sig_path,
            ]
        )
        with open(sig_path, "rb") as handle:
            return handle.read().hex()


def ed25519_verify(pub_hex: str, message: bytes, sig_hex: str) -> bool:
    """Verify an Ed25519 signature via OpenSSL; return True if valid."""
    try:
        raw_pub = bytes.fromhex(pub_hex)
        raw_sig = bytes.fromhex(sig_hex)
    except ValueError:
        return False
    if len(raw_pub) != 32 or len(raw_sig) != 64:
        return False
    with tempfile.TemporaryDirectory() as tmp:
        pub_path = os.path.join(tmp, "pub.der")
        msg_path = os.path.join(tmp, "msg.bin")
        sig_path = os.path.join(tmp, "sig.bin")
        with open(pub_path, "wb") as handle:
            handle.write(_ED25519_SPKI_PREFIX + raw_pub)
        with open(msg_path, "wb") as handle:
            handle.write(message)
        with open(sig_path, "wb") as handle:
            handle.write(raw_sig)
        proc = subprocess.run(
            [
                "openssl",
                "pkeyutl",
                "-verify",
                "-pubin",
                "-keyform",
                "DER",
                "-inkey",
                pub_path,
                "-rawin",
                "-in",
                msg_path,
                "-sigfile",
                sig_path,
            ],
            capture_output=True,
        )
        return proc.returncode == 0


# ---------------------------------------------------------------------------
# 1. Portable Onboarding Packet (cw-invite:v0:...)
# ---------------------------------------------------------------------------


def _invite_checksum(payload_b64: str) -> str:
    digest = hashlib.sha256(b"CW-INVITE-CHK-V0|" + payload_b64.encode("ascii")).hexdigest()
    return digest[:8]


def _contact_bundle_signing_bytes(bundle: dict[str, Any]) -> bytes:
    signed_view = {
        "charter_pubkey": bundle["charter_pubkey"],
        "finalist": bundle["finalist"],
        "issued_at": bundle["issued_at"],
        "issuer_pubkey": bundle["issuer_pubkey"],
        "operators": bundle["operators"],
    }
    return b"CW-CONTACT-BUNDLE-V0|" + canonical_json(signed_view)


def _invite_signing_bytes(payload: dict[str, Any]) -> bytes:
    signed_view = {
        "contact_bundle": payload["contact_bundle"],
        "expires_at": payload["expires_at"],
        "finalist": payload["finalist"],
        "issued_at": payload["issued_at"],
        "recipient_hint": payload["recipient_hint"],
        "token": payload["token"],
        "version": payload["version"],
    }
    return b"CW-INVITE-V0|" + canonical_json(signed_view)


@dataclass(frozen=True)
class OnboardingPacket:
    """Portable, signed single-use invitation for a Digital Commonwealth finalist."""

    version: str
    finalist: str
    token: str
    issued_at: int
    expires_at: int
    recipient_hint: str
    contact_bundle: dict[str, Any]
    signature: str

    @classmethod
    def create(
        cls,
        *,
        finalist: str,
        charter_pubkey: str,
        operators: list[dict[str, str]],
        issuer_priv_der: bytes,
        issuer_pubkey: str,
        ttl_seconds: int = 86400,
        recipient_hint: str = "member",
        token: str | None = None,
        now: int | None = None,
    ) -> "OnboardingPacket":
        """Create and sign a single-use onboarding packet and its contact bundle."""
        if finalist not in VALID_FINALISTS:
            raise OnboardingError(
                "UNSUPPORTED_FINALIST",
                f"Unsupported finalist profile: {finalist!r}.",
                "Choose one of the approved finalists: freenet, pear or urbit.",
            )
        if ttl_seconds <= 0:
            raise ValueError("ttl_seconds must be positive")
        if not operators:
            raise ValueError("At least one surviving operator endpoint is required")

        issued_at = int(time.time()) if now is None else int(now)
        expires_at = issued_at + int(ttl_seconds)
        invite_token = token or os.urandom(16).hex()

        contact_bundle: dict[str, Any] = {
            "charter_pubkey": charter_pubkey,
            "finalist": finalist,
            "issued_at": issued_at,
            "issuer_pubkey": issuer_pubkey,
            "operators": operators,
        }
        contact_bundle["bundle_sig"] = ed25519_sign(
            issuer_priv_der, _contact_bundle_signing_bytes(contact_bundle)
        )

        unsigned_payload: dict[str, Any] = {
            "version": "v0",
            "finalist": finalist,
            "token": invite_token,
            "issued_at": issued_at,
            "expires_at": expires_at,
            "recipient_hint": recipient_hint,
            "contact_bundle": contact_bundle,
        }
        signature = ed25519_sign(issuer_priv_der, _invite_signing_bytes(unsigned_payload))
        return cls(
            version="v0",
            finalist=finalist,
            token=invite_token,
            issued_at=issued_at,
            expires_at=expires_at,
            recipient_hint=recipient_hint,
            contact_bundle=contact_bundle,
            signature=signature,
        )

    def to_dict(self) -> dict[str, Any]:
        """Return the JSON-serializable dictionary representation."""
        return {
            "version": self.version,
            "finalist": self.finalist,
            "token": self.token,
            "issued_at": self.issued_at,
            "expires_at": self.expires_at,
            "recipient_hint": self.recipient_hint,
            "contact_bundle": self.contact_bundle,
            "signature": self.signature,
        }

    def encode(self) -> str:
        """Encode the signed packet as a compact `cw-invite:v0:...` string."""
        payload_b64 = _b64url_encode(canonical_json(self.to_dict()))
        checksum = _invite_checksum(payload_b64)
        return f"{INVITE_PREFIX}{payload_b64}.{checksum}"

    @classmethod
    def decode_and_verify(
        cls,
        code: str,
        *,
        trusted_issuer_pubkeys: set[str] | frozenset[str] | None = None,
        used_tokens: set[str] | None = None,
        now: int | None = None,
    ) -> "OnboardingPacket":
        """Parse, checksum-verify, signature-verify and policy-check an invitation."""
        if not isinstance(code, str) or not code.strip():
            raise OnboardingError(
                "EMPTY_INVITATION",
                "No invitation code was provided.",
                "Paste the full invitation code starting with 'cw-invite:v0:' from your sponsor.",
            )
        cleaned = code.strip()
        if not cleaned.startswith(INVITE_PREFIX):
            raise OnboardingError(
                "MALFORMED_PREFIX",
                "Invitation does not begin with 'cw-invite:v0:'.",
                "Check that you copied the entire invitation starting with 'cw-invite:v0:' and try again.",
            )

        body = cleaned[len(INVITE_PREFIX) :]
        if "." not in body:
            raise OnboardingError(
                "MALFORMED_FORMAT",
                "Invitation is missing its integrity checksum separator.",
                "Copy the entire single-line invitation code again without cutting off the end.",
            )
        payload_b64, checksum = body.rsplit(".", 1)
        if not payload_b64 or len(checksum) != 8:
            raise OnboardingError(
                "MALFORMED_FORMAT",
                "Invitation payload or checksum length is invalid.",
                "Copy the original invitation line again and remove any extra spaces or line breaks.",
            )
        if not hmac.compare_digest(_invite_checksum(payload_b64), checksum):
            raise OnboardingError(
                "CHECKSUM_MISMATCH",
                "Invitation checksum verification failed.",
                "One or more characters were altered or dropped during copy and paste. Request a fresh copy from your sponsor.",
            )

        try:
            raw_json = _b64url_decode(payload_b64)
            data = json.loads(raw_json.decode("utf-8"))
        except Exception as exc:
            raise OnboardingError(
                "MALFORMED_PAYLOAD",
                f"Invitation payload could not be decoded ({exc}).",
                "The invitation appears damaged. Ask your sponsor to issue a new invitation code.",
            ) from exc

        required = {
            "version",
            "finalist",
            "token",
            "issued_at",
            "expires_at",
            "recipient_hint",
            "contact_bundle",
            "signature",
        }
        if not isinstance(data, dict) or not required.issubset(data.keys()):
            raise OnboardingError(
                "MALFORMED_PAYLOAD",
                "Invitation is missing required membership fields.",
                "Ask your sponsor to send a newly generated v0 invitation packet.",
            )
        if data["version"] != "v0":
            raise OnboardingError(
                "UNSUPPORTED_VERSION",
                f"Unsupported invitation version: {data['version']!r}.",
                "Update your onboarding sheet or ask your sponsor for a 'v0' invitation.",
            )
        if data["finalist"] not in VALID_FINALISTS:
            raise OnboardingError(
                "UNSUPPORTED_FINALIST",
                f"Unrecognized finalist profile: {data['finalist']!r}.",
                "Confirm with your sponsor whether this trial uses freenet, pear or urbit.",
            )

        bundle = data["contact_bundle"]
        bundle_required = {
            "charter_pubkey",
            "finalist",
            "issued_at",
            "issuer_pubkey",
            "operators",
            "bundle_sig",
        }
        if not isinstance(bundle, dict) or not bundle_required.issubset(bundle.keys()):
            raise OnboardingError(
                "MALFORMED_CONTACT_BUNDLE",
                "Signed contact bundle is incomplete.",
                "Ask your sponsor for a complete invitation containing operator contact endpoints.",
            )
        if bundle["finalist"] != data["finalist"]:
            raise OnboardingError(
                "FINALIST_MISMATCH",
                "Invitation finalist does not match its signed contact bundle.",
                "Do not use this mismatched invitation; request a new code from your sponsor.",
            )

        issuer_pubkey = bundle["issuer_pubkey"]
        if trusted_issuer_pubkeys is not None and issuer_pubkey not in trusted_issuer_pubkeys:
            raise OnboardingError(
                "UNTRUSTED_ISSUER",
                "Invitation issuer key is not recognized by this cohort.",
                "Verify your sponsor's public key out of band and ask an active steward for a signed invitation.",
            )

        if not ed25519_verify(
            issuer_pubkey, _contact_bundle_signing_bytes(bundle), bundle["bundle_sig"]
        ):
            raise OnboardingError(
                "INVALID_BUNDLE_SIGNATURE",
                "Contact bundle signature failed cryptographic verification.",
                "The contact endpoints may have been altered. Do not connect; ask your sponsor for a verified bundle.",
            )

        if not ed25519_verify(issuer_pubkey, _invite_signing_bytes(data), data["signature"]):
            raise OnboardingError(
                "INVALID_INVITE_SIGNATURE",
                "Invitation signature failed cryptographic verification.",
                "This invitation was modified or forged. Request a verified replacement from your sponsor.",
            )

        current_time = int(time.time()) if now is None else int(now)
        if current_time > int(data["expires_at"]):
            raise OnboardingError(
                "EXPIRED_INVITATION",
                f"Invitation expired at epoch {data['expires_at']}.",
                "Ask your sponsor to generate a new single-use invitation code.",
            )

        token = str(data["token"])
        if used_tokens is not None and token in used_tokens:
            raise OnboardingError(
                "TOKEN_ALREADY_USED",
                "Single-use invitation token has already been redeemed.",
                "Each invitation works once. Ask a steward for a new code if you are enrolling another device.",
            )

        return cls(
            version=str(data["version"]),
            finalist=str(data["finalist"]),
            token=token,
            issued_at=int(data["issued_at"]),
            expires_at=int(data["expires_at"]),
            recipient_hint=str(data["recipient_hint"]),
            contact_bundle=bundle,
            signature=str(data["signature"]),
        )


# ---------------------------------------------------------------------------
# 2. Unlinkable Cryptographic Persona Derivation
# ---------------------------------------------------------------------------


@dataclass(frozen=True)
class PersonaOwnershipProof:
    """Zero-leakage proof of ownership for a single derived persona keypair."""

    version: str
    ed25519_pubkey_hex: str
    x25519_pubkey_hex: str
    challenge_sha256_hex: str
    signature_hex: str
    disclosed_domain: str | None = None

    def to_dict(self) -> dict[str, Any]:
        return {
            "version": self.version,
            "ed25519_pubkey_hex": self.ed25519_pubkey_hex,
            "x25519_pubkey_hex": self.x25519_pubkey_hex,
            "challenge_sha256_hex": self.challenge_sha256_hex,
            "signature_hex": self.signature_hex,
            "disclosed_domain": self.disclosed_domain,
        }


def _ownership_message(
    ed25519_pubkey_hex: str,
    x25519_pubkey_hex: str,
    challenge_sha256_hex: str,
    disclosed_domain: str | None,
) -> bytes:
    domain_tag = disclosed_domain if disclosed_domain is not None else "undisclosed"
    return (
        f"CW-PERSONA-OWNERSHIP-V0|{ed25519_pubkey_hex}|{x25519_pubkey_hex}"
        f"|{challenge_sha256_hex}|{domain_tag}"
    ).encode("utf-8")


@dataclass(frozen=True)
class PersonaKeypair:
    """Domain-separated Ed25519 and X25519 keypairs for one member persona."""

    domain: str
    ed25519_priv_der: bytes = field(repr=False)
    ed25519_pubkey_hex: str
    x25519_priv_der: bytes = field(repr=False)
    x25519_pubkey_hex: str

    def public_descriptor(self) -> dict[str, str]:
        """Return only this persona's public keys without domain or sibling metadata."""
        return {
            "ed25519_pubkey_hex": self.ed25519_pubkey_hex,
            "x25519_pubkey_hex": self.x25519_pubkey_hex,
        }

    def sign(self, message: bytes) -> str:
        """Sign *message* using this persona's Ed25519 key."""
        return ed25519_sign(self.ed25519_priv_der, message)

    def prove_ownership(
        self, challenge: bytes | str, *, disclose_domain: bool = False
    ) -> PersonaOwnershipProof:
        """Create a voluntary zero-leakage proof of ownership for this persona."""
        challenge_bytes = challenge.encode("utf-8") if isinstance(challenge, str) else challenge
        challenge_sha = hashlib.sha256(challenge_bytes).hexdigest()
        domain_val = self.domain if disclose_domain else None
        msg = _ownership_message(
            self.ed25519_pubkey_hex,
            self.x25519_pubkey_hex,
            challenge_sha,
            domain_val,
        )
        sig = ed25519_sign(self.ed25519_priv_der, msg)
        return PersonaOwnershipProof(
            version="v0",
            ed25519_pubkey_hex=self.ed25519_pubkey_hex,
            x25519_pubkey_hex=self.x25519_pubkey_hex,
            challenge_sha256_hex=challenge_sha,
            signature_hex=sig,
            disclosed_domain=domain_val,
        )


def generate_master_seed() -> bytes:
    """Generate a fresh 32-byte member master seed."""
    return os.urandom(32)


def derive_persona(master_seed: bytes, persona_domain: str) -> PersonaKeypair:
    """Derive unlinkable Ed25519/X25519 keypairs for *persona_domain* via HKDF-SHA256."""
    if not isinstance(master_seed, (bytes, bytearray)) or len(master_seed) < 32:
        raise ValueError("master_seed must be at least 32 bytes")
    if persona_domain not in PERSONA_DOMAINS:
        raise ValueError(
            f"Unsupported persona domain {persona_domain!r}; expected one of {PERSONA_DOMAINS}"
        )
    ikm = bytes(master_seed)
    info = persona_domain.encode("utf-8")
    ed_seed = hkdf_sha256(b"cw-persona-v0-ed25519", ikm, info, 32)
    x_seed = hkdf_sha256(b"cw-persona-v0-x25519", ikm, info, 32)
    ed_priv, ed_pub = ed25519_keypair_from_seed(ed_seed)
    x_priv, x_pub = x25519_keypair_from_seed(x_seed)
    return PersonaKeypair(
        domain=persona_domain,
        ed25519_priv_der=ed_priv,
        ed25519_pubkey_hex=ed_pub,
        x25519_priv_der=x_priv,
        x25519_pubkey_hex=x_pub,
    )


def verify_persona_ownership(
    proof: PersonaOwnershipProof, expected_challenge: bytes | str
) -> bool:
    """Verify a voluntary zero-leakage persona ownership proof against *expected_challenge*."""
    if proof.version != "v0":
        return False
    challenge_bytes = (
        expected_challenge.encode("utf-8")
        if isinstance(expected_challenge, str)
        else expected_challenge
    )
    expected_sha = hashlib.sha256(challenge_bytes).hexdigest()
    if not hmac.compare_digest(proof.challenge_sha256_hex, expected_sha):
        return False
    msg = _ownership_message(
        proof.ed25519_pubkey_hex,
        proof.x25519_pubkey_hex,
        proof.challenge_sha256_hex,
        proof.disclosed_domain,
    )
    return ed25519_verify(proof.ed25519_pubkey_hex, msg, proof.signature_hex)


# ---------------------------------------------------------------------------
# 3. Due-Process Charter Conduct & Dissent-Protection Ledger
# ---------------------------------------------------------------------------


@dataclass
class MemberRecord:
    """Member identity, membership status and portable authored artifacts."""

    member_id: str
    identity_pubkey_hex: str
    finalist: str
    enrolled_at: int
    membership_status: str = "active"
    artifacts: list[dict[str, Any]] = field(default_factory=list)


@dataclass
class ConductMotion:
    """State of a conduct-based suspension or revocation proceeding."""

    motion_id: str
    target_member_id: str
    action: str
    ground: str
    reason: str
    proposer_id: str
    proposed_at: int
    notice_issued_at: int | None = None
    notice_text: str | None = None
    response_deadline: int | None = None
    member_response_at: int | None = None
    member_statement: str | None = None
    steward_votes: dict[str, bool] = field(default_factory=dict)
    executed_at: int | None = None
    status: str = "proposed"


class DueProcessLedger:
    """Hash-chained governance ledger enforcing dissent protection and due process."""

    def __init__(self, stewards: dict[str, str], threshold: int) -> None:
        if len(stewards) < 2:
            raise ValueError("At least two independent stewards are required")
        if len(set(stewards.values())) != len(stewards):
            raise ValueError("Independent stewards must possess distinct signing keys")
        if threshold < 2 or threshold > len(stewards):
            raise ValueError("threshold must satisfy 2 <= threshold <= len(stewards)")
        self.stewards = dict(stewards)
        self.threshold = threshold
        self.members: dict[str, MemberRecord] = {}
        self.motions: dict[str, ConductMotion] = {}
        self.used_invite_tokens: set[str] = set()
        self.entries: list[dict[str, Any]] = []

    def _append_entry(
        self,
        kind: str,
        actor_id: str,
        actor_pubkey_hex: str,
        payload: dict[str, Any],
        signature: str,
        timestamp: int,
    ) -> dict[str, Any]:
        prev_hash = self.entries[-1]["entry_hash"] if self.entries else "0" * 64
        seq = len(self.entries) + 1
        body = {
            "seq": seq,
            "kind": kind,
            "actor_id": actor_id,
            "actor_pubkey_hex": actor_pubkey_hex,
            "timestamp": timestamp,
            "payload": payload,
            "prev_hash": prev_hash,
        }
        entry_hash = hashlib.sha256(canonical_json(body)).hexdigest()
        entry = {**body, "signature": signature, "entry_hash": entry_hash}
        self.entries.append(entry)
        return entry

    def _sign_and_append(
        self,
        kind: str,
        actor_id: str,
        actor_pubkey_hex: str,
        actor_priv_der: bytes,
        payload: dict[str, Any],
        timestamp: int,
    ) -> dict[str, Any]:
        prev_hash = self.entries[-1]["entry_hash"] if self.entries else "0" * 64
        seq = len(self.entries) + 1
        sign_body = {
            "seq": seq,
            "kind": kind,
            "actor_id": actor_id,
            "actor_pubkey_hex": actor_pubkey_hex,
            "timestamp": timestamp,
            "payload": payload,
            "prev_hash": prev_hash,
        }
        sig = ed25519_sign(actor_priv_der, b"CW-LEDGER-V0|" + canonical_json(sign_body))
        if not ed25519_verify(actor_pubkey_hex, b"CW-LEDGER-V0|" + canonical_json(sign_body), sig):
            raise DueProcessError("Actor private key does not match registered public key")
        return self._append_entry(kind, actor_id, actor_pubkey_hex, payload, sig, timestamp)

    def enroll_member_with_invite(
        self,
        *,
        member_id: str,
        identity_pubkey_hex: str,
        invite_code: str,
        trusted_issuer_pubkeys: set[str] | frozenset[str] | None = None,
        now: int | None = None,
    ) -> OnboardingPacket:
        """Redeem a single-use invitation code and register the member's identity."""
        if member_id in self.members:
            raise ValueError(f"Member {member_id!r} is already registered")
        current_time = int(time.time()) if now is None else int(now)
        packet = OnboardingPacket.decode_and_verify(
            invite_code,
            trusted_issuer_pubkeys=trusted_issuer_pubkeys,
            used_tokens=self.used_invite_tokens,
            now=current_time,
        )
        self.used_invite_tokens.add(packet.token)
        self.members[member_id] = MemberRecord(
            member_id=member_id,
            identity_pubkey_hex=identity_pubkey_hex,
            finalist=packet.finalist,
            enrolled_at=current_time,
        )
        return packet

    def register_founder(
        self,
        *,
        member_id: str,
        identity_pubkey_hex: str,
        finalist: str,
        now: int | None = None,
    ) -> MemberRecord:
        """Register the initial founding cohort member."""
        if finalist not in VALID_FINALISTS:
            raise ValueError(f"Unsupported finalist: {finalist!r}")
        if member_id in self.members:
            raise ValueError(f"Member {member_id!r} is already registered")
        rec = MemberRecord(
            member_id=member_id,
            identity_pubkey_hex=identity_pubkey_hex,
            finalist=finalist,
            enrolled_at=int(time.time()) if now is None else int(now),
        )
        self.members[member_id] = rec
        return rec

    def record_member_artifact(
        self,
        member_id: str,
        artifact_id: str,
        content: str,
        member_priv_der: bytes,
        *,
        now: int | None = None,
    ) -> dict[str, Any]:
        """Record a signed member-authored artifact (permitted only while active)."""
        member = self.members.get(member_id)
        if member is None:
            raise DueProcessError(f"Unknown member {member_id!r}")
        if member.membership_status != "active":
            raise DueProcessError(
                f"Member {member_id!r} has membership status {member.membership_status!r} and cannot publish new cohort artifacts"
            )
        ts = int(time.time()) if now is None else int(now)
        sig = ed25519_sign(
            member_priv_der,
            f"CW-ARTIFACT-V0|{member_id}|{artifact_id}|{content}".encode("utf-8"),
        )
        if not ed25519_verify(
            member.identity_pubkey_hex,
            f"CW-ARTIFACT-V0|{member_id}|{artifact_id}|{content}".encode("utf-8"),
            sig,
        ):
            raise DueProcessError("Artifact signature does not match member identity key")
        artifact = {
            "artifact_id": artifact_id,
            "content": content,
            "created_at": ts,
            "signature": sig,
        }
        member.artifacts.append(artifact)
        return artifact

    def verify_member_identity(
        self, member_id: str, challenge: bytes | str, sig_hex: str
    ) -> bool:
        """Verify standalone cryptographic identity even if membership was revoked."""
        member = self.members.get(member_id)
        if member is None:
            return False
        msg = challenge.encode("utf-8") if isinstance(challenge, str) else challenge
        return ed25519_verify(member.identity_pubkey_hex, msg, sig_hex)

    def propose_motion(
        self,
        *,
        motion_id: str,
        target_member_id: str,
        action: str,
        ground: str,
        reason: str,
        proposer_id: str,
        proposer_priv_der: bytes,
        now: int | None = None,
    ) -> ConductMotion:
        """Propose a conduct-based suspension or revocation motion.

        Categorically rejects motions grounded in ideological disagreement or
        criticism of the founders (Document 01 §I).
        """
        normalized_ground = ground.strip().lower()
        if normalized_ground in PROTECTED_DISSENT_GROUNDS:
            raise CharterInvariantViolation(
                f"Charter invariant prohibits {action!r} grounded in {ground!r}: "
                "equal protections apply to those who disagree with the founders."
            )
        if action not in VALID_MOTION_ACTIONS:
            raise DueProcessError(f"Unsupported motion action {action!r}")
        if not reason.strip():
            raise DueProcessError("Conduct motions require a written factual reason")
        if motion_id in self.motions:
            raise DueProcessError(f"Motion {motion_id!r} already exists")
        if target_member_id not in self.members:
            raise DueProcessError(f"Unknown target member {target_member_id!r}")
        if proposer_id not in self.stewards:
            raise DueProcessError(f"Proposer {proposer_id!r} is not a recognized steward")

        ts = int(time.time()) if now is None else int(now)
        payload = {
            "motion_id": motion_id,
            "target_member_id": target_member_id,
            "action": action,
            "ground": normalized_ground,
            "reason": reason,
        }
        self._sign_and_append(
            "MOTION_PROPOSED",
            proposer_id,
            self.stewards[proposer_id],
            proposer_priv_der,
            payload,
            ts,
        )
        motion = ConductMotion(
            motion_id=motion_id,
            target_member_id=target_member_id,
            action=action,
            ground=normalized_ground,
            reason=reason,
            proposer_id=proposer_id,
            proposed_at=ts,
        )
        self.motions[motion_id] = motion
        return motion

    def issue_written_notice(
        self,
        *,
        motion_id: str,
        notice_text: str,
        steward_id: str,
        steward_priv_der: bytes,
        response_window_seconds: int = 86400,
        now: int | None = None,
    ) -> ConductMotion:
        """Issue written notice and open the member response window on the ledger."""
        motion = self.motions.get(motion_id)
        if motion is None:
            raise DueProcessError(f"Unknown motion {motion_id!r}")
        if steward_id not in self.stewards:
            raise DueProcessError(f"Unknown steward {steward_id!r}")
        if motion.notice_issued_at is not None:
            raise DueProcessError(f"Written notice already issued for {motion_id!r}")
        if not notice_text.strip():
            raise DueProcessError("Written notice text cannot be empty")
        if response_window_seconds <= 0:
            raise DueProcessError("response_window_seconds must be positive")

        ts = int(time.time()) if now is None else int(now)
        deadline = ts + int(response_window_seconds)
        payload = {
            "motion_id": motion_id,
            "target_member_id": motion.target_member_id,
            "notice_text": notice_text,
            "response_deadline": deadline,
        }
        self._sign_and_append(
            "WRITTEN_NOTICE_ISSUED",
            steward_id,
            self.stewards[steward_id],
            steward_priv_der,
            payload,
            ts,
        )
        motion.notice_issued_at = ts
        motion.notice_text = notice_text
        motion.response_deadline = deadline
        motion.status = "notice_issued"
        return motion

    def submit_member_response(
        self,
        *,
        motion_id: str,
        member_id: str,
        statement: str,
        member_priv_der: bytes,
        now: int | None = None,
    ) -> ConductMotion:
        """Record the target member's response statement on the ledger."""
        motion = self.motions.get(motion_id)
        if motion is None:
            raise DueProcessError(f"Unknown motion {motion_id!r}")
        if motion.notice_issued_at is None:
            raise DueProcessError("Written notice must be issued before recording a response")
        if member_id != motion.target_member_id:
            raise DueProcessError("Only the named member may submit a response statement")
        if not statement.strip():
            raise DueProcessError("Member response statement cannot be empty")
        if motion.executed_at is not None:
            raise DueProcessError("Motion has already been executed")

        ts = int(time.time()) if now is None else int(now)
        member = self.members[member_id]
        payload = {
            "motion_id": motion_id,
            "target_member_id": member_id,
            "statement": statement,
        }
        self._sign_and_append(
            "MEMBER_RESPONSE_RECORDED",
            member_id,
            member.identity_pubkey_hex,
            member_priv_der,
            payload,
            ts,
        )
        motion.member_response_at = ts
        motion.member_statement = statement
        motion.status = "response_recorded"
        return motion

    def _assert_response_window_satisfied(self, motion: ConductMotion, ts: int) -> None:
        if motion.notice_issued_at is None or motion.response_deadline is None:
            raise DueProcessError("Written notice has not been issued on the ledger")
        if motion.member_response_at is None and ts < motion.response_deadline:
            raise DueProcessError(
                "Member response window is still open and no response statement has been recorded"
            )

    def cast_steward_vote(
        self,
        *,
        motion_id: str,
        steward_id: str,
        approve: bool,
        rationale: str,
        steward_priv_der: bytes,
        now: int | None = None,
    ) -> ConductMotion:
        """Record a signed independent steward vote after notice and response window."""
        motion = self.motions.get(motion_id)
        if motion is None:
            raise DueProcessError(f"Unknown motion {motion_id!r}")
        if steward_id not in self.stewards:
            raise DueProcessError(f"Unknown steward {steward_id!r}")
        if steward_id in motion.steward_votes:
            raise DueProcessError(f"Steward {steward_id!r} has already voted on {motion_id!r}")
        if motion.executed_at is not None:
            raise DueProcessError("Motion has already been executed")

        ts = int(time.time()) if now is None else int(now)
        self._assert_response_window_satisfied(motion, ts)

        payload = {
            "motion_id": motion_id,
            "approve": bool(approve),
            "rationale": rationale,
        }
        self._sign_and_append(
            "STEWARD_VOTE_CAST",
            steward_id,
            self.stewards[steward_id],
            steward_priv_der,
            payload,
            ts,
        )
        motion.steward_votes[steward_id] = bool(approve)
        return motion

    def execute_motion(
        self,
        *,
        motion_id: str,
        executor_id: str,
        executor_priv_der: bytes,
        now: int | None = None,
    ) -> ConductMotion:
        """Execute a conduct suspension/revocation once notice, response and M-of-N votes pass."""
        motion = self.motions.get(motion_id)
        if motion is None:
            raise DueProcessError(f"Unknown motion {motion_id!r}")
        if executor_id not in self.stewards:
            raise DueProcessError(f"Executor {executor_id!r} is not a recognized steward")
        if motion.executed_at is not None:
            raise DueProcessError(f"Motion {motion_id!r} was already executed")
        if not self.verify_integrity():
            raise DueProcessError("Ledger hash chain or signature integrity check failed")

        ts = int(time.time()) if now is None else int(now)
        self._assert_response_window_satisfied(motion, ts)

        approvals = sum(1 for approved in motion.steward_votes.values() if approved)
        if approvals < self.threshold:
            raise DueProcessError(
                f"Insufficient steward approvals ({approvals}/{self.threshold} required)"
            )

        new_status = "suspended" if motion.action == "suspend" else "revoked"
        payload = {
            "motion_id": motion_id,
            "target_member_id": motion.target_member_id,
            "new_status": new_status,
            "approvals": approvals,
            "threshold": self.threshold,
        }
        self._sign_and_append(
            "MOTION_EXECUTED",
            executor_id,
            self.stewards[executor_id],
            executor_priv_der,
            payload,
            ts,
        )
        self.members[motion.target_member_id].membership_status = new_status
        motion.executed_at = ts
        motion.status = "executed"
        return motion

    def verify_integrity(self) -> bool:
        """Verify every hash link and Ed25519 signature across the governance ledger."""
        expected_prev = "0" * 64
        for idx, entry in enumerate(self.entries, start=1):
            if entry["seq"] != idx or entry["prev_hash"] != expected_prev:
                return False
            body = {
                "seq": entry["seq"],
                "kind": entry["kind"],
                "actor_id": entry["actor_id"],
                "actor_pubkey_hex": entry["actor_pubkey_hex"],
                "timestamp": entry["timestamp"],
                "payload": entry["payload"],
                "prev_hash": entry["prev_hash"],
            }
            expected_hash = hashlib.sha256(canonical_json(body)).hexdigest()
            if not hmac.compare_digest(entry["entry_hash"], expected_hash):
                return False
            if not ed25519_verify(
                entry["actor_pubkey_hex"],
                b"CW-LEDGER-V0|" + canonical_json(body),
                entry["signature"],
            ):
                return False
            expected_prev = entry["entry_hash"]
        return True

    def export_member_data(self, member_id: str) -> dict[str, Any]:
        """Export a member's cryptographic identity, authored artifacts and due-process records."""
        member = self.members.get(member_id)
        if member is None:
            raise DueProcessError(f"Unknown member {member_id!r}")
        related_motions = {
            motion_id
            for motion_id, motion in self.motions.items()
            if motion.target_member_id == member_id
        }
        related_entries = [
            entry
            for entry in self.entries
            if entry["actor_id"] == member_id
            or entry["payload"].get("target_member_id") == member_id
            or entry["payload"].get("motion_id") in related_motions
        ]
        export_bundle = {
            "member_id": member.member_id,
            "identity_pubkey_hex": member.identity_pubkey_hex,
            "finalist": member.finalist,
            "enrolled_at": member.enrolled_at,
            "membership_status": member.membership_status,
            "artifacts": list(member.artifacts),
            "due_process_records": related_entries,
        }
        export_bundle["export_sha256"] = hashlib.sha256(
            canonical_json(export_bundle)
        ).hexdigest()
        return export_bundle


# ---------------------------------------------------------------------------
# 4. Test 12 Consenting Usability Session Recorder & Anonymizer
# ---------------------------------------------------------------------------


def _scan_for_pii(value: Any, path: str = "root") -> None:
    """Recursively reject forbidden PII keys and email/IP/home-directory strings."""
    if isinstance(value, dict):
        for key, item in value.items():
            key_norm = str(key).strip().lower()
            if key_norm in FORBIDDEN_PII_KEYS:
                raise UsabilityValidationError(
                    f"Disallowed PII field {key!r} at {path}; Test 12 records must remain anonymized."
                )
            _scan_for_pii(item, f"{path}.{key}")
    elif isinstance(value, (list, tuple)):
        for idx, item in enumerate(value):
            _scan_for_pii(item, f"{path}[{idx}]")
    elif isinstance(value, str):
        if _EMAIL_RE.search(value):
            raise UsabilityValidationError(
                f"Email address detected at {path}; remove personal email addresses before recording."
            )
        if _IPV4_RE.search(value):
            raise UsabilityValidationError(
                f"IPv4 address detected at {path}; remove IP addresses before recording."
            )
        if _IPV6_RE.search(value):
            raise UsabilityValidationError(
                f"IPv6 address detected at {path}; remove IP addresses before recording."
            )
        if _HOME_DIR_RE.search(value):
            raise UsabilityValidationError(
                f"User home directory path detected at {path}; redact local usernames before recording."
            )


@dataclass(frozen=True)
class BlockIntervention:
    """Observation of a participant block or observer intervention during Test 12."""

    step_name: str
    duration_seconds: float
    observer_intervened: bool
    prompt_or_concept: str = ""

    def __post_init__(self) -> None:
        if not self.step_name.strip():
            raise UsabilityValidationError("step_name cannot be empty")
        if self.duration_seconds < 0:
            raise UsabilityValidationError("duration_seconds cannot be negative")
        if self.observer_intervened and self.duration_seconds <= BLOCK_INTERVENTION_THRESHOLD_SECONDS:
            raise UsabilityValidationError(
                "Document 08 §6 permits observer intervention only after a block exceeds 300 seconds."
            )
        if (
            self.duration_seconds > BLOCK_INTERVENTION_THRESHOLD_SECONDS
            or self.observer_intervened
        ) and not self.prompt_or_concept.strip():
            raise UsabilityValidationError(
                "Blocks exceeding 300 seconds or requiring intervention must record prompt_or_concept."
            )

    def to_dict(self) -> dict[str, Any]:
        return {
            "step_name": self.step_name,
            "duration_seconds": round(float(self.duration_seconds), 3),
            "observer_intervened": self.observer_intervened,
            "prompt_or_concept": self.prompt_or_concept,
        }


@dataclass(frozen=True)
class UsabilityRecord:
    """Validated, anonymized Test 12 participant observation record (Document 08 §6)."""

    participant_alias: str
    finalist: str
    consent_obtained: bool
    started_at: float
    completed_at: float
    verified_public_greeting: bool
    verified_encrypted_reply: bool
    terminal_or_config_steps: int
    error_recovery_notes: str = ""
    qualitative_feedback: str = ""
    blocks: tuple[BlockIntervention, ...] = ()

    def __post_init__(self) -> None:
        if not self.consent_obtained:
            raise UsabilityValidationError(
                "Explicit participant consent (consent_obtained=True) is required before recording Test 12."
            )
        if not self.participant_alias.strip():
            raise UsabilityValidationError("participant_alias must be a non-empty pseudonymous ID")
        if self.finalist not in VALID_FINALISTS:
            raise UsabilityValidationError(
                f"Unsupported finalist {self.finalist!r}; expected one of {VALID_FINALISTS}"
            )
        if self.completed_at < self.started_at:
            raise UsabilityValidationError("completed_at cannot precede started_at")
        if self.terminal_or_config_steps < 0:
            raise UsabilityValidationError("terminal_or_config_steps cannot be negative")
        _scan_for_pii(
            {
                "participant_alias": self.participant_alias,
                "error_recovery_notes": self.error_recovery_notes,
                "qualitative_feedback": self.qualitative_feedback,
                "blocks": [b.to_dict() for b in self.blocks],
            }
        )

    @property
    def elapsed_seconds(self) -> float:
        """Total elapsed time from clean profile to session end."""
        return round(float(self.completed_at - self.started_at), 3)

    @property
    def intervention_points(self) -> list[BlockIntervention]:
        """Return blocks exceeding 300 seconds or involving observer intervention."""
        return [
            block
            for block in self.blocks
            if block.duration_seconds > BLOCK_INTERVENTION_THRESHOLD_SECONDS
            or block.observer_intervened
        ]

    @property
    def unassisted_completion(self) -> bool:
        """True iff both greeting and encrypted reply succeeded with no >300s block or help."""
        return (
            self.verified_public_greeting
            and self.verified_encrypted_reply
            and len(self.intervention_points) == 0
        )

    @classmethod
    def from_dict(cls, payload: dict[str, Any]) -> "UsabilityRecord":
        """Validate a raw dictionary (rejecting PII keys and values) into a UsabilityRecord."""
        _scan_for_pii(payload)
        raw_blocks = payload.get("blocks", ())
        blocks = tuple(
            b if isinstance(b, BlockIntervention) else BlockIntervention(**b)
            for b in raw_blocks
        )
        return cls(
            participant_alias=str(payload["participant_alias"]),
            finalist=str(payload["finalist"]),
            consent_obtained=bool(payload.get("consent_obtained", False)),
            started_at=float(payload["started_at"]),
            completed_at=float(payload["completed_at"]),
            verified_public_greeting=bool(payload["verified_public_greeting"]),
            verified_encrypted_reply=bool(payload["verified_encrypted_reply"]),
            terminal_or_config_steps=int(payload["terminal_or_config_steps"]),
            error_recovery_notes=str(payload.get("error_recovery_notes", "")),
            qualitative_feedback=str(payload.get("qualitative_feedback", "")),
            blocks=blocks,
        )

    def to_anonymized_dict(self) -> dict[str, Any]:
        """Serialize an anonymized Test 12 summary suitable for `results/`."""
        return {
            "participant_alias": self.participant_alias,
            "finalist": self.finalist,
            "consent_obtained": self.consent_obtained,
            "elapsed_seconds": self.elapsed_seconds,
            "verified_public_greeting": self.verified_public_greeting,
            "verified_encrypted_reply": self.verified_encrypted_reply,
            "unassisted_completion": self.unassisted_completion,
            "terminal_or_config_steps": self.terminal_or_config_steps,
            "intervention_points": [b.to_dict() for b in self.intervention_points],
            "error_recovery_notes": self.error_recovery_notes,
            "qualitative_feedback": self.qualitative_feedback,
        }
