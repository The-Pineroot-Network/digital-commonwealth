# Round 3 component license inventory

**Status:** Partial source inventory checked on 2026-12-07 Mountain time. Candidate-wide eligibility remains open.

The file-level evidence below identifies what upstream published for each inspected revision. A packaged client, runtime, build chain or required external service may add dependencies. Complete the inventory for the specific configuration before making an eligibility decision. Technical scores are recorded separately.

| Component | Inspected license evidence | Remaining scope |
|---|---|---|
| Freenet core v0.2.172 | AGPL version 3 text with an upstream note distinguishing the standard library. [Core license](https://github.com/freenet/freenet-core/blob/f9cc8d63c0d0d2eea96f5bf6d6150ccfd826ce9a/LICENSE.md) | Resolve the exact standard library, contract, client and build dependencies used in the fixture. |
| Pear v3.8.0 | Apache License 2.0. [Pear license](https://github.com/holepunchto/pear/blob/95bd98d2769be91f4c3123935191ab4cb4fa9da2/LICENSE) | Inventory Bare, packaged sidecar, runtime distribution and native modules. |
| Hypercore 11.41.2, Hyperswarm 4.17.2 and HyperDHT 6.37.0 | Each project publishes an MIT license. [Hypercore](https://github.com/holepunchto/hypercore/blob/0d963cdf6c0e8a44761cfc29023f4d8e1cae2b8a/LICENSE) · [Hyperswarm](https://github.com/holepunchto/hyperswarm/blob/17d9f4254c2c79845a5daac74393489e837b925e/LICENSE) · [HyperDHT](https://github.com/holepunchto/hyperdht/blob/8ec8bd2200e26388a10a31b41eb90bf80745f077/LICENSE) | Check the remaining lockfile and independently redistributed artifacts. |
| Holochain 0.7.2 and Moss source snapshot | Both root files contain the Cryptographic Autonomy License 1.0, including its terms for works marked with the Combined Work Exception. [Holochain](https://github.com/holochain/holochain/blob/257e49d5c5cb9b413f76dba2fe657e39e6c60449/LICENSE) · [Moss](https://github.com/lightningrodlabs/moss/blob/b9d9cbebb927ad798bb375ce791b758f06a7d2c5/LICENSE) | Check notices on individual crates, the distributed Moss build, conductor pairing and applets. |
| Veilid v0.5.8 | Mozilla Public License 2.0. [Veilid license](https://gitlab.com/veilid/veilid/-/blob/759da70be95497cfaa2e0bb8c122b16c8cac449e/LICENSE) | Check packaged server, client binding and any application layer. |
| Nostr lab client and relay, nak v0.22.3 | The Unlicense. [nak license](https://github.com/fiatjaf/nak/blob/a3b1237bb5325a21a01c132fb53bb615789c4242/LICENSE) | Audit dependencies in the binary and the chosen persistent relay if evaluated. |
| Urbit Azimuth contract snapshot | MIT license. [Azimuth license](https://github.com/urbit/azimuth/blob/bcf1d7bcf64cd73a3688434feb786be39a116819/LICENSE) | Inspect Vere, Arvo, bootstrap material, distribution and PKI tooling for a deployed ship. |

**A candidate's eligibility depends on everything its operators must run.**
