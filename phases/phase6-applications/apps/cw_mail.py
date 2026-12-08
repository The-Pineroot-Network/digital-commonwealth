#!/usr/bin/env python3
"""Dual-Boundary Asynchronous Encrypted Mail reference extension (cw_mail).

Validates 02 §VII deferred correspondence research strictly through cw_sdk.py:
- Internal correspondence uses X25519 + HKDF-SHA256 + ChaCha20-Poly1305 + Ed25519.
- External conventional-email gateway envelopes require explicit user consent
  (allow_unencrypted_external_gateway=True) and carry clear indicators.
- Internal federated recipients can NEVER be silently downgraded to external
  plaintext gateway routing.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path
from typing import Any
import uuid

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from cw_sdk import (  # noqa: E402
    AppContext,
    IdentityNotFoundError,
    SecurityPolicyError,
    canonical_json,
    utc_now_iso,
)


APP_ID = "cw_mail"

REQUIRED_SCOPES = [
    "identity:sign",
    "identity:decrypt",
    f"storage:read:{APP_ID}",
    f"storage:write:{APP_ID}",
    "communications:send",
    "communications:receive",
    "events:emit",
    "events:subscribe",
]

GATEWAY_SCOPE = "communications:external_gateway"

INTERNAL_INDICATOR = "E2EE_FEDERATED_INTERNAL"
EXTERNAL_INDICATOR = "UNENCRYPTED_EXTERNAL_GATEWAY"
EXTERNAL_WARNING = (
    "WARNING: Conventional internet email gateway correspondence is NOT end-to-end "
    "encrypted; external relays and gateways may inspect plaintext and metadata."
)


class SilentDowngradeError(SecurityPolicyError):
    """Raised when an internal federated recipient is routed toward a plaintext gateway."""


class ExternalGatewayConsentError(SecurityPolicyError):
    """Raised when external gateway dispatch is attempted without explicit consent."""


class MailClient:
    """Member-scoped mail client interacting strictly through AppContext (cw_sdk)."""

    def __init__(self, ctx: AppContext) -> None:
        if ctx.app_id != APP_ID:
            raise ValueError(f"MailClient requires app_id='{APP_ID}', got '{ctx.app_id}'")
        self.ctx = ctx

    def _resolve_internal_member_id(self, recipient: str) -> str | None:
        candidate = recipient.strip()
        if candidate.startswith("cw://"):
            candidate = candidate[5:].split("@", 1)[0]
        try:
            profile = self.ctx.identity.resolve_member(candidate)
            return profile["member_id"]
        except IdentityNotFoundError:
            pass
        for member in self.ctx.identity.list_members():
            if recipient == member.get("backend_address"):
                return member["member_id"]
        if candidate.startswith(("freenet:", "pear:", "~")):
            raise IdentityNotFoundError(f"Unresolved federated address '{recipient}'")
        return None

    def send_internal_mail(
        self,
        recipient_id: str,
        subject: str,
        body: str,
    ) -> dict[str, Any]:
        """Send end-to-end encrypted mail between federated Commonwealth identities."""
        resolved_id = self._resolve_internal_member_id(recipient_id)
        if resolved_id is None:
            raise IdentityNotFoundError(
                f"Recipient '{recipient_id}' is not a federated identity; refusing implicit gateway fallback"
            )
        mail_id = str(uuid.uuid4())
        sent_at = utc_now_iso()
        plaintext_payload = {
            "mail_id": mail_id,
            "sender_id": self.ctx.member_id,
            "recipient_id": resolved_id,
            "subject": subject,
            "body": body,
            "sent_at": sent_at,
            "confidentiality_indicator": INTERNAL_INDICATOR,
        }
        aad_context = {
            "app_id": APP_ID,
            "mail_id": mail_id,
            "recipient_id": resolved_id,
            "confidentiality_indicator": INTERNAL_INDICATOR,
        }
        envelope = self.ctx.identity.encrypt_for_member(
            recipient_id=resolved_id,
            plaintext=canonical_json(plaintext_payload),
            aad_context=aad_context,
        )
        delivery = self.ctx.communications.send_message(resolved_id, envelope)
        self.ctx.storage.put(
            f"sent_{mail_id}",
            {
                "mail_id": mail_id,
                "recipient_id": resolved_id,
                "subject": subject,
                "sent_at": sent_at,
                "confidentiality_indicator": INTERNAL_INDICATOR,
                "delivery_id": delivery["message_id"],
            },
        )
        self.ctx.events.emit(
            "mail.sent",
            {
                "mail_id": mail_id,
                "recipient_id": resolved_id,
                "confidentiality_indicator": INTERNAL_INDICATOR,
            },
        )
        return {
            "mail_id": mail_id,
            "delivery_id": delivery["message_id"],
            "recipient_id": resolved_id,
            "confidentiality_indicator": INTERNAL_INDICATOR,
            "boundary": "federated_internal",
        }

    def send_external_gateway_mail(
        self,
        external_address: str,
        subject: str,
        body: str,
        allow_unencrypted_external_gateway: bool = False,
    ) -> dict[str, Any]:
        """Dispatch external conventional email only after anti-downgrade & consent checks."""
        internal_match = self._resolve_internal_member_id(external_address)
        if internal_match is not None:
            raise SilentDowngradeError(
                f"Refusing silent downgrade: '{internal_match}' is a federated internal identity "
                "and must use E2EE internal mail"
            )
        if "@" not in external_address or external_address.startswith("@"):
            raise ValueError(f"Invalid external email address '{external_address}'")
        if not allow_unencrypted_external_gateway:
            raise ExternalGatewayConsentError(
                "External gateway dispatch requires explicit allow_unencrypted_external_gateway=True confirmation"
            )
        mail_id = str(uuid.uuid4())
        gateway_payload = self.ctx.identity.sign_json({
            "mail_id": mail_id,
            "sender_id": self.ctx.member_id,
            "external_address": external_address,
            "subject": subject,
            "body": body,
            "confidentiality_indicator": EXTERNAL_INDICATOR,
            "confidentiality_warning": EXTERNAL_WARNING,
            "sent_at": utc_now_iso(),
        })
        dispatch = self.ctx.communications.dispatch_external_gateway(
            external_address=external_address,
            gateway_envelope=gateway_payload,
        )
        self.ctx.storage.put(
            f"gateway_sent_{mail_id}",
            {
                "mail_id": mail_id,
                "external_address": external_address,
                "subject": subject,
                "confidentiality_indicator": EXTERNAL_INDICATOR,
                "confidentiality_warning": EXTERNAL_WARNING,
                "gateway_dispatch_id": dispatch["gateway_dispatch_id"],
            },
        )
        return {
            "mail_id": mail_id,
            "gateway_dispatch_id": dispatch["gateway_dispatch_id"],
            "external_address": external_address,
            "confidentiality_indicator": EXTERNAL_INDICATOR,
            "confidentiality_warning": EXTERNAL_WARNING,
            "boundary": "external_conventional_gateway",
        }

    def send_mail(
        self,
        recipient: str,
        subject: str,
        body: str,
        via_external_gateway: bool = False,
        allow_unencrypted_external_gateway: bool = False,
    ) -> dict[str, Any]:
        """Unified dual-boundary entrypoint enforcing strict non-downgrade."""
        internal_id = self._resolve_internal_member_id(recipient)
        if internal_id is not None:
            if via_external_gateway:
                raise SilentDowngradeError(
                    f"Cannot route federated identity '{internal_id}' through unencrypted external gateway"
                )
            return self.send_internal_mail(internal_id, subject, body)
        return self.send_external_gateway_mail(
            external_address=recipient,
            subject=subject,
            body=body,
            allow_unencrypted_external_gateway=allow_unencrypted_external_gateway,
        )

    def fetch_inbox(self, operator_id: str | None = None) -> list[dict[str, Any]]:
        """Verify signatures and decrypt all internal E2EE messages from a surviving operator."""
        deliveries = self.ctx.communications.receive_messages(operator_id=operator_id)
        messages: list[dict[str, Any]] = []
        for delivery in deliveries:
            envelope = delivery["envelope"]
            aad_ctx = envelope.get("aad_context", {})
            if aad_ctx.get("app_id") != APP_ID:
                continue
            plaintext_bytes = self.ctx.identity.decrypt_from_member(envelope)
            mail = json.loads(plaintext_bytes.decode("utf-8"))
            mail["delivery_id"] = delivery["message_id"]
            mail["confidentiality_indicator"] = INTERNAL_INDICATOR
            self.ctx.storage.put(f"inbox_{mail['mail_id']}", mail)
            messages.append(mail)
        return messages
