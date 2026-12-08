#!/usr/bin/env python3
"""End-to-end validation suite for Phase 6 — Application Ecosystem.

Exercises cw_sdk.py (all 8 capability APIs) and the three disposable reference
extensions (cw_mail, cw_channels, cw_git_publish) across all three approved
Round 4 finalist backend adapters: Freenet, Pear / Hypercore and Urbit.
"""

from __future__ import annotations

import ast
import json
from pathlib import Path
import subprocess
import sys
import tarfile
import tempfile
import unittest

PHASE6_DIR = Path(__file__).resolve().parent
sys.path.insert(0, str(PHASE6_DIR))

from apps.cw_channels import (  # noqa: E402
    APP_ID as CHANNELS_APP_ID,
    ArchivePolicyError,
    ChannelsClient,
    REQUIRED_SCOPES as CHANNELS_SCOPES,
)
from apps.cw_git_publish import (  # noqa: E402
    APP_ID as GIT_APP_ID,
    GitPublishClient,
    REQUIRED_SCOPES as GIT_SCOPES,
)
from apps.cw_mail import (  # noqa: E402
    APP_ID as MAIL_APP_ID,
    EXTERNAL_INDICATOR,
    GATEWAY_SCOPE,
    INTERNAL_INDICATOR,
    ExternalGatewayConsentError,
    MailClient,
    REQUIRED_SCOPES as MAIL_SCOPES,
    SilentDowngradeError,
)
from cw_sdk import (  # noqa: E402
    ALL_CAPABILITY_APIS,
    CommonwealthRuntime,
    FreenetBackendAdapter,
    NamespaceViolationError,
    PearBackendAdapter,
    PermissionDeniedError,
    SignatureVerificationError,
    UrbitBackendAdapter,
    UserConsentRequiredError,
    chacha20_poly1305_open,
    chacha20_poly1305_seal,
    sha256_hex,
)


ALL_FINALIST_ADAPTERS = (
    ("freenet", FreenetBackendAdapter),
    ("pear", PearBackendAdapter),
    ("urbit", UrbitBackendAdapter),
)


class TestCryptoAndSDKBoundary(unittest.TestCase):
    """Verify RFC 8439 AEAD vector and strict SDK boundary hygiene."""

    def test_rfc8439_chacha20_poly1305_vector(self) -> None:
        key = bytes.fromhex(
            "808182838485868788898a8b8c8d8e8f909192939495969798999a9b9c9d9e9f"
        )
        nonce = bytes.fromhex("070000004041424344454647")
        aad = bytes.fromhex("50515253c0c1c2c3c4c5c6c7")
        plaintext = (
            b"Ladies and Gentlemen of the class of '99: "
            b"If I could offer you only one tip for the future, sunscreen would be it."
        )
        expected_ct = bytes.fromhex(
            "d31a8d34648e60db7b86afbc53ef7ec2a4aded51296e08fea9e2b5a736ee62d6"
            "3dbea45e8ca9671282fafb69da92728b1a71de0a9e060b2905d6a5b67ecd3b36"
            "92ddbd7f2d778b8c9803aee328091b58fab324e4fad675945585808b4831d7bc"
            "3ff4def08e4b7a9de576d26586cec64b6116"
        )
        expected_tag = bytes.fromhex("1ae10b594f09e26a7e902ecbd0600691")

        sealed = chacha20_poly1305_seal(key, nonce, plaintext, aad)
        self.assertEqual(sealed, expected_ct + expected_tag)
        self.assertEqual(chacha20_poly1305_open(key, nonce, sealed, aad), plaintext)

    def test_apps_never_import_or_touch_raw_backends(self) -> None:
        forbidden = {
            "BackendAdapter",
            "FreenetBackendAdapter",
            "PearBackendAdapter",
            "UrbitBackendAdapter",
            "OperatorNodeState",
        }
        for app_file in ("cw_mail.py", "cw_channels.py", "cw_git_publish.py"):
            source = (PHASE6_DIR / "apps" / app_file).read_text(encoding="utf-8")
            tree = ast.parse(source)
            for node in ast.walk(tree):
                if isinstance(node, ast.ImportFrom):
                    names = {alias.name for alias in node.names}
                    self.assertTrue(
                        names.isdisjoint(forbidden),
                        f"{app_file} imported forbidden backend symbol: {names & forbidden}",
                    )
                if isinstance(node, ast.Attribute):
                    self.assertNotEqual(
                        node.attr,
                        "backend",
                        f"{app_file} accessed raw .backend attribute",
                    )


