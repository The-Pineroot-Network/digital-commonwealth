# Digital Commonwealth — Next Steps and Development Roadmap

**Status:** Active research and Phase 1–6 reference prototyping roadmap. Primary candidate eliminations and a three-finalist slate (Freenet, Pear / Hypercore and Urbit) are approved; no single foundational technology has been selected.

**Companion documents:**

- [01 — Philosophical and Technical Foundation](../docs/digital-commonwealth-foundation.md)
- [02 — Platform and Launch Requirements](../docs/digital-commonwealth-platform-requirements.md)
- [03 — Round 2 Foundational Technology Assessment](digital-commonwealth-round-2-research.md)

The three documents establish a coherent progression from institutional philosophy to technical requirements to candidate technology assessment.

The Digital Commonwealth is no longer in the conceptual brainstorming stage. It is now entering **foundational architecture selection and experimental validation.**

The most important decision is that we are establishing an institution and community, not necessarily inventing a new network, operating system or application ecosystem. That distinction should substantially reduce the amount of software we need to build.

## 1. Current Project Position

| Stage | Activity | Status |
|---|---|---|
| 01 | Philosophical foundation | Established |
| 02 | Platform requirements | Established |
| 03 | Technology discovery | Completed |
| 04 | Comparative assessment | Completed |
| 05 | Experimental validation | **In progress** |
| 06 | Architecture selection | Pending |
| 07 | Reference implementation | Pending |
| 08 | Founding infrastructure | Pending |
| 09 | Invitation-only community | Pending |
| 10 | Community application ecosystem | Pending |

The philosophical foundation should remain relatively stable. The technical requirements may evolve as we discover practical constraints, while the research documents should remain living records of architectural decisions.

## 2. Round 3: Narrow the Field

The existing Round 2 rankings are sufficiently developed to begin experiments rather than conduct another broad survey.

### Foundational technology candidates

| Candidate | Round 2 score | Research status |
|---|---:|---|
| Freenet | 80/100 | Approved Finalist (Track A — Adopt) |
| Pear / Hypercore | 79/100 | Approved Finalist (Track B — Compose) |
| Holochain + Moss | 77/100 | Track A reserve (Round 3 validated; held behind Freenet) |
| Veilid | 73/100 | Complementary privacy-routing candidate (Round 3 validated) |
| Nostr | 72/100 | Complementary identity and signed-event layer (Round 3 validated) |
| Urbit | 71/100 | Approved Finalist (Track C — explicit exception; score unchanged) |
| GNUnet | 63/100 | Eliminated as primary foundation (retained for GNS naming research) |
| I2P | 62/100 | Eliminated as primary foundation (retained for optional darknet connectivity) |
| Hyphanet | 58/100 | Eliminated as primary foundation (retained for archival publishing research) |

Reticulum is excluded from primary consideration because primary-source inspection confirmed field-of-use restrictions in its reference implementation license ([component-licenses.md](component-licenses.md)). Its Round 2 technical score was 63/100, and MIT-licensed independent implementations remain eligible for complementary transport research. Scores are provisional qualitative engineering assessments, not experimentally validated results.

### Research tracks

| Track | Technologies | Objective |
|---|---|---|
| A — Adopt | Freenet, Holochain + Moss | Adopt an existing decentralized application platform. |
| B — Compose | Pear, Veilid, Nostr | Establish a minimal foundation using existing network and application primitives. |
| C — Ecosystem | Urbit | Establish the commonwealth within an existing sovereign computing ecosystem. |

Retain Urbit as the explicit exception, including its professional relevance, without relaxing the technical requirements.

GNUnet, I2P, Hyphanet, IPFS and independently licensed Reticulum implementations should remain available as complementary technologies, rather than compete to become the entire foundation.

## 3. Establish the Non-Negotiable Architectural Tests

Before writing applications, determine which platforms actually survive the events that motivated the Digital Commonwealth in the first place.

### Round 3 validation checklist

- [ ] **DNS independence:** Remove access to conventional DNS and verify native operation.
- [ ] **Independent bootstrap:** Introduce a completely new node without upstream bootstrap infrastructure.
- [ ] **Founding node removal:** Remove the original operator and verify continued operation.
- [ ] **Software distribution:** Install and verify an application without its original distribution infrastructure.
- [ ] **Identity sovereignty:** Transfer an identity between devices or operators without losing it.
- [ ] **Cryptographic privacy:** Demonstrate that intermediary operators cannot decrypt private correspondence.
- [ ] **Independent governance:** Issue and revoke membership independently of the underlying identity.
- [ ] **Data continuity:** Recover application state after the originating node disappears.
- [ ] **Scoped authorization:** Grant and revoke narrowly scoped application permissions.
- [ ] **Software freedom:** Verify licensing across all indispensable components.
- [ ] **Independent development:** Deploy an application written by an unrelated developer.
- [ ] **Accessibility:** Demonstrate onboarding without requiring system administration expertise.

