# Holochain DHT continuity, founder removal and capability validation

**Status:** Round 3 component evidence. The foundational architecture remains open.

## Run record

The isolated namespace run completed with exit status 0 on 8 December 2026 UTC on x86-64 Arch Linux (kernel 7.3.5-arch1-1). It used Holochain conductor 0.7.2, `hc` 0.7.2, Kitsune2 bootstrap and iroh relay 0.5.4 and Rust 1.96.1 targeting `wasm32-unknown-unknown` with `hdi` 0.8.2 and `hdk` 0.7.2. The three Holochain binaries matched the release digests. The [lab recipe](../../lab/holochain/README.md) reproduces the commands. The [isolated run output](isolated-run.json) records the DNA hash, isolation checks, timings and per-conductor assertions. [Official release](https://github.com/holochain/holochain/releases/tag/holochain-0.7.2).

One operator compiled the disposable `commonwealth_hello` integrity and coordinator zomes offline from a locked Cargo workspace and packed a one-role hApp (`uhC0kCAfj5cUjmvrUYgF8bq_ShLKzxg7K4lSShPnZfiHA9KK5gvxL`). The Linux user, network and mount namespace exposed only loopback (`lo`), carried no default route and shadowed host DNS sockets and `/etc/resolv.conf`. A `getent ahosts example.net` lookup failed with exit status 13 before the Holochain processes started.

### Network convergence

| Phase | Active conductors | Discovered peers per conductor | Integrated genesis authors per conductor | Integrated DHT operations per conductor | Elapsed |
|---|---:|---:|---:|---:|---:|
| Initial network | 3 | 3 | 3 | 34 | 15.3 s |
| After founder removal and fresh join | 3 (`node-b`, `node-c`, `fresh-node`) | 4 | 4 | 65–67 | 68.1 s |

### Founder removal and data continuity

1. Founder `node-a` authored signed greeting `uhCkkwSBcdDepPfzwtqv7W4AxoRmZ2oNrxrOhAw8g4HFLmBLrX8PU`; surviving conductors `node-b` and `node-c` retrieved and verified its author public key and payload over the DHT.
2. After confirming `node-a` was serving (`list-apps`), the script stopped `node-a`, verified its admin port was closed and deleted `node-a`'s entire sandbox state directory.
3. Clean client `fresh-node` started from empty state with only the hApp bundle and local bootstrap endpoint, converged with `node-b` and `node-c` (integrating genesis records for all four authors including stopped `node-a`), retrieved `node-a`'s original greeting by hash and anchor and verified its author key and payload.
4. Surviving `node-b` authored a post-founder greeting (`uhCkkjgxEr3VKtgbRB8ikAsDUQ9GfSU-QvokguHf3hjj_QrgnPKSH`), which both `node-c` and `fresh-node` retrieved and verified.

### Native scoped capability enforcement

On `node-b`, `setup_cap_grants` created two native `Transferable` capability grants (`alpha-publish` for `publish_alpha` and `control-read` for `read_control`), leaving `publish_beta` ungranted. An unprivileged external Ed25519 caller key invoked `node-b` over `AppWebsocket`:

| Capability probe | Result observed |
|---|---|
| `publish_alpha` with `alpha_secret` | Succeeded (`uhCkk3dj6gnUdmbgJ0RP7pjhEAc3KruVyNy8-JRIhAw8O5fZa29Rv`) |
| `publish_beta` with `alpha_secret` (out of scope) | Rejected (`zome_call_unauthorized`) |
| `read_control` with `control_secret` (before revocation) | Succeeded (returned `node-a`'s greeting) |
| `publish_alpha` with `alpha_secret` (after `delete_cap_grant`) | Rejected (`zome_call_unauthorized`) |
| `read_control` with `control_secret` (after `alpha-publish` revocation) | Succeeded (returned `node-a`'s greeting) |

## Scope against the common acceptance tests

| Test | Result | Boundary |
|---|---|---|
| 01 Independent deployment | Partial | Separate conductor directories, keystores and agent keys exchanged native zome operations on one host under one operator. |
| 02 DNS independence | Partial | All DHT discovery, entry replication, founder removal and capability checks ran inside a loopback-only namespace with conventional name resolution denied. The Moss client and multi-host routing were outside this run. |
| 03 Bootstrap independence | Partial | A clean conductor joined from empty state through locally operated bootstrap and relay services and verified signed DHT entries. The fixture had no credential issuer or member authorization policy. |
| 04 Founding node failure | Partial | Confirmed `node-a` serving, stopped `node-a`, verified its admin port closed, deleted its sandbox directory, joined `fresh-node` and verified a post-founder greeting from `node-b` on `node-c` and `fresh-node`. One operator ran all processes on loopback and the local bootstrap and relay remained online. |
| 08 Application development | Partial | Compiled disposable Rust integrity (`hdi` 0.8.2) and coordinator (`hdk` 0.7.2) zomes to WebAssembly from a locked Cargo workspace and exercised them over conductor WebSockets. No member interface or external developer reproduction was run. |
| 09 Scoped permissions | Partial | Exercised native `Transferable` capability grants, out-of-scope rejection, `delete_cap_grant` revocation and control preservation on `node-b` via `AppWebsocket`. Per-resource read scoping across separate member identities, remote P2P callers and peer grant propagation were not exercised. |
| 11 Data continuity | Partial | Stopped and deleted origin `node-a` after replication, joined `fresh-node` from empty state and retrieved `node-a`'s signed greeting by hash and anchor with verified author key and payload. Multi-host replicas and formal retention or export limits were outside this run. |

The remaining [common acceptance tests](../../tests/README.md) (`05 Portable identity`, `06 Encrypted correspondence`, `07 Membership authorization`, `10 Independent distribution` and `12 Member usability`) remain Untested for this configuration. Moss has its own group management and user-facing runtime, which this conductor experiment did not launch. [Moss project](https://github.com/lightningrodlabs/moss).

**DHT entry continuity across founder deletion and native scoped capability revocation were observed within the local fixture.**
