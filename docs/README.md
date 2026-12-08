# Architecture, roadmap and document index

**Status:** Technical overview, module index and execution roadmap for the Digital Commonwealth. Core foundation ([07 — ADR 0001](../adr/0001-foundational-architecture-decision.md)), monorepo and seven-shard CI ([10 — ADR 0002](../adr/0002-monorepo-portable-ci-and-bootstrap-infrastructure.md)) and NixOS-first operator packaging ([12 — ADR 0003](../adr/0003-host-network-linux-operators-and-serverless-removal.md)) are locked in. The initial three-node WAN drill topology (`OVHcloud US`, `Hetzner Europe` and home Starlink `--outbound-only` NixOS server) and the clearnet signpost boundary ([future-legacy-services.md](future-legacy-services.md)) are also locked in. Long-term multi-operator hosting diversity, legal structure and permanent member applications remain open; no exclusive hosting provider, legal structure or permanent member application has been selected.

**Companion documents:** [Front-Page Abstract](../README.md) · [01 — Foundation](digital-commonwealth-foundation.md) · [02 — Platform Requirements](digital-commonwealth-platform-requirements.md) · [04 — Threat Model](digital-commonwealth-threat-model.md) · [07 — ADR 0001](../adr/0001-foundational-architecture-decision.md) · [08 — Reference Deployment](digital-commonwealth-reference-deployment.md) · [09 — Services Roadmap](digital-commonwealth-services-roadmap.md) · [10 — ADR 0002](../adr/0002-monorepo-portable-ci-and-bootstrap-infrastructure.md) · [11 — Infrastructure Portability](../research/digital-commonwealth-infrastructure-portability-research.md) · [12 — ADR 0003](../adr/0003-host-network-linux-operators-and-serverless-removal.md) · [Clearnet Gateway and Legacy Services](future-legacy-services.md)

## 1. Founding doctrine and five sovereignty pillars

The Digital Commonwealth separates constitutional principles ([01](digital-commonwealth-foundation.md)) from platform requirements ([02](digital-commonwealth-platform-requirements.md)) and threat boundaries ([04](digital-commonwealth-threat-model.md)). Reference drills ([08](digital-commonwealth-reference-deployment.md)) and phased services ([09](digital-commonwealth-services-roadmap.md)) sit above that core. Every architectural mechanism enforces one of five sovereignty pillars:

| Sovereignty pillar (`01`) | Architectural mechanism in the Commonwealth |
|---|---|
| `1. Civic and philosophical charter` | Invitation-only admission uses single-use zero-PII `cw-invite:v0:` tokens, 2-of-3 co-steward `CharterLedger` governance and a dissent-protected `DueProcessLedger` forbidding ideological revocations |
| `2. Cryptographic sovereignty` | Members hold RFC 8032 Ed25519 and X25519 keys, bounded device subkeys, GF(256) Shamir 2-of-3 social recovery, HKDF unlinkable personas and zero-plaintext `BlindMirrorStore` AEAD envelopes |
| `3. Infrastructure and data sovereignty` | Autonomous operators deploy across unrelated hosts using open `Hypercore` and `git bundle` formats plus `scrypt` and ChaCha20-Poly1305 cold backups |
| `4. Institutional founder-independence` | Survival drills verify permanent `Founder A` key and disk destruction plus DNS loss, including post-founder onboarding and signed `pear://` app replication |
| `5. Network sovereignty and privacy` | Peers communicate over `libudx` UDP hole-punching, Noise-authenticated `Hyperswarm` streams and zero-knowledge `blind-relay` CGNAT traversal, with optional Tier 3 Tor, I2P or Veilid adapters |

Three operating rules from [02 — Platform and Launch Requirements](digital-commonwealth-platform-requirements.md) govern member onboarding and builder extension:

- **One network, two experiences:** Ordinary members onboard with a single-use `cw-invite:v0:` invitation and no legal name, phone number or sysadmin setup. Builders extend the network in any language (Rust, C, Go, Zig, Python, Hoon or JavaScript) through the open JSON capability contracts ([capabilities-v0.json](../phases/phase3-public-launch/specs/capabilities-v0.json)), local IPC or native Bare C addons.
- **Identity separated from membership:** Cryptographic identity (`Ed25519`), Commonwealth membership, narrow per-app capability grants and operator authority stay separate. Revoking a membership or app scope never destroys a person's identity or historical signatures.
- **Small foundation, community ecosystem:** *"Adopt first, compose where necessary, build only where justified."* The founding organization maintains only the charter, recovery and 8-capability SDK, while community developers publish applications over non-gatekept `pear://` feeds.