These adapt the existing acceptance criteria in the Round 2 assessment (Section 18) into an execution checklist. The full original acceptance tests, including independent deployment, should remain part of the experimental specification.

A candidate should not compensate for a fundamental architectural failure simply by scoring higher in usability or developer accessibility.

## 4. Build a Common Experimental Laboratory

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

Use at least three independently configured test nodes and a separate clean client for onboarding tests. Start with inexpensive virtual machines or containers.

Do not commit to Kubernetes, a particular cloud provider or an implementation language for the eventual platform. The existing doctrine explicitly treats infrastructure as replaceable (Philosophical and Technical Foundation, Sections II–III).

## 5. Create One Identical Experimental Application

Rather than evaluating unrelated existing applications, build the smallest equivalent application on each serious candidate.

Call it **Commonwealth Hello**.

### Conceptual interface

```text
Commonwealth Hello
────────────────────────────────────────
Member identity
  alice — Verified

Shared application state
  Hello, Commonwealth.

Private message to Bob
  [Encrypted test payload]
```

This is a conceptual test application, not a selected interface or implemented service.

It needs only to authenticate a member, accept an invitation credential, publish a signed public message, transmit an encrypted private payload, synchronize state between nodes and demonstrate permission revocation.

The application itself should be disposable. The objective is to discover how much each platform gives us natively and how much we would have to maintain ourselves.

## 6. Order of Investigation

Conduct the experiments in the following proposed sequence.

### 1. [Freenet](https://freenet.org/)

Investigate whether it can genuinely replace conventional application hosting. Prioritize bootstrap independence, durable state, identity and application-level encryption.

### 2. [Pear / Hypercore](https://docs.pears.com/)

Investigate independent runtime and software distribution, developer productivity and the amount of custom identity infrastructure required.

### 3. [Holochain + Moss](https://github.com/lightningrodlabs/moss)

Investigate whether its existing community architecture, admission mechanisms and permissions can substantially eliminate original development.

### 4. [Urbit](https://urbit.org/)

Investigate operating a star, sponsorship independence, identity governance and the feasibility of surviving upstream infrastructure disruption.

### 5. [Veilid](https://veilid.com/)

Investigate as a privacy-preserving networking foundation if the more comprehensive platforms prove insufficient.

### 6. [Nostr](https://github.com/nostr-protocol/nips)

Investigate as a portable identity, signed-event and interoperability layer if composition becomes necessary.

This order prioritizes eliminating development work rather than maximizing the number of technologies involved.

## 7. The Architecture We Are Working Toward

Regardless of which technology wins, the conceptual architecture looks approximately like this:

```mermaid
flowchart TD
    C[Digital Commonwealth<br/>Charter · Governance · Membership]
    C --> M[Members<br/>Ordinary users]
    C --> B[Builders<br/>Independent developers]
    M --> A
    B --> A
    subgraph A[Community application ecosystem — deferred]
        AP[Mail · Chat · Files · Publishing · Git · Extensions]
    end
    A --> F
    subgraph F[Shared foundational platform — selection pending]
        FP[Cryptographic identity · Authorization<br/>Encrypted communication · Distributed state<br/>Application distribution · Peer discovery]
    end
    F --> N
    subgraph N[Autonomous network operators]
        N1[Operator A] --- N2[Operator B]
        N2 --- N3[Operator C]
        N3 --- N1
        N1 --- N4[Operator D]
        N2 --- N4
        N3 --- N4
    end
```

The community application ecosystem is independently developed and deferred until platform selection. The autonomous network operators may use independent providers, hardware, jurisdictions and administrators.

One important architectural distinction: **the commonwealth's membership can be invitation-only even if its underlying network is permissionless.**

The institution governs participation in its community. It does not necessarily govern the entire communications network or the identities of people who leave it.

That separation could simplify the architecture considerably.

## 8. Proposed Development Roadmap

