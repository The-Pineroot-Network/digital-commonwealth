# Digital Commonwealth next steps and development roadmap

**Status:** Foundational architecture ratified ([07 — ADR 0001](../adr/0001-foundational-architecture-decision.md) Accepted 2026-12-07: **Pear `3.8.0` / Hypercore `11.41.2`** primary foundation + portable Ed25519 2-of-3 co-steward charter + optional **Urbit `%commonwealth` Clay companion bridge** and **Nostr** public feeds). Hosting providers, legal structure and permanent member service commitments remain open; no hosting provider, legal structure or permanent member application has been selected.

**Companion documents:**

- [01 — Philosophical and Technical Foundation](../docs/digital-commonwealth-foundation.md)
- [02 — Platform and Launch Requirements](../docs/digital-commonwealth-platform-requirements.md)
- [03 — Round 2 Foundational Technology Assessment](digital-commonwealth-round-2-research.md)
- [07 — Foundational Architecture Decision Record](../adr/0001-foundational-architecture-decision.md)
- [09 — Community Services Architecture and Implementation Roadmap](../docs/digital-commonwealth-services-roadmap.md)
- [10 — Monorepo, Portable CI and Replaceable Bootstrap Infrastructure Decision Record](../adr/0002-monorepo-portable-ci-and-bootstrap-infrastructure.md)

The founding documents and Round 3–4 experiments established a progression from institutional philosophy to technical requirements, multi-candidate survival trials and formal architecture ratification.

The Digital Commonwealth has completed **foundational architecture selection** and is now entering **Tier 0 founding substrate deployment and phased community service validation** ([09](../docs/digital-commonwealth-services-roadmap.md)).

The Digital Commonwealth is establishing an institution and community instead of inventing an overlay network or operating system from scratch. Composing a ~`300`-line portable Ed25519 charter and AEAD governance layer atop Pear, Bare and Hypercore keeps first-party software small. Builders can ship applications in any language over the open JSON capability boundary or bridge directly to Urbit Clay desks.

## 1. Current project position

| Stage | Activity | Status |
|---|---|---|
| 01 | Philosophical foundation | Established |
| 02 | Platform requirements | Established |
| 03 | Technology discovery | Completed |
| 04 | Comparative assessment | Completed |
| 05 | Experimental validation | Completed in isolated namespaces (`01`–`11` across 6 candidates); live WAN check in Tier 0 |
| 06 | Architecture selection | **Completed (ADR 0001 Ratified 2026-12-07: Pear / Hypercore + Ed25519 charter + Urbit bridge)** |
| 07 | Reference implementation | **In progress** (Phase 1–6 reference prototypes complete; Bare `@commonwealth/charter` and `@commonwealth/sdk` next) |
| 08 | Founding infrastructure | **In progress** (Tier 0 3-operator WAN `hyperdht` + `blind-relay` + `pear seed` drill) |
| 09 | Invitation-only community | Planned (awaits Tier 0 WAN drill and consenting Test 12 check) |
| 10 | Community application ecosystem | Scoped in [09 — Community Services Roadmap](../docs/digital-commonwealth-services-roadmap.md) (Tiers 1–3) |

The philosophical foundation should remain relatively stable. The technical requirements may evolve as we discover practical constraints, while the research documents should remain living records of architectural decisions.

## 2. Round 3: narrow the field

The existing Round 2 rankings are sufficiently developed to begin experiments instead of conducting another broad survey.

### Foundational technology candidates

| Candidate | Round 2 score | Research status |
|---|---:|---|
| Freenet | 80/100 | Completed finalist: Track A runner-up and static portal mirror target |
| Pear / Hypercore | 79/100 | **Ratified primary foundation (Track B: Compose, ADR 0001 accepted)** |
| Holochain + Moss | 77/100 | Track A reserve (Round 3 validated; held behind Freenet) |
| Veilid | 73/100 | Complementary privacy-routing candidate (Round 3 validated) |
| Nostr | 72/100 | Ratified optional public signed-event interoperability layer (Round 3 validated) |
| Urbit | 71/100 | **Ratified optional companion bridge (`%commonwealth` Clay desk; explicit exception, score unchanged)** |
| GNUnet | 63/100 | Eliminated as primary foundation (retained for GNS naming research) |
| I2P | 62/100 | Eliminated as primary foundation (retained for optional darknet connectivity) |
| Hyphanet | 58/100 | Eliminated as primary foundation (retained for archival publishing research) |

