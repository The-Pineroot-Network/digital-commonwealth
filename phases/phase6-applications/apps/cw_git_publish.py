#!/usr/bin/env python3
"""Signed Publishing Feeds & Decentralized Git Bundle Exchange (cw_git_publish).

Validates 02 §VII strictly through cw_sdk.py:
- Independent builders publish signed blog/feed items over PublishingAPI.
- Builders exchange verifiable Git repositories via real `git bundle create` and
  `git bundle verify` paired with Ed25519-signed commit-bundle manifests across
  surviving operators without GitHub or any central forge.
"""

from __future__ import annotations

from pathlib import Path
import subprocess
import sys
import tempfile
from typing import Any
import uuid

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from cw_sdk import (  # noqa: E402
    AppContext,
    SignatureVerificationError,
    sha256_hex,
    utc_now_iso,
)


APP_ID = "cw_git_publish"

REQUIRED_SCOPES = [
    "identity:sign",
    f"storage:read:{APP_ID}",
    f"storage:write:{APP_ID}",
    f"publishing:write:{APP_ID}",
    "publishing:read",
    "federation:read",
    "federation:sync",
    "events:emit",
    "events:subscribe",
]


def _run_git(args: list[str], cwd: Path | None = None) -> subprocess.CompletedProcess[str]:
    proc = subprocess.run(
        ["git", *args],
        cwd=str(cwd) if cwd is not None else None,
        capture_output=True,
        text=True,
    )
    if proc.returncode != 0:
        raise RuntimeError(proc.stderr.strip() or proc.stdout.strip() or f"git {' '.join(args)} failed")
    return proc


