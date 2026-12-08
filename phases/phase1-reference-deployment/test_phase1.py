#!/usr/bin/env python3
"""Automated unit and integration tests for Phase 1 reference deployment tooling."""

from __future__ import annotations

import copy
import json
import os
import stat
import subprocess
import sys
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path

PHASE1_DIR = Path(__file__).resolve().parent
if str(PHASE1_DIR) not in sys.path:
    sys.path.insert(0, str(PHASE1_DIR))

import reference_deployment as rd  # noqa: E402


class TestCryptographicPrimitives(unittest.TestCase):
    """Verify RFC 8032 Ed25519 and RFC 8439 ChaCha20-Poly1305 test vectors."""

    def test_rfc8032_ed25519_vector_1(self) -> None:
        rd.verify_rfc8032_test_vector()

    def test_rfc8439_chacha20_poly1305_vector(self) -> None:
        # RFC 8439 Section 2.8.2 test vector
        key = bytes.fromhex(
            "808182838485868788898a8b8c8d8e8f"
            "909192939495969798999a9b9c9d9e9f"
        )
        nonce = bytes.fromhex("070000004041424344454647")
        aad = bytes.fromhex("50515253c0c1c2c3c4c5c6c7")
        plaintext = (
            b"Ladies and Gentlemen of the class of '99: "
            b"If I could offer you only one tip for the future, sunscreen would be it."
        )
        expected_ct = bytes.fromhex(
            "d31a8d34648e60db7b86afbc53ef7ec2"
            "a4aded51296e08fea9e2b5a736ee62d6"
            "3dbea45e8ca9671282fafb69da92728b"
            "1a71de0a9e060b2905d6a5b67ecd3b36"
            "92ddbd7f2d778b8c9803aee328091b58"
            "fab324e4fad675945585808b4831d7bc"
            "3ff4def08e4b7a9de576d26586cec64b"
            "6116"
        )
        expected_tag = bytes.fromhex("1ae10b594f09e26a7e902ecbd0600691")

        sealed = rd.chacha20_poly1305_seal(key, nonce, plaintext, aad)
        self.assertEqual(sealed, expected_ct + expected_tag)
        opened = rd.chacha20_poly1305_open(key, nonce, sealed, aad)
        self.assertEqual(opened, plaintext)