Reticulum is excluded from primary consideration because primary-source inspection confirmed field-of-use restrictions in its reference implementation license ([component-licenses.md](component-licenses.md)). Its Round 2 technical score was 63/100, and MIT-licensed independent implementations remain eligible for complementary transport research. Scores are provisional qualitative engineering assessments, not experimentally validated results.

### Research tracks

| Track | Technologies | Objective |
|---|---|---|
| A: Adopt | Freenet, Holochain + Moss | Adopt an existing decentralized application platform. |
| B: Compose | Pear, Veilid, Nostr | Establish a thin foundation using existing network and application primitives. |
| C: Ecosystem | Urbit | Establish the commonwealth within an existing sovereign computing ecosystem. |

Retain Urbit as the explicit exception, including its professional relevance, without relaxing the technical requirements.

GNUnet, I2P, Hyphanet, IPFS and independently licensed Reticulum implementations should remain available as complementary technologies instead of competing to become the entire foundation.

## 3. Establish the non-negotiable architectural tests

Before writing applications, determine which platforms survive the events that motivated the Digital Commonwealth.

### Round 3 validation checklist

- [x] **DNS independence:** Verified in isolated DNS-denied namespaces across surviving finalists ([05](digital-commonwealth-round-3-research.md)).
- [x] **Independent bootstrap:** Verified numeric/cryptographic bootstrap without vendor endpoints ([05](digital-commonwealth-round-3-research.md)).
- [x] **Founding node removal:** Verified survival and fresh post-founder admissions after founder key and store destruction ([05](digital-commonwealth-round-3-research.md)).
- [x] **Software distribution:** Verified peer-to-peer package re-seeding (`pear install`, `fdev` and Clay `|install`) with 1-byte tamper rejection ([05](digital-commonwealth-round-3-research.md)).
- [x] **Identity sovereignty:** Verified portable Ed25519 transfer, device subkeys and GF(256) Shamir 2-of-3 recovery ([phases/phase2-membership](../phases/phase2-membership/README.md)).
- [x] **Cryptographic privacy:** Verified X25519 + ChaCha20-Poly1305 AEAD confidentiality across intermediary nodes ([05](digital-commonwealth-round-3-research.md)).
- [x] **Independent governance:** Verified 2-of-3 co-steward membership issuance and revocation decoupled from standalone cryptographic identity ([05](digital-commonwealth-round-3-research.md)).
- [x] **Data continuity:** Verified prior signed state recovery after originating node destruction ([05](digital-commonwealth-round-3-research.md)).
- [x] **Scoped authorization:** Verified granular capability grants and revocations ([05](digital-commonwealth-round-3-research.md) and [phases/phase6-applications](../phases/phase6-applications/README.md)).
- [x] **Software freedom:** Verified complete transitive dependency licenses across all three finalists in Gate 2 ([component-licenses.md](component-licenses.md)).
- [x] **Independent development:** Verified third-party application packaging across the 8-capability SDK boundary ([phases/phase6-applications](../phases/phase6-applications/README.md)).
- [ ] **Accessibility (Test 12 live human check):** Public onboarding friction is analyzed in [06 (§5)](digital-commonwealth-finalist-comparison.md), and one-page onboarding sheets sit in [phases/phase4-founding-community](../phases/phase4-founding-community/README.md). A three-participant consenting usability observation runs in Tier 0 before cohort launch ([08](../docs/digital-commonwealth-reference-deployment.md)).

These adapt the existing acceptance criteria in the Round 2 assessment (Section 18) into an execution checklist. The full original acceptance tests, including independent deployment, should remain part of the experimental specification.

A candidate should not compensate for a fundamental architectural failure by scoring higher in usability or developer accessibility.

## 4. Build a common experimental laboratory

