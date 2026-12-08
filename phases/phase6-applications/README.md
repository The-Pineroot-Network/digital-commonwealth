# Phase 6: Application ecosystem (disposable reference SDK and extensions)

**Status:** Disposable Phase 6 extensibility validation across all three Round 4 finalist adapters (**Pear / Hypercore** ratified as primary foundation in ADR 0001, **Urbit** retained as optional companion bridge and **Freenet** preserved for migration portability). No hosting provider, legal structure or permanent member application has been selected.

**Companion documents:** [01 — Philosophical and Technical Foundation](../../docs/digital-commonwealth-foundation.md) · [02 — Platform and Launch Requirements](../../docs/digital-commonwealth-platform-requirements.md) · [04 — Threat Model and Architectural Invariants](../../docs/digital-commonwealth-threat-model.md) · [06 — Finalist Architecture Comparison](../../research/digital-commonwealth-finalist-comparison.md) · [07 — Foundational Architecture Decision Record](../../adr/0001-foundational-architecture-decision.md) · [Next Steps and Development Roadmap](../../research/digital-commonwealth-next-steps.md)

## 1. Purpose and boundary

Under [02 — Platform and Launch Requirements (§VI–§VII)](../../docs/digital-commonwealth-platform-requirements.md) and the governing policy (**adopt first, compose where necessary, build only where justified**), [07 — Foundational Architecture Decision Record](../../adr/0001-foundational-architecture-decision.md) ratified **Pear / Hypercore** as the primary foundation. Permanent member applications remain unselected pending Tier 0 hardening and Phase 1 WAN validation.

This directory holds a disposable prototype runtime ([cw_sdk.py](cw_sdk.py)) and three isolated reference community extensions ([apps/cw_mail.py](apps/cw_mail.py), [apps/cw_channels.py](apps/cw_channels.py) and [apps/cw_git_publish.py](apps/cw_git_publish.py)). Every module uses only the Python 3 standard library, the `git` CLI and the `openssl` CLI. No extension touches raw backend internals; every capability call passes through `AppContext` and `AuthorizationAPI` enforcement.

## 2. Finalist-portable 8-API reference builder SDK

`cw_sdk.py` implements all eight functional contracts defined in [02 §VI](../../docs/digital-commonwealth-platform-requirements.md) over three pluggable Round 4 finalist adapters (`FreenetBackendAdapter`, `PearBackendAdapter` and `UrbitBackendAdapter`), each operating across independent autonomous nodes (`operator-a`, `operator-b` and `operator-c`).

| Capability API | Contract and enforcement in `cw_sdk.py` | Freenet (`Track A`) | Pear / Hypercore (`Track B`) | Urbit (`Track C`) |
|---|---|---|---|---|
| `IdentityAPI` | Ed25519 signing, X25519+HKDF-SHA256+ChaCha20-Poly1305 E2EE and key-independent membership checks | `freenet:delegate:<id>:<pub>` client vault identity | `pear://<feed>/<id>` Ed25519/X25519 profile | Synthetic `@p` ship identity over self-hosted Azimuth metadata |
| `AuthorizationAPI` | Explicit user-approved narrow scopes (`user_confirmed=True`) and immediate revocation without disrupting unrelated apps | Client-enforced scope ledger mapped to contract write rules | Local runtime scope ledger aligned with co-steward grants | Local runtime scope ledger aligned with Gall agent boundaries |
| `StorageAPI` | Per-`(member_id, app_id)` sandboxed namespaces with HKDF-derived ChaCha20-Poly1305 encryption at rest | Content-addressed WASM contract slots (`public_get_readable=True`) | Hypercore Merkle-hashed append sequences under 2-of-3 quorum | Clay desk paths (`/cw/ns/<member>/<app>/<key>`) |
| `CommunicationsAPI` | Application-scoped mailbox delivery across operators plus explicitly consented external gateway logging | Client-AEAD envelopes carried over peer storage | Noise-modeled peer mailbox delivery with AEAD payloads | Ames-modeled ship-to-ship encrypted delivery |
| `PublishingAPI` | Signed public feeds, opt-in archive posts and SHA-256 + Ed25519 verified binary artifacts | Signed public contract state and artifact records | Replicated Hypercore feed items and verified artifacts | Signed Clay/desk public records and verified artifacts |
| `FederationAPI` | Operator discovery, state synchronization and continued service after `operator-a` removal | Multi-peer gateway replication across surviving nodes | 2-of-3 co-steward peer synchronization across survivors | Self-hosted Azimuth/star peer synchronization without `urbit.org` |
| `EventAPI` | Scoped `emit` and `subscribe` with delivery-time revocation enforcement | Local SDK event bus gated by active `events:subscribe` grants | Local SDK event bus gated by active `events:subscribe` grants | Local SDK event bus gated by active `events:subscribe` grants |
| `ApplicationDiscoveryAPI` | Non-gatekept third-party Ed25519 manifest publishing, signature filtering and optional peer attestations | Signed contract manifests (`endorsed_by_founder=False`) | Signed `pear://` manifests (`endorsed_by_founder=False`) | Signed Clay desk manifests (`endorsed_by_founder=False`) |

