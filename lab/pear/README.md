# Pear replication and runtime distribution lab

**Status** · Disposable Round 3 experiment. No foundational technology has been selected.

The lab runs two isolated exercises. The first uses Hypercore, Hyperswarm and HyperDHT under Node.js to test log replication, cold bootstrap and data recovery. The second uses the native Pear v3.8.0 CLI and Bare v1.40.0 runtime to test independent software staging, seeding, warm-sidecar bootstrap behavior and clean application installation after the original publisher disappears. The [Pear architecture documentation](https://docs.pears.com/) describes how these modules relate to the Pear CLI, Bare and Pear OTA.

## Reproduce

Use x86-64 Linux with Bash, `ip` from iproute2, `unshare` from util-linux, unprivileged user, mount and PID namespaces, `curl`, `jq`, `unzip`, `tar`, `sha256sum` and Node.js 26.13.1. The lockfile pins the npm package versions and integrity hashes, and `run-runtime.sh` checks SHA-256 digests for the pinned Pear and Bare release archives before entering the isolated namespace. Each exercise starts in a new network namespace with loopback as its sole interface.

From the repository root, run the following commands.

```sh
npm --prefix lab/pear ci --ignore-scripts --no-audit --no-fund
npm --prefix lab/pear run experiment
bash lab/pear/run-runtime.sh
```

Each command prints JSON records and exits nonzero if an assertion fails. The [CI workflow](../../.github/workflows/pear.yml) repeats both exercises on a standard hosted Linux runner and uploads the transcripts.

## Procedure

### 1. Primitive log replication (`experiment.cjs`)

1. Confirm the isolated namespace has only a loopback interface and no external routes. Confirm a conventional DNS query fails in that namespace.
2. Start a local HyperDHT bootstrap at `127.0.0.1:49737` and a founding writer. Append three synthetic blocks. Start two replica processes with separate storage, DHT ports and transport keys. Both replicas download the complete log from the writer.
3. While both replica processes are running, kill the writer and original bootstrap. Remove the writer's temporary storage and close both replicas. Start a fresh bootstrap at `127.0.0.1:49738` with an empty upstream list.
4. Start a clean client using the public feed key and replacement bootstrap address. With no publisher running, require the download to time out and verify that the client saw no peer and gained no blocks.
5. Restart one replica at a time. Verify all three blocks from disk before it creates a swarm. Check that appending is rejected. Then allow a fresh client with empty storage to find the sole active publisher via the new bootstrap and retrieve the blocks. Compare the connected peer key, feed key, log length, Merkle tree hash and SHA-256 digests against observations from the previous stages. Stop the client and replica before repeating with the other replica.

### 2. Native Pear runtime distribution (`run-runtime.sh`)

1. Download and SHA-256-verify Pear CLI `v3.8.0` and Bare `v1.40.0`, assemble a minimal `commonwealth-hello` source tree containing `bare` and `commonwealth-hello.js`, record expected SHA-256 digests and enter an isolated user, mount, network and PID namespace with loopback only and zero IPv4 or IPv6 routes.
2. Start a local HyperDHT bootstrap at `127.0.0.1:49739`. Using an isolated `publisher` home profile, run `pear touch`, `pear stage` and `pear seed` against that local bootstrap, then delete the original `source` directory.
3. Verify a warm-sidecar bootstrap control: start a `blocked` profile whose sidecar binds to an unavailable bootstrap (`127.0.0.1:49740`), then confirm a subsequent `pear install --dht-bootstrap 127.0.0.1:49739` fails with `ERR_NETWORK_TIMEOUT` because the already-running sidecar retains its initial bootstrap configuration.
4. From an empty `replica` profile, run `pear install` via `127.0.0.1:49739`, verify the installed `bare` and `commonwealth-hello.js` SHA-256 digests and execute `./bare ./commonwealth-hello.js`.
5. Shut down the `publisher` sidecar and delete both the `publisher` store and the `replica` extracted output files, leaving only the `replica` Pear Hypercore store.
6. Run `pear seed` from the retained `replica` store, then run `pear install` from a fresh empty `fresh` profile, verify the SHA-256 digests and execute `./bare ./commonwealth-hello.js` (`Hello, Commonwealth. v1.40.0`).

See the [experimental record](../../results/pear/README.md) for observations and limits.

**A retained Pear store can re-seed and install a verified application after the publisher is removed.**