class TestPhase6AcrossFinalists(unittest.TestCase):
    """Run complete Phase 6 validation across Freenet, Pear / Hypercore and Urbit."""

    def _provision_runtime(self, tmp_dir: Path, adapter_cls: type) -> CommonwealthRuntime:
        adapter = adapter_cls(tmp_dir / "nodes")
        runtime = CommonwealthRuntime(adapter, tmp_dir / "vault")
        runtime.create_member("alice", "Alice Member")
        runtime.create_member("bob", "Bob Member")
        runtime.create_member("carol", "Carol Indie Builder")

        for member_id in ("alice", "bob", "carol"):
            runtime.approve_app_permissions(
                member_id, MAIL_APP_ID, MAIL_SCOPES + [GATEWAY_SCOPE], user_confirmed=True
            )
            runtime.approve_app_permissions(
                member_id, CHANNELS_APP_ID, CHANNELS_SCOPES, user_confirmed=True
            )
            runtime.approve_app_permissions(
                member_id, GIT_APP_ID, GIT_SCOPES, user_confirmed=True
            )
            runtime.approve_app_permissions(
                member_id,
                "indie_catalog",
                ["discovery:publish", "discovery:read", "identity:sign", "federation:read"],
                user_confirmed=True,
            )
        return runtime

    def test_all_eight_capabilities_and_isolation(self) -> None:
        for backend_name, adapter_cls in ALL_FINALIST_ADAPTERS:
            with self.subTest(backend=backend_name):
                with tempfile.TemporaryDirectory() as td:
                    runtime = self._provision_runtime(Path(td), adapter_cls)
                    mail_ctx = runtime.get_app_context("alice", MAIL_APP_ID)

                    # Verify all 8 capability API objects exist on AppContext.
                    self.assertEqual(len(ALL_CAPABILITY_APIS), 8)
                    for attr in (
                        "identity",
                        "authorization",
                        "storage",
                        "communications",
                        "publishing",
                        "federation",
                        "events",
                        "discovery",
                    ):
                        self.assertTrue(hasattr(mail_ctx, attr))

                    # Narrow scopes: cw_mail lacks federation:read; cw_git_publish holds it.
                    with self.assertRaises(PermissionDeniedError):
                        mail_ctx.federation.backend_metadata()
                    git_ctx = runtime.get_app_context("alice", GIT_APP_ID)
                    meta = git_ctx.federation.backend_metadata()
                    self.assertEqual(meta["backend"], backend_name)
                    self.assertEqual(meta["foundation_status"], "RATIFIED_PEAR_HYPERCORE_ADR_0001")
                    self.assertEqual(
                        git_ctx.federation.online_operators(),
                        ["operator-a", "operator-b", "operator-c"],
                    )
                    # Register a new independent operator-d and sync from surviving operator-b.
                    runtime.backend.register_operator("operator-d", "10.60.4.14:9004")
                    sync_counts = git_ctx.federation.sync_operators("operator-b", "operator-d")
                    self.assertGreaterEqual(sync_counts["identities"], 3)

                    # Unapproved app cannot access capabilities or self-grant without user consent.
                    unapproved = runtime.get_app_context("alice", "untrusted_widget")
                    with self.assertRaises(UserConsentRequiredError):
                        unapproved.authorization.request_permissions(
                            ["storage:read:untrusted_widget"], approved_by_user=False
                        )
                    with self.assertRaises(PermissionDeniedError):
                        unapproved.storage.put("secret", {"x": 1})

                    # Per-app namespace isolation: cw_mail cannot escape its namespace.
                    mail_ctx.storage.put("inbox_marker", {"ok": True})
                    self.assertEqual(mail_ctx.storage.list_keys(), ["inbox_marker"])
                    chan_ctx = runtime.get_app_context("alice", CHANNELS_APP_ID)
                    self.assertIsNone(chan_ctx.storage.get("inbox_marker"))
                    with self.assertRaises(NamespaceViolationError):
                        chan_ctx.storage.get("ns:alice:cw_mail:inbox_marker")
                    with self.assertRaises(NamespaceViolationError):
                        chan_ctx.storage.put("../escape", {"bad": True})
                    self.assertTrue(mail_ctx.storage.delete("inbox_marker"))
                    self.assertEqual(mail_ctx.storage.list_keys(), [])

    def test_cw_mail_e2ee_and_anti_downgrade(self) -> None:
        for backend_name, adapter_cls in ALL_FINALIST_ADAPTERS:
            with self.subTest(backend=backend_name):
                with tempfile.TemporaryDirectory() as td:
                    runtime = self._provision_runtime(Path(td), adapter_cls)
                    alice_mail = MailClient(runtime.get_app_context("alice", MAIL_APP_ID))
                    bob_mail = MailClient(runtime.get_app_context("bob", MAIL_APP_ID))

                    secret_subject = f"Secret on {backend_name}"
                    secret_body = "Meet at the independent relay at 18:00 UTC."
                    sent = alice_mail.send_internal_mail("bob", secret_subject, secret_body)
                    self.assertEqual(sent["confidentiality_indicator"], INTERNAL_INDICATOR)

                    # Intermediary operator view must not expose plaintext mail content.
                    raw_view = json.dumps(runtime.backend.inspect_operator_raw_view("operator-b"))
                    self.assertNotIn(secret_subject, raw_view)
                    self.assertNotIn(secret_body, raw_view)

                    # Bob decrypts from surviving operator-b.
                    inbox = bob_mail.fetch_inbox(operator_id="operator-b")
                    self.assertEqual(len(inbox), 1)
                    self.assertEqual(inbox[0]["subject"], secret_subject)
                    self.assertEqual(inbox[0]["body"], secret_body)
                    self.assertEqual(inbox[0]["confidentiality_indicator"], INTERNAL_INDICATOR)

                    # Anti-downgrade: federated recipients NEVER go through external gateway.
                    with self.assertRaises(SilentDowngradeError):
                        alice_mail.send_external_gateway_mail(
                            "bob", "Downgrade", "Should fail", allow_unencrypted_external_gateway=True
                        )
                    with self.assertRaises(SilentDowngradeError):
                        alice_mail.send_mail(
                            "cw://bob",
                            "Downgrade",
                            "Should fail",
                            via_external_gateway=True,
                            allow_unencrypted_external_gateway=True,
                        )
                    bob_addr = runtime.backend.get_identity("bob")["backend_address"]
                    with self.assertRaises(SilentDowngradeError):
                        alice_mail.send_mail(
                            bob_addr,
                            "Downgrade",
                            "Should fail",
                            via_external_gateway=True,
                            allow_unencrypted_external_gateway=True,
                        )

                    # External gateway requires explicit allow_unencrypted_external_gateway=True.
                    with self.assertRaises(ExternalGatewayConsentError):
                        alice_mail.send_mail("partner@example.org", "Hello", "External note")

                    ext = alice_mail.send_mail(
                        "partner@example.org",
                        "External update",
                        "Plaintext warning accepted.",
                        allow_unencrypted_external_gateway=True,
                    )
                    self.assertEqual(ext["confidentiality_indicator"], EXTERNAL_INDICATOR)
                    self.assertIn("NOT end-to-end encrypted", ext["confidentiality_warning"])
                    dispatches = runtime.list_external_gateway_dispatches()
                    self.assertEqual(len(dispatches), 1)

    def test_cw_channels_private_e2ee_vs_opt_in_public_archives(self) -> None:
        for backend_name, adapter_cls in ALL_FINALIST_ADAPTERS:
            with self.subTest(backend=backend_name):
                with tempfile.TemporaryDirectory() as td:
                    runtime = self._provision_runtime(Path(td), adapter_cls)
                    alice_ch = ChannelsClient(runtime.get_app_context("alice", CHANNELS_APP_ID))
                    bob_ch = ChannelsClient(runtime.get_app_context("bob", CHANNELS_APP_ID))
                    carol_ch = ChannelsClient(runtime.get_app_context("carol", CHANNELS_APP_ID))

                    # Default private channel between Alice and Bob (excluding Carol).
                    priv = alice_ch.create_private_channel("stewards-private", ["bob"])
                    self.assertFalse(priv["public_archive"])
                    self.assertTrue(priv["non_indexable"])
                    self.assertTrue(priv["prohibit_ai_training"])

                    secret_line = "Private quorum rotation key note."
                    alice_ch.post_private_message(priv["channel_id"], secret_line)

                    raw_view = json.dumps(runtime.backend.inspect_operator_raw_view("operator-c"))
                    self.assertNotIn(secret_line, raw_view)

                    bob_msgs = bob_ch.read_private_messages(priv["channel_id"], operator_id="operator-c")
                    self.assertEqual(len(bob_msgs), 1)
                    self.assertEqual(bob_msgs[0]["body"], secret_line)

                    # Non-member Carol cannot read private channel.
                    with self.assertRaises(KeyError):
                        carol_ch.read_private_messages(priv["channel_id"])

                    # Repurposing private channel for public archive or AI training is blocked.
                    with self.assertRaises(ArchivePolicyError):
                        alice_ch.export_channel_to_public_archive(
                            priv["channel_id"], author_consents={"alice": True, "bob": True}
                        )
                    with self.assertRaises(ArchivePolicyError):
                        alice_ch.export_for_ai_training(
                            priv["channel_id"], author_consents={"alice": True, "bob": True}
                        )

                    # Opt-in public knowledge archive requires explicit member notice acknowledgment.
                    with self.assertRaises(ArchivePolicyError):
                        alice_ch.create_public_archive_channel("docs-archive", member_notice_acknowledged=False)

                    pub = alice_ch.create_public_archive_channel(
                        "docs-archive",
                        member_notice_acknowledged=True,
                        prohibit_ai_training=True,
                    )
                    with self.assertRaises(ArchivePolicyError):
                        alice_ch.post_public_archive_message(
                            pub["channel_id"], "Title", "Body", member_notice_acknowledged=False
                        )
                    posted = alice_ch.post_public_archive_message(
                        pub["channel_id"],
                        "Federation Runbook",
                        "Documenting multi-operator recovery steps.",
                        member_notice_acknowledged=True,
                    )
                    self.assertEqual(
                        posted["content"]["archival_headers"]["X-CW-Channel-Visibility"],
                        "PUBLIC-KNOWLEDGE-ARCHIVE",
                    )

                    # Public search finds opt-in archive posts and never leaks private channel content.
                    hits = carol_ch.search_public_archives("recovery", operator_id="operator-b")
                    self.assertEqual(len(hits), 1)
                    self.assertEqual(hits[0]["content"]["title"], "Federation Runbook")
                    self.assertEqual(carol_ch.search_public_archives("quorum"), [])

                    # AI training remains blocked when prohibit_ai_training=True even on public archives.
                    with self.assertRaises(ArchivePolicyError):
                        alice_ch.export_for_ai_training(
                            pub["channel_id"], author_consents={"alice": True}
                        )

                    # Opt-in public archive allowing AI training still requires explicit author consent.
                    open_pub = alice_ch.create_public_archive_channel(
                        "open-corpus",
                        member_notice_acknowledged=True,
                        prohibit_ai_training=False,
                    )
                    alice_ch.post_public_archive_message(
                        open_pub["channel_id"],
                        "Open Corpus Entry",
                        "Explicitly opted in for archival and training.",
                        member_notice_acknowledged=True,
                    )
                    with self.assertRaises(ArchivePolicyError):
                        alice_ch.export_for_ai_training(open_pub["channel_id"], author_consents={})
                    allowed_export = alice_ch.export_for_ai_training(
                        open_pub["channel_id"], author_consents={"alice": True}
                    )
                    self.assertEqual(allowed_export["exported_posts"], 1)

    def test_cw_git_publish_real_git_bundle_round_trip_after_founder_removal(self) -> None:
        for backend_name, adapter_cls in ALL_FINALIST_ADAPTERS:
            with self.subTest(backend=backend_name):
                with tempfile.TemporaryDirectory() as td:
                    root = Path(td)
                    runtime = self._provision_runtime(root / "state", adapter_cls)
                    alice_git = GitPublishClient(runtime.get_app_context("alice", GIT_APP_ID))
                    bob_git = GitPublishClient(runtime.get_app_context("bob", GIT_APP_ID))

                    # Signed blog/feed publication.
                    alice_git.publish_feed_item(
                        "engineering",
                        "Release 0.1",
                        "Published decentralized bundle notes.",
                        tags=["git", backend_name],
                    )

                    # Create a real temporary Git repository and commit code.
                    src_repo = root / "src_repo"
                    src_repo.mkdir()
                    subprocess.run(["git", "init", "-b", "main"], cwd=src_repo, check=True, capture_output=True)
                    subprocess.run(["git", "config", "user.name", "Alice"], cwd=src_repo, check=True)
                    subprocess.run(["git", "config", "user.email", "alice@commonwealth.test"], cwd=src_repo, check=True)
                    (src_repo / "README.txt").write_text(f"Repo on {backend_name}\n", encoding="utf-8")
                    subprocess.run(["git", "add", "README.txt"], cwd=src_repo, check=True)
                    subprocess.run(["git", "commit", "-m", "Initial commit"], cwd=src_repo, check=True, capture_output=True)
                    expected_head = subprocess.run(
                        ["git", "rev-parse", "HEAD"], cwd=src_repo, check=True, capture_output=True, text=True
                    ).stdout.strip()

                    manifest_pub = alice_git.publish_git_bundle(
                        src_repo, "commonwealth-tool", description="Decentralized tool repo"
                    )
                    manifest_id = manifest_pub["pub_id"]
                    alice_pub = alice_git.ctx.identity.get_self_profile()["ed25519_pub"]

                    # Remove the founding operator-a completely!
                    runtime.backend.remove_operator("operator-a")

                    # Surviving operator-b still serves signed feed and verifiable git bundle clone.
                    feed_items = bob_git.list_feed_items("engineering", operator_id="operator-b")
                    self.assertEqual(len(feed_items), 1)
                    self.assertEqual(feed_items[0]["content"]["title"], "Release 0.1")

                    clone_dest = root / "cloned_repo"
                    cloned = bob_git.clone_from_bundle_manifest(
                        manifest_id=manifest_id,
                        dest_dir=clone_dest,
                        expected_author_pubkey=alice_pub,
                        operator_id="operator-b",
                    )
                    self.assertEqual(cloned["head_commit"], expected_head)
                    self.assertEqual(
                        (clone_dest / "README.txt").read_text(encoding="utf-8"),
                        f"Repo on {backend_name}\n",
                    )

                    # Tampered artifact bytes on surviving node must fail verification.
                    art_id = manifest_pub["content"]["artifact_id"]
                    for node in runtime.backend.nodes.values():
                        node.artifacts[art_id]["data_b64"] = "dGFtcGVyZWQ="  # "tampered"
                    with self.assertRaises(SignatureVerificationError):
                        bob_git.clone_from_bundle_manifest(
                            manifest_id=manifest_id,
                            dest_dir=root / "tampered_clone",
                            operator_id="operator-b",
                        )

    def test_non_gatekept_discovery_revocation_isolation_and_export(self) -> None:
        for backend_name, adapter_cls in ALL_FINALIST_ADAPTERS:
            with self.subTest(backend=backend_name):
                with tempfile.TemporaryDirectory() as td:
                    root = Path(td)
                    runtime = self._provision_runtime(root / "state", adapter_cls)

                    # 1. Third-party discovery without central gatekeeper.
                    carol_disc = runtime.get_app_context("carol", "indie_catalog").discovery
                    manifest = carol_disc.publish_manifest(
                        target_app_id="carol_notes",
                        name="Carol Indie Notes",
                        version="0.2.0",
                        summary="Independent encrypted notebook extension",
                        requested_capabilities=["storage:read:carol_notes", "storage:write:carol_notes"],
                        supported_backends=["freenet", "pear", "urbit"],
                        artifact_sha256=sha256_hex(b"carol-notes-tarball"),
                    )
                    self.assertFalse(manifest["endorsed_by_founder"])
                    self.assertFalse(manifest["gatekeeper_required"])

                    bob_disc = runtime.get_app_context("bob", "indie_catalog").discovery
                    bob_disc.attest_manifest(manifest["manifest_id"], "reproducible", "Verified build")

                    # Inject a forged manifest directly into survivor storage; discovery must reject it.
                    runtime.backend.publish_manifest(
                        "forged@1.0:mallory",
                        {
                            "manifest_id": "forged@1.0:mallory",
                            "app_id": "forged",
                            "builder_pubkey": manifest["builder_pubkey"],
                            "supported_backends": [backend_name],
                            "signature": "00" * 64,
                        },
                    )
                    discovered = bob_disc.discover_manifests(
                        backend_filter=backend_name, operator_id="operator-c"
                    )
                    self.assertEqual(len(discovered), 1)
                    self.assertEqual(discovered[0]["app_id"], "carol_notes")
                    self.assertEqual(len(discovered[0]["attestations"]), 1)

                    # 2. EventAPI + Narrow capability revocation isolation.
                    git_events: list[dict] = []
                    mail_events: list[dict] = []
                    alice_git_ctx = runtime.get_app_context("alice", GIT_APP_ID)
                    alice_mail_ctx = runtime.get_app_context("alice", MAIL_APP_ID)
                    alice_git_ctx.events.subscribe("mail.sent", git_events.append)
                    alice_mail_ctx.events.subscribe("mail.sent", mail_events.append)

                    alice_mail = MailClient(alice_mail_ctx)
                    alice_ch = ChannelsClient(runtime.get_app_context("alice", CHANNELS_APP_ID))
                    alice_git = GitPublishClient(alice_git_ctx)

                    alice_mail.send_internal_mail("bob", "Before revoke", "Still works")
                    self.assertEqual(len(git_events), 1)
                    self.assertEqual(len(mail_events), 1)

                    # Revoke ONLY cw_git_publish for Alice.
                    runtime.revoke_app_permissions("alice", GIT_APP_ID)
                    with self.assertRaises(PermissionDeniedError):
                        alice_git.publish_feed_item("eng", "Blocked", "Must fail")

                    # cw_mail and cw_channels remain fully operational; revoked app receives no events.
                    alice_mail.send_internal_mail("bob", "After revoke", "Mail unaffected")
                    self.assertEqual(len(git_events), 1)
                    self.assertEqual(len(mail_events), 2)
                    priv_ch = alice_ch.create_private_channel("post-revoke-chan", ["bob"])
                    post_res = alice_ch.post_private_message(priv_ch["channel_id"], "Channels unaffected")
                    self.assertEqual(post_res["visibility"], "PRIVATE_E2EE")

                    # 3. Full portable member data export (JSON + tar.gz).
                    export_dir = root / "export"
                    export_summary = runtime.export_member_data("alice", export_dir)
                    json_export = json.loads(Path(export_summary["json_path"]).read_text(encoding="utf-8"))
                    self.assertEqual(json_export["identity"]["member_id"], "alice")
                    self.assertNotIn("private_keys", json_export)
                    self.assertIn(MAIL_APP_ID, json_export["app_namespaces"])
                    self.assertIn(CHANNELS_APP_ID, json_export["app_namespaces"])
                    with tarfile.open(export_summary["archive_path"], "r:gz") as tf:
                        names = set(tf.getnames())
                        self.assertIn("alice/manifest.json", names)
                        self.assertIn(f"alice/apps/{MAIL_APP_ID}.json", names)

                    full_export = runtime.export_member_data(
                        "alice", root / "export_with_keys", include_private_keys=True
                    )
                    full_json = json.loads(Path(full_export["json_path"]).read_text(encoding="utf-8"))
                    self.assertIn("ed25519_pem", full_json["private_keys"])
                    self.assertIn("x25519_pem", full_json["private_keys"])

                    # 4. Membership revocation preserves independent cryptographic identity proof.
                    runtime.set_membership_status("alice", "revoked")
                    with self.assertRaises(PermissionDeniedError):
                        alice_mail.send_internal_mail("bob", "Revoked member", "Blocked")
                    alice_pub = alice_mail_ctx.identity.get_self_profile()["ed25519_pub"]
                    sig = alice_mail_ctx.identity.sign_bytes(b"identity-continuity-challenge")
                    alice_mail_ctx.identity.verify_bytes(
                        alice_pub, b"identity-continuity-challenge", sig
                    )


if __name__ == "__main__":
    unittest.main()
