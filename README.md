# Digital Commonwealth

**Status:** Active foundational finalist evaluation and Phase 1–6 reference prototyping. Primary candidate eliminations and a three-finalist slate (**Freenet**, **Pear / Hypercore** and **Urbit**) are approved; no single foundational technology, hosting provider, implementation language, legal structure or permanent member application has been selected.

## Abstract (TL;DR)

The Digital Commonwealth is a proposed invitation-only, noncommercial, nonpartisan community and builder network engineered so that no corporation, hosting provider, domain registry or founder is indispensable. Rather than commit to permanent member applications (mail, chat, publishing, storage and Git hosting) before validating the substrate, this repository tests open-source foundations under founder removal and DNS denial and builds finalist-portable Phase 1–6 reference infrastructure.

Following Round 3 isolated namespace trials across six candidates and primary-source license audits, **GNUnet**, **I2P** and **Hyphanet** are approved for removal from primary-foundation contention (retained as optional complementary layers), reference **Reticulum `1.6.2`** is excluded on non-free field-of-use licensing grounds and **three approved finalists** advance head-to-head:

- **Finalist 1 — [Freenet `0.2.172`](results/freenet/README.md) (Track A — Adopt):** Enforced deterministic membership and write-scope revocations (`125`–`148 ms` propagation) plus AEAD state recovery inside a sandboxed Rust WebAssembly contract across two surviving peers with zero auxiliary relay daemons (`AGPL-3.0` core and `LGPL-3.0-only` `freenet-stdlib`). ([Holochain `0.7.2`](results/holochain/README.md) completed all 11 automatable lab checks and remains documented as the Track A reserve.)
- **Finalist 2 — [Pear `3.8.0` and Hypercore `11.41.2`](results/pear/README.md) (Track B — Compose):** Re-seeded verified Bare application installs from surviving replicas under permissive `Apache-2.0` and `MIT` licenses, using `300` lines of custom JavaScript (`568` lines of Holepunch wiring) for portable identity, AEAD correspondence and 2-of-3 co-steward governance that admits new members after founder key destruction. ([Nostr](results/nostr/README.md) and [Veilid `0.5.8`](results/veilid/README.md) remain available as complementary interoperability and private-routing layers.)
- **Finalist 3 — [Urbit `Vere 4.6` / `Azimuth`](results/urbit/README.md) (Track C — Approved Exception Finalist):** Advanced into the finals by explicit founder decision (preserving its unchanged `71/100` Round 2 technical score) and benchmarked across all 11 automatable tests (`01`–`11`) via a `377`-line Hoon Gall agent (`%hello`) and `%commonwealth` Clay desk across 3+1 isolated `-F` ships: surviving peers installed `%commonwealth` over loopback Ames in `2.60 s` after founder `~zod` deletion, migrated piers offline in `0.34 s` (`163.8 MiB` warm RSS) and propagated scope and membership revocations in `0.35`–`0.36 s` under `MIT` licensing, while requiring `~794`–`817 MiB` cold-boot peak RSS and `570`–`589 MiB` allocated disk per pier and failing non-fake offline boot unless upstream `bootstrap.urbit.org`, Azimuth RPC and galaxy DNS roots are replaced.
- **Current execution:** Full 11-test isolated benchmarking across all three finalists ([06](research/digital-commonwealth-finalist-comparison.md)) and all six finalist-portable Phase 1–6 reference prototypes (reference deployment, threshold membership/Shamir recovery, offline public launch portal and 8-API specs, founding cohort and Test 12 kit, autonomous multi-operator federation and disposable reference extensions) are complete and verified in public GitHub Actions CI, leaving only transitive license sign-off, three-operator WAN drills ([08](docs/digital-commonwealth-reference-deployment.md)) and consenting Test 12 usability trials before final selection in [07 — Foundational Architecture Decision Record](adr/0001-foundational-architecture-decision.md).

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

## Phase 1–6 Reference Prototypes (Three-Finalist Portable)

| Phase | Directory | Deliverable and Verification Status |
|---|---|---|
| Phase 1 — Reference Deployment | [phases/phase1-reference-deployment/](phases/phase1-reference-deployment/README.md) | Credential-isolated 5-role topology generator (`freenet`, `pear`, `urbit`), Ed25519 DNS-free contact bundles, `scrypt`+ChaCha20-Poly1305 cold backup/restore and founder-decommissioning preflight |
| Phase 2 — Membership Infrastructure | [phases/phase2-membership/](phases/phase2-membership/README.md) | 2-of-3 threshold `CharterLedger`, steward rotation, single-use zero-PII invitations, multi-device subkeys, GF(256) Shamir 2-of-3 social key recovery and Freenet/Pear/Urbit jam state serializers |
| Phase 3 — Public Project Launch | [site/](site/index.html) · [phases/phase3-public-launch/](phases/phase3-public-launch/README.md) | Offline zero-external-asset HTML5 launch portal, machine-readable 8-API specification (`capabilities-v0.json`) and deterministic SHA-256 packager for Freenet, Pear/Bare and Urbit Clay |
| Phase 4 — Founding Community | [phases/phase4-founding-community/](phases/phase4-founding-community/README.md) | Portable `cw-invite:v0:...` onboarding packets, unlinkable HKDF persona derivation, dissent-protected `DueProcessLedger`, one-page Test 12 member quickstarts and PII-free usability recorder |
| Phase 5 — Independent Federation | [phases/phase5-federation/](phases/phase5-federation/README.md) | 6-operator partial-service manifests, selective non-universal peering, Byzantine `Operator X` quarantine, live member/bundle migration and permanent `Founder A` decommissioning across all 3 finalist adapters |
| Phase 6 — Application Ecosystem | [phases/phase6-applications/](phases/phase6-applications/README.md) | Disposable 8-API Builder SDK (`cw_sdk.py`) across all 3 finalist adapters plus `cw_mail` (E2EE anti-downgrade), `cw_channels` (private vs opt-in public archives) and `cw_git_publish` (decentralized `git bundle` exchange) |

Candidate environments belong in `lab/`, common acceptance procedures in `tests/` and reproducible observations in `results/`. [Architecture decisions](adr/README.md) follow experimental validation. Historical scores and proposed eliminations require separate review.

**Adopt first, compose where necessary, build only where justified.**