# Phase 5 — Independent Federation

**Status:** Working Phase 5 reference prototype and three-finalist adapter suite (**Pear / Hypercore** ratified as primary foundation in ADR 0001, **Urbit** retained as optional companion bridge and **Freenet** preserved for portability validation). No hosting provider, legal structure or permanent member application has been selected.

**Companion documents:** [02 — Platform and Launch Requirements](../../docs/digital-commonwealth-platform-requirements.md) · [04 — Threat Model and Architectural Invariants](../../docs/digital-commonwealth-threat-model.md) · [06 — Finalist Architecture Comparison](../../research/digital-commonwealth-finalist-comparison.md) · [07 — Foundational Architecture Decision Record](../../adr/0001-foundational-architecture-decision.md) · [08 — Reference Deployment Specification](../../docs/digital-commonwealth-reference-deployment.md) · [Next Steps and Development Roadmap](../../research/digital-commonwealth-next-steps.md)

## 1. Purpose and architectural boundaries

This directory implements the Phase 5 **Independent Federation** prototype described in [Next Steps (§7–§8)](../../research/digital-commonwealth-next-steps.md) and [Platform and Launch Requirements (§III, §IX)](../../docs/digital-commonwealth-platform-requirements.md). It exercises autonomous operator administration, partial-service participation, revocable peering policies, Byzantine quarantine, member migration and founder decommissioning using strictly the Python 3 standard library and the OpenSSL CLI.

Single-host Python simulations verify cryptographic signatures, sequence monotonicity, AEAD confidentiality boundaries and policy enforcement. They do not replace multi-host cross-network drills ([08 §5](../../docs/digital-commonwealth-reference-deployment.md#5-mandatory-operational-drills)) or consenting nontechnical member usability trials ([08 §6](../../docs/digital-commonwealth-reference-deployment.md#6-consenting-member-usability-protocol-test-12)).

## 2. Core federation mechanisms implemented

| Component | Responsibility | Enforced invariant |
|---|---|---|
| `OperatorNode` and `OperatorManifest` | Autonomous nodes across distinct jurisdictions and ASNs signing only the service subset they host (`bootstrap`, `state-replica`, `encrypted-relay`, `app-mirror`) | Isolated `0700` key custody, per-operator admin tokens and refusal of unhosted services |
| `PeeringPolicy` and `PeeringAgreement` | Bilateral signed agreements combined with local per-peer service caps and explicit revocation records | Non-universal selective trust; non-transitive peering across intermediaries |
| `CharterState` | Threshold-signed operator admission certificates and steward rotation | Smooth transfer from genesis `Founder A` to a `2`-of-`3` surviving steward quorum |
| Quarantine and blast-radius containment | Deterministic detection of forged state, stale pre-revocation snapshots and capability elevation | Compromised `Operator X` is quarantined across honest nodes with zero member key or AEAD leak |
| Live migration and decommissioning | Verified transfer of member subscriptions, encrypted mailboxes and signed application bundles | `Founder A` keys are destroyed while `B`, `C` and `D` sustain service and admit `Operator E` |

### Topology exercised in the fixture

| Operator | Jurisdiction and ASN | Hosted services | Role in validation |
|---|---|---|---|
| `operator-a` | `US-OR` · `AS64512` | `bootstrap`, `state-replica`, `encrypted-relay`, `app-mirror` | Initial founder steward; migrated away from and permanently decommissioned |
| `operator-b` | `DE-FRA` · `AS64513` | `bootstrap`, `state-replica`, `app-mirror` | Surviving steward; peers selectively with `C` (`bootstrap`, `state-replica`) and caps `D` (`app-mirror` only) |
| `operator-c` | `JP-TYO` · `AS64514` | `bootstrap`, `state-replica`, `encrypted-relay` | Surviving steward hosting migrated AEAD mailboxes |
| `operator-d` | `CH-ZRH` · `AS64515` | `state-replica`, `app-mirror` | Surviving steward demonstrating partial-service mirror hosting |
| `operator-x` | `NL-AMS` · `AS64599` | `state-replica`, `encrypted-relay` | Adversarial node injecting forged state, stale snapshots and capability elevation |
| `operator-e` | `IS-REK` · `AS64516` | `encrypted-relay`, `app-mirror` | Post-founder autonomous operator admitted by `2`-of-`3` quorum `{B, C}` |

## 3. Three-finalist federation comparison

No single foundation has won final selection among the three approved Round 4 finalists (**Freenet**, **Pear / Hypercore** and **Urbit**). [federation.py](federation.py) maps identical Phase 5 federation mechanics onto each finalist adapter:

| Dimension | Freenet (`0.2.172` · Track A) | Pear (`3.8.0`) / Hypercore (`11.41.2` · Track B) | Urbit (`Vere 4.6` / `Azimuth` · Track C) |
|---|---|---|---|
| **Bootstrap and discovery** | Numeric `--gateway <ip:port>,<x25519_hex>` overlay descriptors | Numeric `--dht-bootstrap <ip:port>` HyperDHT swarm endpoints with Noise links | Direct UDP Ames routes with self-hosted Azimuth RPC (`-e`), pill mirrors (`-B`) and galaxy roots (`-H`) |
| **State replication** | Deterministic WASM `validate_state` and `summarize_state` contract deltas | Append-only Merkle-tree Hypercore feeds with `2`-of-`3` co-steward authority reduction | Gall agent `%poke` state synchronization across explicitly allowlisted peer ships |
| **Quarantine and escape** | Charter-signed WASM revocation state delta rejecting updates from quarantined keys | Authority Hypercore revocation log plus immediate Noise peer swarm disconnection | Azimuth L1/L2 sponsorship `adopt` escape plus Ames peer route drop |
| **Application mirroring** | Signed static web and WASM contracts pinned across surviving gateways | `pear stage`, `pear seed` and `pear install` re-seeding Bare payloads across survivors | Native `%clay` desk syndication (`|sync`) and verified pill mirrors |
| **Confidentiality boundary** | Client-side X25519 plus ChaCha20-Poly1305 AEAD stored in public contract slots | Noise peer transport plus client X25519 and ChaCha20-Poly1305 AEAD mailbox cores | Ames ship-to-ship encrypted UDP transport plus end-to-end client AEAD payloads |

## 4. Running the prototype and verification suite

Run the three-finalist federation benchmark directly using Python 3 standard library and the OpenSSL CLI:

```bash
python3 -B phases/phase5-federation/federation.py --json
```

Run the `unittest` validation suite and repository Markdown link verification:

```bash
python3 -B -m unittest discover -s phases/phase5-federation -p 'test_*.py'
python3 -B tests/tools/check_markdown_links.py phases/phase5-federation/README.md
```

In local single-host execution of [federation.py](federation.py) (`OpenSSL 4.1.0`, `Python 3.14.10`), all three finalist adapters completed the full five-stage lifecycle (`63` Ed25519 signatures created, `148` verified, `2` AEAD envelopes sealed and opened, `operator-x` and decommissioned `operator-a` quarantined and post-founder `operator-e` onboarding verified) in `483`–`561 ms` per adapter. These timings measure local OpenSSL CLI subprocess operations in a single-host fixture rather than cross-WAN protocol latency.

**Independent operators must be able to refuse, quarantine and outlive any peer including the founder.**
