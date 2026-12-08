#!/usr/bin/env python3
"""Encrypted Private Channels vs Opt-In Public Knowledge Archives (cw_channels).

Validates 02 §VII strictly through cw_sdk.py:
- Private group channels default to E2EE group-key encryption, non_indexable=True
  and prohibit_ai_training=True.
- Private conversations cannot be repurposed into public archives or AI-training
  corpora without explicit channel-creation opt-in and author consent.
- Opt-in public knowledge archive channels publish signed, searchable posts with
  explicit archival disclosure headers.
"""

from __future__ import annotations

import base64
import json
from pathlib import Path
import sys
from typing import Any
import uuid

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from cw_sdk import (  # noqa: E402
    AppContext,
    SecurityPolicyError,
    canonical_json,
    utc_now_iso,
)


APP_ID = "cw_channels"

PRIVATE_CHANNEL_SCOPES = [
    "identity:sign",
    "identity:decrypt",
    f"storage:read:{APP_ID}",
    f"storage:write:{APP_ID}",
    "communications:send",
    "communications:receive",
    "events:emit",
    "events:subscribe",
]

PUBLIC_ARCHIVE_SCOPES = [
    f"publishing:write:{APP_ID}",
    "publishing:read",
]

REQUIRED_SCOPES = PRIVATE_CHANNEL_SCOPES + PUBLIC_ARCHIVE_SCOPES


class ArchivePolicyError(SecurityPolicyError):
    """Raised when private channel data is pushed to public archives or AI training."""


