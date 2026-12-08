# Freenet experimental record

**Status** · Round 3 observation. No foundational technology has been selected.

**Companion documents** · [Lab procedure](../../lab/freenet/README.md) · [Common acceptance specification](../../tests/README.md) · [05 — Round 3 Experimental Research](../../research/digital-commonwealth-round-3-research.md)

## 1. Environment

The experiment used Freenet `0.2.172` at source revision `f9cc8d63c0d0` and `fdev 0.3.334` from the digest-verified Linux x86-64 release archives. It ran both locally and on a clean Ubuntu 22.04 GitHub Actions runner (kernel `6.8.0-1073-azure`, OpenSSL `3.0.2`, run `47955535588` at revision `908587e`). Each run started three separately configured network-mode processes before the failure and introduced a fourth, empty node afterward. The nodes shared one administrator, machine and network namespace. The only network interface was loopback. Conventional hostname lookup, external routes and a connection to a documentation address were checked before the nodes started. The local API served HTTP and WebSocket traffic on loopback. [Pinned release](https://github.com/freenet/freenet-core/releases/tag/v0.2.172)

## 2. Observations

| Stage | Observed result |
|---|---|
| Bootstrap | The surviving gateway connected to the founder. The initial peer and the later replacement peer connected to the surviving gateway using its numeric contact and transport public key. |
| Original publication | Freenet accepted a signed website PUT at the founder. The surviving gateway and initial peer retrieved the state and served the expected greeting. The verifier checked the Ed25519 signature against the publisher's original public key and compared the served file to the archive. |
| Founder removal | The founding process exited and its client port became unreachable. The fixture then removed its disposable store. The initial peer remained connected to the surviving gateway. |
| Data continuity | A fresh replacement peer joined through the surviving gateway and returned byte-identical original state and the signed greeting. The offline verifier rejected a one-byte edit to the downloaded archive. |
| Write continuity | The replacement publisher profile used the same website key to sign an update submitted through the surviving gateway. On the hosted CI runner, the surviving gateway acknowledged the update immediately under the same contract ID and the replacement peer verified the new Ed25519-signed state. In one earlier local run, `fdev` timed out waiting for the update acknowledgement even though the replacement peer subsequently retrieved and verified the updated state. |

The trial used Freenet's embedded website contract as shipped. Its published source specifies Ed25519 over the version and compressed website bytes. The independent verifier checked this signature using OpenSSL and matched the served asset to the signed archive. The test did not measure retention across a long outage or a cold restart of all survivors. [Website contract source and packaging](https://github.com/freenet/freenet-core/tree/v0.2.172/crates/website-contract)

## 3. Acceptance scope

| ID | Status | Basis |
|---|---|---|
| 01 | Partial | Separate configurations, identities and stores exchanged native operations under one administrator. |
| 02 | Partial | Native discovery, publication and retrieval worked with DNS disabled from startup. A DNS-enabled baseline and later removal were not run. |
| 03 | Partial | An empty node joined with the surviving gateway's contact after the founder stopped. Member enrollment was not exercised. |
| 04 | Pass in this fixture | Surviving nodes supported a fresh join, original state recovery and a verified new write after the founder stopped. |
| 05 | Partial | The operator moved a website publishing key to another client profile and verified a new publication under the same key. Member identity and recovery across separate devices remain open. |
| 08 | Partial | The lab published a minimal independently authored static fixture using the existing Freenet contract. It did not implement the full common application or enlist a separate developer. |
| 10 | Partial | The replacement peer fetched and verified the static application with the founder unavailable and an edited archive failed verification. A browser launch and independent runtime installation remain open. |
| 11 | Pass in this fixture | The replacement peer started empty and recovered the original signed greeting after the founder and its state were removed. |

Tests 06, 07, 09 and 12 remain Untested. The [license inventory](../../research/component-licenses.md) records the separate software freedom review.

**A fresh peer recovered verifiable content from the surviving Freenet network.**
