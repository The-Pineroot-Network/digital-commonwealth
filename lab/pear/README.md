# Pear replication, runtime distribution and Commonwealth Hello lab

**Status** · Disposable Round 3 experiment. No foundational technology has been selected.

The lab runs three isolated exercises. The first uses Hypercore, Hyperswarm and HyperDHT under Node.js to test log replication, cold bootstrap and data recovery. The second uses the native Pear v3.8.0 CLI and Bare v1.40.0 runtime to test independent software staging, seeding, warm-sidecar bootstrap behavior and clean application installation after the original publisher disappears. The third exercises a disposable **Commonwealth Hello** composition (`commonwealth-hello.cjs`) using Hypercore, Hyperswarm, HyperDHT and Node.js `node:crypto` to measure how much custom identity, encryption, membership and scoped authorization code is required beyond native Holepunch transport and replication. The [Pear architecture documentation](https://docs.pears.com/) describes how these modules relate to the Pear CLI, Bare and Pear OTA.

## Reproduce

Use x86-64 Linux with Bash, `ip` from iproute2, `unshare` from util-linux, unprivileged user, mount and PID namespaces, `curl`, `jq`, `unzip`, `tar`, `sha256sum` and Node.js 26.13.1. The lockfile pins the npm package versions and integrity hashes, and `run-runtime.sh` checks SHA-256 digests for the pinned Pear and Bare release archives before entering the isolated namespace. Each exercise starts in a new network namespace with loopback as its sole interface; `run-hello.sh` also enters a private mount and PID namespace with an empty `/etc/resolv.conf` and `hosts: files` in `/etc/nsswitch.conf`.

From the repository root, run the following commands.

```sh
npm --prefix lab/pear ci --ignore-scripts --no-audit --no-fund
npm --prefix lab/pear run experiment
bash lab/pear/run-runtime.sh
npm --prefix lab/pear run hello
```

Each command prints JSON records and exits nonzero if an assertion fails. The [CI workflow](../../.github/workflows/pear.yml) repeats all three exercises on a standard hosted Linux runner and uploads the transcripts.

## Procedure

### 1. Primitive log replication (`experiment.cjs`)

1. Confirm the isolated namespace has only a loopback interface and no external routes. Confirm a conventional DNS query fails in that namespace.
2. Start a local HyperDHT bootstrap at `127.0.0.1:49737` and a founding writer. Append three synthetic blocks. Start two replica processes with separate storage, DHT ports and transport keys. Both replicas download the complete log from the writer.
3. While both replica processes are running, kill the writer and original bootstrap. Remove the writer's temporary storage and close both replicas. Start a fresh bootstrap at `127.0.0.1:49738` with an empty upstream list.
4. Start a clean client using the public feed key and replacement bootstrap address. With no publisher running, require the download to time out and verify that the client saw no peer and gained no blocks.
5. Restart one replica at a time. Verify all three blocks from disk before it creates a swarm. Check that appending is rejected. Then allow a fresh client with empty storage to find the sole active publisher via the new bootstrap and retrieve the blocks. Compare the connected peer key, feed key, log length, Merkle tree hash and SHA-256 digests against observations from the previous stages. Stop the client and replica before repeating with the other replica.

### 2. Native Pear runtime distribution (`run-runtime.sh`)

1. Download and SHA-256-verify Pear CLI `v3.8.0` and Bare `v1.40.0` (or verify cached copies when `PEAR_ASSET_CACHE` is supplied), assemble a minimal `commonwealth-hello` source tree containing `bare` and `commonwealth-hello.js`, record expected SHA-256 digests and enter an isolated user, mount, network and PID namespace with loopback only and zero IPv4 or IPv6 routes.
2. Start a local HyperDHT bootstrap at `127.0.0.1:49739`. Using an isolated `publisher` home profile, run `pear touch`, `pear stage` and `pear seed` against that local bootstrap, then delete the original `source` directory.
3. Verify a warm-sidecar bootstrap control: start a `blocked` profile whose sidecar binds to an unavailable bootstrap (`127.0.0.1:49740`), then confirm a subsequent `pear install --dht-bootstrap 127.0.0.1:49739` fails with `ERR_NETWORK_TIMEOUT` because the already-running sidecar retains its initial bootstrap configuration.
4. From an empty `replica` profile, run `pear install` via `127.0.0.1:49739`, verify the installed `bare` and `commonwealth-hello.js` SHA-256 digests and execute `./bare ./commonwealth-hello.js`.
5. Shut down the `publisher` sidecar and delete both the `publisher` store and the `replica` extracted output files, leaving only the `replica` Pear Hypercore store.
6. Run `pear seed` from the retained `replica` store and run `pear install` from a fresh empty `fresh` profile. Before accepting the unmodified install, copy the installed payload to a scratch directory, mutate 1 byte of `commonwealth-hello.js` and confirm `sha256sum --check` rejects the modified copy with nonzero exit code `1` (Test 10). Then verify the unmodified `fresh` SHA-256 digests and execute `./bare ./commonwealth-hello.js` (`Hello, Commonwealth. v1.40.0`).

### 3. Commonwealth Hello composition (`commonwealth-hello.cjs`)

1. Enter an isolated user, mount, network and PID namespace (`unshare --user --map-root-user --net --mount --pid --fork --kill-child`) with an empty `/etc/resolv.conf`, `hosts: files` in `/etc/nsswitch.conf`, loopback only, zero IPv4 or IPv6 routes and verified DNS failure (`dns.lookup` and `Resolver.resolve4`).
2. Start a local HyperDHT bootstrap (`127.0.0.1:49741`), co-steward operators `operator-a`, `operator-b` and `operator-c` and clean member profiles `alice-d1` and `bob`, each in separate child processes with distinct storage paths, Ed25519/X25519 keys, transport keys and writable `authority-core` feeds. Co-sign a 2-of-3 genesis charter across all three operators.
3. Verify that `operator-a` has no unilateral post-genesis monopoly by appending `ADMIT_MEMBER` for Alice solely on `operator-a`'s authority feed (`1/3` signatures < threshold `2`) and confirming `operator-b` and `operator-c` leave Alice `NOT_ADMITTED`. Then co-sign Alice's admission (`operator-a` and `operator-b`) and grants for `resource:alpha` (`operator-a` and `operator-b`) and `resource:control` (`operator-a` and `operator-c`) across the federated authority feeds.
4. Have Alice sign a greeting to `resource:alpha` at `operator-b`, replicate `publicState` to `operator-c` and verify through `bob` reading solely from `operator-c` (Tests 07, 08 and 09).
5. Have Alice send a unique end-to-end encrypted payload to Bob (ephemeral X25519 ECDH, HKDF-SHA256, ChaCha20-Poly1305 AEAD and Ed25519 outer and inner signatures) into `operator-b`'s correspondence Hypercore store. Inspect `operator-b`'s raw stored block bytes and metadata, confirm `operator-b`'s own key fails decryption and confirm `bob` replicates from `operator-b`, verifies Alice's signatures and decrypts the original payload (Test 06).
6. Confirm `operator-b` and `operator-c` deny an out-of-scope write to `resource:beta`, co-sign revocation of `resource:alpha` (`operator-a` and `operator-c`), reject a second write to `resource:alpha` and still permit `resource:control` (Test 09).
7. Co-sign revocation of Alice's membership (`operator-a` and `operator-b`), confirm `operator-c` rejects member writes (`MEMBERSHIP_REVOKED`) while verifying a standalone Ed25519 challenge against Alice's identity key (Test 07).
8. Export Alice's identity from `alice-d1` to clean `alice-d2`, delete `alice-d1`, kill `operator-a` (`SIGKILL`) and delete its entire storage directory (including its private keys), retire the initial bootstrap, restart surviving `operator-b` and `operator-c` from retained disk storage onto a fresh bootstrap (`127.0.0.1:49742`) and verify a fresh challenge signed on `alice-d2` against Alice's original public key at `operator-b` (Test 05).
9. Start a brand-new clean client `charlie-d` with an empty directory on the replacement bootstrap (`127.0.0.1:49742`), have surviving `operator-b` and `operator-c` co-sign an invitation admitting Charlie and granting `resource:post-founder` without `operator-a`, have Charlie publish a signed greeting through `operator-b` and have clean client `bob` replicate and verify Charlie's greeting through `operator-c` (Tests 03 and 04).
10. Report exact non-empty line counts distinguishing custom identity, encryption and federated governance code from Holepunch replication and transport wiring.

See the [experimental record](../../results/pear/README.md) for observations and limits.

**Hypercore provides replication and transport while identity, confidentiality, membership and authorization require custom composition.**
