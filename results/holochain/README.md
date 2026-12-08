# Holochain Round 3 conductor validation

**Status:** Round 3 component evidence. The foundational architecture remains open.

## Run record

The isolated namespace run completed with exit status 0 in 93.3 s on 8 December 2026 UTC on x86-64 Arch Linux (kernel 7.3.5-arch1-1). It used Holochain conductor 0.7.2, `hc` 0.7.2, Kitsune2 bootstrap and iroh relay 0.5.4 and Rust 1.96.1 targeting `wasm32-unknown-unknown` with `hdi` 0.8.2 and `hdk` 0.7.2. The three Holochain binaries matched the release SHA-256 digests before offline execution. The [lab recipe](../../lab/holochain/README.md) reproduces the commands. The [isolated run output](isolated-run.json) records the DNA hash, isolation checks, timings and per-conductor observations. [Official release](https://github.com/holochain/holochain/releases/tag/holochain-0.7.2).

One operator compiled the disposable `commonwealth_hello` integrity and coordinator zomes offline from a locked Cargo workspace. They configured a per-run charter Ed25519 `issuer_pubkey` (`5e18d8a0331ecba7`) in `dna.yaml` and packed a one-role hApp (`uhC0kMnd0M3e4YqYWKuVmcyrUpqZYUvThzXz3f_5k7prcXY-049Yh`). The Linux user, network and mount namespace exposed only loopback (`lo`), carried no default route and shadowed host DNS sockets and `/etc/resolv.conf`. A `getent ahosts example.net` lookup failed with exit status 13 before the Holochain processes started.

### Network convergence

| Phase | Active conductors | Discovered peers per conductor | Integrated genesis authors per conductor | Integrated DHT operations per conductor | Elapsed |
|---|---:|---:|---:|---:|---:|
| Initial network | 3 | 3 | 3 | 34 | 14.5 s |
| After founder removal and fresh join | 3 (`node-b`, `node-c`, `fresh-node`) | 4 | 4 | 89–91 | 63.3 s |

### Native membrane-proof admission, rogue rejection and membership revocation

1. Empty conductors `node-a`, `node-b`, `node-c` and `fresh-node` generated local Lair `AgentPubKey` identities and installed the hApp using charter-signed `membrane_proof` credentials validated in `genesis_self_check` and `validate`.
2. Separate empty conductor `rogue-node` (`uhCAkNN6nv0i...`) attempted `install-app` first without a `membrane_proof` and second with a forged proof signed by an untrusted Ed25519 key. Holochain rejected both attempts natively (`GenesisFailure("Missing charter membrane_proof")` and `GenesisFailure("Invalid charter membrane_proof signature")`) and left `rogue-node` with zero installed apps.
3. Surviving `node-b` published charter-signed `MembershipRevocation` (`uhCkkV-sYUiaB7WCdJvh0rNYo4Ghh-zXejxzRv6ymE9eC8vEEV2e2`) targeting `node-c` (`uhCAkz164B0E`). Replication across `node-b`, `node-c` and `fresh-node` completed in 2.02 s.
4. After replication, `check_membership` returned `false` on `node-c`, `is_agent_revoked` returned `true` on `fresh-node`, `create_greeting` on `node-c` failed with `membership_revoked` and `fresh-node` wrote active control greeting `uhCkkXE_wRCTf1aXiQsX-frWb0KSJ5TYBtKmoBylKKFHbkHrbOFYm`.
5. Following revocation, `node-c` signed a fresh challenge via Lair (`sign_identity_challenge`); both `fresh-node` (`verify_agent_signature`) and standalone RFC 8032 Ed25519 verification confirmed `node-c`'s signature.

### Founder removal, data continuity and portable identity

1. Founder `node-a` (`uhCAkq8b-2YM`) authored signed greeting `uhCkk8z3e6YNcObzL9-2qgXdurm5xTxLg4q-ke1RJ0UdITH0R_6p4` and bound Alice's portable Ed25519 member key (`5ede03c6038ce073`) as Device 1 (`uhCkk1Ar1HrPeNggwDNijDvXzEwSi7psAhjxgYxRPhYmatUqIXfDq`). Both `node-b` and `node-c` retrieved and verified them.
2. After confirming `node-a` was serving (`list-apps`), the script stopped `node-a`, verified its admin port was closed and deleted `node-a`'s entire sandbox directory.
3. Empty client `fresh-node` (`uhCAklRO9406`) started from empty state and converged with `node-b` and `node-c` (integrating genesis records for all four authors including stopped `node-a`). It retrieved `node-a`'s original greeting by hash and anchor and verified post-founder greeting `uhCkkza0d2hmERqP4TgpKGuBiefszkZ9ByFUgjbK34PebKiDUwM8Z` published by `node-b`.
4. Alice's portable member key was imported onto `fresh-node` (whose Lair `AgentPubKey` differs from `node-a`) to publish rotated Device 2 `IdentityBinding` (`uhCkkdSOaNRZumX_f0yFMVXbhZ2GP0aRFDFdla_PNEsQvxfN6M7XP`) and fresh `IdentityChallenge` (`uhCkkvzXD75cq-lM2N6H03a6jF_Ues7MZhPKhiN7QMP2MrdKGy23Y`). Both `node-b` and `node-c` validated both bindings and verified the challenge signature against `5ede03c6038ce073`.

### End-to-end encrypted correspondence

`node-c` published X25519 recipient public key `uhCkkIGQxW0Q6JDGN_mhNoPW-UBeQHWRaqtfJgkrL9gQLnRiZQFfg` and `node-a` sealed a unique disposable message using ephemeral X25519, HKDF-SHA256 and ChaCha20-Poly1305 (`uhCkkD2nCk5zD7fwgtnVT_Nr1JgmttHXEfdN1u7oChk-xXwwn1QEs`, 91 ciphertext bytes). Intermediary `node-b` integrated 58 DHT operations (including 8 `CreateRecord` and `CreateEntry` operations across the run's `run_id`-tagged entries). Inspection of `node-b`'s `dump-full-state` JSON confirmed the plaintext was absent in UTF-8, byte-sequence and Base64 forms while `run_id` and ciphertext metadata remained visible. `node-b` failed AEAD decryption. Recipient `node-c` retrieved the entry and decrypted the exact plaintext.

### Native scoped capability enforcement

On `node-b`, `setup_cap_grants` created two native `Transferable` capability grants (`alpha-publish` for `publish_alpha` and `control-read` for `read_control`) and left `publish_beta` ungranted. An unprivileged external Ed25519 caller key invoked `node-b` over `AppWebsocket`:

| Capability probe | Result observed |
|---|---|
| `publish_alpha` with `alpha_secret` | Succeeded (`uhCkklXmDkL6ruvfjUHdNLFoPgLej40fMtLsObSPMlmkqOcExvznM`) |
| `publish_beta` with `alpha_secret` (out of scope) | Rejected (`zome_call_unauthorized`) |
| `read_control` with `control_secret` (before revocation) | Succeeded (returned `node-a`'s greeting) |
| `publish_alpha` with `alpha_secret` (after `delete_cap_grant`) | Rejected (`zome_call_unauthorized`) |
| `read_control` with `control_secret` (after `alpha-publish` revocation) | Succeeded (returned `node-a`'s greeting) |

### Independent bundle distribution

Surviving operator `node-b` published signed `BundleManifest` `uhCkkuyXYTvjZidgzRK7nMAR-SPZDuqoU88fZs8RuCWhNB_AcRJKh` (publisher prefix `d94cf386aac5706a`, 948,961 bytes, SHA-256 `322ca267ebe6ba6b1f06032a5c3a97d96b1c47dd047a3a5bb94e582dcf5eb73e`) and held a mirror copy of `commonwealth-hello.happ`. After the original `app/` and `dna/` build directories were deleted, `clean-installer/` fetched the bundle from `node-b`'s mirror. It rejected a 1-byte flipped copy before installation, verified the Ed25519 publisher signature and SHA-256 digest and installed the verified copy into `fresh-node`.

## Scope against the common acceptance tests

| Test | Result | Boundary |
|---|---|---|
| 01 Independent deployment | Partial | Separate conductor directories, keystores and agent keys exchanged native zome operations on one host under one operator. |
| 02 DNS independence | Partial | All DHT discovery, entry replication, admission, encryption, capability checks and revocation ran inside a loopback-only namespace with conventional name resolution denied. The Moss client and multi-host routing were outside this run. |
| 03 Bootstrap independence | Partial | An empty conductor joined from empty state through locally operated bootstrap and relay services using a charter-signed `membrane_proof`. It then verified signed DHT entries. |
| 04 Founding node failure | Partial | Confirmed `node-a` serving, stopped `node-a`, verified its admin port closed and deleted its sandbox directory. `fresh-node` then joined and verified a post-founder greeting from `node-b` on `node-c` and `fresh-node`. One operator ran all processes on loopback and the local bootstrap and relay remained online. |
| 05 Portable identity | Partial | Holochain conductor Lair `AgentPubKey` identities are bound per cell/device (`node-a` differed from `fresh-node`). Portability was demonstrated via linked/delegated Ed25519 `IdentityBinding` and `IdentityChallenge` entries validated across survivors; DeepKey and Moss remain outside this fixture. |
| 06 Encrypted correspondence | Partial | Exercised application-layer X25519, HKDF-SHA256 and ChaCha20-Poly1305 sealing across intermediary `node-b` with `dump-full-state` inspection and decryption at `node-c`. Shared DHT metadata (`run_id`, recipient agent key, key hashes and ciphertext length) remains visible to peers. Lair does not natively expose X25519 key agreement in this fixture. |
| 07 Membership authorization | Partial | Admission (`genesis_self_check` and `AgentValidationPkg`) rejected missing and forged `membrane_proof` credentials natively. Post-join `MembershipRevocation` propagation and rejection of `create_greeting` operated at the coordinator zome layer (`check_membership`) because Holochain's deterministic `validate` callback cannot query non-deterministic anchor links (`list_revocations`). Post-revocation Ed25519 identity verification succeeded separately. |
| 08 Application development | Partial | Compiled disposable Rust integrity (`hdi` 0.8.2) and coordinator (`hdk` 0.7.2) zomes to WebAssembly from a locked Cargo workspace and exercised them over conductor WebSockets. No member interface or external developer reproduction was run. |
| 09 Scoped permissions | Partial | Exercised native `Transferable` capability grants, out-of-scope rejection, `delete_cap_grant` revocation and control preservation on `node-b` via `AppWebsocket`. Per-resource read scoping across separate member identities, remote P2P callers and peer grant propagation were not exercised. |
| 10 Independent distribution | Partial | Verified signed `.happ` bundle delivery from surviving `node-b` after deleting original build outputs, rejected a 1-byte modified copy before installation and launched `fresh-node` from the verified copy. The Holochain runtime binaries were provisioned ahead of the isolated run with SHA-256 verification from GitHub Releases. |
| 11 Data continuity | Partial | Stopped and deleted origin `node-a` after replication, then joined `fresh-node` from empty state. `fresh-node` retrieved `node-a`'s signed greeting by hash and anchor with verified author key and payload. Multi-host replicas and formal retention or export limits were outside this run. |

Test `12 Member usability` in the [common acceptance specification](../../tests/README.md) remains Untested for this configuration. Moss has its own group management and user-facing runtime, which this conductor experiment did not launch. [Moss project](https://github.com/lightningrodlabs/moss).

**Native membrane admission, founder loss recovery, portable key delegation, end-to-end encrypted correspondence, bundle verification, membership revocation and scoped capability enforcement were observed within the local fixture.**
