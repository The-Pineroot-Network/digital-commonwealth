# 05 — Round 3 Experimental Research

**Status:** Open experimental record. No finalist or foundation has been selected.

**Companion documents:** [01 — Philosophical and Technical Foundation](../docs/digital-commonwealth-foundation.md) · [02 — Platform and Launch Requirements](../docs/digital-commonwealth-platform-requirements.md) · [03 — Round 2 Foundational Technology Assessment](digital-commonwealth-round-2-research.md) · [04 — Threat Model and Architectural Invariants](../docs/digital-commonwealth-threat-model.md)

## 1. Method

Use the [common acceptance specification](../tests/README.md) for comparable trials. Preserve the original worksheet in 03. A candidate score, a successful build or a review of documentation cannot establish a Round 3 pass. An observation from a library applies only to the exercised configuration.

The full fixture uses three separately configured nodes and a clean client. Record shared hosts and administrator roles explicitly. The [component license inventory](component-licenses.md) tracks eligibility separately from the technical tests. Proposed candidate eliminations are pending.

## 2. Evidence register

All candidate and test combinations without a cited observation are Untested.

| Candidate and configuration | Finding | Acceptance scope |
|---|---|---|
| [Freenet isolated contract distribution](../results/freenet/README.md) | After the founding gateway stopped and its store was removed, a fresh replacement peer joined through the surviving gateway, verified the original Ed25519-signed website archive, rejected a tampered archive and verified a signed update published from a migrated key profile. | 04 and 11 Pass in this single-host fixture; 01, 02, 03, 05, 08 and 10 Partial. Encrypted payloads, membership and scoped grants remain Untested. |
| [Pear / Hypercore replication and distribution](../results/pear/README.md) | Two retained Hypercore replicas served verified blocks across writer and bootstrap replacement, and a retained Pear v3.8.0 store re-seeded a staged Bare v1.40.0 application to a fresh empty profile after the original publisher store was deleted. | 01, 02, 03, 04, 08, 10 and 11 Partial. Warm Pear sidecars retain their initial bootstrap until restart, and write authority plus member identity, encryption and permissions remain open. |
| [Holochain conductor discovery and genesis](../results/holochain/README.md) | Three conductors integrated genesis records for all three agents. A fourth joined from empty state and all four converged via the local bootstrap and relay. | 01, 02, 03 and 08 Partial. Moss membership and application behavior require separate evidence. |
| [Nostr event recovery and encrypted delivery](../results/nostr/README.md) | A fresh client verified a publication from surviving relays. Only the intended recipient among the two tested keys opened the private envelope. | 04, 06 and 11 Partial. Relays shared one administrator and used in-memory stores. |
| [Urbit Layer 1 sponsorship](../results/urbit/sponsorship.md) | A star holder changed sponsor with the new galaxy's approval. The original galaxy took no action and ownership persisted. | Component finding only. Ship deployment, live PKI and network continuity remain Untested. |

**A finding must identify the configuration that produced it.**