## 2. Architecture and active software stack

Active peer software lives in [commonwealth/](../commonwealth/README.md) on locked `Pear 3.8.0`, `Hypercore 11.41.2` and `Bare 1.40.0` primitives. The suite passes `34/34` local multi-node tests (`26/26` Tier 0 including the two `operator_daemon.test.js` UDP tests, `4/4` Tier 1 and `4/4` Tier 2).

```mermaid
flowchart TD
    M["Members and Indie Builders"] --> T1["Tier 1 Services (Channels and Opt-In Archives, Internal E2EE Mail, Git and pear:// Exchange)"]
    A["Allied Peers (Urbit Ships and Nostr Readers)"] --> T2["Tier 2 Bridges (Urbit %commonwealth Clay Desk, Nostr BIP-340 Public Exporter)"]
    T1 --> SDK["@commonwealth/sdk (8 Sandboxed Capabilities: Identity, Authz, Storage, Comms, Publishing, Federation, Event, Discovery)"]
    T2 --> SDK
    SDK --> CH["@commonwealth/charter (Portable Ed25519, 2-of-3 Co-Stewards, Shamir Recovery, ChaCha20-Poly1305)"]
    SDK --> MS["@commonwealth/mesh (Hypercore 11.41.2, Hyperswarm 4.17.2, HyperDHT 6.37.0, Zero-Knowledge BlindMirrorStore)"]
    CH --> OP["Autonomous Operators (Independent Hosts and ASNs, DNS-Free Numeric Contact Bundles)"]
    MS --> OP
```

| Workspace module | Tier and role | Core capabilities |
|---|---|---|
| [commonwealth/packages/charter/](../commonwealth/packages/charter/index.js) | `@commonwealth/charter` (Tier `0.2`) | Portable Ed25519 and X25519 identities, device subkeys, GF(256) Shamir 2-of-3 social recovery, HKDF personas, `cw-invite:v0:` tokens, 2-of-3 `CharterLedger` and `DueProcessLedger` |
| [commonwealth/packages/mesh/](../commonwealth/packages/mesh/index.js) | `@commonwealth/mesh` (Tier `0.1`) | Numeric `HyperDHT` and `Hyperswarm` Noise mesh, zero-knowledge `BlindMirrorStore`, DNS-free signed `ContactBundle`, encrypted cold backup/restore and four survival drills |
| [commonwealth/packages/sdk/](../commonwealth/packages/sdk/index.js) | `@commonwealth/sdk` (Tier `0.3`) | 8-capability sandboxed runtime (`identity`, `authorization`, `storage`, `communications`, `publishing`, `federation`, `event` and `applicationDiscovery`) plus `pear://` verification |
| [commonwealth/cli/cw.js](../commonwealth/cli/cw.js) · [operator_daemon.js](../commonwealth/cli/operator_daemon.js) | `cw` CLI and daemon (Tier `0.2`) | Zero-dependency member, steward and operator CLI (`init-stewards`, `invite`, `onboard`, `recover`, `contact-verify`, `backup`, `restore`, `record-test12` and `drills`) plus the persistent `--outbound-only`-capable `49737/udp` daemon |
| [commonwealth/services/](../commonwealth/services/index.js) | Tier 1 community services | `ChannelsService` (E2EE rooms and opt-in public knowledge archives), `MailService` (`[INTERNAL-E2EE]` anti-downgrade mail) and `GitExchangeService` (`git bundle` and `pear://` exchange) |
| [commonwealth/bridges/](../commonwealth/bridges/index.js) | Tier 2 companion bridges | Urbit `%commonwealth` Clay desk bridge (`@p` bidirectional Ed25519 attestations and `commonwealth-bridge.hoon`) and pure BIP-340 Schnorr NIP-01 Nostr public announcement exporter |
| [flake.nix](../flake.nix) · [nix/module.nix](../nix/module.nix) | NixOS operator flake (`ADR 0003`) | Hermetic `importNpmLock` and `autoPatchelfHook` package, hardened `services.commonwealth-operator` module, `disko` layout, `commonwealth-operator` bootstrap, `commonwealth-operator-starlink` outbound-only CGNAT/backup profile and `commonwealth-operator-iso` target |
| [deploy/](../deploy/README.md) | Fallback operator packaging (`ADR 0003`) | Operator deployment runbook and zero-Docker `systemd` / `cloud-init` fallback ([deploy/](../deploy/README.md) and [bootstrap-operator.sh](../scripts/bootstrap-operator.sh)) |
| [terraform/](../terraform/README.md) | Repository guardrails (`ADR 0002` / `ADR 0003`) | Declarative `main` branch ruleset, secret scanning and push protection in [github.tf](../terraform/github.tf) |
| [scripts/run-shard.sh](../scripts/run-shard.sh) | Portable CI (`ADR 0002`) | Host-agnostic seven-shard verification runner wrapped by [.github/workflows/ci.yml](../.github/workflows/ci.yml) |

