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
| [Pear / Hypercore replication, distribution and composed fixture](../results/pear/README.md) | Retained stores preserved Hypercore feeds and re-seeded native Pear v3.8.0 + Bare v1.40.0 installs after publisher removal; a composed Commonwealth Hello fixture demonstrated portable Ed25519 identity, X25519/ChaCha20-Poly1305 correspondence and replicated invitation and scoped capability revocations in 215 custom protocol lines atop 470 Holepunch lines. | 01 through 11 Partial. Native Pear supplies replication, Noise streams and runtime distribution; member identity, payload confidentiality, admission and scoped revocations required custom application logic, and single-writer feeds retain founder write authority. |
| [Holochain DHT continuity, founder removal and capability validation](../results/holochain/README.md) | With DNS disabled, three conductors replicated a signed greeting from a locked Rust WASM zome; after the founding conductor stopped and its sandbox directory was deleted, a fresh conductor joined from empty state, verified the founder's original greeting and verified a post-founder greeting from a survivor, while native `Transferable` capability grants enforced function scoping and `delete_cap_grant` revocation. | 01, 02, 03, 04, 08, 09 and 11 Partial. Portable identity, private payloads, Moss membership and distribution remain Untested. |
| [Veilid signed bootstrap records](../results/veilid/README.md) | An isolated `veilid-server` v0.5.8 node with DNS disabled and a synthetic RFC 1918 dummy interface served verified signed `B01T` bootstrap records over UDP and TCP, including with an unresolvable upstream bootstrap entry. | 02 and 03 Partial component finding. Multi-node peering, DHT storage, founder loss and application layers remain Untested. |
| [Nostr event recovery, key portability and encrypted delivery](../results/nostr/README.md) | With DNS disabled, surviving relays synchronized a signed event after founder removal, a migrated identity key published a verified challenge from a clean profile, only Bob decrypted a NIP-59 envelope and uncustomized relays accepted new events after a NIP-09 deletion. | 02, 04, 05, 06 and 11 Partial; 07 and 09 Untested with documented custom relay-policy boundary. Relays used in-memory stores under one administrator. |
| [Urbit Layer 1 sponsorship](../results/urbit/sponsorship.md) and [Vere ship continuity](../results/urbit/README.md) | On an in-memory EVM, a star holder changed sponsor without the former galaxy's participation. In a loopback-only namespace with DNS disabled, two fake-key (`-F`) Vere v4.6 ships booted from a pre-provisioned pill, exchanged Ames `\|hi` messages and survived pier migration across operator directories, whereas offline non-fake comet boot exited on missing `bootstrap.urbit.org/comet-stars.jam`. | 01, 02, 03, 05 and 06 Partial under fake-key (`-F`) runtime plus Layer 1 contract finding. Non-fake offline PKI onboarding remained blocked on upstream star-list, Azimuth RPC and galaxy UDP infrastructure. |

**A finding must identify the configuration that produced it.**
