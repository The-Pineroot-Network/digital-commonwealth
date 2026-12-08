# Freenet experimental record

**Status** · Round 3 observation. No foundational technology has been selected.

**Companion documents** · [Lab procedure](../../lab/freenet/README.md) · [Common acceptance specification](../../tests/README.md) · [05 — Round 3 Experimental Research](../../research/digital-commonwealth-round-3-research.md)

## 1. Environment

The experiments used Freenet `0.2.172` at source revision `f9cc8d63c0d0` (`Build timestamp: 2026-12-05T02:59:53Z`) and `fdev 0.3.334` from the digest-verified Linux x86-64 release archives. An earlier website-only run executed on a fresh Ubuntu 22.04 GitHub Actions runner (kernel `6.8.0-1073-azure`, OpenSSL `3.0.2`, run `47955535588` at revision `908587e`). The extended run added the custom `commonwealth-hello` Rust WebAssembly contract on December 8, 2026 UTC. It executed locally on Linux `7.3.5-arch1-1` x86-64 with OpenSSL `4.1.0`, Python `3.14.10` and `rustc 1.90.0` (`wasm32-unknown-unknown`, `freenet-stdlib 0.12.3` resolved under `^0.12.1` in `Cargo.lock`). The compiled `commonwealth_hello.wasm` module measured `463,361` bytes with SHA-256 `db230d6c6a31d1f3102103a45c14abd3b7af1a69c0028d4ee69816776f120853`.

Each run started three separately configured network-mode processes before founder removal (`founder` A on `31371`/`7501`, `survivor` B on `31372`/`7502` and `initial-peer` C on `31373`/`7503`). After founder removal, it introduced a fourth empty node (`replacement-peer` D on `31374`/`7504`). All nodes shared one administrator, machine and network namespace with loopback as the sole network interface. External IPv4 and IPv6 routes, egress to a documentation address and conventional hostname lookup were checked and denied before any node started. [Pinned release](https://github.com/freenet/freenet-core/releases/tag/v0.2.172)

## 2. Observations

| Stage | Observed result |
|---|---|
| Bootstrap | Surviving gateway B connected to founder A. Initial peer C and replacement peer D connected to B using B's numeric loopback address and X25519 transport public key. |
| Website continuity | Freenet accepted the signed website PUT (`H5E76KwRXZ4UrwWv6MpgH9EPBQNUPJffHrt7jYU3spVp`) at A and replicated it to C and B. After A stopped and its store was removed, D fetched byte-identical state (`06c899d5...9cc8`), OpenSSL rejected a one-byte edit and D retrieved the subsequent B-submitted update (`1488dcb...787b`). |
| Contract build and deployment | `commonwealth-hello` compiled locked to `wasm32-unknown-unknown` and deployed on A (`QM9LbZPQX57Rud9UFRhy13V8aLFdxUym7ecRhhuJKb7`) using standard `fdev network execute put`, `update`, `get` and `subscribe`. |
| Membership authorization (07) | Charter issuer signed admission for Alice and Alice published an authenticated member entry through A, verified at C. After A stopped and D joined, charter issuer published Alice's membership revocation through B. D observed the update in `126 ms` (`gov_max_seq >= 5`) and rejected a post-revocation member entry signed by Alice (`Member has been revoked`). Alice's standalone Ed25519 challenge signature still verified via OpenSSL. |
| Scoped permissions (09) | Charter issuer granted Alice `resource:alpha` and `resource:control` while leaving `resource:beta` ungranted. The contract accepted Alice's signed entry to `resource:alpha` and rejected ungranted `resource:beta` (`Author lacks active scope grant for resource:beta`). It accepted `resource:alpha` revocation submitted through B (`125 ms` propagation to D). It then rejected Alice's retry to `resource:alpha` at D (`Author lacks active scope grant for resource:alpha`) and accepted `resource:control`. |
| Encrypted correspondence (06) | Alice encrypted a unique payload for Bob using ephemeral X25519 ECDH, HKDF-SHA256, ChaCha20-Poly1305 AEAD and an Ed25519 outer signature. The envelope replicated across B and C before A stopped. After A stopped, D fetched the `2,911`-byte state. Inspection of B's state and B's raw data directory (`db/db` `1,056,768` bytes plus cached WASM and compiled modules) confirmed plaintext absence and recorded operator-visible metadata (`author_pubkey`, `ephemeral_x25519`, `recipient_x25519`, `nonce_hex`, `100`-byte ciphertext, `gov_seq`). An unrelated X25519 key failed decryption (`AEAD authentication tag mismatch`). Bob verified Alice's signature and decrypted the exact payload from D. |

Freenet natively validates contract states and merges updates via sandboxed WebAssembly modules (`validate_state`, `update_state`, `summarize_state` and `get_state_delta`). Contract reads (`GET`) are unauthenticated on the network. Membership rules, scoped write enforcement, identity signatures and payload encryption are not native Freenet primitives, so the disposable contract and client helper implement them. The trial did not measure retention across a long outage or a cold restart of all survivors. [Website contract source](https://github.com/freenet/freenet-core/tree/v0.2.172/crates/website-contract)

## 3. Acceptance scope

| ID | Status | Basis |
|---|---|---|
| 01 | Partial | Separate configurations, identities and stores exchanged native operations under one administrator on a single host. |
| 02 | Partial | Native discovery, publication and retrieval worked with DNS disabled from startup. A DNS-enabled baseline and later removal were not run. |
| 03 | Partial | An empty node joined with the surviving gateway's contact after the founder stopped. Member enrollment used custom contract governance. |
| 04 | Pass in this fixture | Surviving nodes supported a fresh join and original state recovery on a single host. They also served verified post-founder updates for both the website and custom ledger contracts. |
| 05 | Partial | The operator moved a website publishing key to another client profile and verified a new publication. Alice's Ed25519 identity also verified independently after revocation. Cross-device member recovery remains open. |
| 06 | Pass in this fixture | Encrypted correspondence replicated across survivor B to replacement peer D after founder removal under single-host custody. Inspection confirmed plaintext absence on B's state and disk store and recorded operator-visible metadata. An unrelated key failed decryption. Bob decrypted the payload via D. |
| 07 | Pass in this fixture | Charter-signed admission, pre-founder member entry, post-founder revocation through B (`126 ms` propagation to D), WASM-enforced rejection at D and continuing standalone Ed25519 verification all held on a single host. Governance ran inside the custom contract. |
| 08 | Partial | The repository team built and deployed `commonwealth-hello` against public `freenet-stdlib` and `fdev` interfaces. An unrelated third-party developer build remains open. |
| 09 | Partial | The custom contract enforced write-scoped grants (`resource:alpha`, `resource:control`), ungranted denial (`resource:beta`), scope revocation (`125 ms` propagation), retry rejection and preserved control grant across survivors on a single host. Freenet contract reads remain public unless payloads are encrypted. |
| 10 | Partial | The replacement peer fetched and verified the static application with the founder unavailable and an edited archive failed verification. A browser launch and independent runtime installation remain open. |
| 11 | Pass in this fixture | The replacement peer started empty after the founder and its state were removed. It recovered both the original signed website greeting and the custom contract ledger. |
| 12 | Untested | All commands were automated. |

The [license inventory](../../research/component-licenses.md) records the separate software freedom review.

**Freenet surviving peers enforced custom contract membership, write scopes and encrypted state recovery after founder removal.**