The [public research repository](https://github.com/a-schaefers/digital-commonwealth) now uses the layout below for Round 3 validation.

Research repository structure:

```text
digital-commonwealth/
├── docs/                # Charter and founding requirements
├── research/            # Technology assessments and findings
├── adr/                 # Architecture decision records
├── lab/
│   ├── freenet/         # Freenet experimental deployment
│   ├── pear/            # Pear experimental deployment
│   ├── holochain/       # Holochain experimental deployment
│   ├── veilid/          # Veilid experimental deployment
│   ├── nostr/           # Nostr experimental deployment
│   └── urbit/           # Urbit experimental deployment
├── tests/               # Common architectural acceptance tests
├── results/             # Reproducible experimental evidence
└── .github/
    └── workflows/       # Public CI and validation
```

Use at least three independently configured test nodes and a separate empty client for onboarding tests. Start with inexpensive virtual machines or containers.

Do not commit to Kubernetes, a particular cloud provider or an implementation language for the eventual platform. The existing doctrine treats infrastructure as replaceable (Philosophical and Technical Foundation, Sections II–III).

## 5. Create one identical experimental application

Build the smallest equivalent application on each serious candidate instead of evaluating unrelated existing applications.

Call it **Commonwealth Hello**.

### Conceptual interface

```text
Commonwealth Hello
────────────────────────────────────────
Member identity
  alice (Verified)

Shared application state
  Hello, Commonwealth.

Private message to Bob
  [Encrypted test payload]
```

This is a conceptual test application, not a selected interface or implemented service.

It needs only to authenticate a member, accept an invitation credential, publish a signed public message, transmit an encrypted private payload, synchronize state between nodes and demonstrate permission revocation.

The application itself should be disposable. The objective is to discover how much each platform gives us natively and how much we would have to maintain ourselves.

## 6. Order of investigation

Conduct the experiments in the following proposed sequence.

### 1. [Freenet](https://freenet.org/)

Investigate whether it can replace conventional application hosting. Prioritize bootstrap independence, durable state, identity and application-level encryption.

### 2. [Pear / Hypercore](https://docs.pears.com/)

Investigate independent runtime and software distribution, developer productivity and the amount of custom identity infrastructure required.

### 3. [Holochain + Moss](https://github.com/lightningrodlabs/moss)

Investigate whether its existing community architecture, admission mechanisms and permissions can substantially eliminate original development.

### 4. [Urbit](https://urbit.org/)

Investigate operating a star, sponsorship independence, identity governance and the feasibility of surviving upstream infrastructure disruption.

### 5. [Veilid](https://veilid.com/)

Investigate as a privacy-preserving networking foundation if the full-stack platforms prove insufficient.

### 6. [Nostr](https://github.com/nostr-protocol/nips)

Investigate as a portable identity, signed-event and interoperability layer if composition becomes necessary.

This order prioritizes eliminating development work instead of maximizing the number of technologies involved.

## 7. The ratified architecture and service ecosystem

With [07 — ADR 0001](../adr/0001-foundational-architecture-decision.md) ratified, the target architecture stacks community services and companion bridges directly above the Pear / Hypercore and portable Ed25519 charter substrate:

```mermaid
flowchart TD
    C["Digital Commonwealth (Charter · 2-of-3 Co-Stewards · Due Process)"]
    C --> M["Members (Portable Ed25519 Identities)"]
    C --> B["Builders (Any Language via Open JSON Capabilities & Clay)"]
    M --> A
    B --> A
    subgraph A["Phased Community Services & Companion Bridges (Document 09)"]
        AP["Tier 1: Channels & Opt-In Archives · Internal E2EE Mail · Git & pear:// Exchange"]
        BR["Tier 2 Bridges: Urbit %commonwealth Clay Desk · Nostr Signed Public Feeds"]
    end
    A --> F
    subgraph F["Ratified Primary Foundation — Pear 3.8.0 / Hypercore 11.41.2 (ADR 0001)"]
        FP["@commonwealth/charter & @commonwealth/sdk (8 Capabilities) · Bare 1.40.0 · Autobase · ChaCha20-Poly1305"]
    end
    F --> N
    subgraph N["Autonomous Network Operators (hyperdht + blind-relay + pear seed)"]
        N1["Operator A"] --- N2["Operator B"]
        N2 --- N3["Operator C"]
        N3 --- N1
        N1 --- N4["Operator D"]
        N2 --- N4
        N3 --- N4
    end
```

The autonomous network operators use independent hosting providers, hardware, jurisdictions and administrators. Because member identities are portable Ed25519 keys, **the commonwealth's membership remains invitation-only even though the underlying transport is permissionless**. Peers on Urbit ships can verify member signatures through the `%commonwealth` companion bridge desk.

## 8. Development and service implementation roadmap

| Phase or tier | Deliverable | Status or completion condition |
|---|---|---|
| Round 3 | Experimental validation | **Completed** across all six candidates in single-host isolated namespaces ([05](digital-commonwealth-round-3-research.md)) |
| Round 4 | Finalist comparison and Gate 2 audit | **Completed** across Freenet, Pear / Hypercore and Urbit ([06](digital-commonwealth-finalist-comparison.md) and [component-licenses.md](component-licenses.md)) |
| Round 5 | Architecture decision ([07 — ADR 0001](../adr/0001-foundational-architecture-decision.md)) | **Completed (Ratified 2026-12-07):** Pear / Hypercore + portable Ed25519 charter + optional Urbit `%commonwealth` bridge and Nostr public interop |
| Phases 1–6 | [Portable reference prototypes](README.md) | **Completed and verified in CI** (`40` unit tests across deployment, membership, Markdown launch packaging, cohort, federation and 8-API SDK) |
| **Tier 0** | **Core founding substrate ([09 §3](../docs/digital-commonwealth-services-roadmap.md) · [commonwealth/](../commonwealth/README.md))** | **Implemented in code (`24/24` Tier 0 tests passing):** `@commonwealth/charter`, `@commonwealth/mesh` (including 4 live `HyperDHT`/`Hyperswarm` survival drills and `BlindMirrorStore`), `@commonwealth/sdk` and `cw` CLI; live multi-ASN human WAN drill and 3-person consenting Test 12 check remain before cohort launch |
| **Tier 1** | **Founding cohort services ([09 §3](../docs/digital-commonwealth-services-roadmap.md) · [commonwealth/services/](../commonwealth/services/index.js))** | **Implemented in code (`4/4` multi-node tests passing):** Commonwealth Channels and Opt-In Archives, Internal Federated E2EE Mail and Decentralized Git / `pear://` Builder Exchange |
| **Tier 2** | **Interoperability bridges ([09 §3](../docs/digital-commonwealth-services-roadmap.md) · [commonwealth/bridges/](../commonwealth/bridges/index.js))** | **Implemented in code (`4/4` bridge and BIP-340 tests passing):** Urbit `%commonwealth` `@p` + raw Ed25519 clubhouse bridge ([commonwealth-bridge.hoon](../commonwealth/bridges/urbit/desk/app/commonwealth-bridge.hoon)) and Nostr NIP-01 BIP-340 Schnorr public announcement exporter |
| **Tier 3** | **Community-built extensions ([09 §3](../docs/digital-commonwealth-services-roadmap.md))** | Deferred to community demand: opt-in external SMTP gateway, voice/video/Keet interop, `Hyperdrive` vaults and Tor/I2P/Veilid IP-privacy adapters |

First-party work stays tightly bounded to Tier 0 and small Tier 1 and Tier 2 reference tooling in accordance with [02 §IV–§VII](../docs/digital-commonwealth-platform-requirements.md).

## 9. The core research and architecture documents (`04`–`12`)

The original three founding documents (`01`–`03`) are now accompanied by nine Round 3–5 research, decision and service-architecture documents:

| Document | Purpose |
|---|---|
| [04 — Threat Model and Architectural Invariants](../docs/digital-commonwealth-threat-model.md) | Define adversaries, acceptable dependencies and absolute survival requirements. |
| [05 — Round 3 Experimental Research](digital-commonwealth-round-3-research.md) | Record reproducible isolated multi-node tests, failures and implementation findings. |
| [06 — Finalist Architecture Comparison](digital-commonwealth-finalist-comparison.md) | Compare the three finalists across lab benchmarks, WAN/CGNAT behavior and 10 decision categories. |
| [07 — Foundational Architecture Decision Record](../adr/0001-foundational-architecture-decision.md) | Record the ratified Pear / Hypercore primary foundation, companion bridges and accepted compromises. |
| [08 — Reference Deployment Specification](../docs/digital-commonwealth-reference-deployment.md) | Specify multi-operator WAN validation drills (`Profile B1` primary) and Test 12 usability protocol. |
| [09 — Community Services Architecture and Implementation Roadmap](../docs/digital-commonwealth-services-roadmap.md) | Chart the post-ratification Bare/Hypercore capability mapping and Tier 0–3 community service rollout. |
| [10 — Monorepo, Portable CI and Replaceable Bootstrap Infrastructure Decision Record](../adr/0002-monorepo-portable-ci-and-bootstrap-infrastructure.md) | Ratify the core recovery monorepo boundary, `README.md` front page, portable `scripts/run-shard.sh` CI runner and `terraform/github.tf` rulesets (Section 4 superseded by ADR 0003). |
| [11 — Infrastructure Portability, Simplicity and Deployment Architecture Research](digital-commonwealth-infrastructure-portability-research.md) | Compare serverless, Kubernetes, PaaS and host-network Linux/OCI deployments across protocol need, simplicity, pivot speed, cost and resilience. |
| [12 — Host-Network Linux Operator Packaging and Serverless Tier Removal Decision Record](../adr/0003-host-network-linux-operators-and-serverless-removal.md) | Apply Gate 0 raw UDP eligibility, retire Cloudflare serverless and Docker tiers and enact declarative NixOS primary operator packaging with plain `systemd` fallback. |

## 10. Immediate project backlog

- [x] Establish the public research repository.
- [x] Commit the three existing foundational documents.
- [x] Write the threat model and architectural invariants.
- [x] Approve the candidate eliminations (GNUnet, I2P, Hyphanet and reference Reticulum) and advance the three-finalist slate (Freenet, Pear / Hypercore and Urbit).
- [x] Create the [common acceptance testing specification](../tests/README.md).
- [x] Deploy an isolated Freenet test network.
- [x] Repeat with Pear and Holochain (plus isolated Veilid and Nostr comparative trials).
- [x] Investigate Urbit sponsorship and independent infrastructure.
- [x] Complete full three-finalist parity benchmarking, Gate 2 transitive license audit and Phase 1–6 reference prototypes.
- [x] Select and ratify the winning foundation ([07 — ADR 0001](../adr/0001-foundational-architecture-decision.md): Pear / Hypercore + portable Ed25519 charter + Urbit `%commonwealth` companion bridge) before committing permanent production applications.
- [x] Chart the post-ratification [Community Services Architecture and Implementation Roadmap](../docs/digital-commonwealth-services-roadmap.md) (`09`).
- [x] Implement Tier 0 `@commonwealth/charter`, `@commonwealth/mesh`, `@commonwealth/sdk` and `cw` CLI in [commonwealth/](../commonwealth/README.md) on locked `Hypercore 11.41.2`, `HyperDHT 6.37.0` and `Hyperswarm 4.17.2`.
- [x] Implement Tier 1 founding cohort services ([commonwealth/services/](../commonwealth/services/index.js): Channels and Opt-In Archives, Internal E2EE Mail and Git / `pear://` Exchange) and Tier 2 companion bridges ([commonwealth/bridges/](../commonwealth/bridges/index.js): Urbit `%commonwealth` bridge desk and Nostr BIP-340 NIP-01 public exporter).
- [x] Ratify [10 — ADR 0002](../adr/0002-monorepo-portable-ci-and-bootstrap-infrastructure.md): enact the core recovery monorepo boundary, replace `site/` and GitHub Pages with `README.md`, standardize the portable `scripts/run-shard.sh` seven-shard CI runner and add declarative GitHub repository guardrails (`terraform/github.tf`).
- [x] Ratify [12 — ADR 0003](../adr/0003-host-network-linux-operators-and-serverless-removal.md): apply Gate 0 UDP eligibility, retire Cloudflare Workers, D1 and R2 (`edge/discovery-worker/`, `terraform/d1.tf`, `terraform/r2.tf`) and exclude Docker and OCI containers. Ship declarative NixOS primary packaging (`flake.nix`, `nix/disko.nix`, `nixos-anywhere` and custom ISO) with a zero-Docker `systemd` and `cloud-init` fallback (`deploy/`, `scripts/bootstrap-operator.sh`).
- [ ] Execute the live three-operator public WAN and Starlink CGNAT survival drill across `OVHcloud US`, `Hetzner Europe` and the home Starlink `--outbound-only` NixOS server ([Issue #1](https://github.com/a-schaefers/digital-commonwealth/issues/1), [08](../docs/digital-commonwealth-reference-deployment.md), [11 §7](digital-commonwealth-infrastructure-portability-research.md)).
- [ ] Build the day-to-day interactive member client over `@commonwealth/sdk` for channels, `[INTERNAL-E2EE]` mail and `git bundle` exchange ([09](../docs/digital-commonwealth-services-roadmap.md)).
- [ ] *(Backlogged)* Conduct the three-participant consenting Test 12 human usability check ([Issue #2](https://github.com/a-schaefers/digital-commonwealth/issues/2), [08 §6](../docs/digital-commonwealth-reference-deployment.md)) and evaluate optional clearnet signpost or Amazon SES gateway activation ([Clearnet Gateway and Legacy Services](../docs/future-legacy-services.md)) after daily DNS-free operation.

---

## Overall assessment and next milestone

The foundational research phase met its goal. The Digital Commonwealth ratified a permissive, CGNAT-capable JavaScript/Bare peer-to-peer substrate (**Pear / Hypercore**) governed by a ~`300`-line portable Ed25519 2-of-3 co-steward charter. This choice avoids inventing an overlay network or requiring an `800 MiB` ship for every member. That charter still bridges directly to friends on **Urbit** and public feeds on **Nostr**.

Hosting providers, legal structure and permanent service commitments remain open as execution moves from disposable probes into Tier 0 operational verification.

**The foundation is ratified; the next milestone is proving live three-operator WAN survival and shipping bounded, sovereign community services.**
