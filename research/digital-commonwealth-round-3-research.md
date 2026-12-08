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

## 3. Experimental status across the twelve acceptance tests

The matrix below summarizes only verified Round 3 fixture observations. Every trial to date ran inside isolated Linux namespaces on a single host under one administrator or one hosted CI job, so independent human administration across separate networks remains open across all six candidates. The historical Round 2 worksheet in [03 §19](digital-commonwealth-round-2-research.md#19-round-3-evaluation-worksheet) remains untouched as the baseline.

| Test | Freenet | Pear / Hypercore | Holochain | Veilid | Nostr | Urbit |
|---|---|---|---|---|---|---|
| 01 Independent deployment | Partial | Partial | Partial | Untested | Untested | Partial (`-F`) |
| 02 DNS independence | Partial | Partial | Partial | Partial (component) | Partial | Partial (`-F`) |
| 03 Bootstrap independence | Partial | Partial | Partial | Partial (component) | Untested | Partial (`-F`; comet blocked offline) |
| 04 Founding node failure | Pass in fixture | Partial (read/re-seed) | Partial | Untested | Partial (in-memory) | Untested (L1 escape component only) |
| 05 Portable identity | Partial (publisher key) | Partial (composed) | Untested | Untested | Partial | Partial (`-F` pier move) |
| 06 Encrypted correspondence | Untested | Partial (composed) | Untested | Untested | Partial (NIP-59) | Partial (`-F` Ames) |
| 07 Membership authorization | Untested | Partial (composed) | Untested | Untested | Untested (policy gap observed) | Untested |
| 08 Application development | Partial | Partial | Partial | Untested | Untested | Untested |
| 09 Scoped permissions | Untested | Partial (composed) | Partial (native `CapGrant`) | Untested | Untested (policy gap observed) | Untested |
| 10 Independent distribution | Partial | Partial (`pear install`) | Untested | Untested | Untested | Untested |
| 11 Data continuity | Pass in fixture | Partial | Partial | Untested | Partial (in-memory) | Untested |
| 12 Member usability | Untested | Untested | Untested | Untested | Untested | Untested |

## 4. Native platform capabilities versus custom maintenance burden

| Track and candidate | Native capabilities observed in Round 3 | Custom or external infrastructure still required |
|---|---|---|
| Track A — Freenet `0.2.172` | Native overlay routing, numeric gateway bootstrap, Ed25519 contract state verification, clean peer recovery after founder store deletion and signed contract updates under the same contract ID. | Custom WASM contracts and delegates for private correspondence, invitation admission and scoped permission revocation; resolution of AGPLv3 and `freenet-stdlib` licensing scope. |
| Track A — Holochain `0.7.2` | Native DHT replication across founder deletion, post-founder writes, agent-signed entries and built-in `Transferable` capability grants with `delete_cap_grant` revocation in a small Rust WASM zome. | Separately operated Kitsune2 bootstrap and iroh relay endpoint; Moss or custom membrane-proof membership, private payload delivery, software distribution and CAL-1.0 compliance review. |
| Track B — Pear `3.8.0` and Hypercore `11.41.2` | Merkle-verified append-only feeds, HyperDHT numeric bootstrap, Noise peer transport and `pear stage` / `pear seed` / `pear install` runtime distribution from surviving replicas under Apache-2.0 and MIT licenses. | Custom application protocol for portable member identity, end-to-end payload encryption, invitation admission and scoped capability revocation (`215` custom protocol lines atop `470` Holepunch integration lines in the lab fixture), plus multi-writer governance to replace a retired founder writer. |
| Track B — Veilid `0.5.8` | Offline serving of locally signed `B01T` bootstrap records over UDP and TCP without DNS under MPL-2.0 once local RFC 1918 interface and route requirements are met. | Multi-node DHT storage validation, identity portability, membership governance, scoped authorization and application distribution layers. |
| Track B — Nostr (`nak 0.22.3`) | Portable raw key signing, relay-to-relay event synchronization (`NIP-77`) and recipient-only NIP-59 gift-wrapped payload decryption. | Persistent relay storage, custom NIP-42 authentication and relay admission enforcement (uncustomized relays accepted new events after NIP-09 deletion) and software distribution. |
| Track C — Urbit (`Azimuth` and `Vere 4.6`) | Layer 1 star sponsor escape without prior galaxy consent, offline fake-ship (`-F`) boot from a pre-provisioned pill, loopback Ames messaging and offline pier directory migration. | Independent Azimuth JSON-RPC infrastructure (`-e`), local galaxy DNS root overrides (`-H`), reachable sponsor UDP routing and comet star lists to remove the observed offline non-fake boot block. |

## 5. Open validation work before finalist selection

1. **Candidate eliminations:** Proposed removal of GNUnet, I2P and Hyphanet as primary foundations (and licensing exclusion of the reference Reticulum implementation) remains a recommendation awaiting approval.
2. **Independent human operators:** Advancing Test 01 and the single-host `Partial` ratings to full `Pass` requires two unrelated administrators running separate hosts and networks from the public recipes without shared credentials.
3. **Remaining architectural gaps on primary candidates:** Exercise custom contract confidentiality and membership on Freenet (`06`, `07`, `09`), Moss group admission and private messaging on Holochain (`05`, `06`, `07`, `10`) and multi-writer authority handover on Pear (`04`).
4. **Usability and complete license closure:** Conduct consenting nontechnical onboarding trials for Test 12, which automation cannot satisfy, and complete transitive dependency checks in the [component license inventory](component-licenses.md).

**A finding must identify the configuration that produced it.**
