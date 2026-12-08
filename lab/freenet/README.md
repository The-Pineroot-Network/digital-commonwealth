# Freenet isolated contract distribution

**Status** · Disposable Round 3 experiment. No foundation or production deployment has been selected.

**Companion documents** · [Common acceptance specification](../../tests/README.md) · [Experimental record](../../results/freenet/README.md)

## Reproduce

Use x86-64 Linux with unprivileged user, network and mount namespaces enabled. The experiment uses Bash, curl, GNU coreutils, iproute2, util-linux, OpenSSL 3 or later, Python 3 and a Rust toolchain with the `wasm32-unknown-unknown` target. Provisioning fetches the two pinned Freenet release archives and builds the locked WebAssembly contract from [the contract manifest](contract/Cargo.toml) before entering the isolated namespace. The runner checks the release SHA-256 digests and locks dependencies against `Cargo.lock` before starting the isolated phase. [Freenet v0.2.172 release](https://github.com/freenet/freenet-core/releases/tag/v0.2.172)

```bash
bash lab/freenet/run.sh ./freenet-evidence
```

The output directory must be new. The runner records assertions, peer queries, build logs, WASM digests, signed states, served assets and public keys there. Private keys, node stores and client profiles live in temporary directories which the runner removes after it stops the nodes. The [GitHub Actions workflow](../../.github/workflows/freenet.yml) retains the sanitized measurements and run summary.

## Topology and isolation

| Role | Freenet peering | Local API | Bootstrap input |
|---|---|---|---|
| Founder A | `127.0.0.1:31371` | `127.0.0.1:7501` | Empty gateway list |
| Surviving gateway B | `127.0.0.1:31372` | `127.0.0.1:7502` | A's address and X25519 public key |
| Initial peer C | `127.0.0.1:31373` | `127.0.0.1:7503` | B's address and X25519 public key |
| Replacement peer D | `127.0.0.1:31374` | `127.0.0.1:7504` | B's address and X25519 public key |

Every node has a distinct transport identity, store and configuration. The runner starts D with empty directories after stopping A and removing A's store. Reader profiles start empty and query contract IDs through their own peer's local API. All roles are administered by one person or one CI job on the same host.

The runner provisions the binaries and builds the WebAssembly contract. It then creates a network namespace with loopback only and a mount namespace with an empty resolver configuration and files-only hostname lookup. It checks the absence of external IPv4 and IPv6 routes, attempts a forbidden connection to a documentation address and confirms a conventional hostname fails to resolve. It supplies numeric bootstrap addresses and suppresses remote gateway index loading and automatic updates for the pinned release.

## Exercised contracts

| Contract | Source | Native vs custom scope |
|---|---|---|
| Built-in website contract | [Freenet website contract](https://github.com/freenet/freenet-core/tree/v0.2.172/crates/website-contract) | Native `fdev website` packaging with Ed25519 over version and XZ-compressed archive verified offline by OpenSSL |
| Commonwealth Hello contract | [Contract source](contract/src/lib.rs) and [client helper](hello-client.py) | Custom Rust WASM `ContractInterface` enforcing charter-signed governance, scoped writes, membership revocation and Ed25519/X25519/HKDF-SHA256/ChaCha20-Poly1305 envelopes |

1. **Built-in website contract**: The operator publishes a two-file static site through A. C and B retrieve the contract before A stops, then D fetches and serves the original state through B. The runner verifies the archive against the publisher's public key and confirms an edited copy fails verification. It then moves the signing key to a second publisher profile, signs an update through B and verifies the updated state through D.
2. **Commonwealth Hello contract**: Contract parameters hold the charter issuer's 32-byte Ed25519 verifying key. Before A stops, the charter issuer initializes the ledger on A, admits Alice, grants `resource:alpha` and `resource:control` and leaves `resource:beta` ungranted. Alice publishes a signed member entry, writes to `resource:alpha` and publishes an end-to-end encrypted envelope for Bob. The Freenet WASM contract rejects Alice's write to `resource:beta`. After A stops and its store is removed, D fetches the state through B. The helper inspects B's retrieved state and on-disk store files to confirm plaintext absence and record operator-visible metadata. It confirms an unrelated operator X25519 key fails decryption and decrypts Bob's payload. D subscribes to the contract. B then publishes scope revocation for `resource:alpha` plus membership revocation for Alice. D rejects post-revocation retries via the WASM contract while Alice's standalone Ed25519 challenge signature still verifies.

**The replacement peer starts after the founder stops.**
