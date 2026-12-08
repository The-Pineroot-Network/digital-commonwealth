# Pear / Hypercore experimental record

**Status** · Round 3 observation. No foundational technology has been selected.

**Companion documents** · [Lab procedure](../../lab/pear/README.md) · [03 — Round 2 assessment, Section 18](../../research/digital-commonwealth-round-2-research.md#18-round-3-acceptance-testing)

## 1. Environment and evidence

The [raw transcript](loopback-replication.jsonl) is from a completed run on December 8, 2026 UTC. The test ran on Linux 7.3.5 x86-64 with Node.js 26.13.1, Hypercore 11.41.2, Hyperswarm 4.17.2 and HyperDHT 6.37.0. Versions were read from the packages installed by `npm ci`. The namespace had loopback enabled, zero IPv4 and IPv6 routes in its main routing tables and no external interface. A query for `example.com` through the configured DNS resolver returned `ECONNREFUSED`. The bootstrap address used by peers in each phase was an IPv4 literal.

The protocol modules are maintained upstream by Holepunch and identify MIT licenses. The experiment covered their use under Node.js. The Pear project also publishes a CLI and an OTA library based on Bare. Its v3.8.0 release notes say installation now runs as a sidecar operation. Full runtime installation, staging, seeding and updates remain untested. [Hypercore source](https://github.com/holepunchto/hypercore/tree/v11.41.2) · [Hyperswarm source](https://github.com/holepunchto/hyperswarm/tree/v4.17.2) · [HyperDHT source](https://github.com/holepunchto/hyperdht/tree/v6.37.0) · [Pear documentation](https://docs.pears.com/) · [Pear v3.8.0 release](https://github.com/holepunchto/pear/releases/tag/v3.8.0)

## 2. Observations

| Stage | Observed result |
|---|---|
| Initial replication | The founding writer and two replicas ran in distinct processes with separate keys, sockets and stores. Each replica started at length zero and obtained all three blocks from the writer. |
| Loss of original infrastructure | Both original processes exited on `SIGKILL`. The writer's temporary store was removed. The replacement bootstrap was started with no upstream peers and used a different port. |
| No-publisher control | A clean client connected to no peer, retained length zero and got `REQUEST_TIMEOUT`. |
| Recovery from replica B | The restarted replica read all three blocks locally before setting up its swarm. A clean client discovered that replica via the new bootstrap and received the complete log. |
| Recovery from replica C | With replica B retired, a second clean client discovered replica C and received the complete log after the same local recovery. |
| Integrity and write control | Both replicas and both clean clients matched the writer's feed key, three-block tree hash and three block digests. Both replicas rejected an append with `SESSION_NOT_WRITABLE`. |

The test used a single host, one operator and one network namespace. It did not exercise operator separation, cross-host connectivity, NAT traversal, high load or a long outage. Clients received the feed public key and replacement bootstrap address through the harness. They had no existing store, cached peer list or publisher address. The test used a public synthetic feed and a single writer. Recovering the feed under these conditions preserved its contents and left write authority with the missing writer key.

## 3. Round 3 worksheet scope

| ID | Status for Pear / Hypercore | Basis |
|---|---|---|
| 01 Independent deployment | Partial | Separately configured compatible primitive peers ran on one host under one operator. |
| 02 DNS independence | Partial | Native primitive discovery and replication passed without conventional DNS. Full Pear operation remains untested. |
| 03 Bootstrap independence | Partial | Fresh clients recovered the feed through a new independent bootstrap. Test-member admission and Pear runtime bootstrap remain untested. |
| 04 Founding node failure | Partial | The read-only feed remained recoverable after writer and bootstrap removal. The replicas could not append. |
| 05 Portable identity | Untested | The test created disposable transport and feed keys. |
| 06 Encrypted correspondence | Untested | The fixture was a public feed. |
| 07 Membership authorization | Untested | The experiment used no membership credential. |
| 08 Application development | Untested | The harness exercised a log with synthetic records. |
| 09 Scoped permissions | Untested | The feed key is distinct from application-scoped grants and revocation. |
| 10 Independent distribution | Untested | The experiment replicated data blocks. Pear application and runtime distribution remain untested. |
| 11 Data continuity | Partial | The log-level exercise passed twice from independent disk stores. Full application state continuity remains untested. |
| 12 Member usability | Untested | The harness automated client startup. |

**The verified result covers recovery of existing feed contents.**
