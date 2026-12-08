#!/usr/bin/env python3
"""Unit and multi-operator simulation tests for Phase 5 Independent Federation."""

from __future__ import annotations

import json
from pathlib import Path
import sys
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parent))

import federation as fed  # noqa: E402


class Phase5FederationTests(unittest.TestCase):
    """Verify autonomous federation, selective peering, quarantine and survival."""

    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory(prefix="dcw-test-phase5-")
        self.root = Path(self._tmp.name)

    def tearDown(self) -> None:
        self._tmp.cleanup()

    def _provision_base_topology(self):
        founder_a = fed.OperatorNode(
            self.root,
            "operator-a",
            "founder",
            "US-OR",
            "AS64512",
            "198.51.100.10:9001",
            fed.CORE_SERVICES,
            fed.CharterState(
                charter_id="cw-test-charter",
                charter_seq=1,
                auth_epoch=1,
                threshold=1,
                steward_pubkeys={},
            ),
        )
        charter = fed.CharterState.create_genesis("cw-test-charter", founder_a.identity)
        founder_a.charter_state = charter

        node_b = fed.OperatorNode(
            self.root,
            "operator-b",
            "member-operator",
            "DE-FRA",
            "AS64513",
            "198.51.100.20:9002",
            ("bootstrap", "state-replica", "app-mirror"),
            charter,
        )
        node_c = fed.OperatorNode(
            self.root,
            "operator-c",
            "member-operator",
            "JP-TYO",
            "AS64514",
            "198.51.100.30:9003",
            ("bootstrap", "state-replica", "encrypted-relay"),
            charter,
        )
        node_d = fed.OperatorNode(
            self.root,
            "operator-d",
            "member-operator",
            "CH-ZRH",
            "AS64515",
            "198.51.100.40:9004",
            ("state-replica", "app-mirror"),
            charter,
        )
        node_x = fed.OperatorNode(
            self.root,
            "operator-x",
            "member-operator",
            "NL-AMS",
            "AS64599",
            "198.51.100.99:9099",
            ("state-replica", "encrypted-relay"),
            charter,
        )

        nodes = (founder_a, node_b, node_c, node_d, node_x)
        certs = {
            n.operator_id: charter.issue_operator_cert(
                [founder_a.identity],
                n.operator_id,
                n.identity.ed25519_pub_hex,
                n.hosted_services,
                idx,
            )
            for idx, n in enumerate(nodes, start=1)
        }
        manifests = {n.operator_id: n.sign_manifest() for n in nodes}
        for receiver in nodes:
            for cert in certs.values():
                receiver.register_operator_cert(cert)
            for peer_id, manifest in manifests.items():
                if peer_id != receiver.operator_id:
                    receiver.ingest_manifest(manifest)

        return charter, founder_a, node_b, node_c, node_d, node_x, certs

    def test_partial_service_hosting_and_admin_isolation(self) -> None:
        _, founder_a, node_b, node_c, node_d, _ = self._provision_base_topology()[:6]

        # Isolated 0700 key directories and distinct Ed25519/X25519 identities.
        pubkeys = {n.identity.ed25519_pub_hex for n in (founder_a, node_b, node_c, node_d)}
        self.assertEqual(len(pubkeys), 4)
        self.assertEqual(node_b.node_dir.stat().st_mode & 0o777, 0o700)

        # Founder A cannot administer Operator B's peering policy.
        with self.assertRaises(fed.AdminIsolationError):
            node_b.admin_set_peering("operator-a", founder_a.admin_token(), "operator-c", ("state-replica",))
        with self.assertRaises(fed.AdminIsolationError):
            node_b.admin_set_peering("operator-b", "wrong-token", "operator-c", ("state-replica",))

        # Partial-service operators refuse services they do not host.
        alice = fed.MemberClient(self.root, "alice")
        bob = fed.MemberClient(self.root, "bob")
        env = fed.EncryptedEnvelope.seal(
            alice.identity, "bob", bob.identity.x25519_pub_hex, b"hello", 1, "env-partial"
        )
        with self.assertRaises(fed.ServiceNotHostedError):
            node_d.relay_envelope(None, env)

        bundle = fed.AppBundle.package(alice.identity, "cw-hello", "0.1.0", b"wasm-bytes")
        with self.assertRaises(fed.ServiceNotHostedError):
            node_c.store_app_bundle(bundle)

    def test_selective_non_universal_peering(self) -> None:
        charter, founder_a, node_b, node_c, node_d, node_x, _ = self._provision_base_topology()

        # B peers with C for bootstrap/state-replica, and caps D to app-mirror only.
        fed.establish_bilateral_peering(node_b, node_c, ("bootstrap", "state-replica"))
        fed.establish_bilateral_peering(
            node_b, node_d, ("app-mirror",), left_cap=("app-mirror",), right_cap=("app-mirror",)
        )
        # C peers with X, which must NOT grant X implicit peering with B.
        fed.establish_bilateral_peering(node_c, node_x, ("state-replica", "encrypted-relay"))

        alice = fed.MemberClient(self.root, "alice")
        bundle = fed.AppBundle.package(alice.identity, "cw-hello", "0.2.0", b"mirror-bytes")
        node_b.store_app_bundle(bundle)

        # D can fetch app-mirror from B.
        served = node_b.serve_app_bundle("operator-d", "cw-hello")
        self.assertEqual(served.sha256_digest, bundle.sha256_digest)

        # D cannot push state-replica snapshots to B (capped to app-mirror only).
        alice.publish_entry(node_d, "public-feed", "D local entry", "entry-d1")
        snap_d = node_d.build_snapshot()
        with self.assertRaises(fed.CapabilityElevationError):
            node_b.ingest_snapshot("operator-d", snap_d)

        # Untrusted E (no manifest/peering) and non-transitive X are denied by B.
        node_e = fed.OperatorNode(
            self.root,
            "operator-e",
            "member-operator",
            "IS-REK",
            "AS64516",
            "198.51.100.50:9005",
            ("state-replica", "app-mirror"),
            charter,
        )
        with self.assertRaises(fed.PeeringDeniedError):
            node_b.serve_app_bundle("operator-e", "cw-hello")

        snap_x = node_x.build_snapshot()
        with self.assertRaises(fed.PeeringDeniedError):
            node_b.ingest_snapshot("operator-x", snap_x)

    def test_compromised_operator_x_quarantine_and_blast_radius(self) -> None:
        charter, _, node_b, node_c, node_d, node_x, _ = self._provision_base_topology()
        fed.establish_bilateral_peering(node_b, node_c, ("bootstrap", "state-replica"))
        fed.establish_bilateral_peering(node_b, node_x, ("state-replica",))
        fed.establish_bilateral_peering(node_c, node_x, ("state-replica", "encrypted-relay"))
        fed.establish_bilateral_peering(node_d, node_x, ("state-replica",))

        alice = fed.MemberClient(self.root, "alice")
        bob = fed.MemberClient(self.root, "bob")

        # 1. X relays an AEAD message: X sees ciphertext only and cannot decrypt or tamper.
        env = alice.send_private_message(
            node_x, "bob", bob.identity.x25519_pub_hex, b"secret-correspondence", "env-x1"
        )
        with self.assertRaises(fed.SignatureError):
            env.open(node_x.identity)
        tampered_env = fed.EncryptedEnvelope(
            envelope_id=env.envelope_id,
            sender_id=env.sender_id,
            sender_ed25519_pub=env.sender_ed25519_pub,
            sender_x25519_pub=env.sender_x25519_pub,
            recipient_id=env.recipient_id,
            recipient_x25519_pub=env.recipient_x25519_pub,
            nonce_hex=env.nonce_hex,
            ciphertext_hex=("ff" + env.ciphertext_hex[2:]),
            auth_epoch=env.auth_epoch,
            sender_sig=env.sender_sig,
        )
        with self.assertRaises(fed.SignatureError):
            tampered_env.open(bob.identity)

        # 2. X sends valid snapshot seq 1, then seq 2; replay of stale seq 1 triggers quarantine.
        alice.publish_entry(node_x, "public-feed", "valid-1", "entry-x1")
        snap_x1 = node_x.build_snapshot()
        alice.publish_entry(node_x, "public-feed", "valid-2", "entry-x2")
        snap_x2 = node_x.build_snapshot()
        self.assertEqual(node_b.ingest_snapshot("operator-x", snap_x2), 2)
        with self.assertRaises(fed.StaleReplayError):
            node_b.ingest_snapshot("operator-x", snap_x1)
        self.assertIn("operator-x", node_b.peering_policy.revoked_peers)

        # Propagate quarantine alert to C and D; stale pre-revocation snapshot is rejected by C.
        alert = node_b.quarantine_alerts[-1]
        node_c.apply_quarantine_alert(alert)
        node_d.apply_quarantine_alert(alert)
        with self.assertRaises(fed.PeeringDeniedError):
            node_c.ingest_snapshot("operator-x", snap_x1)

        # 3. Forged state injection on a fresh peering channel is caught and quarantined.
        forged_entry = fed.StateEntry(
            entry_id="forged-1",
            author_id="alice",
            author_pubkey=alice.identity.ed25519_pub_hex,
            op_seq=999,
            auth_epoch=charter.auth_epoch,
            namespace="public-feed",
            payload="forged payload",
            payload_sha256=fed.sha256_hex(b"different payload"),
            signature="00" * 64,
        )
        forged_snap = fed.StateSnapshot.create(node_x.identity, 3, charter.auth_epoch, [forged_entry])
        # Test forged-state detection on a fresh node pair (using node_d before quarantine on a second peer).
        node_y = fed.OperatorNode(
            self.root,
            "operator-y",
            "member-operator",
            "NL-AMS",
            "AS64598",
            "198.51.100.98:9098",
            ("state-replica",),
            charter,
        )
        node_d.known_manifests["operator-y"] = node_y.sign_manifest()
        fed.establish_bilateral_peering(node_d, node_y, ("state-replica",))
        bad_snap_y = fed.StateSnapshot.create(node_y.identity, 1, charter.auth_epoch, [forged_entry])
        with self.assertRaises(fed.SignatureError):
            node_d.ingest_snapshot("operator-y", bad_snap_y)
        self.assertIn("operator-y", node_d.peering_policy.revoked_peers)

        # 4. Unauthorized capability elevation (manifest vs charter cert and privileged action) triggers quarantine.
        with self.assertRaises(fed.CapabilityElevationError):
            node_b.request_privileged_action("operator-y", "member-private-keys")
        self.assertIn("operator-y", node_b.peering_policy.revoked_peers)
        elevated_manifest = fed.OperatorManifest.sign_manifest(
            node_y.identity,
            "member-operator",
            "NL-AMS",
            "AS64598",
            "198.51.100.98:9098",
            ("bootstrap", "state-replica", "app-mirror"),
            manifest_seq=2,
            epoch=charter.auth_epoch,
        )
        node_c.operator_certs["operator-y"] = fed.OperatorCertificate(
            operator_id="operator-y",
            ed25519_pubkey=node_y.identity.ed25519_pub_hex,
            max_services=("state-replica",),
            cert_seq=11,
            auth_epoch=charter.auth_epoch,
            steward_sigs={},
        )
        with self.assertRaises(fed.CapabilityElevationError):
            node_c.ingest_manifest(elevated_manifest)
        self.assertIn("operator-y", node_c.peering_policy.revoked_peers)

        # Honest nodes B and C continue serving state without disruption and Bob still reads AEAD mail.
        alice.publish_entry(node_b, "public-feed", "honest-after-quarantine", "entry-honest")
        snap_b = node_b.build_snapshot()
        self.assertEqual(node_c.ingest_snapshot("operator-b", snap_b), 3)
        self.assertEqual(bob.read_mailbox(node_x), [b"secret-correspondence"])

    def test_founder_decommissioning_live_migration_and_operator_e(self) -> None:
        charter, founder_a, node_b, node_c, node_d, _node_x, _ = self._provision_base_topology()
        fed.establish_bilateral_peering(founder_a, node_b, ("bootstrap", "state-replica", "app-mirror"))
        fed.establish_bilateral_peering(founder_a, node_c, ("bootstrap", "state-replica", "encrypted-relay"))
        fed.establish_bilateral_peering(founder_a, node_d, ("state-replica", "app-mirror"))
        fed.establish_bilateral_peering(node_b, node_c, ("bootstrap", "state-replica"))
        fed.establish_bilateral_peering(node_b, node_d, ("app-mirror",))

        alice = fed.MemberClient(self.root, "alice")
        bob = fed.MemberClient(self.root, "bob")
        founder_a.register_subscription("alice", "public-feed")
        founder_a.register_subscription("bob", "announcements")
        alice.publish_entry(founder_a, "public-feed", "Before founder exit", "entry-pre")
        alice.send_private_message(
            founder_a, "bob", bob.identity.x25519_pub_hex, b"Migrated AEAD mailbox item", "env-mig-1"
        )
        bundle = fed.AppBundle.package(alice.identity, "cw-hello", "1.0.0", b"signed-app-bundle-bytes")
        founder_a.store_app_bundle(bundle)
        snap_a = founder_a.build_snapshot()
        for survivor in (node_b, node_c, node_d):
            survivor.ingest_snapshot("operator-a", snap_a)

        # Hand over stewardship to 2-of-3 quorum {B, C, D}.
        new_charter = charter.rotate_stewards(
            [founder_a.identity],
            {
                "operator-b": node_b.identity.ed25519_pub_hex,
                "operator-c": node_c.identity.ed25519_pub_hex,
                "operator-d": node_d.identity.ed25519_pub_hex,
            },
            new_threshold=2,
        )
        for survivor in (node_b, node_c, node_d):
            survivor.accept_charter_update(new_charter)

        # Single-steward cert attempt under 2-of-3 quorum must fail.
        with self.assertRaises(fed.CapabilityElevationError):
            new_charter.issue_operator_cert(
                [node_b.identity], "operator-e", node_b.identity.ed25519_pub_hex, ("app-mirror",), 12
            )

        # Live migration off Founder A before permanent decommissioning.
        receipt_a = fed.migrate_member_and_services(alice, founder_a, (node_b, node_c, node_d))
        receipt_b = fed.migrate_member_and_services(bob, founder_a, (node_b, node_c, node_d))
        self.assertEqual(receipt_a.subscription_count, 1)
        self.assertEqual(receipt_b.mailbox_count, 1)
        self.assertIn(bundle.sha256_digest, receipt_a.bundle_digests)

        founder_a.decommission()
        self.assertTrue(founder_a.decommissioned)
        self.assertFalse(founder_a.identity.ed25519_priv_pem.exists())
        for survivor in (node_b, node_c, node_d):
            survivor.revoke_decommissioned_peer("operator-a", "founder-decommissioned")
        with self.assertRaises(fed.PeeringDeniedError):
            founder_a.sign_manifest()

        # Verify 1-byte bundle tampering detection on survivor mirror.
        bad_bundle = fed.AppBundle(
            app_id=bundle.app_id,
            version=bundle.version,
            artifact_bytes=b"X" + bundle.artifact_bytes[1:],
            sha256_digest=bundle.sha256_digest,
            publisher_id=bundle.publisher_id,
            publisher_pubkey=bundle.publisher_pubkey,
            signature=bundle.signature,
        )
        with self.assertRaises(fed.SignatureError):
            node_b.store_app_bundle(bad_bundle)

        # Onboard Operator E post-founder via 2-of-3 quorum {B, C}.
        node_e = fed.OperatorNode(
            self.root,
            "operator-e",
            "member-operator",
            "IS-REK",
            "AS64516",
            "198.51.100.50:9005",
            ("encrypted-relay", "app-mirror"),
            new_charter,
        )
        # Epoch-2 Operator E rejects pre-rotation epoch-1 manifests as stale replays.
        with self.assertRaises(fed.StaleReplayError):
            node_e.ingest_manifest(_node_x.sign_manifest())
        cert_e = new_charter.issue_operator_cert(
            [node_b.identity, node_c.identity],
            "operator-e",
            node_e.identity.ed25519_pub_hex,
            ("encrypted-relay", "app-mirror"),
            20,
        )
        manifest_e = node_e.sign_manifest()
        for idx, survivor in enumerate((node_b, node_c, node_d), start=1):
            survivor.register_operator_cert(cert_e)
            survivor.ingest_manifest(manifest_e)
            s_cert = new_charter.issue_operator_cert(
                [node_b.identity, node_c.identity],
                survivor.operator_id,
                survivor.identity.ed25519_pub_hex,
                survivor.hosted_services,
                30 + idx,
            )
            node_e.register_operator_cert(s_cert)
            node_e.ingest_manifest(survivor.sign_manifest())
        fed.establish_bilateral_peering(node_b, node_e, ("app-mirror",))
        fed.establish_bilateral_peering(node_c, node_e, ("encrypted-relay",))
        node_e.store_app_bundle(node_b.serve_app_bundle("operator-e", "cw-hello"))

        # Post-founder member operations across survivors + E.
        self.assertEqual(bob.read_mailbox(node_c), [b"Migrated AEAD mailbox item"])
        alice.publish_entry(node_b, "public-feed", "Post-founder entry", "entry-post")
        node_c.ingest_snapshot("operator-b", node_b.build_snapshot())
        self.assertIn("entry-post", node_c.entries)
        fetched = bob.fetch_and_verify_bundle(node_e, "cw-hello")
        self.assertEqual(fetched.sha256_digest, bundle.sha256_digest)

    def test_three_finalist_adapters_and_cli_benchmark(self) -> None:
        results = fed.benchmark_finalist_adapters(self.root / "bench")
        self.assertEqual(len(results), 3)
        names = [item.candidate for item in results]
        self.assertEqual(
            names,
            [
                "Freenet (0.2.172)",
                "Pear (3.8.0) / Hypercore (11.41.2)",
                "Urbit (Vere 4.6 / Azimuth)",
            ],
        )
        for item in results:
            self.assertTrue(item.post_founder_verified, msg=item.candidate)
            self.assertGreater(item.elapsed_ms, 0.0)
            self.assertGreater(item.signatures_created, 20)
            self.assertGreater(item.signatures_verified, 50)
            self.assertEqual(item.aead_sealed, 2)
            self.assertEqual(item.aead_opened, 2)
            self.assertEqual(item.quarantined_peers, ("operator-a", "operator-x"))
            self.assertEqual(item.migrated_subscriptions, 2)
            self.assertEqual(item.migrated_mailboxes, 1)
            self.assertEqual(item.migrated_bundles, 1)

        # Verify distinct finalist bootstrap descriptors and summary encodings.
        freenet = fed.FreenetFederationAdapter()
        pear = fed.PearHypercoreFederationAdapter()
        urbit = fed.UrbitFederationAdapter()
        _, _, node_b, _, _, _, _ = self._provision_base_topology()
        self.assertIn("--gateway ", freenet.format_bootstrap_descriptor(node_b))
        self.assertIn("--dht-bootstrap ", pear.format_bootstrap_descriptor(node_b))
        self.assertIn("vere -B ", urbit.format_bootstrap_descriptor(node_b))

        # Verify JSON CLI entrypoint exits 0 cleanly.
        import io
        from contextlib import redirect_stdout

        buf = io.StringIO()
        with redirect_stdout(buf):
            rc = fed.main(["--json"])
        self.assertEqual(rc, 0)
        parsed = json.loads(buf.getvalue())
        self.assertEqual(len(parsed), 3)


if __name__ == "__main__":
    unittest.main()