### Developer quickstart

```bash
cd commonwealth
npm test
npm run test:operator
npm run drills
node cli/cw.js --help
```

## 3. Roadmap and locked-in immediate next steps

Project milestones follow the post-ratification execution plan in [09 — Community Services Architecture and Implementation Roadmap](digital-commonwealth-services-roadmap.md) and [Next Steps Roadmap](../research/digital-commonwealth-next-steps.md). Long-term multi-operator hosting diversity, legal structure and permanent member applications remain open:

| Milestone | Status and reference |
|---|---|
| Foundational research and ADR 0001 ratification | **Completed** ([Research Archive](../research/README.md), [07 — ADR 0001](../adr/0001-foundational-architecture-decision.md)) |
| Core monorepo, portable 7-shard CI and declarative NixOS operator packaging | **Completed** ([10 — ADR 0002](../adr/0002-monorepo-portable-ci-and-bootstrap-infrastructure.md), [12 — ADR 0003](../adr/0003-host-network-linux-operators-and-serverless-removal.md), [flake.nix](../flake.nix), [deploy/](../deploy/README.md)) |
| Tier 0 core substrate, `cw` CLI, operator daemon and 8-capability SDK | **Implemented (`26/26` Tier 0 tests including 2 `operator_daemon.test.js` UDP tests)** ([commonwealth/](../commonwealth/README.md)) |
| Tier 1 founding cohort services: channels, mail and Git/`pear://` | **Implemented (`4/4` multi-node tests)** ([commonwealth/services/](../commonwealth/services/index.js)) |
| Tier 2 companion bridges: Urbit `%commonwealth` and Nostr NIP-01 | **Implemented (`4/4` tests; `34/34` total across `commonwealth/`)** ([commonwealth/bridges/](../commonwealth/bridges/index.js)) |
| Live 3-operator public WAN and Starlink CGNAT survival drill | **Locked-in topology for active next step** ([Issue #1](https://github.com/a-schaefers/digital-commonwealth/issues/1), [08 — Reference Deployment](digital-commonwealth-reference-deployment.md), [11 §7](../research/digital-commonwealth-infrastructure-portability-research.md)) |
| Day-to-day interactive member client (channels, mail and Git) | **Queued step 2:** terminal or local `127.0.0.1` client over `@commonwealth/sdk` and [commonwealth/services/](../commonwealth/services/index.js) |
| Consenting 3-participant Test 12 check and clearnet/SMTP gateway | **Backlogged step 3** ([Issue #2](https://github.com/a-schaefers/digital-commonwealth/issues/2), [08 §6](digital-commonwealth-reference-deployment.md), [future-legacy-services.md](future-legacy-services.md)) |
| Tier 3 community-built ecosystem extensions | **Open / Deferred:** voice/video/Keet interop, `Hyperdrive` vaults, long-form publishing and Tor, I2P or Veilid privacy transports |

### Locked-in immediate next steps

1. **Live three-operator WAN and Starlink CGNAT drill ([Issue #1](https://github.com/a-schaefers/digital-commonwealth/issues/1), [11 §7](../research/digital-commonwealth-infrastructure-portability-research.md)):** Provision the two public NixOS bootstrap VPS hosts (`OVHcloud US` and `Hetzner Europe`). Connect the home dedicated NixOS server outbound over Starlink CGNAT (`--outbound-only`), then run all four [08 §5](digital-commonwealth-reference-deployment.md) survival drills including permanent Node A destruction.
2. **Interactive day-to-day member client:** Build a daily terminal client or local `127.0.0.1` loopback view over `@commonwealth/sdk` and [commonwealth/services/](../commonwealth/services/index.js). Founding members can then join encrypted channels, exchange `[INTERNAL-E2EE]` mail and replicate `git bundle` repositories.
3. **Backlogged Test 12 usability check and deferred clearnet gateway:** Run the three-participant consenting Test 12 check ([Issue #2](https://github.com/a-schaefers/digital-commonwealth/issues/2)) when convenient. Activate the locked-in optional clearnet signpost and legacy SMTP bridge (`Cloudflare Registrar + Free DNS` plus `Amazon SES`, per [future-legacy-services.md](future-legacy-services.md)) only after daily DNS-free operation is established.

## 4. Complete repository document map

### Core founding, architecture and gateway documents

| Document | Purpose |
|---|---|
| [Front-Page Abstract](../README.md) | Short ELI5 and TL;DR front door summarizing the mission, ratified stack and current status |
| [01 — Philosophical and Technical Foundation](digital-commonwealth-foundation.md) | Principles, five sovereignty pillars and operational doctrine |
| [02 — Platform and Launch Requirements](digital-commonwealth-platform-requirements.md) | Member and builder experience, evaluation criteria and 8-capability contract |
| [04 — Threat Model and Architectural Invariants](digital-commonwealth-threat-model.md) | Assets, trust boundaries and survival conditions |
| [07 — Foundational Architecture Decision Record](../adr/0001-foundational-architecture-decision.md) | **Accepted (2026-12-07):** Pear and Hypercore with portable Ed25519 charter and Urbit companion bridge |
| [08 — Reference Deployment Specification](digital-commonwealth-reference-deployment.md) | Multi-operator WAN survival drills (`Profile B1` primary) and Test 12 usability protocol |
| [09 — Community Services Architecture and Implementation Roadmap](digital-commonwealth-services-roadmap.md) | Post-ratification Tier 0–3 community services architecture and phased execution plan |
| [10 — Monorepo, Portable CI and Replaceable Bootstrap Infrastructure Decision Record](../adr/0002-monorepo-portable-ci-and-bootstrap-infrastructure.md) | **Accepted (2026-12-07; Section 4 superseded by ADR 0003):** Core recovery monorepo, `README.md` front page, `scripts/run-shard.sh` seven-shard CI and `terraform/github.tf` guardrails |
| [12 — Host-Network Linux Operator Packaging and Serverless Tier Removal Decision Record](../adr/0003-host-network-linux-operators-and-serverless-removal.md) | **Accepted (2026-12-08):** Applies Gate 0 raw UDP eligibility, retires Cloudflare serverless and Docker tiers and enacts declarative NixOS primary packaging with plain `systemd` fallback |
| [Clearnet Gateway, CI Hosting and Deferred Legacy Services](future-legacy-services.md) | Locked-in GitHub mirror/CI policy, deferred `Cloudflare Registrar + Free DNS` plus `Amazon SES` gateway design and `Njalla` / `NSD` / `Unbound` Option B |

### Historical research study and experimental archive

| Record | Purpose |
|---|---|
| [Foundational Technology Research Archive and Battle of the Bands](../research/README.md) | Historical candidate scorecard, track breakdown and 10-category Battle of the Bands |
| [03 — Round 2 Foundational Technology Assessment](../research/digital-commonwealth-round-2-research.md) | Provisional scores, candidate shortlist and original acceptance worksheet |
| [05 — Round 3 Experimental Research](../research/digital-commonwealth-round-3-research.md) | Isolated multi-node experimental evidence and 12-test matrix |
| [06 — Finalist Architecture Comparison](../research/digital-commonwealth-finalist-comparison.md) | Three-finalist comparison, WAN/CGNAT analysis and Battle of the Bands record |
| [Component License Inventory](../research/component-licenses.md) | Gate 2 transitive license audit across candidate runtimes and SDKs |
| [11 — Infrastructure Portability, Simplicity and Deployment Architecture Research](../research/digital-commonwealth-infrastructure-portability-research.md) | Gate 0 raw-UDP audit, NixOS versus container/VPS stack trade-offs and locked-in Issue #1 three-node WAN drill topology |
| [Next Steps and Development Roadmap](../research/digital-commonwealth-next-steps.md) | Project stage progression and post-ratification execution backlog |

Active pull-request verification runs across seven parallel shards (`repo-integrity`, `infra-and-operator`, `charter-and-cli`, `mesh-and-drills`, `sdk`, `services-and-bridges` and `reference-phases`) via [scripts/run-shard.sh](../scripts/run-shard.sh) and [.github/workflows/ci.yml](../.github/workflows/ci.yml). Shard-by-shard PR reporting and verified owner-only automerge run via [.github/workflows/pr-report-and-automerge.yml](../.github/workflows/pr-report-and-automerge.yml). Candidate lab fixtures (`lab/`), experimental transcripts (`results/`), finalist-portable Phase 1–6 reference prototypes (`phases/`) and disabled manual-dispatch study workflows remain in place for historical reproducibility.

**Trust the mathematics. Verify the software. Make the infrastructure disposable.**