class TestTopologyAndProfiles(unittest.TestCase):
    """Verify multi-operator generation across all three approved finalists."""

    def test_numeric_endpoint_validation(self) -> None:
        self.assertEqual(rd.parse_numeric_endpoint("198.51.100.10:31371"), ("198.51.100.10", 31371))
        self.assertEqual(rd.parse_numeric_endpoint("[2001:db8::1]:49737"), ("2001:db8::1", 49737))
        for bad in (
            "bootstrap.urbit.org:34321",
            "roller.urbit.org:443",
            "localhost:7501",
            "http://127.0.0.1:8545",
            "127.0.0.1:0",
            "127.0.0.1:70000",
        ):
            with self.assertRaises(ValueError, msg=f"Should reject {bad}"):
                rd.parse_numeric_endpoint(bad)

    def test_all_three_finalist_profiles_and_preflight(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            for candidate in ("freenet", "pear", "urbit"):
                out_dir = root / candidate
                topology = rd.generate_topology_bundle(candidate, out_dir, base_ip="198.51.100.10")

                self.assertEqual(topology["candidate"], candidate)
                self.assertTrue(topology["isolation_invariants"]["distinct_asns"])
                self.assertTrue(topology["isolation_invariants"]["distinct_jurisdictions"])
                self.assertTrue(topology["isolation_invariants"]["dns_free_numeric_only"])
                self.assertFalse(topology["isolation_invariants"]["shared_admin_keys"])
                self.assertFalse(topology["isolation_invariants"]["shared_transport_keys"])

                # All 5 roles exist with isolated state and clean client empty state
                for role in rd.ALL_ROLES:
                    role_dir = out_dir / role
                    self.assertTrue((role_dir / "public" / "run-manifest.json").is_file())
                    self.assertTrue((role_dir / "public" / "systemd" / f"{role}-{candidate}.service").is_file())
                    self.assertTrue((role_dir / "public" / "env-check.sh").is_file())
                    sec_mode = stat.S_IMODE((role_dir / "secrets").stat().st_mode)
                    self.assertEqual(sec_mode, 0o700)
                    audit = rd.audit_operator_dir(role_dir)
                    self.assertEqual(audit["status"], "PASS")

                for client in rd.CLIENT_ROLES:
                    self.assertEqual(list((out_dir / client / "state").iterdir()), [])

                # Candidate-specific flags and profile metadata
                op_b_manifest = json.loads(
                    (out_dir / "operator-b" / "public" / "run-manifest.json").read_text(encoding="utf-8")
                )
                argv_str = " ".join(op_b_manifest["exec_argv"])
                if candidate == "freenet":
                    self.assertEqual(op_b_manifest["profile"], "Profile A1 Freenet v0.2.172")
                    self.assertIn("--is-gateway", op_b_manifest["exec_argv"])
                    self.assertIn("--skip-load-from-network", op_b_manifest["exec_argv"])
                    self.assertIn("--disable-auto-update", op_b_manifest["exec_argv"])
                    self.assertIn("127.0.0.1", op_b_manifest["exec_argv"])
                elif candidate == "pear":
                    self.assertEqual(op_b_manifest["profile"], "Profile B1 Pear v3.8.0 / Hypercore 11.41.2")
                    self.assertIn("hyperdht", op_b_manifest["exec_argv"])
                    self.assertIn("--bootstrap", op_b_manifest["exec_argv"])
                    self.assertIn("--dht-bootstrap", op_b_manifest["seed_argv"])
                elif candidate == "urbit":
                    self.assertEqual(op_b_manifest["profile"], "Profile C Urbit Vere v4.6")
                    self.assertIn("-e", op_b_manifest["exec_argv"])
                    self.assertIn("-B", op_b_manifest["exec_argv"])
                    self.assertIn("-H", op_b_manifest["exec_argv"])
                    self.assertNotIn("bootstrap.urbit.org", argv_str)
                    self.assertNotIn("roller.urbit.org", argv_str)
                    self.assertEqual(
                        op_b_manifest["pill_sha256"],
                        "f8b08c53dd6d0aa9c4f7654f0a7bcd11e94089222888a3c99c0a10eedcbb377b",
                    )

                # Preflight founder decommissioning passes cleanly
                preflight = rd.preflight_decommission(out_dir)
                self.assertTrue(preflight["decommission_ready"])
                self.assertEqual(preflight["surviving_operators"], ["operator-b", "operator-c"])
                self.assertEqual(preflight["retired_operators"], ["founder-a"])

    def test_reject_shared_keys_and_duplicate_asns(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            out_dir = Path(tmp) / "pear"
            topo = rd.generate_topology_bundle("pear", out_dir)
            ops = copy.deepcopy(topo["operators"])

            # Shared steward key rejected
            bad_keys = copy.deepcopy(ops)
            bad_keys[1]["steward_pubkey"] = bad_keys[0]["steward_pubkey"]
            with self.assertRaises(ValueError):
                rd.validate_operator_records(bad_keys)

            # Duplicate ASN rejected
            bad_asn = copy.deepcopy(ops)
            bad_asn[2]["asn"] = bad_asn[1]["asn"]
            with self.assertRaises(ValueError):
                rd.validate_operator_records(bad_asn)

            # Duplicate jurisdiction rejected
            bad_jur = copy.deepcopy(ops)
            bad_jur[2]["jurisdiction"] = bad_jur[0]["jurisdiction"]
            with self.assertRaises(ValueError):
                rd.validate_operator_records(bad_jur)


class TestContactBundleHandoff(unittest.TestCase):
    """Verify Ed25519 signing, tamper/expiry/key rejection and founder retirement."""

    def test_sign_verify_tamper_expiry_and_founder_retirement(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            out_dir = Path(tmp) / "freenet"
            topo = rd.generate_topology_bundle("freenet", out_dir, base_ip="192.0.2.10")
            charter_key = topo["charter_verifying_key"]
            charter_priv = out_dir / "charter-secrets" / "charter_ed25519_priv.pem"

            bundle_v1 = json.loads((out_dir / "contact-bundle-v1.json").read_text(encoding="utf-8"))
            verified = rd.verify_contact_bundle(bundle_v1, {charter_key})
            self.assertEqual([op["role"] for op in verified["operators"]], ["founder-a", "operator-b", "operator-c"])

            # 1. Tampered endpoint must fail signature verification
            tampered_ep = copy.deepcopy(bundle_v1)
            tampered_ep["payload"]["operators"][1]["endpoint"] = "192.0.2.99:31372"
            with self.assertRaises(ValueError):
                rd.verify_contact_bundle(tampered_ep, {charter_key})

            # 2. Untrusted signer key must be rejected
            other_priv = Path(tmp) / "rogue_priv.pem"
            other_pub = rd.generate_keypair("Ed25519", other_priv)
            rogue_signed = rd.sign_contact_bundle(bundle_v1["payload"], other_priv)
            with self.assertRaises(ValueError):
                rd.verify_contact_bundle(rogue_signed, {charter_key})
            self.assertNotEqual(other_pub, charter_key)

            # 3. Expired bundle must be rejected
            expires_dt = rd.parse_utc(bundle_v1["payload"]["expires_at"])
            with self.assertRaises(ValueError):
                rd.verify_contact_bundle(bundle_v1, {charter_key}, now=expires_dt + timedelta(seconds=1))

            # 4. Retire Founder A cleanly for post-founder-client-e
            retired_bundle = rd.retire_founder_from_bundle(
                bundle_v1,
                {charter_key},
                charter_priv,
                retired_role="founder-a",
                now=datetime.now(timezone.utc),
            )
            verified_v2 = rd.verify_contact_bundle(
                retired_bundle, {charter_key}, require_founder_retired=True
            )
            self.assertEqual(verified_v2["sequence"], 2)
            self.assertEqual([op["role"] for op in verified_v2["operators"]], ["operator-b", "operator-c"])
            self.assertEqual(verified_v2["retired_operators"], ["founder-a"])

            # 5. Preflight detects contamination if post-founder-client-e references founder-a
            client_e_bundle_path = out_dir / "post-founder-client-e" / "public" / "contact-bundle.json"
            client_e_bundle_path.write_text(json.dumps(bundle_v1), encoding="utf-8")
            with self.assertRaises(ValueError):
                rd.preflight_decommission(out_dir)


class TestEncryptedColdBackupAndAudit(unittest.TestCase):
    """Verify cold backup AEAD encryption, tamper rejection, restore and secret hygiene audit."""

    def test_backup_zero_leakage_byte_identical_restore_and_tamper_rejection(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            out_dir = root / "urbit"
            rd.generate_topology_bundle("urbit", out_dir, base_ip="203.0.113.10")

            op_b_priv = out_dir / "operator-b" / "secrets" / "steward_ed25519_priv.pem"
            op_b_pub = (out_dir / "operator-b" / "public" / "steward_ed25519_pub.hex").read_text(encoding="utf-8").strip()

            state_dir = out_dir / "operator-b" / "state"
            nested = state_dir / "pier" / ".urb" / "chk"
            nested.mkdir(parents=True, exist_ok=True)
            os.chmod(nested, 0o750)
            (nested / "north.bin").write_bytes(b"\x00\x01\x02SECRET-PIER-STATE-TOKEN-9911\xff\xfe")
            os.chmod(nested / "north.bin", 0o600)
            (state_dir / "pier" / "run.sh").write_text("#!/bin/sh\necho 'COMMONWEALTH_URBIT_MARKER_XYZ'\n", encoding="utf-8")
            os.chmod(state_dir / "pier" / "run.sh", 0o755)

            snapshot = root / "offhost" / "operator-b-cold.dcbak"
            passphrase = "correct-horse-battery-staple-phase1"
            bak_meta = rd.backup_store(
                state_dir=state_dir,
                output_file=snapshot,
                passphrase=passphrase,
                operator_priv_pem=op_b_priv,
                operator_id="operator-b",
                candidate="urbit",
            )
            self.assertEqual(bak_meta["operator_pubkey"], op_b_pub)

            # Verify zero plaintext leakage in snapshot
            leak_check = rd.verify_zero_plaintext_leakage(
                snapshot,
                state_dir,
                extra_forbidden_tokens=[
                    "SECRET-PIER-STATE-TOKEN-9911",
                    "COMMONWEALTH_URBIT_MARKER_XYZ",
                    "north.bin",
                    "operator-b",
                ],
            )
            self.assertFalse(leak_check["plaintext_leakage"])

            # Wrong passphrase rejected
            with self.assertRaises(ValueError):
                rd.restore_store(
                    snapshot_file=snapshot,
                    target_dir=root / "restore-wrong-pw",
                    passphrase="wrong-passphrase-value",
                    trusted_operator_pubkeys={op_b_pub},
                )

            # Untrusted manifest key rejected
            rogue_priv = root / "rogue.pem"
            rogue_pub = rd.generate_keypair("Ed25519", rogue_priv)
            with self.assertRaises(ValueError):
                rd.restore_store(
                    snapshot_file=snapshot,
                    target_dir=root / "restore-untrusted",
                    passphrase=passphrase,
                    trusted_operator_pubkeys={rogue_pub},
                )

            # 1-byte tamper in header, ciphertext, and Poly1305 tag all rejected
            raw_snap = bytearray(snapshot.read_bytes())
            for label, offset in (
                ("header-salt", rd.BACKUP_HEADER_SIZE - 20),
                ("ciphertext-mid", rd.BACKUP_HEADER_SIZE + 20),
                ("poly1305-tag", len(raw_snap) - 1),
            ):
                mutated = bytearray(raw_snap)
                mutated[offset] ^= 0x01
                bad_snap = root / f"tampered-{label}.dcbak"
                bad_snap.write_bytes(bytes(mutated))
                with self.assertRaises(ValueError, msg=f"1-byte tamper at {label} must fail"):
                    rd.restore_store(
                        snapshot_file=bad_snap,
                        target_dir=root / f"restore-{label}",
                        passphrase=passphrase,
                        trusted_operator_pubkeys={op_b_pub},
                    )

            # Cold restore onto clean empty host directory produces byte-identical state
            clean_target = root / "replacement-host-b" / "state"
            restore_res = rd.restore_store(
                snapshot_file=snapshot,
                target_dir=clean_target,
                passphrase=passphrase,
                trusted_operator_pubkeys={op_b_pub},
            )
            self.assertTrue(restore_res["verified_byte_identical"])
            orig_tar, orig_records = rd.build_deterministic_tar(state_dir)
            restored_tar, restored_records = rd.build_deterministic_tar(clean_target)
            self.assertEqual(orig_tar, restored_tar)
            self.assertEqual(orig_records, restored_records)
            self.assertEqual(
                (clean_target / "pier" / ".urb" / "chk" / "north.bin").read_bytes(),
                (state_dir / "pier" / ".urb" / "chk" / "north.bin").read_bytes(),
            )

            # Non-empty target directory must be rejected
            with self.assertRaises(ValueError):
                rd.restore_store(
                    snapshot_file=snapshot,
                    target_dir=clean_target,
                    passphrase=passphrase,
                    trusted_operator_pubkeys={op_b_pub},
                )

    def test_secret_hygiene_audit_rejects_leaks_and_bad_permissions(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            out_dir = Path(tmp) / "freenet"
            rd.generate_topology_bundle("freenet", out_dir)
            op_dir = out_dir / "operator-b"

            # Clean bundle passes
            self.assertEqual(rd.audit_operator_dir(op_dir)["status"], "PASS")

            # Bad permissions on secrets/ rejected
            os.chmod(op_dir / "secrets", 0o755)
            with self.assertRaises(ValueError):
                rd.audit_operator_dir(op_dir)
            os.chmod(op_dir / "secrets", 0o700)

            # Raw private key hex leaked into public/ rejected
            raw_transport_hex = (op_dir / "secrets" / "transport-key").read_text(encoding="utf-8").strip()
            leak_file = op_dir / "public" / "debug.log"
            leak_file.write_text(f"leaked_key={raw_transport_hex}\n", encoding="utf-8")
            with self.assertRaises(ValueError):
                rd.audit_operator_dir(op_dir)
            leak_file.unlink()

            # Secret-named file in public/ rejected
            bad_name = op_dir / "public" / "leaked.key"
            bad_name.write_text("dummy", encoding="utf-8")
            with self.assertRaises(ValueError):
                rd.audit_operator_dir(op_dir)
            bad_name.unlink()

    def test_cli_end_to_end(self) -> None:
        cli = str(PHASE1_DIR / "reference_deployment.py")
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            dep = root / "pear-deploy"
            proc = subprocess.run(
                [
                    sys.executable,
                    "-B",
                    cli,
                    "generate-topology",
                    "--candidate",
                    "pear",
                    "--output-dir",
                    str(dep),
                    "--base-ip",
                    "198.51.100.20",
                ],
                capture_output=True,
                text=True,
                check=True,
            )
            topo = json.loads(proc.stdout)
            charter_key = topo["charter_verifying_key"]

            subprocess.run(
                [
                    sys.executable,
                    "-B",
                    cli,
                    "verify-contact-bundle",
                    "--bundle",
                    str(dep / "contact-bundle-post-founder-v2.json"),
                    "--trusted-key",
                    charter_key,
                    "--require-founder-retired",
                ],
                capture_output=True,
                text=True,
                check=True,
            )

            subprocess.run(
                [
                    sys.executable,
                    "-B",
                    cli,
                    "preflight-decommission",
                    "--deployment-dir",
                    str(dep),
                ],
                capture_output=True,
                text=True,
                check=True,
            )

            op_b_priv = dep / "operator-b" / "secrets" / "steward_ed25519_priv.pem"
            op_b_pub = (dep / "operator-b" / "public" / "steward_ed25519_pub.hex").read_text(encoding="utf-8").strip()
            snap = root / "op-b.dcbak"
            pw_file = root / "pw.txt"
            pw_file.write_text("cli-phase1-passphrase\n", encoding="utf-8")

            subprocess.run(
                [
                    sys.executable,
                    "-B",
                    cli,
                    "backup-store",
                    "--state-dir",
                    str(dep / "operator-b" / "state"),
                    "--output",
                    str(snap),
                    "--passphrase-file",
                    str(pw_file),
                    "--privkey",
                    str(op_b_priv),
                    "--operator-id",
                    "operator-b",
                    "--candidate",
                    "pear",
                ],
                capture_output=True,
                text=True,
                check=True,
            )

            restored = root / "restored-b"
            subprocess.run(
                [
                    sys.executable,
                    "-B",
                    cli,
                    "restore-store",
                    "--snapshot",
                    str(snap),
                    "--target-dir",
                    str(restored),
                    "--passphrase-file",
                    str(pw_file),
                    "--trusted-key",
                    op_b_pub,
                ],
                capture_output=True,
                text=True,
                check=True,
            )

            subprocess.run(
                [
                    sys.executable,
                    "-B",
                    cli,
                    "audit-operator-dir",
                    "--operator-dir",
                    str(dep / "operator-b"),
                ],
                capture_output=True,
                text=True,
                check=True,
            )

            # Non-zero exit code when verifying tampered bundle via CLI
            bad_bundle = root / "bad-bundle.json"
            bundle_data = json.loads((dep / "contact-bundle-v1.json").read_text(encoding="utf-8"))
            bundle_data["payload"]["operators"][0]["endpoint"] = "198.51.100.250:49737"
            bad_bundle.write_text(json.dumps(bundle_data), encoding="utf-8")
            bad_proc = subprocess.run(
                [
                    sys.executable,
                    "-B",
                    cli,
                    "verify-contact-bundle",
                    "--bundle",
                    str(bad_bundle),
                    "--trusted-key",
                    charter_key,
                ],
                capture_output=True,
                text=True,
            )
            self.assertNotEqual(bad_proc.returncode, 0)


if __name__ == "__main__":
    unittest.main()