class ChannelsClient:
    """Member-scoped channel client interacting strictly through AppContext (cw_sdk)."""

    def __init__(self, ctx: AppContext) -> None:
        if ctx.app_id != APP_ID:
            raise ValueError(f"ChannelsClient requires app_id='{APP_ID}', got '{ctx.app_id}'")
        self.ctx = ctx

    def create_private_channel(self, channel_name: str, member_ids: list[str]) -> dict[str, Any]:
        """Create an E2EE private group channel (non_indexable=True, prohibit_ai_training=True)."""
        participants = sorted(set(member_ids) | {self.ctx.member_id})
        channel_id = f"priv-{uuid.uuid4().hex[:12]}"
        group_key = self.ctx.identity.generate_symmetric_key()
        channel_meta = {
            "channel_id": channel_id,
            "channel_name": channel_name,
            "creator_id": self.ctx.member_id,
            "members": participants,
            "public_archive": False,
            "non_indexable": True,
            "prohibit_ai_training": True,
            "visibility": "PRIVATE_E2EE",
            "group_key_b64": base64.b64encode(group_key).decode("ascii"),
            "created_at": utc_now_iso(),
        }
        self.ctx.storage.put(f"channel_{channel_id}", channel_meta)

        invite_payload = {k: v for k, v in channel_meta.items()}
        for member_id in participants:
            if member_id == self.ctx.member_id:
                continue
            envelope = self.ctx.identity.encrypt_for_member(
                recipient_id=member_id,
                plaintext=canonical_json(invite_payload),
                aad_context={
                    "app_id": APP_ID,
                    "kind": "channel_key_invite",
                    "channel_id": channel_id,
                },
            )
            self.ctx.communications.send_message(
                member_id,
                {"kind": "channel_key_invite", "envelope": envelope},
            )
        return {k: v for k, v in channel_meta.items() if k != "group_key_b64"}

    def sync_private_inbox(self, operator_id: str | None = None) -> int:
        """Fetch encrypted channel invites and posts delivered to this member."""
        deliveries = self.ctx.communications.receive_messages(operator_id=operator_id)
        processed = 0
        for delivery in deliveries:
            msg = delivery.get("envelope", {})
            kind = msg.get("kind")
            if kind == "channel_key_invite":
                raw = self.ctx.identity.decrypt_from_member(msg["envelope"])
                channel_meta = json.loads(raw.decode("utf-8"))
                self.ctx.storage.put(f"channel_{channel_meta['channel_id']}", channel_meta)
                processed += 1
            elif kind == "channel_post":
                ch_id = msg["channel_id"]
                existing = self.ctx.storage.get(f"posts_{ch_id}", operator_id=operator_id) or []
                seen_ids = {item["envelope"]["aad_context"]["post_id"] for item in existing}
                post_id = msg["envelope"]["aad_context"]["post_id"]
                if post_id not in seen_ids:
                    existing.append(msg)
                    self.ctx.storage.put(f"posts_{ch_id}", existing)
                    processed += 1
        return processed

    def post_private_message(self, channel_id: str, body: str) -> dict[str, Any]:
        """Post an AEAD-encrypted message to a private channel."""
        channel = self.ctx.storage.get(f"channel_{channel_id}")
        if channel is None:
            raise KeyError(f"Unknown private channel '{channel_id}'")
        if channel.get("public_archive"):
            raise ArchivePolicyError("Use post_public_archive_message for public archive channels")

        group_key = base64.b64decode(channel["group_key_b64"])
        post_id = uuid.uuid4().hex
        posted_at = utc_now_iso()
        plaintext_obj = {
            "channel_id": channel_id,
            "post_id": post_id,
            "author_id": self.ctx.member_id,
            "body": body,
            "posted_at": posted_at,
            "non_indexable": True,
            "prohibit_ai_training": True,
        }
        aad_context = {
            "app_id": APP_ID,
            "channel_id": channel_id,
            "post_id": post_id,
            "non_indexable": True,
            "prohibit_ai_training": True,
        }
        sealed_envelope = self.ctx.identity.seal_symmetric(
            group_key,
            canonical_json(plaintext_obj),
            aad_context=aad_context,
        )
        wire_msg = {
            "kind": "channel_post",
            "channel_id": channel_id,
            "non_indexable": True,
            "prohibit_ai_training": True,
            "envelope": sealed_envelope,
        }
        for member_id in channel["members"]:
            self.ctx.communications.send_message(member_id, wire_msg)
        self.ctx.events.emit(
            "channel.private_post",
            {
                "channel_id": channel_id,
                "post_id": post_id,
                "visibility": "PRIVATE_E2EE",
            },
        )
        return {
            "channel_id": channel_id,
            "post_id": post_id,
            "visibility": "PRIVATE_E2EE",
            "non_indexable": True,
            "prohibit_ai_training": True,
        }

    def read_private_messages(
        self,
        channel_id: str,
        operator_id: str | None = None,
    ) -> list[dict[str, Any]]:
        """Sync and decrypt private channel messages using the channel group key."""
        self.sync_private_inbox(operator_id=operator_id)
        channel = self.ctx.storage.get(f"channel_{channel_id}", operator_id=operator_id)
        if channel is None:
            raise KeyError(f"Channel '{channel_id}' not accessible to '{self.ctx.member_id}'")
        group_key = base64.b64decode(channel["group_key_b64"])
        wire_posts = self.ctx.storage.get(f"posts_{channel_id}", operator_id=operator_id) or []
        decrypted: list[dict[str, Any]] = []
        for entry in wire_posts:
            raw = self.ctx.identity.open_symmetric(group_key, entry["envelope"])
            decrypted.append(json.loads(raw.decode("utf-8")))
        return decrypted

    def export_channel_to_public_archive(
        self,
        channel_id: str,
        author_consents: dict[str, bool] | None = None,
        for_ai_training: bool = False,
    ) -> dict[str, Any]:
        """Enforce 02 §VII: block repurposing private channels for public archives or AI training."""
        channel = self.ctx.storage.get(f"channel_{channel_id}")
        if channel is None:
            pub_desc = self.ctx.publishing.get_item(f"archive-desc-{channel_id}")
            if pub_desc is None:
                raise KeyError(f"Channel '{channel_id}' not found")
            channel = pub_desc["content"]

        if not channel.get("public_archive", False) or channel.get("non_indexable", True):
            raise ArchivePolicyError(
                f"Channel '{channel_id}' is private (non_indexable=True) and cannot be "
                "repurposed into a public archive without channel-creation opt-in"
            )
        if for_ai_training and channel.get("prohibit_ai_training", True):
            raise ArchivePolicyError(
                f"Channel '{channel_id}' prohibits AI training (prohibit_ai_training=True)"
            )
        consents = author_consents or {}
        posts = self.search_public_archives("", channel_id=channel_id)
        for post in posts:
            author = post["author_id"]
            if not consents.get(author, False):
                raise ArchivePolicyError(
                    f"Missing explicit author consent from '{author}' for archive export"
                )
        return {
            "channel_id": channel_id,
            "exported_posts": len(posts),
            "for_ai_training": for_ai_training,
        }

    def export_for_ai_training(
        self,
        channel_id: str,
        author_consents: dict[str, bool] | None = None,
    ) -> dict[str, Any]:
        """Explicitly block AI-training extraction from private or prohibited channels."""
        return self.export_channel_to_public_archive(
            channel_id=channel_id,
            author_consents=author_consents,
            for_ai_training=True,
        )

    def create_public_archive_channel(
        self,
        channel_name: str,
        member_notice_acknowledged: bool = False,
        prohibit_ai_training: bool = True,
    ) -> dict[str, Any]:
        """Create an explicitly opt-in public knowledge archive channel."""
        if not member_notice_acknowledged:
            raise ArchivePolicyError(
                "Opt-in public archive channels require explicit member_notice_acknowledged=True"
            )
        channel_id = f"pub-{uuid.uuid4().hex[:12]}"
        ai_header = "prohibited" if prohibit_ai_training else "explicit-opt-in"
        descriptor = {
            "channel_id": channel_id,
            "channel_name": channel_name,
            "public_archive": True,
            "non_indexable": False,
            "prohibit_ai_training": bool(prohibit_ai_training),
            "visibility": "PUBLIC_KNOWLEDGE_ARCHIVE",
            "archival_headers": {
                "X-CW-Channel-Visibility": "PUBLIC-KNOWLEDGE-ARCHIVE",
                "X-CW-Indexable": "true",
                "X-CW-AI-Training-Policy": ai_header,
            },
            "created_at": utc_now_iso(),
        }
        self.ctx.publishing.publish_item(
            item_id=f"archive-desc-{channel_id}",
            kind="public_archive_channel",
            content=descriptor,
            indexable=True,
            ai_training_allowed=not prohibit_ai_training,
        )
        self.ctx.storage.put(f"public_channel_{channel_id}", descriptor)
        return descriptor

    def post_public_archive_message(
        self,
        channel_id: str,
        title: str,
        body: str,
        member_notice_acknowledged: bool = False,
    ) -> dict[str, Any]:
        """Publish a signed, searchable post to an opt-in public knowledge archive."""
        if not member_notice_acknowledged:
            raise ArchivePolicyError(
                "Members must acknowledge public archival notice (member_notice_acknowledged=True) before posting"
            )
        desc_item = self.ctx.publishing.get_item(f"archive-desc-{channel_id}")
        if desc_item is None or not desc_item["content"].get("public_archive"):
            raise ArchivePolicyError(
                f"Channel '{channel_id}' is not an opt-in public knowledge archive"
            )
        desc = desc_item["content"]
        post_id = f"arch-{uuid.uuid4().hex[:12]}"
        payload = {
            "post_id": post_id,
            "channel_id": channel_id,
            "channel_name": desc["channel_name"],
            "title": title,
            "body": body,
            "archival_headers": desc["archival_headers"],
            "posted_at": utc_now_iso(),
        }
        published = self.ctx.publishing.publish_item(
            item_id=post_id,
            kind="public_archive_post",
            content=payload,
            indexable=True,
            ai_training_allowed=not desc["prohibit_ai_training"],
        )
        self.ctx.events.emit(
            "channel.public_archive_post",
            {"channel_id": channel_id, "post_id": post_id},
        )
        return published

    def search_public_archives(
        self,
        query: str,
        channel_id: str | None = None,
        operator_id: str | None = None,
    ) -> list[dict[str, Any]]:
        """Search explicitly opted-in public knowledge archive posts across surviving peers."""
        needle = query.lower().strip()
        items = self.ctx.publishing.query_items(
            kind="public_archive_post",
            app_id=APP_ID,
            operator_id=operator_id,
        )
        matches: list[dict[str, Any]] = []
        for item in items:
            if not item.get("indexable"):
                continue
            content = item["content"]
            if channel_id is not None and content.get("channel_id") != channel_id:
                continue
            haystack = f"{content.get('title', '')} {content.get('body', '')}".lower()
            if not needle or needle in haystack:
                matches.append(item)
        return matches