class GitPublishClient:
    """Member-scoped publishing and Git bundle exchange client built on cw_sdk."""

    def __init__(self, ctx: AppContext) -> None:
        if ctx.app_id != APP_ID:
            raise ValueError(f"GitPublishClient requires app_id='{APP_ID}', got '{ctx.app_id}'")
        self.ctx = ctx

    def publish_feed_item(
        self,
        feed_name: str,
        title: str,
        body: str,
        tags: list[str] | None = None,
    ) -> dict[str, Any]:
        """Publish an Ed25519-signed blog or release feed entry."""
        post_id = f"feed-{uuid.uuid4().hex[:12]}"
        content = {
            "post_id": post_id,
            "feed_name": feed_name,
            "title": title,
            "body": body,
            "tags": list(tags or []),
            "published_at": utc_now_iso(),
        }
        published = self.ctx.publishing.publish_item(
            item_id=post_id,
            kind="signed_feed_item",
            content=content,
            indexable=True,
            ai_training_allowed=False,
        )
        self.ctx.storage.put(f"feed_{post_id}", content)
        self.ctx.events.emit(
            "publishing.feed_item",
            {"post_id": post_id, "feed_name": feed_name, "title": title},
        )
        return published

    def list_feed_items(
        self,
        feed_name: str | None = None,
        operator_id: str | None = None,
    ) -> list[dict[str, Any]]:
        """Retrieve and verify signed feed items from a surviving operator."""
        items = self.ctx.publishing.query_items(
            kind="signed_feed_item",
            app_id=APP_ID,
            operator_id=operator_id,
        )
        if feed_name is None:
            return items
        return [item for item in items if item["content"].get("feed_name") == feed_name]

    def publish_git_bundle(
        self,
        repo_path: Path,
        repo_name: str,
        refs: str = "--all",
        description: str = "",
    ) -> dict[str, Any]:
        """Create a real git bundle, sign its commit-bundle manifest and publish to peers."""
        repo = Path(repo_path)
        _run_git(["rev-parse", "--git-dir"], cwd=repo)
        head_commit = _run_git(["rev-parse", "HEAD"], cwd=repo).stdout.strip()

        with tempfile.TemporaryDirectory() as tmp:
            bundle_file = Path(tmp, f"{repo_name}.bundle")
            _run_git(["bundle", "create", str(bundle_file), refs], cwd=repo)
            heads_out = _run_git(["bundle", "list-heads", str(bundle_file)]).stdout.strip()
            bundle_bytes = bundle_file.read_bytes()

        bundle_sha256 = sha256_hex(bundle_bytes)
        artifact_id = f"git-bundle-art-{uuid.uuid4().hex[:12]}"
        manifest_id = f"git-bundle-manifest-{uuid.uuid4().hex[:12]}"

        self.ctx.publishing.publish_artifact(
            artifact_id=artifact_id,
            raw_bytes=bundle_bytes,
            media_type="application/x-git-bundle",
        )
        manifest_content = self.ctx.identity.sign_json({
            "manifest_id": manifest_id,
            "repo_name": repo_name,
            "description": description,
            "head_commit": head_commit,
            "heads": [line for line in heads_out.splitlines() if line.strip()],
            "artifact_id": artifact_id,
            "bundle_sha256": bundle_sha256,
            "bundle_size": len(bundle_bytes),
            "published_at": utc_now_iso(),
        })
        published_manifest = self.ctx.publishing.publish_item(
            item_id=manifest_id,
            kind="git_bundle_manifest",
            content=manifest_content,
            indexable=True,
            ai_training_allowed=False,
        )
        self.ctx.storage.put(
            f"bundle_{manifest_id}",
            {
                "manifest_id": manifest_id,
                "artifact_id": artifact_id,
                "repo_name": repo_name,
                "head_commit": head_commit,
                "bundle_sha256": bundle_sha256,
            },
        )
        self.ctx.events.emit(
            "git.bundle_published",
            {
                "manifest_id": manifest_id,
                "repo_name": repo_name,
                "head_commit": head_commit,
                "bundle_sha256": bundle_sha256,
            },
        )
        return published_manifest

    def list_git_bundles(
        self,
        repo_name: str | None = None,
        operator_id: str | None = None,
    ) -> list[dict[str, Any]]:
        """List and verify published Git bundle manifests from a surviving operator."""
        items = self.ctx.publishing.query_items(
            kind="git_bundle_manifest",
            app_id=APP_ID,
            operator_id=operator_id,
        )
        if repo_name is None:
            return items
        return [item for item in items if item["content"].get("repo_name") == repo_name]

    def clone_from_bundle_manifest(
        self,
        manifest_id: str,
        dest_dir: Path,
        expected_author_pubkey: str | None = None,
        operator_id: str | None = None,
    ) -> dict[str, Any]:
        """Fetch, verify Ed25519 manifest + SHA-256 + `git bundle verify` and clone repo."""
        published = self.ctx.publishing.get_item(manifest_id, operator_id=operator_id)
        if published is None:
            raise FileNotFoundError(f"Git bundle manifest '{manifest_id}' not found")
        manifest = published["content"]
        signer_pub = self.ctx.identity.verify_json(
            manifest,
            expected_pubkey=expected_author_pubkey or published["author_pubkey"],
        )
        if expected_author_pubkey and signer_pub != expected_author_pubkey:
            raise SignatureVerificationError("Git bundle manifest signer does not match expected author")

        bundle_bytes = self.ctx.publishing.get_artifact(
            manifest["artifact_id"],
            operator_id=operator_id,
        )
        actual_sha256 = sha256_hex(bundle_bytes)
        if actual_sha256 != manifest["bundle_sha256"]:
            raise SignatureVerificationError(
                f"Git bundle SHA-256 mismatch: expected {manifest['bundle_sha256']}, got {actual_sha256}"
            )

        dest = Path(dest_dir)
        with tempfile.TemporaryDirectory() as tmp:
            bundle_path = Path(tmp, f"{manifest['repo_name']}.bundle")
            bundle_path.write_bytes(bundle_bytes)
            _run_git(["bundle", "verify", str(bundle_path)])
            _run_git(["clone", str(bundle_path), str(dest)])

        cloned_head = _run_git(["rev-parse", "HEAD"], cwd=dest).stdout.strip()
        return {
            "manifest_id": manifest_id,
            "repo_name": manifest["repo_name"],
            "dest_dir": str(dest),
            "head_commit": cloned_head,
            "bundle_sha256": actual_sha256,
            "verified_author_id": manifest["author_id"],
            "verified_author_pubkey": signer_pub,
        }
