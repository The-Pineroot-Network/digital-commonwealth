# Freenet isolated contract distribution

**Status** · Disposable Round 3 experiment. No foundation or production deployment has been selected.

**Companion documents** · [Common acceptance specification](../../tests/README.md) · [Experimental record](../../results/freenet/README.md)

## Reproduce

Use x86-64 Linux with unprivileged user, network and mount namespaces enabled. The experiment uses Bash, curl, GNU coreutils, iproute2, util-linux, OpenSSL 3 or later and Python 3. It needs internet access during provisioning to fetch the two pinned Freenet release archives. The runner checks their SHA-256 digests before starting the isolated phase. [Freenet v0.2.172 release](https://github.com/freenet/freenet-core/releases/tag/v0.2.172)

```bash
bash lab/freenet/run.sh ./freenet-evidence
```

The output directory must be new. The runner records assertions, peer queries, logs, signed state, served assets and the publisher's public key there. Private keys, node stores and client profiles live in temporary directories which the runner removes after it stops the nodes. The [GitHub Actions workflow](../../.github/workflows/freenet.yml) retains the public measurements and run summary.

## Topology and trial

| Role | Freenet peering | Local API | Bootstrap input |
|---|---|---|---|
| Founder A | `127.0.0.1:31371` | `127.0.0.1:7501` | Empty gateway list |
| Surviving gateway B | `127.0.0.1:31372` | `127.0.0.1:7502` | A's address and X25519 public key |
| Initial peer C | `127.0.0.1:31373` | `127.0.0.1:7503` | B's address and X25519 public key |
| Replacement peer D | `127.0.0.1:31374` | `127.0.0.1:7504` | B's address and X25519 public key |

Every node has a distinct transport identity, store and configuration. The runner starts D with empty directories after stopping A and removing A's store. Reader profiles start empty and use the website contract ID through their own peer's local API. All roles are administered by one person or one CI job on the same host.

The runner provisions the binaries, then creates a network namespace with just loopback and a mount namespace with an empty resolver configuration and files-only hostname lookup. It checks the absence of external IPv4 and IPv6 routes, attempts a forbidden connection to a documentation address and confirms that a conventional hostname fails to resolve. It supplies numeric bootstrap addresses and suppresses remote gateway index loading and automatic updates for the pinned release.

The fixture is a two-file static website carrying a unique public greeting. The built-in `fdev website` contract packages the files as XZ-compressed state and signs the version and archive with Ed25519. The operator publishes through A. C and B retrieve the contract before A is stopped, then D fetches and serves the original state through the surviving overlay. The runner verifies the downloaded archive against the original public key and confirms that an edited copy fails verification. It moves the website signing key into a separate publisher profile, signs an update through B and verifies the new content through D. If the command times out waiting for acknowledgement, the runner checks the returned state against the new greeting and original public key. [Freenet website contract](https://github.com/freenet/freenet-core/tree/v0.2.172/crates/website-contract)

The contract exercises public content and one publisher key. It provides no exercise of private messaging, membership or scoped permission changes.

**The replacement peer starts after the founder stops.**
