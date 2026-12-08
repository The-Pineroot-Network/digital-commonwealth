# Pear / Hypercore experimental record

**Status** · Round 3 observation. No foundational technology has been selected.

**Companion documents** · [Lab procedure](../../lab/pear/README.md) · [03 — Round 2 assessment, Section 18](../../research/digital-commonwealth-round-2-research.md#18-round-3-acceptance-testing)

## 1. Environment and evidence

The [primitive replication transcript](loopback-replication.jsonl) and [native runtime distribution transcript](runtime-distribution.jsonl) come from completed runs on December 8, 2026 UTC on Linux 7.3.5 x86-64. The primitive trial used Node.js 26.13.1, Hypercore 11.41.2, Hyperswarm 4.17.2 and HyperDHT 6.37.0 installed by `npm ci`. The runtime distribution trial used digest-verified release archives for Pear `v3.8.0` (bundling Bare `1.37.1` in its sidecar) and standalone Bare `v1.40.0` as the distributed payload, coordinated through a local HyperDHT bootstrap (`127.0.0.1:49739`). In both trials the namespace had loopback enabled, zero IPv4 and IPv6 routes and no external interface. A query for `example.com` in the primitive trial returned `ECONNREFUSED`. All bootstrap addresses were IPv4 literals.

The protocol modules identify MIT licenses and Pear `v3.8.0` publishes an Apache 2.0 license. [Hypercore source](https://github.com/holepunchto/hypercore/tree/v11.41.2) · [Hyperswarm source](https://github.com/holepunchto/hyperswarm/tree/v4.17.2) · [HyperDHT source](https://github.com/holepunchto/hyperdht/tree/v6.37.0) · [Pear documentation](https://docs.pears.com/) · [Pear v3.8.0 release](https://github.com/holepunchto/pear/releases/tag/v3.8.0)

## 2. Observations

| Stage | Observed result |
|---|---|
| Initial replication | The founding writer and two replicas ran in distinct processes with separate keys, sockets and stores. Each replica started at length zero and obtained all three blocks from the writer. |
| Loss of original infrastructure | Both original processes exited on `SIGKILL`. The writer's temporary store was removed. The replacement bootstrap was started with no upstream peers and used a different port. |
| No-publisher control | A clean client connected to no peer, retained length zero and got `REQUEST_TIMEOUT`. |
| Recovery from replicas B and C | Each restarted replica read all three blocks locally before setting up its swarm. Separate clean clients discovered each replica via the replacement bootstrap and verified the writer's feed key, three-block tree hash and block digests. Both replicas rejected an append with `SESSION_NOT_WRITABLE`. |
| Native Pear staging and warm-sidecar control | `pear touch`, `pear stage` and `pear seed` published a two-target application (`bare` v1.40.0 and `commonwealth-hello.js`) via the local bootstrap, after which the source tree was deleted. A profile whose sidecar had already started with an unreachable bootstrap (`127.0.0.1:49740`) timed out (`ERR_NETWORK_TIMEOUT`) even when `pear install` passed `--dht-bootstrap 127.0.0.1:49739`, showing that bootstrap selection binds when the sidecar starts. |
| Clean install and post-publisher re-seeding | An empty `replica` profile installed and executed the verified application (`Hello, Commonwealth. v1.40.0`). After the `publisher` sidecar stopped and both the `publisher` store and `replica` extracted binaries were deleted, `pear seed` from the retained `replica` store served a fresh empty `fresh` profile, which installed matching SHA-256 binaries and executed the payload. |

Both trials used one host, one operator and isolated loopback namespaces. They did not exercise cross-host NAT traversal or independent human administrators. Critically, recovering a single-writer feed or `pear://` link after removing the publisher key preserves verification and re-seeding of existing versions while leaving new version publication tied to the original key unless multi-writer or key-migration machinery is added.

## 3. Round 3 worksheet scope

| ID | Status for Pear / Hypercore | Basis |
|---|---|---|
| 01 Independent deployment | Partial | Separately configured primitive peers and isolated Pear profiles exchanged native operations under one operator. |
| 02 DNS independence | Partial | Both primitive replication and native Pear CLI staging, seeding and installation succeeded in loopback-only namespaces without conventional DNS. |
| 03 Bootstrap independence | Partial | Fresh primitive clients and fresh Pear profiles bootstrapped via local numeric HyperDHT nodes. Warm sidecars required restart to change bootstrap addresses. Member enrollment remains untested. |
| 04 Founding node failure | Partial | Retained stores continued serving verified feed blocks and `pear install` payloads after founder shutdown and store deletion. Write authority remained with the retired founder key. |
| 05 Portable identity | Untested | Both trials used per-profile keys without member key export or rotation. |
| 06 Encrypted correspondence | Untested | Both fixtures distributed public feeds and application artifacts. |
| 07 Membership authorization | Untested | Neither trial exercised invitation credentials or revocation. |
| 08 Application development | Partial | A minimal Bare CLI fixture (`commonwealth-hello.js`) was staged, distributed and executed through `pear install`, without identity or messaging logic. |
| 09 Scoped permissions | Untested | Feed and `pear://` keys do not provide scoped member or application capability revocation natively. |
| 10 Independent distribution | Partial | A fresh profile installed and SHA-256-verified the Bare runtime and script from a surviving replica store after the original publisher and source directory were removed. Tampered-chunk rejection relies on Hypercore Merkle verification; initial Pear CLI bootstrap still required an external archive during provisioning. |
| 11 Data continuity | Partial | Both raw Hypercore logs and staged Pear application bundles were recovered into empty stores after origin deletion. |
| 12 Member usability | Untested | All commands were automated. |

**Retained stores preserved both Hypercore logs and native Pear application installs after publisher removal.**