`CommonwealthRuntime.export_member_data` exports a member's public identity record, grant history, per-application decrypted namespaces, mailbox records and authored publications to portable JSON and a `.tar.gz` archive. It excludes private keys by default and includes them only when `include_private_keys=True`.

## 3. Disposable reference community extensions

Each extension below is a disposable architectural probe validating [02 §VII](../../docs/digital-commonwealth-platform-requirements.md) across all three finalist backends.

| Extension | File | Requirement validated (`02 §VII`) | Policy invariant enforced | Freenet, Pear and Urbit parity |
|---|---|---|---|---|
| Dual-boundary encrypted mail | [apps/cw_mail.py](apps/cw_mail.py) | Internal E2EE federated correspondence and optional external gateway | Internal federated addresses raise `SilentDowngradeError` on any gateway route; external addresses require `allow_unencrypted_external_gateway=True` and emit `UNENCRYPTED_EXTERNAL_GATEWAY` warnings | Verified across all three adapters in [test_phase6.py](test_phase6.py) |
| Private channels vs public archives | [apps/cw_channels.py](apps/cw_channels.py) | Private encrypted group channels separated from opt-in public knowledge archives | Private channels default to `non_indexable=True` and `prohibit_ai_training=True`; repurposing or AI-training export raises `ArchivePolicyError`; public archives require explicit notice acknowledgment | Verified across all three adapters in [test_phase6.py](test_phase6.py) |
| Signed feeds and Git bundles | [apps/cw_git_publish.py](apps/cw_git_publish.py) | Signed publishing feeds and decentralized Git exchange without a central forge | Real `git bundle create`, SHA-256 + Ed25519 manifest verification, `git bundle verify` and `git clone` survive removal of founding `operator-a` | Verified across all three adapters in [test_phase6.py](test_phase6.py) |

## 4. Verification

Run the standard-library test suite and the repository Markdown link checker from the repository root:

```bash
python3 -B -m unittest discover -s phases/phase6-applications -p 'test_*.py'
python3 -B tests/tools/check_markdown_links.py phases/phase6-applications/README.md
```

The suite verifies RFC 8439 AEAD vectors, static AST backend-isolation checks, all eight SDK APIs and cross-app storage namespace isolation. It tests `cw_mail` E2EE plus anti-downgrade refusal, `cw_channels` private encryption plus anti-repurposing blocks and `cw_git_publish` real `git` bundle creation and cloning after founder removal. It also exercises non-gatekept third-party discovery, isolated capability revocation and portable member data export across Freenet, Pear / Hypercore and Urbit.

**Validate the extension contracts first; commit permanent applications only after Tier 0 hardening and WAN drills pass.**
