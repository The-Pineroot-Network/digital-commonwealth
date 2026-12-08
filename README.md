# Digital Commonwealth

**Status:** Open foundational architecture research repository. Foundational technology, hosting provider, implementation language, legal structure and member applications remain open and unselected.

## Abstract (TL;DR)

The Digital Commonwealth is a proposed invitation-only, noncommercial, nonpartisan community and builder network engineered so that no corporation, hosting provider, domain registry or founder is indispensable. Rather than build member applications (mail, chat, publishing, storage and Git hosting) prematurely, this repository tests whether existing open-source platforms can sustain cryptographic identity, revocable charter membership, end-to-end encrypted correspondence and verifiable software distribution after conventional DNS and the founding operator disappear.

Six surviving candidates — [Freenet](results/freenet/README.md), [Pear / Hypercore](results/pear/README.md), [Holochain](results/holochain/README.md), [Veilid](results/veilid/README.md), [Nostr](results/nostr/README.md) and [Urbit](results/urbit/README.md) — were exercised inside isolated multi-process Linux namespaces with external routes and DNS denied, reproduced in public GitHub Actions CI and audited against upstream license commits:

- **Building a network from scratch is unnecessary:** Freenet, Pear/Hypercore and Holochain each satisfied all eleven automatable acceptance mechanics (`01`–`11`) within single-host isolated fixtures.
- **Adopt ([Track A](research/digital-commonwealth-finalist-comparison.md)):** [Freenet `0.2.172`](results/freenet/README.md) enforced deterministic membership and write-scope revocations (`125`–`148 ms` propagation) plus AEAD state recovery inside a sandboxed Rust WebAssembly contract across two surviving peers with zero auxiliary relay daemons (`AGPL-3.0` core and `LGPL-3.0-only` `freenet-stdlib`). [Holochain `0.7.2`](results/holochain/README.md) enforced native `membrane_proof` admission and `CapGrant` revocations while requiring reachable Kitsune2/iroh relay services, coordinator-level post-join revocation and `CAL-1.0` zome SDK compliance.
- **Compose ([Track B](research/digital-commonwealth-finalist-comparison.md)):** [Pear `3.8.0` and Hypercore `11.41.2`](results/pear/README.md) re-seeded verified Bare application installs from surviving replicas under permissive `Apache-2.0` and `MIT` licenses, requiring `300` lines of custom JavaScript (`568` lines of Holepunch wiring) to add portable identity, AEAD correspondence and 2-of-3 co-steward governance that admits new members after founder key destruction. [Nostr](results/nostr/README.md) (`160`-line SQLite NIP-42 relay) and [Veilid `0.5.8`](results/veilid/README.md) (requiring `>= 5` surviving `PublicInternet` peers for DHT availability) fit best as complementary interoperability and private-routing layers.
- **Ecosystem exception ([Track C](research/digital-commonwealth-finalist-comparison.md)):** [Urbit `Vere 4.6`](results/urbit/README.md) confirmed Layer 1 star sponsor escape without prior galaxy consent and `0.38 s` offline pier migration in fake-key (`-F`) mode, while blocking non-fake offline onboarding unless upstream `bootstrap.urbit.org`, Azimuth RPC and galaxy DNS roots are replaced by operator-run services.
- **What remains before selection:** Candidate elimination approval, three-operator cross-network survival drills ([08](docs/digital-commonwealth-reference-deployment.md)) and consenting nontechnical usability trials (Test 12) gate formal acceptance in [07 — Foundational Architecture Decision Record](adr/0001-foundational-architecture-decision.md).

## Document Index

| Document | Purpose |
|---|---|
| [01 — Philosophical and Technical Foundation](docs/digital-commonwealth-foundation.md) | Principles that an architecture must preserve |
| [02 — Platform and Launch Requirements](docs/digital-commonwealth-platform-requirements.md) | Requirements for members, builders and independent operators |
| [03 — Round 2 Foundational Technology Assessment](research/digital-commonwealth-round-2-research.md) | Provisional scores, candidate shortlist and original acceptance worksheet |
| [04 — Threat Model and Architectural Invariants](docs/digital-commonwealth-threat-model.md) | Assets, trust boundaries and survival conditions |
| [05 — Round 3 Experimental Research](research/digital-commonwealth-round-3-research.md) | Isolated multi-node experimental evidence and 12-test matrix |
| [06 — Finalist Architecture Comparison](research/digital-commonwealth-finalist-comparison.md) | Proposed comparison of surviving approaches and maintenance burdens |
| [07 — Foundational Architecture Decision Record](adr/0001-foundational-architecture-decision.md) | Proposed decision framework and pre-selection gates (no technology selected) |
| [08 — Reference Deployment Specification](docs/digital-commonwealth-reference-deployment.md) | Proposed multi-operator survival drills and Test 12 usability protocol |
| [Component License Inventory](research/component-licenses.md) | Primary-source license audit across candidate runtimes and SDKs |
| [Next Steps and Development Roadmap](research/digital-commonwealth-next-steps.md) | Research sequence and remaining human-gated backlog |

Candidate environments belong in `lab/`, common acceptance procedures in `tests/` and reproducible observations in `results/`. [Architecture decisions](adr/README.md) follow experimental validation. Historical scores and proposed eliminations require separate review.

**Adopt first, compose where necessary, build only where justified.**