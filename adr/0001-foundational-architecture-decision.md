# 07 — Foundational Architecture Decision Record

**Status:** Proposed — Decision Pending. No foundational technology, hosting provider, implementation language, legal structure or member application has been selected.

**Companion documents:** [01 — Philosophical and Technical Foundation](../docs/digital-commonwealth-foundation.md) · [02 — Platform and Launch Requirements](../docs/digital-commonwealth-platform-requirements.md) · [03 — Round 2 Foundational Technology Assessment](../research/digital-commonwealth-round-2-research.md) · [04 — Threat Model and Architectural Invariants](../docs/digital-commonwealth-threat-model.md) · [05 — Round 3 Experimental Research](../research/digital-commonwealth-round-3-research.md) · [06 — Finalist Architecture Comparison](../research/digital-commonwealth-finalist-comparison.md) · [08 — Reference Deployment Specification](../docs/digital-commonwealth-reference-deployment.md)

## 1. Context and problem statement

The Digital Commonwealth seeks to establish an invitation-only, noncommercial, nonpartisan community and builder ecosystem whose foundational infrastructure is decentralized, federated and end-to-end encrypted. Under [01 — Philosophical and Technical Foundation](../docs/digital-commonwealth-foundation.md) and [04 — Threat Model and Architectural Invariants](../docs/digital-commonwealth-threat-model.md), no corporation, hosting provider, domain registry, administrator or founder may remain indispensable: if the founder disappears, two surviving autonomous operators must be able to continue service, enforce revocations, onboard new invited members and distribute verifiable software while members retain sovereign control of their identities and private correspondence.

Under [02 — Platform and Launch Requirements (§IV)](../docs/digital-commonwealth-platform-requirements.md), the governing policy is **adopt first, compose where necessary, build only where justified**, with all member-facing applications (mail, chat, publishing, storage and Git hosting) deferred until the foundation is chosen.

## 2. Decision drivers and non-negotiable gates

1. **Free-software eligibility gate:** Every indispensable runtime, SDK, bootstrap service and distribution tool must satisfy unrestricted open-source freedom without field-of-use prohibitions ([component-licenses.md](../research/component-licenses.md)).
2. **Survival past founder and DNS loss (Tests 02, 03, 04 and 11):** Surviving nodes must recover prior signed state, admit fresh members and accept authorized writes using numeric or cryptographic contacts after conventional DNS and the founder's keys and storage are destroyed.
3. **Separation of identity and membership (Tests 05, 07 and 09):** Charter authorities must be able to issue and revoke membership and narrowly scoped permissions without destroying a person's independent cryptographic identity.
4. **Confidentiality across untrusted intermediaries (Test 06):** Relays, gateways and storage replicas must not hold keys capable of decrypting private member correspondence.
5. **Independent extensibility and distribution (Tests 08 and 10):** Unrelated developers must be able to build and distribute verifiable applications without an exclusive organizational gatekeeper.
6. **Operational and usability sustainability (Tests 01 and 12):** Unrelated human administrators must be able to operate the infrastructure independently, and consenting nontechnical members must be able to onboard without system administration expertise.

## 3. Options evaluated in Round 3

| Option | Classification | Evidence summary | Principal compromises if selected |
|---|---|---|---|
| **Option A1 — Adopt Freenet (`v0.2.172`)** | Track A — Adopt | Exercised `01`–`11` ([results/freenet](../results/freenet/README.md)): 2-node survivor overlay served static web archives and deterministic `commonwealth_hello.wasm` membership/scope revocations (`125`–`148 ms`) plus AEAD correspondence after founder deletion. | `AGPL-3.0` core/`fdev` and `LGPL-3.0-only` `freenet-stdlib`; unauthenticated contract `GET` reads require strict client AEAD; unresolved network-level Sybil resistance and dormant-state retention limits. |
| **Option A2 — Adopt Holochain (`0.7.2`) + Moss** | Track A — Adopt | Exercised `01`–`11` ([results/holochain](../results/holochain/README.md)): native `genesis_self_check` `membrane_proof` admission, native `CapGrant` revocation, delegated Ed25519 portability, AEAD entries and signed `.happ` bundle verification across founder deletion. | `CAL-1.0` licensing applies to both core conductors and `hdi`/`hdk` zome SDK crates compiled by third-party builders; post-join revocation enforces in coordinator zomes; continuous Kitsune2 bootstrap/iroh relay availability and Moss version alignment required. |
| **Option B — Compose on Pear (`3.8.0`) + Hypercore (`11.41.2`)** | Track B — Compose | Exercised `01`–`11` ([results/pear](../results/pear/README.md)): permissive `Apache-2.0`/`MIT` stack, native `pear install` replica re-seeding with modified-copy rejection and 2-of-3 co-steward post-founder member admission and writes in `300` custom JS lines atop `568` Holepunch lines. | The institution must audit, document and maintain its own ~`300`-line identity, AEAD envelope and federated co-steward governance protocol; warm Pear sidecars require restart to rotate bootstrap nodes; direct swarm peers observe IP endpoints unless paired with a privacy transport. |
| **Option C — Adopt Urbit (`Vere 4.6` / `Azimuth`)** | Track C — Explicit exception | Exercised Layer 1 star escape and `-F` `01, 02, 03, 05, 06` ([results/urbit](../results/urbit/README.md)): fast (`0.38 s`) offline pier migration and loopback Ames under `MIT`; offline non-fake comet boot exited `1` on `bootstrap.urbit.org/comet-stars.jam`. | Live pointed onboarding depends on Ethereum/L2 Azimuth state, 256-galaxy hierarchy and operator-run replacements for `roller.urbit.org` (`-e`), galaxy DNS (`-H`) and comet/star lists; steep Hoon/Nock barrier for independent builders. |
| **Option D — Build an original network and runtime** | Build | Not required: three free-software candidates already satisfied all 11 automatable architectural mechanics in Round 3 isolated labs. | Diverts a nascent community into multi-year distributed-systems and cryptographic engineering, directly contrary to [02 §IV](../docs/digital-commonwealth-platform-requirements.md). **Recommended for rejection.** |

