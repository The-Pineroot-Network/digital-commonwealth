#!/usr/bin/env python3
"""Unit and end-to-end lifecycle tests for Phase 2 — Membership Infrastructure."""

from __future__ import annotations

import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parent))

import membership as m


class Phase2MembershipTests(unittest.TestCase):
    """Comprehensive validation of Phase 2 cryptographic membership primitives."""

    @classmethod
    def setUpClass(cls) -> None:
        cls.steward_a = m.generate_keypair("steward-a")
        cls.steward_b = m.generate_keypair("steward-b")
        cls.steward_c = m.generate_keypair("steward-c")
        cls.steward_d = m.generate_keypair("steward-d")

    def _new_ledger(self) -> m.CharterLedger:
        return m.CharterLedger.genesis_ceremony(
            "dc-charter-test",
            {
                "steward-a": self.steward_a,
                "steward-b": self.steward_b,
                "steward-c": self.steward_c,
            },
            threshold=2,
        )

    def _enroll_member(
        self,
        ledger: m.CharterLedger,
        member_id: str = "alice",
        scopes: tuple[str, ...] = ("scope:mail:send", "scope:publish:feed"),
        now: int = 1_700_000_000,
    ) -> tuple[m.KeyPair, m.CharterMemberEntry]:
        root = m.generate_keypair(f"{member_id}-root")
        token = ledger.issue_invitation(
            {"steward-a": self.steward_a, "steward-b": self.steward_b},
            invite_id=f"inv-{member_id}-{now}",
            issued_at=now,
            ttl_seconds=3600,
            initial_scopes=scopes,
        )
        redemption = ledger.build_redemption(token, member_id, root, redeemed_at=now + 10)
        entry = ledger.redeem_invitation(token, redemption, now=now + 10)
        return root, entry

    def test_01_unilateral_founder_rejected_and_two_of_three_enforced(self) -> None:
        ledger = self._new_ledger()
        # Unilateral founder A invitation fails 2-of-3 threshold.
        with self.assertRaises(m.InvitationError):
            ledger.issue_invitation({"steward-a": self.steward_a}, invite_id="inv-solo")

        # Unilateral governance operation fails 2-of-3 threshold.
        solo_op = ledger.sign_governance_op(
            "rotate_steward",
            {
                "retire_steward_id": "steward-b",
                "add_steward_id": "steward-d",
                "add_pubkey": self.steward_d.pubkey_hex,
            },
            {"steward-a": self.steward_a},
        )
        with self.assertRaises(m.GovernanceError):
            ledger.apply_governance_op(solo_op)

        # Duplicate signature from the same steward cannot satisfy M=2.
        dup_op = m.GovernanceOp(
            seq=solo_op.seq,
            action=solo_op.action,
            params=solo_op.params,
            issued_at=solo_op.issued_at,
            signatures=(solo_op.signatures[0], solo_op.signatures[0]),
        )
        with self.assertRaises(m.GovernanceError):
            ledger.apply_governance_op(dup_op)

        # Any 2-of-3 stewards succeed.
        token = ledger.issue_invitation(
            {"steward-b": self.steward_b, "steward-c": self.steward_c},
            invite_id="inv-bc-ok",
            issued_at=1_700_000_000,
        )
        self.assertEqual(len(token.signatures), 2)

    def test_02_founder_steward_retirement_and_replacement(self) -> None:
        ledger = self._new_ledger()
        op = ledger.sign_governance_op(
            "rotate_steward",
            {
                "retire_steward_id": "steward-a",
                "add_steward_id": "steward-d",
                "add_pubkey": self.steward_d.pubkey_hex,
            },
            {"steward-b": self.steward_b, "steward-c": self.steward_c},
            issued_at=1_700_000_100,
        )
        ledger.apply_governance_op(op)

        self.assertEqual(ledger.steward_epoch, 2)
        self.assertNotIn("steward-a", ledger.stewards)
        self.assertIn("steward-d", ledger.stewards)

        # Retired Founder Steward A can no longer co-sign new invitations.
        with self.assertRaises(m.InvitationError):
            ledger.issue_invitation(
                {"steward-a": self.steward_a, "steward-b": self.steward_b},
                invite_id="inv-retired-a",
            )

        # Steward D + Steward B cleanly authorize new enrollment.
        token = ledger.issue_invitation(
            {"steward-b": self.steward_b, "steward-d": self.steward_d},
            invite_id="inv-bd-ok",
            issued_at=1_700_000_200,
        )
        bob_root = m.generate_keypair("bob-root")
        red = ledger.build_redemption(token, "bob", bob_root, redeemed_at=1_700_000_210)
        entry = ledger.redeem_invitation(token, red, now=1_700_000_210)
        self.assertTrue(entry.active)

    def test_03_invitation_replay_expiry_and_zero_pii(self) -> None:
        ledger = self._new_ledger()
        now = 1_700_000_000
        token = ledger.issue_invitation(
            {"steward-a": self.steward_a, "steward-c": self.steward_c},
            invite_id="inv-single-use",
            issued_at=now,
            ttl_seconds=600,
        )

        alice_root = m.generate_keypair("alice-root")
        # Reject personal/corporate metadata fields.
        with self.assertRaises(m.InvitationError):
            ledger.build_redemption(
                token,
                "alice",
                alice_root,
                redeemed_at=now + 5,
                metadata={"legal_name": "Alice Example"},
            )
        with self.assertRaises(m.InvitationError):
            ledger.build_redemption(
                token,
                "alice",
                alice_root,
                redeemed_at=now + 5,
                metadata={"phone_number": "+15550100"},
            )

        # Expired invitation rejected.
        late_red = ledger.build_redemption(token, "alice", alice_root, redeemed_at=now + 700)
        with self.assertRaises(m.InvitationError):
            ledger.redeem_invitation(token, late_red, now=now + 700)

        # Valid single-use redemption succeeds.
        good_red = ledger.build_redemption(token, "alice", alice_root, redeemed_at=now + 30)
        ledger.redeem_invitation(token, good_red, now=now + 30)

        # Replay / double-redemption with another identity is rejected.
        mallory_root = m.generate_keypair("mallory-root")
        replay_red = ledger.build_redemption(token, "mallory", mallory_root, redeemed_at=now + 40)
        with self.assertRaises(m.InvitationError):
            ledger.redeem_invitation(token, replay_red, now=now + 40)

    def test_04_multi_device_delegation_revocation_and_key_rotation(self) -> None:
        ledger = self._new_ledger()
        now = 1_700_000_000
        alice_root, entry = self._enroll_member(ledger, "alice", now=now)
        alice_client = entry.identity.public_record()

        laptop = m.generate_keypair("device-laptop")
        phone = m.generate_keypair("device-phone")
        phone_v2 = m.generate_keypair("device-phone-v2")

        cert_laptop = alice_client.delegate_device(
            alice_root, "device-laptop", laptop.pubkey_hex, issued_at=now + 20
        )
        cert_phone = alice_client.delegate_device(
            alice_root, "device-phone", phone.pubkey_hex, issued_at=now + 21
        )
        ledger.sync_member_device_delegation(cert_laptop)
        ledger.sync_member_device_delegation(cert_phone)

        # Both devices work while active.
        laptop_post = alice_client.sign_record(
            laptop, "publish", "from-laptop", device_id="device-laptop", issued_at=now + 30
        )
        phone_post_before = alice_client.sign_record(
            phone, "publish", "from-phone-before-loss", device_id="device-phone", issued_at=now + 31
        )
        self.assertTrue(
            ledger.verify_member_action(laptop_post, required_scope="scope:publish:feed", now=now + 35)
        )
        self.assertTrue(
            ledger.verify_member_action(phone_post_before, required_scope="scope:publish:feed", now=now + 35)
        )

        # Rotate compromised phone key in-place (revokes old key, delegates phone_v2).
        rev_phone, cert_phone_v2 = alice_client.rotate_device_key(
            alice_root,
            "device-phone",
            phone_v2.pubkey_hex,
            reason="phone_lost",
            rotated_at=now + 40,
        )
        ledger.sync_member_device_revocation(rev_phone)
        ledger.sync_member_device_delegation(cert_phone_v2)

        # Old phone key is rejected for active operations, including newly signed forgeries.
        self.assertFalse(ledger.verify_member_action(phone_post_before, now=now + 50))
        phone_post_after = alice_client.sign_record(
            phone, "publish", "forged-after-revocation", device_id="device-phone", issued_at=now + 45
        )
        self.assertFalse(ledger.verify_member_action(phone_post_after, now=now + 50))
        self.assertFalse(entry.identity.verify_record(phone_post_after, historical=True))

        # Historical attribution for pre-revocation phone post remains verifiable!
        self.assertTrue(entry.identity.verify_record(phone_post_before, historical=True))

        # Laptop and replacement phone_v2 both continue working under the same membership.
        phone_v2_post = alice_client.sign_record(
            phone_v2, "publish", "from-replacement-phone", device_id="device-phone", issued_at=now + 46
        )
        self.assertTrue(
            ledger.verify_member_action(laptop_post, required_scope="scope:publish:feed", now=now + 50)
        )
        self.assertTrue(
            ledger.verify_member_action(phone_v2_post, required_scope="scope:publish:feed", now=now + 50)
        )

        # Rotate root key to alice_root_v2 while preserving membership and scopes.
        alice_root_v2 = m.generate_keypair("alice-root-v2")
        rot_cert = alice_client.rotate_root_key(alice_root, alice_root_v2, rotated_at=now + 60)
        ledger.sync_member_root_rotation(rot_cert)
        self.assertEqual(entry.identity.current_root_pubkey, alice_root_v2.pubkey_hex)
        self.assertTrue(ledger.check_authorization("alice", "scope:publish:feed").allowed)

        # Old root key can no longer authorize active actions, while new root key can.
        stale_root_post = m.SignedMemberRecord(
            member_id="alice",
            signer_pubkey=alice_root.pubkey_hex,
            device_id=None,
            identity_seq=entry.identity.identity_seq,
            issued_at=now + 65,
            action="publish",
            payload="stale-root",
            signature=alice_root.sign_domain(
                "DC-PHASE2-MEMBER-RECORD-V1",
                {
                    "member_id": "alice",
                    "signer_pubkey": alice_root.pubkey_hex,
                    "device_id": None,
                    "identity_seq": entry.identity.identity_seq,
                    "issued_at": now + 65,
                    "action": "publish",
                    "payload": "stale-root",
                },
            ),
        )
        self.assertFalse(ledger.verify_member_action(stale_root_post, now=now + 70))

        fresh_root_post = alice_client.sign_record(
            alice_root_v2, "publish", "new-root-post", issued_at=now + 66
        )
        self.assertTrue(
            ledger.verify_member_action(fresh_root_post, required_scope="scope:publish:feed", now=now + 70)
        )

    def test_05_gf256_shamir_recovery_and_tamper_detection(self) -> None:
        alice_root = m.generate_keypair("alice-shamir-root")
        assert alice_root.seed_hex is not None
        secret = bytes.fromhex(alice_root.seed_hex)

        # 2-of-3 split and recovery across all 2-share pairs
        shares = m.split_recovery_secret(secret, threshold=2, total=3)
        self.assertEqual(len(shares), 3)

        for i, j in ((0, 1), (0, 2), (1, 2)):
            recovered = m.recover_secret([shares[i], shares[j]])
            self.assertEqual(recovered, secret)
            recovered_kp = m.keypair_from_seed(recovered, label="alice-recovered")
            self.assertEqual(recovered_kp.pubkey_hex, alice_root.pubkey_hex)
            sig = recovered_kp.sign(b"post-recovery-challenge")
            self.assertTrue(m.ed25519_verify(alice_root.pubkey_hex, b"post-recovery-challenge", sig))

        # 1-share insufficiency
        with self.assertRaises(m.RecoveryError):
            m.recover_secret([shares[0]])

        # Corrupted share payload detected by SHA-256 share_tag
        bad_bytes = bytearray(bytes.fromhex(shares[1].share_hex))
        bad_bytes[0] ^= 0xFF
        corrupted = m.RecoveryShare(
            version=shares[1].version,
            split_id=shares[1].split_id,
            x=shares[1].x,
            threshold=shares[1].threshold,
            total=shares[1].total,
            secret_len=shares[1].secret_len,
            share_hex=bytes(bad_bytes).hex(),
            share_tag=shares[1].share_tag,
            secret_tag=shares[1].secret_tag,
        )
        with self.assertRaises(m.RecoveryError):
            m.recover_secret([shares[0], corrupted])

        # Forged share_hex with recomputed share_tag still caught by secret_tag commitment
        forged_unsigned = m.RecoveryShare(
            version=shares[1].version,
            split_id=shares[1].split_id,
            x=shares[1].x,
            threshold=shares[1].threshold,
            total=shares[1].total,
            secret_len=shares[1].secret_len,
            share_hex=bytes(bad_bytes).hex(),
            share_tag="",
            secret_tag=shares[1].secret_tag,
        )
        forged = m.RecoveryShare(
            version=forged_unsigned.version,
            split_id=forged_unsigned.split_id,
            x=forged_unsigned.x,
            threshold=forged_unsigned.threshold,
            total=forged_unsigned.total,
            secret_len=forged_unsigned.secret_len,
            share_hex=forged_unsigned.share_hex,
            share_tag=forged_unsigned.compute_share_tag(),
            secret_tag=forged_unsigned.secret_tag,
        )
        with self.assertRaises(m.RecoveryError):
            m.recover_secret([shares[0], forged])

        # 3-of-5 recovery check
        shares_3_5 = m.split_recovery_secret(secret, threshold=3, total=5)
        with self.assertRaises(m.RecoveryError):
            m.recover_secret(shares_3_5[:2])
        self.assertEqual(m.recover_secret([shares_3_5[1], shares_3_5[3], shares_3_5[4]]), secret)

    def test_06_scoped_authorization_isolation_and_post_revocation_identity_survival(self) -> None:
        ledger = self._new_ledger()
        now = 1_700_000_000
        alice_root, entry = self._enroll_member(
            ledger,
            "alice",
            scopes=("scope:mail:send", "scope:publish:feed"),
            now=now,
        )

        # Grant an additional scope independently.
        grant_op = ledger.sign_governance_op(
            "grant_scope",
            {"member_id": "alice", "scope": "scope:storage:write"},
            {"steward-a": self.steward_a, "steward-c": self.steward_c},
            issued_at=now + 20,
        )
        ledger.apply_governance_op(grant_op)
        self.assertTrue(ledger.check_authorization("alice", "scope:storage:write").allowed)

        # Revoke only scope:mail:send; other scopes remain isolated and intact.
        revoke_scope_op = ledger.sign_governance_op(
            "revoke_scope",
            {"member_id": "alice", "scope": "scope:mail:send"},
            {"steward-b": self.steward_b, "steward-c": self.steward_c},
            issued_at=now + 30,
        )
        ledger.apply_governance_op(revoke_scope_op)
        self.assertFalse(ledger.check_authorization("alice", "scope:mail:send").allowed)
        self.assertTrue(ledger.check_authorization("alice", "scope:publish:feed").allowed)
        self.assertTrue(ledger.check_authorization("alice", "scope:storage:write").allowed)

        # Record a signed historical artifact before charter revocation.
        pre_rev_post = entry.identity.sign_record(
            alice_root, "publish", "authored-while-member", issued_at=now + 40
        )
        self.assertTrue(
            ledger.verify_member_action(pre_rev_post, required_scope="scope:publish:feed", now=now + 45)
        )

        # Revoke Alice's charter membership via M-of-N co-signature.
        revoke_member_op = ledger.sign_governance_op(
            "revoke_member",
            {"member_id": "alice", "reason": "voluntary_departure"},
            {"steward-a": self.steward_a, "steward-b": self.steward_b},
            issued_at=now + 50,
        )
        ledger.apply_governance_op(revoke_member_op)

        # All charter-gated capabilities are denied immediately.
        auth_pub = ledger.check_authorization("alice", "scope:publish:feed")
        self.assertFalse(auth_pub.allowed)
        self.assertFalse(auth_pub.active_member)
        self.assertEqual(auth_pub.reason, "membership_revoked")
        self.assertFalse(ledger.verify_member_action(pre_rev_post, now=now + 60))

        # Former member's cryptographic identity, historical signatures and portable export survive 100%.
        challenge = "prove-identity-after-exit-2026"
        challenge_sig = alice_root.sign_domain(
            "DC-PHASE2-IDENTITY-CHALLENGE-V1",
            {"member_id": "alice", "challenge": challenge},
        )
        self.assertTrue(
            ledger.verify_independent_identity_survival("alice", challenge, challenge_sig)
        )
        self.assertTrue(entry.identity.verify_record(pre_rev_post, historical=True))
        bundle = ledger.export_personal_identity_bundle("alice")
        self.assertEqual(bundle["charter_status"], "revoked")
        self.assertEqual(bundle["current_root_pubkey"], alice_root.pubkey_hex)

    def test_07_three_finalist_adapters_and_urbit_jam_cue(self) -> None:
        # Pure Urbit jam/cue round-trip on nested noun and cord.
        sample_noun = (
            m.bytes_to_cord(b"commonwealth"),
            (m.bytes_to_cord(b"phase2-delta"), (42, m.bytes_to_cord(b"hello-urbit"))),
        )
        jammed = m.jam_noun(sample_noun)
        cued = m.cue_noun(jammed)
        self.assertEqual(cued, sample_noun)

        # Build a realistic multi-op ledger and round-trip across all 3 finalists.
        ledger = self._new_ledger()
        alice_root, entry = self._enroll_member(ledger, "alice", now=1_700_000_000)
        alice_client = entry.identity.public_record()
        laptop = m.generate_keypair("laptop")
        ledger.sync_member_device_delegation(
            alice_client.delegate_device(alice_root, "device-laptop", laptop.pubkey_hex, issued_at=1_700_000_020)
        )
        op = ledger.sign_governance_op(
            "rotate_steward",
            {
                "retire_steward_id": "steward-a",
                "add_steward_id": "steward-d",
                "add_pubkey": self.steward_d.pubkey_hex,
            },
            {"steward-b": self.steward_b, "steward-c": self.steward_c},
            issued_at=1_700_000_050,
        )
        ledger.apply_governance_op(op)

        expected_snapshot = ledger.canonical_snapshot()
        expected_digest = m.sha256_hex(m.canonical_json_bytes(expected_snapshot))

        for finalist in ("freenet", "pear", "urbit"):
            artifact = m.export_finalist_Adapter(ledger, finalist)
            self.assertEqual(artifact["state_digest"], expected_digest)
            recovered = m.import_finalist_adapter(artifact)
            self.assertEqual(recovered, expected_snapshot)

        # Verify Pear Hypercore tamper detection on block hash chain.
        pear_art = m.export_finalist_adapter(ledger, "pear")
        pear_obj = json.loads(pear_art["wire_payload"])
        pear_obj["blocks"][0]["op"]["action"] = "tampered"
        pear_art["wire_payload"] = json.dumps(pear_obj)
        with self.assertRaises(m.AdapterError):
            m.import_finalist_adapter(pear_art)

        # Verify Urbit %commonwealth poke cord presence and byte overhead metrics.
        urbit_art = m.export_finalist_adapter(ledger, "urbit")
        self.assertIn(":commonwealth &commonwealth-delta", urbit_art["hoon_poke"])
        metrics = m.measure_finalist_overhead(ledger)
        self.assertEqual(set(metrics.keys()), {"freenet", "pear", "urbit"})
        for info in metrics.values():
            self.assertTrue(info["round_trip_verified"])
            self.assertGreater(info["wire_bytes"], 0)

    def test_08_cli_subcommands(self) -> None:
        script = Path(__file__).resolve().parent / "membership.py"
        demo_proc = subprocess.run(
            [sys.executable, "-B", str(script), "demo"],
            capture_output=True,
            text=True,
            check=True,
        )
        demo_data = json.loads(demo_proc.stdout)
        self.assertTrue(demo_data["alice_root_rotated"])
        self.assertTrue(demo_data["alice_historical_phone_post_valid"])
        self.assertFalse(demo_data["alice_revoked_phone_active_valid"])

        secret_hex = "0123456789abcdef" * 4
        split_proc = subprocess.run(
            [
                sys.executable,
                "-B",
                str(script),
                "shamir-split",
                "--secret-hex",
                secret_hex,
                "--threshold",
                "2",
                "--total",
                "3",
            ],
            capture_output=True,
            text=True,
            check=True,
        )
        shares = json.loads(split_proc.stdout)
        with tempfile.TemporaryDirectory() as tmp:
            shares_file = Path(tmp, "shares.json")
            shares_file.write_text(json.dumps([shares[0], shares[2]]), encoding="utf-8")
            rec_proc = subprocess.run(
                [sys.executable, "-B", str(script), "shamir-recover", str(shares_file)],
                capture_output=True,
                text=True,
                check=True,
            )
            self.assertEqual(json.loads(rec_proc.stdout)["recovered_hex"], secret_hex)


if __name__ == "__main__":
    unittest.main()
