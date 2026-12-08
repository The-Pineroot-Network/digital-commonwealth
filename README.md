# Digital Commonwealth

**Status:** Foundational architecture ratified ([07 — ADR 0001](adr/0001-foundational-architecture-decision.md) Accepted 2026-12-07): **Pear `3.8.0` / Hypercore `11.41.2` (`Track B — Compose`)** with the portable Ed25519 2-of-3 co-steward charter, GF(256) Shamir recovery and ChaCha20-Poly1305 AEAD layer is enacted as the primary foundation, paired with an optional **Urbit `%commonwealth` Clay companion bridge** and optional **Nostr** public signed-event feeds. Hosting providers, legal structure and permanent member service commitments remain open; no hosting provider, legal structure or permanent member application has been selected.

## Abstract (TL;DR)

- **Mission & Institutional Design:** The Digital Commonwealth is an invitation-only, noncommercial, nonpartisan community and indie hacker builder network grounded in classical liberal principles ([01 — Foundation](docs/digital-commonwealth-foundation.md)) and engineered so that the community never depends on — and cannot be captured or shut down by — any single country, government, corporation, cloud host, domain registry, administrator or founder ([04 — Threat Model](docs/digital-commonwealth-threat-model.md)).
- **What We Are Building On ([07 — ADR 0001](adr/0001-foundational-architecture-decision.md)):** Following multi-node founder-deletion and DNS-denial trials across six decentralized platforms (archived in [Foundational Research Archive & Battle of the Bands](research/README.md)), the Commonwealth builds on **Pear `3.8.0` / Hypercore `11.41.2` (`Bare 1.40.0`)** under `100%` permissive licenses (`Apache-2.0`, `MIT` and `ISC`), composed with a ~`300`-line portable **Ed25519 2-of-3 co-steward charter, GF(256) Shamir 2-of-3 social key recovery and X25519 + ChaCha20-Poly1305 end-to-end encryption layer**, paired with an optional **Urbit `%commonwealth` Clay clubhouse bridge** for peers on Urbit ships and optional **Nostr** signed-event public announcements.
- **Current Implementation & Next Steps ([commonwealth/](commonwealth/README.md) & [09 — Services Roadmap](docs/digital-commonwealth-services-roadmap.md)):** Tiers 0, 1 and 2 are implemented in JavaScript on locked Holepunch primitives (`32/32` passing multi-node tests) inside [commonwealth/](commonwealth/README.md), covering the charter, numeric `HyperDHT` / `Hyperswarm` mesh, zero-knowledge `BlindMirrorStore`, 8-capability Builder SDK, `cw` CLI, encrypted Channels & opt-in Knowledge Archives, blind-mirrored `[INTERNAL-E2EE]` Mail, decentralized `git bundle` / `pear://` package exchange and Urbit/Nostr bridges. Execution now moves to live 3-operator public WAN survival drills across temporary VPS hosts ([Issue #1](https://github.com/a-schaefers/digital-commonwealth/issues/1)), while 3-participant consenting Test 12 usability observations sit in the backlog ([Issue #2](https://github.com/a-schaefers/digital-commonwealth/issues/2)).

## Founding Doctrine & Project Brief

The Digital Commonwealth separates durable constitutional principles ([01](docs/digital-commonwealth-foundation.md)) from platform requirements ([02](docs/digital-commonwealth-platform-requirements.md)), threat boundaries ([04](docs/digital-commonwealth-threat-model.md)), multi-operator validation drills ([08](docs/digital-commonwealth-reference-deployment.md)) and phased community services ([09](docs/digital-commonwealth-services-roadmap.md)). Every architectural mechanism directly enforces one of the five sovereignty pillars:

| Sovereignty Pillar (`01`) | Architectural Mechanism in the Commonwealth |
|---|---|
| `1. Civic & Philosophical Charter` | Invitation-only trust admission via single-use zero-PII `cw-invite:v0:` tokens, 2-of-3 co-steward `CharterLedger` governance and a dissent-protected `DueProcessLedger` forbidding ideological revocations |
| `2. Cryptographic Sovereignty` | Member-held RFC 8032 Ed25519 and X25519 keys, bounded device subkeys, GF(256) Shamir 2-of-3 social recovery, HKDF unlinkable personas and zero-plaintext `BlindMirrorStore` AEAD envelopes |
| `3. Infrastructure & Data Sovereignty` | Provider-independent deployment across autonomous operators, open `Hypercore` / `git bundle` data formats and encrypted `scrypt` + ChaCha20-Poly1305 cold backup and restore |
| `4. Institutional Founder-Independence` | Validated survival past permanent `Founder A` key and disk destruction plus conventional DNS loss, with post-founder onboarding and signed `pear://` app replication across surviving operators |
| `5. Network Sovereignty & Privacy` | `libudx` UDP hole-punching, Noise-authenticated `Hyperswarm` streams and zero-knowledge `blind-relay` CGNAT traversal, with optional Tier 3 Tor, I2P or Veilid IP-privacy adapters |

Three operating rules from [02 — Platform and Launch Requirements](docs/digital-commonwealth-platform-requirements.md) govern both member onboarding and builder extension:

- **One Network, Two Experiences:** Ordinary members onboard via single-use zero-PII `cw-invite:v0:` invitations without mandatory legal names, phone numbers or sysadmin expertise, while builders extend the same network using familiar JavaScript and TypeScript.
- **Identity Separated from Membership:** Cryptographic identity (`Ed25519`), Commonwealth membership, narrow per-app capability grants and operator authority are decoupled — revoking a membership or app scope never destroys a person's identity or historical signatures.
- **Minimal Foundation, Community Ecosystem:** *"Adopt first, compose where necessary, build only where justified."* The founding organization maintains only the charter, recovery and 8-capability SDK while community developers publish applications over non-gatekept `pear://` feeds.

## Architecture & Active Software Stack (`commonwealth/`)

```mermaid
flowchart TD
    M["Members & Indie Builders"] --> T1["Tier 1 Services (Channels & Opt-In Archives, Internal E2EE Mail, Git & pear:// Exchange)"]
    A["Allied Peers (Urbit Ships & Nostr Readers)"] --> T2["Tier 2 Bridges (Urbit %commonwealth Clay Desk, Nostr BIP-340 Public Exporter)"]
    T1 --> SDK["@commonwealth/sdk (8 Sandboxed Capabilities: Identity, Authz, Storage, Comms, Publishing, Federation, Event, Discovery)"]
    T2 --> SDK
    SDK --> CH["@commonwealth/charter (Portable Ed25519, 2-of-3 Co-Stewards, Shamir Recovery, ChaCha20-Poly1305)"]
    SDK --> MS["@commonwealth/mesh (Hypercore 11.41.2, Hyperswarm 4.17.2, HyperDHT 6.37.0, Zero-Knowledge BlindMirrorStore)"]
    CH --> OP["Autonomous Operators (Independent Hosts & ASNs, DNS-Free Numeric Contact Bundles)"]
    MS --> OP
```

| Workspace Module | Tier & Role | Core Capabilities |
|---|---|---|
| [commonwealth/packages/charter/](commonwealth/packages/charter/index.js) | `@commonwealth/charter` — Tier `0.2` | Portable Ed25519/X25519 identities, device subkeys, GF(256) Shamir 2-of-3 social recovery, HKDF personas, `cw-invite:v0:` tokens, 2-of-3 `CharterLedger` and `DueProcessLedger` |
| [commonwealth/packages/mesh/](commonwealth/packages/mesh/index.js) | `@commonwealth/mesh` — Tier `0.1` | Numeric `HyperDHT` / `Hyperswarm` Noise mesh, zero-knowledge `BlindMirrorStore`, DNS-free signed `ContactBundle`, encrypted cold backup/restore and 4 survival drills |
| [commonwealth/packages/sdk/](commonwealth/packages/sdk/index.js) | `@commonwealth/sdk` — Tier `0.3` | 8-capability sandboxed runtime (`identity`, `authorization`, `storage`, `communications`, `publishing`, `federation`, `event` and `applicationDiscovery`) plus `pear://` verification |
| [commonwealth/cli/](commonwealth/cli/cw.js) | `cw` CLI — Tier `0.2` | Zero-dependency member, steward and operator CLI (`init-stewards`, `invite`, `onboard`, `recover`, `contact-verify`, `backup`, `restore`, `record-test12` and `drills`) |
| [commonwealth/services/](commonwealth/services/index.js) | Tier 1 Community Services | `ChannelsService` (E2EE rooms and opt-in public knowledge archives), `MailService` (`[INTERNAL-E2EE]` anti-downgrade mail) and `GitExchangeService` (`git bundle` / `pear://` exchange) |
| [commonwealth/bridges/](commonwealth/bridges/index.js) | Tier 2 Companion Bridges | Urbit `%commonwealth` Clay desk bridge (`@p` bidirectional Ed25519 attestations and `commonwealth-bridge.hoon`) and pure BIP-340 Schnorr NIP-01 Nostr public announcement exporter |

### Quickstart

```bash
cd commonwealth
npm test
npm run drills
node cli/cw.js --help
```

## Roadmap & Active Milestones

Project milestones follow the post-ratification execution plan in [09 — Community Services Architecture and Implementation Roadmap](docs/digital-commonwealth-services-roadmap.md) and [Next Steps Roadmap](research/digital-commonwealth-next-steps.md):

| Milestone | Status & Reference |
|---|---|
| Foundational Research & ADR 0001 Ratification | **Completed** — [Research Archive](research/README.md) · [ADR 0001](adr/0001-foundational-architecture-decision.md) |
| Tier 0 Core Substrate, 8-Capability SDK & `cw` CLI | **Implemented & verified locally — `24/24` tests** ([commonwealth/](commonwealth/README.md)) |
| Tier 1 Founding Cohort Services: Channels, Mail & Git/`pear://` | **Implemented & verified locally — `4/4` multi-node tests** ([commonwealth/services/](commonwealth/services/index.js)) |
| Tier 2 Companion Bridges: Urbit `%commonwealth` & Nostr NIP-01 | **Implemented & verified locally — `4/4` tests** ([commonwealth/bridges/](commonwealth/bridges/index.js)) |
| Live 3-Operator Public WAN & NAT Survival Drill | **Active next step** — [Issue #1](https://github.com/a-schaefers/digital-commonwealth/issues/1) · [08 — Reference Deployment](docs/digital-commonwealth-reference-deployment.md) |
| Consenting 3-Participant Test 12 Onboarding Check | **Backlogged** — [Issue #2](https://github.com/a-schaefers/digital-commonwealth/issues/2) · [08 §6](docs/digital-commonwealth-reference-deployment.md) |
| Tier 3 Community-Built Ecosystem Extensions | **Open / Deferred** — external SMTP gateway, voice/video/Keet interop, `Hyperdrive` vaults, long-form publishing and Tor/I2P/Veilid privacy transports |

## Repository Map & Document Index

### Core Founding & Architecture Documents (`docs/` & `adr/`)

| Document | Purpose |
|---|---|
| [01 — Philosophical and Technical Foundation](docs/digital-commonwealth-foundation.md) | Principles, five sovereignty pillars and operational doctrine |
| [02 — Platform and Launch Requirements](docs/digital-commonwealth-platform-requirements.md) | Member and builder experience, evaluation criteria and 8-capability contract |
| [04 — Threat Model and Architectural Invariants](docs/digital-commonwealth-threat-model.md) | Assets, trust boundaries and survival conditions |
| [07 — Foundational Architecture Decision Record](adr/0001-foundational-architecture-decision.md) | **Accepted (2026-12-07):** Pear / Hypercore + portable Ed25519 charter + Urbit companion bridge |
| [08 — Reference Deployment Specification](docs/digital-commonwealth-reference-deployment.md) | Multi-operator WAN survival drills (`Profile B1` primary) and Test 12 usability protocol |
| [09 — Community Services Architecture and Implementation Roadmap](docs/digital-commonwealth-services-roadmap.md) | Post-ratification Tier 0–3 community services architecture and phased execution plan |
| [Static Launch Portal (`site/`)](site/index.html) | Offline zero-external-asset HTML5 launch portal ([live mirror](https://a-schaefers.github.io/digital-commonwealth/)) |

### Historical Research Study & Experimental Archive (`research/`, `lab/`, `results/`, `phases/`)

| Record | Purpose |
|---|---|
| [Foundational Technology Research Archive & Battle of the Bands](research/README.md) | Complete historical candidate scorecard, track breakdown and 10-category Battle of the Bands |
| [03 — Round 2 Foundational Technology Assessment](research/digital-commonwealth-round-2-research.md) | Provisional scores, candidate shortlist and original acceptance worksheet |
| [05 — Round 3 Experimental Research](research/digital-commonwealth-round-3-research.md) | Isolated multi-node experimental evidence and 12-test matrix |
| [06 — Finalist Architecture Comparison](research/digital-commonwealth-finalist-comparison.md) | Three-finalist comparison, WAN/CGNAT analysis and Battle of the Bands record |
| [Component License Inventory](research/component-licenses.md) | Gate 2 complete transitive license audit across candidate runtimes and SDKs |
| [Next Steps and Development Roadmap](research/digital-commonwealth-next-steps.md) | Project stage progression and post-ratification execution backlog |

Candidate lab fixtures (`lab/`), experimental transcripts (`results/`), finalist-portable Phase 1–6 reference prototypes (`phases/`) and disabled manual-dispatch `.github/workflows/` are preserved in place for full historical reproducibility.

**Trust the mathematics. Verify the software. Make the infrastructure disposable.**
