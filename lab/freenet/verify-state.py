#!/usr/bin/env python3
import hashlib
import io
from pathlib import Path
import subprocess
import sys
import tarfile
import tempfile


def read_exact(stream, count):
    value = stream.read(count)
    if len(value) != count:
        raise ValueError("truncated website state")
    return value


def read_cbor_uint(stream):
    width = read_exact(stream, 1)[0]
    if width < 24:
        return width
    if width > 26:
        raise ValueError("expected CBOR unsigned integer of at most 32 bits")
    return int.from_bytes(read_exact(stream, 1 << (width - 24)), "big")


def verify_state(state_path, public_key_path, observed_asset_path):
    raw = state_path.read_bytes()
    state = io.BytesIO(raw)
    metadata_size = int.from_bytes(read_exact(state, 8), "big")
    metadata = io.BytesIO(read_exact(state, metadata_size))
    archive_size = int.from_bytes(read_exact(state, 8), "big")
    archive = read_exact(state, archive_size)
    if state.read():
        raise ValueError("extra bytes after website archive")

    # Match the metadata layout emitted by the pinned fdev release.
    if read_exact(metadata, 9) != b"\xa2\x67version":
        raise ValueError("expected a two-field CBOR map starting with version")
    version = read_cbor_uint(metadata)
    if read_exact(metadata, 12) != b"\x69signature\x98\x40":
        raise ValueError("expected a CBOR signature array of 64 bytes")
    signature = bytes(read_cbor_uint(metadata) for _ in range(64))
    if not version or metadata.read():
        raise ValueError("invalid website metadata")

    public_key = bytes.fromhex(public_key_path.read_text())
    if len(public_key) != 32:
        raise ValueError("expected a 32-byte Ed25519 public key")
    with tempfile.TemporaryDirectory() as temp:
        message_file = Path(temp, "message")
        signature_file = Path(temp, "signature")
        key_file = Path(temp, "public.der")
        message_file.write_bytes(version.to_bytes(4, "big") + archive)
        signature_file.write_bytes(signature)
        # DER SubjectPublicKeyInfo prefix for the Ed25519 object identifier.
        key_file.write_bytes(bytes.fromhex("302a300506032b6570032100") + public_key)
        verification = subprocess.run(
            ["openssl", "pkeyutl", "-verify", "-pubin", "-keyform", "DER", "-rawin",
             "-inkey", key_file, "-in", message_file, "-sigfile", signature_file],
            capture_output=True,
            text=True,
        )
        if verification.returncode == 1 and verification.stdout.strip() == "Signature Verification Failure":
            raise SystemExit("Signature Verification Failure")
        if verification.returncode:
            raise SystemExit(verification.stderr.strip() or "OpenSSL could not verify the signature")

    with tarfile.open(fileobj=io.BytesIO(archive), mode="r:xz") as package:
        signed_asset = package.extractfile("hello.txt")
        if signed_asset is None or signed_asset.read() != observed_asset_path.read_bytes():
            raise ValueError("served asset differs from the signed archive")
    print(f"{state_path.name} version {version} and served asset verified with Ed25519; "
          f"SHA-256 {hashlib.sha256(raw).hexdigest()}")


if __name__ == "__main__":
    verify_state(*(Path(path) for path in sys.argv[1:]))