**Complementary protocols (not sole foundations):** **Nostr** (`nak 0.22.3` + `160`-line SQLite NIP-42 relay, [results/nostr](../results/nostr/README.md)) and **Veilid** (`v0.5.8` 6-node DHT/VLD0 trial requiring `>= 5` surviving `PublicInternet` peers, [results/veilid](../results/veilid/README.md)) remain eligible as optional interoperability and private-routing layers rather than standalone application platforms. **Reticulum `1.6.2`** reference software remains excluded by primary-source verification of its field-of-use restrictions ([component-licenses.md](../research/component-licenses.md)), while MIT-licensed `Reticulum-rs` and `reticulum-go` remain available for future physical-transport research.

## 4. Conditional decision rules for Round 4–5 selection

Because single-host experiments cannot substitute for multi-operator deployment or human usability trials, no option is accepted today. When the four pre-decision gates in Section 5 complete, apply the following selection rule:

1. **Select Option A1 (Freenet)** if multi-host drills confirm durable contract retention across cold restarts and consenting Test 12 participants complete browser/local-node onboarding cleanly, and `AGPL-3.0`/`LGPL-3.0` terms pass final license review. This minimizes first-party protocol code and auxiliary relay infrastructure.
2. **Select Option B (Pear / Hypercore 2-of-3 Co-Steward Substrate)** if attracting mainstream JavaScript/TypeScript builders and permissive `Apache-2.0`/`MIT` licensing outweigh maintaining the compact (`~300`-line) charter/identity/AEAD layer, or if Freenet exhibits multi-host routing or state-retention instability. Optionally expose Nostr signed-event compatibility for public feeds.
3. **Select Option A2 (Holochain + Moss)** if multi-host validation shows Moss delivers a decisive out-of-the-box nontechnical group experience in Test 12 and legal/builder review approves `CAL-1.0` obligations on third-party zomes.
4. **Select Option C (Urbit)** only by explicit institutional choice valuing ecosystem alignment alongside verified self-hosted Azimuth RPC (`-e`), local pill mirrors (`-B`) and galaxy DNS overrides (`-H`) that pass full non-fake multi-host onboarding without `urbit.org`.

## 5. Pre-decision acceptance checklist

To move this record from **Proposed — Decision Pending** to **Accepted**, record verified links for all four gates:

- [ ] **Gate 1 — Candidate elimination and finalist approval:** Human sign-off on the Round 2 primary eliminations (`GNUnet`, `I2P`, `Hyphanet` and reference `Reticulum`) and the Round 4 finalist pair in [06 — Finalist Architecture Comparison](../research/digital-commonwealth-finalist-comparison.md).
- [ ] **Gate 2 — Transitive license audit closure:** Complete dependency-tree verification for the chosen finalist's runtime, SDK and packaging path in [component-licenses.md](../research/component-licenses.md).
- [ ] **Gate 3 — Multi-operator cross-network survival drills:** Completion of all four multi-host drills across three unrelated human administrators and separate networks per [08 — Reference Deployment Specification (§5)](../docs/digital-commonwealth-reference-deployment.md#5-mandatory-operational-drills).
- [ ] **Gate 4 — Consenting nontechnical usability trials (Test 12):** Completion of anonymized onboarding observations with at least three consenting nontechnical participants per [08 — Reference Deployment Specification (§6)](../docs/digital-commonwealth-reference-deployment.md#6-consenting-member-usability-protocol-test-12).

**Record the compromises openly and accept no foundation until unrelated operators and ordinary members prove it.**