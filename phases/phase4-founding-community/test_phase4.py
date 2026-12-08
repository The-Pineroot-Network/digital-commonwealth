#!/usr/bin/env python3
"""Unit tests for Phase 4 — Founding Community."""

from __future__ import annotations

import hashlib
import json
from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parent))

from founding_cohort import (
    CharterInvariantViolation,
    DueProcessError,
    DueProcessLedger,
    INVITE_PREFIX,
    OnboardingError,
    OnboardingPacket,
    PERSONA_DOMAINS,
    UsabilityRecord,
    UsabilityValidationError,
    _b64url_decode,
    _b64url_encode,
    canonical_json,
    derive_persona,
    ed25519_sign,
    generate_ed25519_keypair,
    generate_master_seed,
    verify_persona_ownership,
)


def _sample_operators(finalist: str) -> list[dict[str, str]]:
    return [
        {
            "operator_id": "operator-b",
            "endpoint": "198.51.100.12:31372",
            "transport_pubkey": "b" * 64,
            "profile": finalist,
        },
        {
            "operator_id": "operator-c",
            "endpoint": "198.51.100.13:31373",
            "transport_pubkey": "c" * 64,
            "profile": finalist,
        },
    ]


class Phase4FoundingCommunityTests(unittest.TestCase):
    """End-to-end verification of Phase 4 cohort, persona, governance and Test 12 primitives."""

    def setUp(self) -> None:
        self.base_time = 1_760_000_000
        self.charter_priv, self.charter_pub = generate_ed25519_keypair()
        self.steward_keys = {
            "steward-1": generate_ed25519_keypair(),
            "steward-2": generate_ed25519_keypair(),
            "steward-3": generate_ed25519_keypair(),
        }
        self.steward_pubs = {sid: pub for sid, (_, pub) in self.steward_keys.items()}
        self.ledger = DueProcessLedger(self.steward_pubs, threshold=2)

        self.founder_priv, self.founder_pub = generate_ed25519_keypair()
        self.ledger.register_founder(
            member_id="founder",
            identity_pubkey_hex=self.founder_pub,
            finalist="freenet",
            now=self.base_time,
        )

    def _enroll_four_invited_members(self) -> dict[str, tuple[bytes, str]]:
        """Enroll alice, bob, carol and dave to form a 5-member founding cohort."""
        specs = [
            ("alice", "freenet", "steward-1"),
            ("bob", "pear", "steward-2"),
            ("carol", "urbit", "steward-3"),
            ("dave", "freenet", "steward-1"),
        ]
        members: dict[str, tuple[bytes, str]] = {"founder": (self.founder_priv, self.founder_pub)}
        trusted = set(self.steward_pubs.values())

        for idx, (member_id, finalist, steward_id) in enumerate(specs, start=1):
            issuer_priv, issuer_pub = self.steward_keys[steward_id]
            packet = OnboardingPacket.create(
                finalist=finalist,
                charter_pubkey=self.charter_pub,
                operators=_sample_operators(finalist),
                issuer_priv_der=issuer_priv,
                issuer_pubkey=issuer_pub,
                ttl_seconds=3600,
                recipient_hint=f"cohort-slot-{idx}",
                now=self.base_time,
            )
            code = packet.encode()
            self.assertTrue(code.startswith(INVITE_PREFIX))

            member_priv, member_pub = generate_ed25519_keypair()
            redeemed = self.ledger.enroll_member_with_invite(
                member_id=member_id,
                identity_pubkey_hex=member_pub,
                invite_code=code,
                trusted_issuer_pubkeys=trusted,
                now=self.base_time + 60,
            )
            self.assertEqual(redeemed.finalist, finalist)
            members[member_id] = (member_priv, member_pub)

        self.assertEqual(len(self.ledger.members), 5)
        return members

    def test_five_member_cohort_onboarding_and_replay_rejection(self) -> None:
        members = self._enroll_four_invited_members()
        self.assertEqual(
            set(members.keys()),
            {"founder", "alice", "bob", "carol", "dave"},
        )
        self.assertEqual(self.ledger.members["alice"].finalist, "freenet")
        self.assertEqual(self.ledger.members["bob"].finalist, "pear")
        self.assertEqual(self.ledger.members["carol"].finalist, "urbit")

        issuer_priv, issuer_pub = self.steward_keys["steward-2"]
        single_use_code = OnboardingPacket.create(
            finalist="pear",
            charter_pubkey=self.charter_pub,
            operators=_sample_operators("pear"),
            issuer_priv_der=issuer_priv,
            issuer_pubkey=issuer_pub,
            ttl_seconds=1200,
            now=self.base_time,
        ).encode()

        eve_priv, eve_pub = generate_ed25519_keypair()
        self.ledger.enroll_member_with_invite(
            member_id="eve",
            identity_pubkey_hex=eve_pub,
            invite_code=single_use_code,
            trusted_issuer_pubkeys=set(self.steward_pubs.values()),
            now=self.base_time + 10,
        )
        self.assertTrue(self.ledger.verify_member_identity("eve", b"hello", ed25519_sign(eve_priv, b"hello")))

        with self.assertRaises(OnboardingError) as ctx:
            OnboardingPacket.decode_and_verify(
                single_use_code,
                trusted_issuer_pubkeys=set(self.steward_pubs.values()),
                used_tokens=self.ledger.used_invite_tokens,
                now=self.base_time + 20,
            )
        self.assertEqual(ctx.exception.code, "TOKEN_ALREADY_USED")
        self.assertIn("once", ctx.exception.recovery_hint.lower())

    def test_invitation_tamper_malformed_and_expiry_hints(self) -> None:
        issuer_priv, issuer_pub = self.steward_keys["steward-1"]
        packet = OnboardingPacket.create(
            finalist="freenet",
            charter_pubkey=self.charter_pub,
            operators=_sample_operators("freenet"),
            issuer_priv_der=issuer_priv,
            issuer_pubkey=issuer_pub,
            ttl_seconds=300,
            now=self.base_time,
        )
        code = packet.encode()
        trusted = set(self.steward_pubs.values())

        # 1. Missing prefix
        with self.assertRaises(OnboardingError) as ctx:
            OnboardingPacket.decode_and_verify("not-an-invite", trusted_issuer_pubkeys=trusted, now=self.base_time)
        self.assertEqual(ctx.exception.code, "MALFORMED_PREFIX")
        self.assertIn("cw-invite:v0:", ctx.exception.recovery_hint)

        # 2. Corrupted character triggers checksum mismatch
        body, chk = code[len(INVITE_PREFIX) :].rsplit(".", 1)
        flipped = ("A" if body[0] != "A" else "B") + body[1:]
        with self.assertRaises(OnboardingError) as ctx:
            OnboardingPacket.decode_and_verify(
                f"{INVITE_PREFIX}{flipped}.{chk}",
                trusted_issuer_pubkeys=trusted,
                now=self.base_time,
            )
        self.assertEqual(ctx.exception.code, "CHECKSUM_MISMATCH")
        self.assertIn("copy", ctx.exception.recovery_hint.lower())

        # 3. Tampered payload with recomputed checksum fails signature check
        raw = json.loads(_b64url_decode(body).decode("utf-8"))
        raw["token"] = "tampered-token"
        tampered_b64 = _b64url_encode(canonical_json(raw))
        tampered_chk = hashlib.sha256(
            b"CW-INVITE-CHK-V0|" + tampered_b64.encode("ascii")
        ).hexdigest()[:8]
        with self.assertRaises(OnboardingError) as ctx:
            OnboardingPacket.decode_and_verify(
                f"{INVITE_PREFIX}{tampered_b64}.{tampered_chk}",
                trusted_issuer_pubkeys=trusted,
                now=self.base_time,
            )
        self.assertEqual(ctx.exception.code, "INVALID_INVITE_SIGNATURE")
        self.assertIn("modified", ctx.exception.recovery_hint.lower())

        # 4. Expired invitation
        with self.assertRaises(OnboardingError) as ctx:
            OnboardingPacket.decode_and_verify(
                code,
                trusted_issuer_pubkeys=trusted,
                now=self.base_time + 301,
            )
        self.assertEqual(ctx.exception.code, "EXPIRED_INVITATION")
        self.assertIn("new", ctx.exception.recovery_hint.lower())

        # 5. Unsupported finalist rejected on creation
        with self.assertRaises(OnboardingError) as ctx:
            OnboardingPacket.create(
                finalist="unknown-net",
                charter_pubkey=self.charter_pub,
                operators=_sample_operators("freenet"),
                issuer_priv_der=issuer_priv,
                issuer_pubkey=issuer_pub,
            )
        self.assertEqual(ctx.exception.code, "UNSUPPORTED_FINALIST")

    def test_unlinkable_persona_derivation_and_zero_leakage_proof(self) -> None:
        seed_alice = generate_master_seed()
        seed_bob = generate_master_seed()

        personas = {domain: derive_persona(seed_alice, domain) for domain in PERSONA_DOMAINS}
        # Deterministic derivation
        self.assertEqual(
            personas["persona:builder"].ed25519_pubkey_hex,
            derive_persona(seed_alice, "persona:builder").ed25519_pubkey_hex,
        )

        # Unlinkability: all Ed25519 and X25519 public keys across domains are distinct
        ed_pubs = {p.ed25519_pubkey_hex for p in personas.values()}
        x_pubs = {p.x25519_pubkey_hex for p in personas.values()}
        self.assertEqual(len(ed_pubs), 3)
        self.assertEqual(len(x_pubs), 3)
        self.assertNotEqual(
            personas["persona:civic"].ed25519_pubkey_hex,
            derive_persona(seed_bob, "persona:civic").ed25519_pubkey_hex,
        )

        # Public descriptor leaks neither master seed nor persona domain
        civic_desc = json.dumps(personas["persona:civic"].public_descriptor())
        self.assertNotIn(seed_alice.hex(), civic_desc)
        self.assertNotIn("persona:civic", civic_desc)
        self.assertNotIn(personas["persona:builder"].ed25519_pubkey_hex, civic_desc)

        # Voluntary zero-leakage ownership proof for builder persona only
        challenge = b"verifier-nonce-2026-phase4"
        proof = personas["persona:builder"].prove_ownership(challenge)
        self.assertIsNone(proof.disclosed_domain)
        self.assertTrue(verify_persona_ownership(proof, challenge))
        self.assertFalse(verify_persona_ownership(proof, b"wrong-challenge"))

        serialized_proof = json.dumps(proof.to_dict())
        self.assertNotIn(seed_alice.hex(), serialized_proof)
        self.assertNotIn(personas["persona:civic"].ed25519_pubkey_hex, serialized_proof)
        self.assertNotIn(personas["persona:pseudonymous"].ed25519_pubkey_hex, serialized_proof)

    def test_dissent_protection_and_due_process_conduct_revocation(self) -> None:
        members = self._enroll_four_invited_members()
        bob_priv, _ = members["bob"]
        steward1_priv, _ = self.steward_keys["steward-1"]
        steward2_priv, _ = self.steward_keys["steward-2"]
        steward3_priv, _ = self.steward_keys["steward-3"]

        self.ledger.record_member_artifact(
            "bob",
            "greeting-1",
            "Respectful disagreement with the founder roadmap.",
            bob_priv,
            now=self.base_time + 100,
        )

        # Protected dissent grounds must be categorically rejected
        for protected_ground in ("founder_criticism", "ideological_disagreement"):
            with self.assertRaises(CharterInvariantViolation):
                self.ledger.propose_motion(
                    motion_id=f"motion-{protected_ground}",
                    target_member_id="bob",
                    action="revoke",
                    ground=protected_ground,
                    reason="Member criticized founder design choices.",
                    proposer_id="steward-1",
                    proposer_priv_der=steward1_priv,
                    now=self.base_time + 110,
                )
        self.assertEqual(self.ledger.members["bob"].membership_status, "active")

        # Valid conduct motion cannot bypass written notice, response window or M-of-N vote
        self.ledger.propose_motion(
            motion_id="motion-conduct-1",
            target_member_id="bob",
            action="revoke",
            ground="credential_compromise",
            reason="Verified unauthorized key sharing across external operators.",
            proposer_id="steward-1",
            proposer_priv_der=steward1_priv,
            now=self.base_time + 200,
        )

        with self.assertRaises(DueProcessError):
            self.ledger.cast_steward_vote(
                motion_id="motion-conduct-1",
                steward_id="steward-1",
                approve=True,
                rationale="Attempting vote before written notice.",
                steward_priv_der=steward1_priv,
                now=self.base_time + 210,
            )

        self.ledger.issue_written_notice(
            motion_id="motion-conduct-1",
            notice_text="Written notice: explain credential sharing within 24 hours.",
            steward_id="steward-1",
            steward_priv_der=steward1_priv,
            response_window_seconds=86400,
            now=self.base_time + 220,
        )

        # Cannot vote before member response or window expiry
        with self.assertRaises(DueProcessError):
            self.ledger.cast_steward_vote(
                motion_id="motion-conduct-1",
                steward_id="steward-1",
                approve=True,
                rationale="Attempting vote while response window is open.",
                steward_priv_der=steward1_priv,
                now=self.base_time + 300,
            )

        # Record member response on the ledger
        self.ledger.submit_member_response(
            motion_id="motion-conduct-1",
            member_id="bob",
            statement="My secondary device key was exposed; I request clean revocation and data export.",
            member_priv_der=bob_priv,
            now=self.base_time + 350,
        )

        # 1-of-3 vote is insufficient for threshold=2
        self.ledger.cast_steward_vote(
            motion_id="motion-conduct-1",
            steward_id="steward-1",
            approve=True,
            rationale="Confirmed compromise evidence and member statement.",
            steward_priv_der=steward1_priv,
            now=self.base_time + 400,
        )
        with self.assertRaises(DueProcessError):
            self.ledger.cast_steward_vote(
                motion_id="motion-conduct-1",
                steward_id="steward-1",
                approve=True,
                rationale="Duplicate vote.",
                steward_priv_der=steward1_priv,
                now=self.base_time + 410,
            )
        with self.assertRaises(DueProcessError):
            self.ledger.execute_motion(
                motion_id="motion-conduct-1",
                executor_id="steward-1",
                executor_priv_der=steward1_priv,
                now=self.base_time + 420,
            )

        # Second independent steward completes 2-of-3 vote
        self.ledger.cast_steward_vote(
            motion_id="motion-conduct-1",
            steward_id="steward-2",
            approve=True,
            rationale="Concur with revocation after reviewing notice and response.",
            steward_priv_der=steward2_priv,
            now=self.base_time + 430,
        )
        self.ledger.cast_steward_vote(
            motion_id="motion-conduct-1",
            steward_id="steward-3",
            approve=False,
            rationale="Prefer temporary suspension.",
            steward_priv_der=steward3_priv,
            now=self.base_time + 435,
        )
        self.ledger.execute_motion(
            motion_id="motion-conduct-1",
            executor_id="steward-2",
            executor_priv_der=steward2_priv,
            now=self.base_time + 440,
        )

        self.assertEqual(self.ledger.members["bob"].membership_status, "revoked")
        self.assertTrue(self.ledger.verify_integrity())

        # Revoked member cannot publish new cohort artifacts, but keeps cryptographic identity & full export
        with self.assertRaises(DueProcessError):
            self.ledger.record_member_artifact(
                "bob", "post-revoke", "Should fail", bob_priv, now=self.base_time + 450
            )
        challenge = b"post-revocation-identity-check"
        sig = ed25519_sign(bob_priv, challenge)
        self.assertTrue(self.ledger.verify_member_identity("bob", challenge, sig))

        exported = self.ledger.export_member_data("bob")
        self.assertEqual(exported["membership_status"], "revoked")
        self.assertEqual(exported["identity_pubkey_hex"], members["bob"][1])
        self.assertEqual(len(exported["artifacts"]), 1)
        self.assertGreaterEqual(len(exported["due_process_records"]), 5)

    def test_usability_record_consent_pii_and_300s_block_rules(self) -> None:
        # Clean unassisted completions across all three finalists
        freenet_rec = UsabilityRecord.from_dict(
            {
                "participant_alias": "participant-01",
                "finalist": "freenet",
                "consent_obtained": True,
                "started_at": 1000,
                "completed_at": 1245,
                "verified_public_greeting": True,
                "verified_encrypted_reply": True,
                "terminal_or_config_steps": 0,
                "error_recovery_notes": "Retried paste after trimming trailing space.",
                "qualitative_feedback": "Browser flow was clear once opened.",
            }
        )
        self.assertEqual(freenet_rec.elapsed_seconds, 245.0)
        self.assertTrue(freenet_rec.unassisted_completion)
        self.assertEqual(freenet_rec.to_anonymized_dict()["finalist"], "freenet")

        # >300s block with valid intervention recording
        pear_rec = UsabilityRecord.from_dict(
            {
                "participant_alias": "participant-02",
                "finalist": "pear",
                "consent_obtained": True,
                "started_at": 2000,
                "completed_at": 2520,
                "verified_public_greeting": True,
                "verified_encrypted_reply": True,
                "terminal_or_config_steps": 1,
                "blocks": [
                    {
                        "step_name": "bootstrap-reconnect",
                        "duration_seconds": 335,
                        "observer_intervened": True,
                        "prompt_or_concept": "Sidecar cached earlier bootstrap address",
                    }
                ],
            }
        )
        self.assertEqual(pear_rec.elapsed_seconds, 520.0)
        self.assertFalse(pear_rec.unassisted_completion)
        self.assertEqual(len(pear_rec.intervention_points), 1)

        # Reject missing consent
        with self.assertRaises(UsabilityValidationError):
            UsabilityRecord.from_dict(
                {
                    "participant_alias": "participant-03",
                    "finalist": "urbit",
                    "consent_obtained": False,
                    "started_at": 100,
                    "completed_at": 200,
                    "verified_public_greeting": True,
                    "verified_encrypted_reply": True,
                    "terminal_or_config_steps": 1,
                }
            )

        # Reject PII field names and inline PII values (email, IP, home directory)
        pii_payloads = [
            {"email": "member@example.org"},
            {"ip_address": "192.0.2.55"},
            {"qualitative_feedback": "Contacted alice@example.com for help"},
            {"error_recovery_notes": "Connected from 203.0.113.9"},
            {"error_recovery_notes": "Peer address 2001:db8::42 failed"},
            {"error_recovery_notes": "Saved file to /home/alice/backup.txt"},
        ]
        for extra in pii_payloads:
            payload = {
                "participant_alias": "participant-04",
                "finalist": "urbit",
                "consent_obtained": True,
                "started_at": 100,
                "completed_at": 200,
                "verified_public_greeting": True,
                "verified_encrypted_reply": True,
                "terminal_or_config_steps": 1,
                **extra,
            }
            with self.assertRaises(UsabilityValidationError):
                UsabilityRecord.from_dict(payload)

        # Reject premature intervention (<= 300s) and >300s block missing prompt_or_concept
        with self.assertRaises(UsabilityValidationError):
            UsabilityRecord.from_dict(
                {
                    "participant_alias": "participant-05",
                    "finalist": "freenet",
                    "consent_obtained": True,
                    "started_at": 100,
                    "completed_at": 300,
                    "verified_public_greeting": True,
                    "verified_encrypted_reply": True,
                    "terminal_or_config_steps": 0,
                    "blocks": [
                        {
                            "step_name": "paste-invite",
                            "duration_seconds": 180,
                            "observer_intervened": True,
                            "prompt_or_concept": "Too early",
                        }
                    ],
                }
            )

        with self.assertRaises(UsabilityValidationError):
            UsabilityRecord.from_dict(
                {
                    "participant_alias": "participant-06",
                    "finalist": "pear",
                    "consent_obtained": True,
                    "started_at": 100,
                    "completed_at": 500,
                    "verified_public_greeting": True,
                    "verified_encrypted_reply": True,
                    "terminal_or_config_steps": 1,
                    "blocks": [
                        {
                            "step_name": "seed-backup",
                            "duration_seconds": 320,
                            "observer_intervened": False,
                            "prompt_or_concept": "",
                        }
                    ],
                }
            )


if __name__ == "__main__":
    unittest.main()