| Phase | Deliverable | Completion condition |
|---|---|---|
| Round 3 | Experimental validation | Completed across all six candidates in single-host isolated namespaces ([05](digital-commonwealth-round-3-research.md)) |
| Round 4 | Finalist comparison | Active across the three approved finalists: Freenet, Pear / Hypercore and Urbit ([06](digital-commonwealth-finalist-comparison.md)) |
| Round 5 | Architecture decision | Gate 1 approved; multi-operator WAN drills and Test 12 usability trials pending ([07](../adr/0001-foundational-architecture-decision.md)) |
| Phase 1 | [Reference deployment](../phases/phase1-reference-deployment/README.md) | Finalist-portable topology, DNS-free contact bundles and cold AEAD backup/restore verified in CI; production cutover awaits Round 5 |
| Phase 2 | [Membership infrastructure](../phases/phase2-membership/README.md) | 2-of-3 charter ledger, Shamir recovery and 3-finalist state adapters verified in CI; production cutover awaits Round 5 |
| Phase 3 | [Public project launch](../phases/phase3-public-launch/README.md) | Offline launch portal (`site/`), 8-API specs and 3-finalist packager verified in CI; public cutover awaits Round 5 |
| Phase 4 | [Founding community](../phases/phase4-founding-community/README.md) | `cw-invite` packets, unlinkable personas, dissent-protected due process and Test 12 sheets verified in CI; human cohort awaits Round 5 |
| Phase 5 | [Independent federation](../phases/phase5-federation/README.md) | Partial-service manifests, selective peering, Byzantine quarantine and founder decommissioning verified in CI; WAN rollout awaits Round 5 |
| Phase 6 | [Application ecosystem](../phases/phase6-applications/README.md) | Disposable 8-API SDK and `cw_mail`, `cw_channels` and `cw_git_publish` probes verified in CI; permanent apps deferred until Round 5 |

Do not start building mail, chat, storage, social networking or Git hosting until the foundational decision is made. This is consistent with the revised Platform and Launch Requirements (Section VII).

## 9. The Next Five Documents

The existing three documents are now accompanied by working Round 3–4 research and specification drafts (all preserving open, undecided foundation status until human approval, multi-operator drills and Test 12 usability trials conclude):

| Document | Purpose |
|---|---|
| [04 — Threat Model and Architectural Invariants](../docs/digital-commonwealth-threat-model.md) | Define adversaries, acceptable dependencies and absolute requirements. |
| [05 — Round 3 Experimental Research](digital-commonwealth-round-3-research.md) | Record reproducible tests, failures and implementation findings. |
| [06 — Finalist Architecture Comparison](digital-commonwealth-finalist-comparison.md) | Compare the strongest surviving approaches and their maintenance burdens. |
| [07 — Foundational Architecture Decision Record](../adr/0001-foundational-architecture-decision.md) | Proposed decision framework and compromises awaiting formal selection. |
| [08 — Reference Deployment Specification](../docs/digital-commonwealth-reference-deployment.md) | Specify multi-operator validation drills, Test 12 usability protocol and deployment profiles. |

## 10. Immediate Project Backlog

- [x] Establish the public research repository.
- [x] Commit the three existing foundational documents.
- [x] Write the threat model and architectural invariants.
- [x] Approve the candidate eliminations (GNUnet, I2P, Hyphanet and reference Reticulum) and advance the three-finalist slate (Freenet, Pear / Hypercore and Urbit).
- [x] Create the [common acceptance testing specification](../tests/README.md).
- [x] Deploy an isolated Freenet test network.
- [x] Repeat with Pear and Holochain (plus isolated Veilid and Nostr comparative trials).
- [x] Investigate Urbit sponsorship and independent infrastructure.
- [x] Draft the [three-finalist comparison](digital-commonwealth-finalist-comparison.md), [pending decision framework](../adr/0001-foundational-architecture-decision.md) and [multi-operator validation specification](../docs/digital-commonwealth-reference-deployment.md).
- [ ] Complete full Urbit finalist parity benchmarking and finalist-portable Phase 1–6 reference prototypes.
- [ ] Execute multi-operator cross-network drills and consenting Test 12 member usability trials.
- [ ] Select the winning foundation before committing permanent production applications.

---

## Overall Assessment and Recommendation

The project's greatest opportunity is discovering that most of the foundational software already exists. Its greatest risk is becoming an ambitious decentralized infrastructure development project before it becomes a functioning community.

Prioritize architectural independence, minimize original development, and select the smallest viable foundation that satisfies the founding doctrine.

This roadmap is based on the three existing foundational documents. Round 2 preserved historical release information and scores. [Round 3](digital-commonwealth-round-3-research.md) records the specific versions and properties exercised since then. Candidate eliminations remain subject to approval. The experimental sequence and Commonwealth Hello remain research proposals.

The immediate next milestone is not launching the Digital Commonwealth.

**It is proving that the Digital Commonwealth could survive the disappearance of its founder.**
