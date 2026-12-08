# Pear primitive replication lab

**Status** · Disposable Round 3 experiment. No foundational technology has been selected.

The lab uses Hypercore, Hyperswarm and HyperDHT under Node.js to test log replication, cold bootstrap and data recovery. The [Pear architecture documentation](https://docs.pears.com/) describes how these modules relate to the Pear CLI, Bare and Pear OTA.

## Reproduce

Use Linux with Bash, `ip` from iproute2, `unshare` from util-linux, unprivileged user namespaces and Node.js 26.13.1. The lockfile pins the package versions and integrity hashes. Dependency installation requires access to the npm registry or a populated cache. The experiment starts in a new network namespace with loopback as its sole interface. If the namespace cannot be created, the run exits.

From the repository root, run the following commands.

```sh
npm --prefix lab/pear ci --ignore-scripts --no-audit --no-fund
npm --prefix lab/pear run experiment
```

The command prints one JSON record per step and exits nonzero if an assertion fails. The final record should report two retained replicas, two clean recoveries and three verified blocks. Each execution creates fresh temporary stores and independent peer keys. The [CI workflow](../../.github/workflows/pear.yml) repeats the exercise on a standard hosted Linux runner and uploads the log.

## Procedure

1. Confirm the isolated namespace has only a loopback interface and no external routes. Confirm a conventional DNS query fails in that namespace.
2. Start a local HyperDHT bootstrap at `127.0.0.1:49737` and a founding writer. Append three synthetic blocks. Start two replica processes with separate storage, DHT ports and transport keys. Both replicas download the complete log from the writer.
3. While both replica processes are running, kill the writer and original bootstrap. Remove the writer's temporary storage and close both replicas. Start a fresh bootstrap at `127.0.0.1:49738` with an empty upstream list.
4. Start a clean client using the public feed key and replacement bootstrap address. With no publisher running, require the download to time out and verify that the client saw no peer and gained no blocks.
5. Restart one replica at a time. Verify all three blocks from disk before it creates a swarm. Check that appending is rejected. Then allow a fresh client with empty storage to find the sole active publisher via the new bootstrap and retrieve the blocks. Compare the connected peer key, feed key, log length, Merkle tree hash and SHA-256 digests against observations from the previous stages. Stop the client and replica before repeating with the other replica.

See the [experimental record](../../results/pear/README.md) for observations and limits.

**A retained replica can serve an existing log without its writer.**
