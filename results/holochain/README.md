# Holochain native discovery and genesis integration

**Status:** Round 3 component evidence. The foundational architecture remains open.

## Run record

The namespace run completed with exit status 0 on 8 December 2026 UTC on x86-64 Arch Linux (kernel 7.3.5-arch1-1). It used Holochain conductor 0.7.2, `hc` 0.7.2 and Kitsune2 bootstrap and iroh relay 0.5.4. The three Linux binaries matched the release digests. The [lab recipe](../../lab/holochain/README.md) reproduces the commands. The [isolated run output](isolated-run.json) records the DNA hash and per-conductor assertions. [Official release](https://github.com/holochain/holochain/releases/tag/holochain-0.7.2).

One operator ran three conductors with separate working directories, keystores, agent keys and automatically assigned admin ports. The Linux namespace exposed only loopback and carried no external routes. An `example.net` lookup failed before the Holochain processes started. The fixture supplied a loopback bootstrap and relay endpoint and a locally packed probe bundle. A stateless CLI queried each conductor from an empty directory. After the initial three agents converged, the fixture started a fourth conductor from empty state with only the bundle and the same endpoint.

| Phase | Conductors observed | Peer identities per conductor | Integrated genesis authors per conductor | Integrated DHT operations per conductor | Elapsed |
|---|---:|---:|---:|---:|---:|
| Initial network | 3 | 3 | 3 | 21 | 19.3 s |
| After fresh join | 4 | 4 | 4 | 28 | 114.9 s |

The assertions checked the exact discovered keys and the author of each integrated genesis DHT record, including the joining agent. A separate loopback run without the namespace also completed with the same counts. Its phases took 27.0 and 114.7 seconds. These are fixture timings.

## Scope against the common acceptance tests

| Test | Result | Boundary |
|---|---|---|
| 01 Independent deployment | Partial | Separate conductor state and keys exchanged native operations on one host under one operator. |
| 02 DNS independence | Partial | Discovery and genesis integration worked in a loopback-only namespace with conventional name resolution denied. The Moss client and a member operation were outside this run. |
| 03 Bootstrap independence | Partial | A new agent joined through locally operated bootstrap and relay services. The fixture had no credential issuer or member authorization policy. |
| 08 Application development | Partial | The native tools packaged a minimal one-role hApp. The probe used no application zomes or member interface. |

The other [common acceptance tests](../../tests/README.md) remain Untested for this configuration. The single local bootstrap and relay remained online. The fixture did not exercise founder loss, identity recovery, private payloads, membership and resource authorization, distribution, data recovery or member usability. Moss has its own group management and user-facing runtime, which this conductor experiment did not launch. [Moss project](https://github.com/lightningrodlabs/moss).

**Native discovery and genesis integration were observed within the local topology.**
