# Digital Commonwealth

## Abstract (TL;DR)

- **Mission and institutional design:** The Digital Commonwealth is an invitation-only, noncommercial, nonpartisan community and indie builder network grounded in classical liberal principles ([01 — Foundation](docs/digital-commonwealth-foundation.md)). The community can run without any single country, government, corporation, cloud host, domain registry, administrator or founder, and none of them can capture or shut it down ([04 — Threat Model](docs/digital-commonwealth-threat-model.md)).
- **What we are building on ([07 — ADR 0001](adr/0001-foundational-architecture-decision.md), [10 — ADR 0002](adr/0002-monorepo-portable-ci-and-bootstrap-infrastructure.md), [11 — Infrastructure Portability Research](research/digital-commonwealth-infrastructure-portability-research.md) and [12 — ADR 0003](adr/0003-host-network-linux-operators-and-serverless-removal.md)):** Multi-node founder-deletion and DNS-denial trials tested six platforms ([Research Archive](research/README.md)). The Commonwealth builds on **Pear `3.8.0` and Hypercore `11.41.2` (`Bare 1.40.0`)** under `100%` permissive licenses (`Apache-2.0`, `MIT` and `ISC`). A ~`300`-line portable layer adds an Ed25519 2-of-3 co-steward charter, GF(256) Shamir 2-of-3 social key recovery and X25519 plus ChaCha20-Poly1305 correspondence encryption. Peers can also connect through an optional **Urbit `%commonwealth` Clay bridge** or **Nostr** public feeds. Under [10 — ADR 0002](adr/0002-monorepo-portable-ci-and-bootstrap-infrastructure.md), one core recovery monorepo bundles docs, `commonwealth/` and seven-shard CI (`scripts/run-shard.sh`). Under [12 — ADR 0003](adr/0003-host-network-linux-operators-and-serverless-removal.md), operators deploy onto any `$0` home bare-metal machine or `$5` Linux VPS with zero Docker or serverless layers. Each host runs declarative NixOS (`flake.nix`, `nixos-anywhere` and custom ISO) or plain `systemd` (`deploy/`, `scripts/bootstrap-operator.sh`).
- **Current implementation and next steps ([commonwealth/](commonwealth/README.md) and [09 — Services Roadmap](docs/digital-commonwealth-services-roadmap.md)):** [commonwealth/](commonwealth/README.md) implements Tiers 0, 1 and 2 in JavaScript on locked Holepunch primitives and passes `32/32` multi-node tests. Tier 0 provides the charter, numeric `HyperDHT` and `Hyperswarm` mesh, zero-knowledge `BlindMirrorStore`, 8-capability Builder SDK and `cw` CLI. Tiers 1 and 2 add encrypted channels, opt-in knowledge archives, blind-mirrored `[INTERNAL-E2EE]` mail, `git bundle` and `pear://` package exchange, plus Urbit and Nostr bridges. Execution now moves to live 3-operator public WAN survival drills across temporary VPS hosts ([Issue #1](https://github.com/a-schaefers/digital-commonwealth/issues/1)), while 3-participant consenting Test 12 usability observations sit in the backlog ([Issue #2](https://github.com/a-schaefers/digital-commonwealth/issues/2)).

## Founding doctrine and project brief

The Digital Commonwealth separates constitutional principles ([01](docs/digital-commonwealth-foundation.md)) from platform requirements ([02](docs/digital-commonwealth-platform-requirements.md)) and threat boundaries ([04](docs/digital-commonwealth-threat-model.md)). Reference drills ([08](docs/digital-commonwealth-reference-deployment.md)) and phased services ([09](docs/digital-commonwealth-services-roadmap.md)) sit above that core. Every architectural mechanism enforces one of five sovereignty pillars:

| Sovereignty pillar (`01`) | Architectural mechanism in the Commonwealth |
|---|---|
| `1. Civic and philosophical charter` | Invitation-only trust admission via single-use zero-PII `cw-invite:v0:` tokens, 2-of-3 co-steward `CharterLedger` governance and a dissent-protected `DueProcessLedger` forbidding ideological revocations |
| `2. Cryptographic sovereignty` | Member-held RFC 8032 Ed25519 and X25519 keys, bounded device subkeys, GF(256) Shamir 2-of-3 social recovery, HKDF unlinkable personas and zero-plaintext `BlindMirrorStore` AEAD envelopes |
| `3. Infrastructure and data sovereignty` | Provider-independent deployment across autonomous operators, open `Hypercore` and `git bundle` data formats and encrypted `scrypt` plus ChaCha20-Poly1305 cold backup and restore |
| `4. Institutional founder-independence` | Validated survival past permanent `Founder A` key and disk destruction plus conventional DNS loss, with post-founder onboarding and signed `pear://` app replication across surviving operators |
| `5. Network sovereignty and privacy` | `libudx` UDP hole-punching, Noise-authenticated `Hyperswarm` streams and zero-knowledge `blind-relay` CGNAT traversal, with optional Tier 3 Tor, I2P or Veilid IP-privacy adapters |

Three operating rules from [02 — Platform and Launch Requirements](docs/digital-commonwealth-platform-requirements.md) govern both member onboarding and builder extension:

- **One network, two experiences:** Ordinary members onboard with a single-use `cw-invite:v0:` invitation and no mandatory legal name, phone number or sysadmin setup. Builders can extend the network in any language (Rust, C, Go, Zig, Python, Hoon or JavaScript) through the open JSON capability contracts ([capabilities-v0.json](phases/phase3-public-launch/specs/capabilities-v0.json)), local IPC or native Bare C addons.
- **Identity separated from membership:** Cryptographic identity (`Ed25519`), Commonwealth membership, narrow per-app capability grants and operator authority stay separate. Revoking a membership or app scope never destroys a person's identity or historical signatures.
- **Small foundation, community ecosystem:** *"Adopt first, compose where necessary, build only where justified."* The founding organization maintains only the charter, recovery and 8-capability SDK, while community developers publish applications over non-gatekept `pear://` feeds.

## Architecture and active software stack (`commonwealth/`)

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

| Workspace module | Tier and role | Core capabilities |
|---|---|---|
| [commonwealth/packages/charter/](commonwealth/packages/charter/index.js) | `@commonwealth/charter` (Tier `0.2`) | Portable Ed25519 and X25519 identities, device subkeys, GF(256) Shamir 2-of-3 social recovery, HKDF personas, `cw-invite:v0:` tokens, 2-of-3 `CharterLedger` and `DueProcessLedger` |
| [commonwealth/packages/mesh/](commonwealth/packages/mesh/index.js) | `@commonwealth/mesh` (Tier `0.1`) | Numeric `HyperDHT` and `Hyperswarm` Noise mesh, zero-knowledge `BlindMirrorStore`, DNS-free signed `ContactBundle`, encrypted cold backup/restore and four survival drills |
| [commonwealth/packages/sdk/](commonwealth/packages/sdk/index.js) | `@commonwealth/sdk` (Tier `0.3`) | 8-capability sandboxed runtime (`identity`, `authorization`, `storage`, `communications`, `publishing`, `federation`, `event` and `applicationDiscovery`) plus `pear://` verification |
| [commonwealth/cli/](commonwealth/cli/cw.js) | `cw` CLI (Tier `0.2`) | Zero-dependency member, steward and operator CLI (`init-stewards`, `invite`, `onboard`, `recover`, `contact-verify`, `backup`, `restore`, `record-test12` and `drills`) |
| [commonwealth/services/](commonwealth/services/index.js) | Tier 1 community services | `ChannelsService` (E2EE rooms and opt-in public knowledge archives), `MailService` (`[INTERNAL-E2EE]` anti-downgrade mail) and `GitExchangeService` (`git bundle` and `pear://` exchange) |
| [commonwealth/bridges/](commonwealth/bridges/index.js) | Tier 2 companion bridges | Urbit `%commonwealth` Clay desk bridge (`@p` bidirectional Ed25519 attestations and `commonwealth-bridge.hoon`) and pure BIP-340 Schnorr NIP-01 Nostr public announcement exporter |
| [flake.nix](flake.nix) · [nix/](nix/module.nix) | NixOS operator flake (`ADR 0003`) | Hermetic `importNpmLock` and `autoPatchelfHook` package, hardened `services.commonwealth-operator` module, `disko` layout, `commonwealth-operator` bootstrap, `commonwealth-operator-starlink` outbound-only CGNAT/backup profile and `commonwealth-operator-iso` target |
| [deploy/](deploy/README.md) | Fallback operator packaging (`ADR 0003`) | Operator deployment runbook and zero-Docker `systemd` / `cloud-init` fallback (`deploy/` and `scripts/bootstrap-operator.sh`) |
| [terraform/](terraform/README.md) | Repository guardrails (`ADR 0002` / `ADR 0003`) | GitHub repository guardrails (`ADR 0002` / `ADR 0003`): declarative `main` branch ruleset, secret scanning and push protection in `github.tf` |
| [scripts/run-shard.sh](scripts/run-shard.sh) | Portable CI (`ADR 0002`) | Host-agnostic seven-shard verification runner wrapped by `.github/workflows/ci.yml` |

### Quickstart

```bash
cd commonwealth
npm test
npm run drills
node cli/cw.js --help
```

## Roadmap and active milestones

Project milestones follow the post-ratification execution plan in [09 — Community Services Architecture and Implementation Roadmap](docs/digital-commonwealth-services-roadmap.md) and [Next Steps Roadmap](research/digital-commonwealth-next-steps.md). Hosting providers, legal structure and permanent member applications remain open:

| Milestone | Status and reference |
|---|---|
| Foundational research and ADR 0001 ratification | **Completed** ([Research Archive](research/README.md), [ADR 0001](adr/0001-foundational-architecture-decision.md)) |
| Core monorepo, portable 7-shard CI and declarative NixOS operator packaging | **Completed** ([ADR 0002](adr/0002-monorepo-portable-ci-and-bootstrap-infrastructure.md), [ADR 0003](adr/0003-host-network-linux-operators-and-serverless-removal.md), [flake.nix](flake.nix), [deploy/](deploy/README.md)) |
| Tier 0 core substrate, 8-capability SDK and `cw` CLI | **Implemented and verified locally (`24/24` tests)** ([commonwealth/](commonwealth/README.md)) |
| Tier 1 founding cohort services: channels, mail and Git/`pear://` | **Implemented and verified locally (`4/4` multi-node tests)** ([commonwealth/services/](commonwealth/services/index.js)) |
| Tier 2 companion bridges: Urbit `%commonwealth` and Nostr NIP-01 | **Implemented and verified locally (`4/4` tests)** ([commonwealth/bridges/](commonwealth/bridges/index.js)) |
| Live 3-operator public WAN and NAT survival drill | **Active next step** ([Issue #1](https://github.com/a-schaefers/digital-commonwealth/issues/1), [08 — Reference Deployment](docs/digital-commonwealth-reference-deployment.md)) |
| Day-to-day interactive member client (channels, mail and Git) | **Queued after WAN drill:** terminal or local `127.0.0.1` client atop `@commonwealth/sdk` and [commonwealth/services/](commonwealth/services/index.js) |
| Consenting 3-participant Test 12 onboarding check | **Backlogged** ([Issue #2](https://github.com/a-schaefers/digital-commonwealth/issues/2), [08 §6](docs/digital-commonwealth-reference-deployment.md)) |
| Tier 3 community-built ecosystem extensions | **Open / Deferred:** external SMTP gateway and vanity DNS ([Clearnet Gateway and Legacy Services](docs/future-legacy-services.md)), voice/video/Keet interop, `Hyperdrive` vaults, long-form publishing and Tor, I2P or Veilid privacy transports |

### Immediate next steps

1. **Prove live three-operator WAN and Starlink CGNAT survival ([Issue #1](https://github.com/a-schaefers/digital-commonwealth/issues/1), [11 §7](research/digital-commonwealth-infrastructure-portability-research.md)):** Provision the two proposed public NixOS bootstrap VPS hosts (`OVHcloud US` and `Hetzner Europe`). Connect the home dedicated NixOS server outbound over Starlink CGNAT (`--outbound-only`), then run all four [08 §5](docs/digital-commonwealth-reference-deployment.md) survival drills including permanent Node A destruction.
2. **Ship the interactive member client:** Wire [commonwealth/services/](commonwealth/services/index.js) (`ChannelsService`, `MailService` and `GitExchangeService`) into a daily-driver terminal client or local `127.0.0.1` loopback UI over `@commonwealth/sdk`. Invited founding members can then chat, exchange `[INTERNAL-E2EE]` mail and push or pull `git bundle` repositories.
3. **Backlogged post-cohort items:** Run the three-participant consenting Test 12 usability check ([Issue #2](https://github.com/a-schaefers/digital-commonwealth/issues/2)). Evaluate optional clearnet signpost or legacy SMTP gateway utilities ([docs/future-legacy-services.md](docs/future-legacy-services.md)) only after the DNS-free network runs daily.

## Repository map and document index

### Core founding and architecture documents (`docs/` and `adr/`)

| Document | Purpose |
|---|---|
| [01 — Philosophical and Technical Foundation](docs/digital-commonwealth-foundation.md) | Principles, five sovereignty pillars and operational doctrine |
| [02 — Platform and Launch Requirements](docs/digital-commonwealth-platform-requirements.md) | Member and builder experience, evaluation criteria and 8-capability contract |
| [04 — Threat Model and Architectural Invariants](docs/digital-commonwealth-threat-model.md) | Assets, trust boundaries and survival conditions |
| [07 — Foundational Architecture Decision Record](adr/0001-foundational-architecture-decision.md) | **Accepted (2026-12-07):** Pear and Hypercore with portable Ed25519 charter and Urbit companion bridge |
| [08 — Reference Deployment Specification](docs/digital-commonwealth-reference-deployment.md) | Multi-operator WAN survival drills (`Profile B1` primary) and Test 12 usability protocol |
| [09 — Community Services Architecture and Implementation Roadmap](docs/digital-commonwealth-services-roadmap.md) | Post-ratification Tier 0–3 community services architecture and phased execution plan |
| [10 — Monorepo, Portable CI and Replaceable Bootstrap Infrastructure Decision Record](adr/0002-monorepo-portable-ci-and-bootstrap-infrastructure.md) | **Accepted (2026-12-07; Section 4 superseded by ADR 0003):** Core recovery monorepo, `README.md` front page, `scripts/run-shard.sh` seven-shard CI and `terraform/github.tf` guardrails |
| [12 — Host-Network Linux Operator Packaging and Serverless Tier Removal Decision Record](adr/0003-host-network-linux-operators-and-serverless-removal.md) | **Accepted (2026-12-08):** Applies Gate 0 raw UDP eligibility, retires Cloudflare Workers, D1 and R2 plus Docker tiers and enacts declarative NixOS primary packaging with plain `systemd` fallback |
| [Clearnet Gateway, CI Hosting and Deferred Legacy Services](docs/future-legacy-services.md) | Analysis of GitHub mirror/CI strategy, disposable clearnet signpost domains and Amazon SES versus self-hosted NSD/Unbound |

### Historical research study and experimental archive (`research/`, `lab/`, `results/`, `phases/`)

| Record | Purpose |
|---|---|
| [Foundational Technology Research Archive and Battle of the Bands](research/README.md) | Historical candidate scorecard, track breakdown and 10-category Battle of the Bands |
| [03 — Round 2 Foundational Technology Assessment](research/digital-commonwealth-round-2-research.md) | Provisional scores, candidate shortlist and original acceptance worksheet |
| [05 — Round 3 Experimental Research](research/digital-commonwealth-round-3-research.md) | Isolated multi-node experimental evidence and 12-test matrix |
| [06 — Finalist Architecture Comparison](research/digital-commonwealth-finalist-comparison.md) | Three-finalist comparison, WAN/CGNAT analysis and Battle of the Bands record |
| [Component License Inventory](research/component-licenses.md) | Gate 2 transitive license audit across candidate runtimes and SDKs |
| [11 — Infrastructure Portability, Simplicity and Deployment Architecture Research](research/digital-commonwealth-infrastructure-portability-research.md) | Gate 0 raw-UDP audit, NixOS versus container/VPS stack pros and cons and US, European and Starlink CGNAT hosting evaluation |
| [Next Steps and Development Roadmap](research/digital-commonwealth-next-steps.md) | Project stage progression and post-ratification execution backlog |

Active pull-request verification runs across seven parallel shards (`repo-integrity`, `infra-and-operator`, `charter-and-cli`, `mesh-and-drills`, `sdk`, `services-and-bridges` and `reference-phases`) via [scripts/run-shard.sh](scripts/run-shard.sh) and [.github/workflows/ci.yml](.github/workflows/ci.yml), with shard-by-shard PR reporting and verified owner-only automerge in [.github/workflows/pr-report-and-automerge.yml](.github/workflows/pr-report-and-automerge.yml). Candidate lab fixtures (`lab/`), experimental transcripts (`results/`), finalist-portable Phase 1–6 reference prototypes (`phases/`) and disabled manual-dispatch study workflows remain in place for historical reproducibility.

**Trust the mathematics. Verify the software. Make the infrastructure disposable.**
