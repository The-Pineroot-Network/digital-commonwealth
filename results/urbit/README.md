# Urbit Vere continuity and Commonwealth Hello record

**Status:** Round 4 component evidence. No foundational technology, hosting provider, implementation language, legal structure or member application has been selected.

**Companion documents** · [Lab procedure](../../lab/urbit/README.md) · [Layer 1 sponsorship record](sponsorship.md) · [Common acceptance specification](../../tests/README.md) · [05 — Round 3 Experimental Research](../../research/digital-commonwealth-round-3-research.md)

## 1. Environment, provisioning and engineering footprint

The isolated namespace run completed with exit status `0` on 8 December 2026 UTC (`3m 5.33s` total wall time including artifact downloads) on x86-64 Arch Linux (kernel `7.3.5-arch1-1`, Python `3.14.10`). The [lab procedure](../../lab/urbit/README.md) reproduces both the Layer 1 Azimuth exercise and this 3+1 ship `Commonwealth Hello` exercise. The [sanitized summary](ship-continuity.json) records the exact timings, resource footprints, digests and check flags.

| Artifact | Origin | Verified SHA-256 |
|---|---|---|
| `linux-x86_64.tgz` (`vere-v4.6`) | [Vere v4.6 release](https://github.com/urbit/vere/releases/tag/vere-v4.6) | `f332e96d66cb767f847fbf15e04b4f953fd078e610b449fbbc26629ea312a3ae` |
| `urbit-v4.6.pill` | `https://bootstrap.urbit.org/urbit-v4.6.pill` | `f8b08c53dd6d0aa9c4f7654f0a7bcd11e94089222888a3c99c0a10eedcbb377b` |
| `app/hello.hoon` (`%commonwealth`) | [Gall agent source](../../lab/urbit/desk/app/hello.hoon) | `c2d7e638b46db05d5ceed764938f352e564918e94f43ca5f84a29a7dafeccbf0` |
| `desk.bill` (`%commonwealth`) | [Desk manifest](../../lab/urbit/desk/desk.bill) | `328e26ecda81904778d2b1f2a02572d8b0af1a9cc8d53d4f3db9d6c23419f629` |

Running `vere-v4.6-linux-x86_64 -R` reported `urbit 4.6`, `gmp: 6.2.1`, `sigsegv: 2.14`, `openssl: OpenSSL 1.1.1w`, `libuv: 1.50.0`, `libh2o: 0.13.6`, `lmdb: 0.9.70` and `curl: 8.9.1`. The `%commonwealth` desk ran against `[%zuse 408]` merged from `%base`.

Before launching any ship inside `unshare --user --map-root-user --net --mount --fork`, the fixture bind-mounted `hosts: files` to `/etc/nsswitch.conf` and an empty file to `/etc/resolv.conf`, brought up `lo` only and verified all four isolation controls: `ip -4 route get 1.1.1.1` (`Network is unreachable`), `ip -6 route get 2606:4700:4700::1111` (failed), `getent ahosts urbit.org` (exit `2`) and `curl http://192.0.2.1/` (exit `7`).

| Metric | Observed value | Notes |
|---|---|---|
| Custom Hoon (`app/hello.hoon`) | `417` total/non-empty lines (`377` non-comment lines) | Self-contained Gall agent using `%base` marks (`%noun`) and `zuse 408` crypto |
| 3-ship concurrent cold boot (`~zod`, `~nec`, `~bud`) | `60.44 s` | Offline `-F` boot from pre-provisioned `urbit-v4.6.pill` |
| Clean post-founder cold boot (`~wes`) | `55.86 s` | Booted after `~zod` shutdown and pier deletion |
| Peak RSS (`VmHWM`) per cold-booted ship | `793.64 MiB` (`~zod`), `811.93 MiB` (`~nec`), `810.25 MiB` (`~bud`), `817.00 MiB` (`~wes`) | Combined `king` and `serf` worker peak RSS; `~bud` migrated restart peaked at `163.83 MiB` |
| Pier disk footprint per ship | `570.08 MiB` (`~zod`), `576.82 MiB` (`~nec`), `576.79 MiB` (`~bud`), `589.36 MiB` (`~wes`) | Allocated disk blocks (`969.84`–`977.97 MiB` apparent size with sparse loom snapshot) |

## 2. Non-fake onboarding dependencies versus fake-ship (`-F`) execution

Passing the pre-provisioned digest-verified pill with `-B` eliminated the runtime pill download, whereas non-fake onboarding remains dependent on external infrastructure:

| Boot mode | Offline behavior observed or verified in source | Architectural dependency |
|---|---|---|
| Non-fake comet (`-c`, no `-F`) | Exited with status `1` in `5.31 s` inside the isolated namespace (`failed to fetch https://bootstrap.urbit.org/comet-stars.jam: Error`) | Requires upstream comet star list and reachable star UDP routing |
| Non-fake pointed ship (`-w` with `-k` or `-G`) | Source inspection of [dawn.c](https://github.com/urbit/vere/blob/vere-v4.6/pkg/vere/dawn.c) at `vere-v4.6` | Requires an Azimuth/Ethereum JSON-RPC endpoint (`-e`, defaulting to `https://roller.urbit.org/v1/azimuth`), galaxy DNS roots unless overridden with `-H` and live galaxy/sponsor UDP reachability |
| Fake ships (`-F` `zod`, `nec`, `bud`, `wes` with `-B`) | Booted and communicated offline over localhost UDP (`31337`–`31340`) | Uses deterministic fake networking keys; does not exercise Azimuth PKI verification or sponsorship routing |

## 3. 3+1 ship Clay distribution, Gall state and continuity observations

The run used disposable fake ships `~zod` (founder A), `~nec` (surviving steward B), `~bud` (surviving member C / Alice) and `~wes` (post-founder clean client D) with run token `20261208T030739Z-6cab6d59`.

| Stage | Elapsed | Observed result |
|---|---|---|
| Offline non-fake comet control | `5.31 s` | Exited `1` when unable to fetch `comet-stars.jam` |
| Concurrent offline cold boot (`~zod`, `~nec`, `~bud`) | `60.44 s` | Bound Ames (`31337`–`31339`) and loopback Lens (`12321`–`12323`) and confirmed `@p` identities |
| Founder `%commonwealth` deploy (`~zod`) | `0.44 s` | Merged `%base`, committed `hello.hoon` and `desk.bill`, booted `%hello`, ran `\|public %commonwealth` (`%cz` `0v1u.gev9u...bq04p`) and initialized founder |
| Pre-founder Clay `\|install ~zod %commonwealth` (`~nec`, `~bud`) | `3.97 s` | Both ships downloaded `%commonwealth` over loopback Ames, booted `%hello`, matched `~zod`'s `%cz` hash and registered `crub` public keys; `~nec` ran `\|public %commonwealth` |
| Governance, `%alpha` accept and `%beta` deny | — | `~zod` added `~nec` as steward, admitted `~bud` and granted `%alpha` and `%control`; `~bud`'s `%alpha` greeting replicated to `~nec` and `%beta` was rejected |
| Encrypted correspondence (`~zod` -> `~bud` via `~nec`) | — | `~zod` sealed a secret token (`408`-hex-char ciphertext) for `~bud` at `~nec` (`seq 9`); `~nec` returned `decrypt-failed` with `0` plaintext hits in JSON state and `.urb` disk storage |
| Founder `~zod` destruction and negative control | `3.00 s` | `~zod` exited `0`, `operator-a/zod` was permanently deleted (`rm -rf`) and `~nec` received no `\|hi ~zod` acknowledgement |
| `~bud` pier migration and recipient decrypt (`05`, `06`) | `0.34 s` | Stopped `~bud`, confirmed `~nec` got no immediate `\|hi ~bud` ack, moved `operator-c/bud` to `operator-c-migrated/bud`, restarted offline at event `227`, verified preserved `crub` key, queued `\|hi` delivery, bidirectional `\|hi` and `~bud` recipient `decrypt-ok` via `~nec` |
| Post-founder clean `~wes` boot and Clay install from `~nec` (`04`, `10`) | `55.86 s` boot / `2.60 s` install | With `~zod` deleted, `~wes` booted empty and installed `%commonwealth` directly from `~nec`, matching `~zod`'s `%cz` (`0v1u.gev9u...bq04p`) and SHA-256 digests (`c2d7e638...` and `328e26ec...`) |
| Tamper and verification controls (`10`) | — | Mutating 1 byte of `hello.hoon` failed `sha256sum --check` (`exit 1`) and altered `%tamper` Clay `%cz` (`0vc.b0sff...57jbv`); invalid Hoon failed Clay/Gall installation without booting |
| Post-founder data continuity (`11`) | `0.37 s` | `~wes` followed `~nec`, recovered `~bud`'s pre-founder `%alpha` greeting and sealed ledger (`seq 9`) and returned `decrypt-failed` on `~bud`'s envelope |
| Scope revocation (`09`) | `0.36 s` prop | `~nec` revoked `%alpha` from `~bud`; both `~nec` and `~wes` rejected `%alpha` retries while `%control` succeeded and replicated to `~wes` |
| Membership revocation and identity persistence (`07`) | `0.35 s` prop | `~nec` revoked `~bud`'s membership; both `~nec` and `~wes` rejected member writes while `~bud` proved continuing `@p` identity via direct Ames `\|hi ~wes` |
| Post-founder admission and greeting (`03`, `04`) | — | Surviving steward `~nec` admitted `~wes`, granted `%post-founder` and replicated `~wes`'s greeting across `~nec`, `~bud` and `~wes` (`seq 17`, `3` total posts) |

During development of `hello.hoon`, testing revealed that `crub:crypto`'s built-in `tear:as` and `de:crub` (backed by `siva:aes` and `sivc:aes` in `vere-v4.6` / `zuse 408`) raise an uncatchable `bail: 3` (`term: bail: %evil`) when given an incorrect decryption key. `hello.hoon` therefore composes `Curve25519` ECDH (`shar:ed:crypto`), `Ed25519` signatures (`sign:as` / `sure:as`), `AES-256-CTR` (`ctrc:aes:crypto`) and `HMAC-SHA256` (`hmac-sha256:hmac:crypto`) Encrypt-then-MAC so failed decryption returns `~` cleanly before touching AES.

## 4. Acceptance scope

| ID | Test | Status | Basis and lab boundary |
|---|---|---|---|
| 01 | Independent deployment | Partial | Four separately configured `vere` ships with distinct pier directories booted from one pinned binary and pill under one host administrator and exchanged native Clay, Gall and Ames operations. |
| 02 | DNS independence | Partial | Fake-ship (`-F`) loopback Ames, Clay installs and pier restart succeeded from startup with `/etc/resolv.conf` empty and `getent ahosts urbit.org` failing. Non-fake onboarding and DNS-enabled-to-disabled transition remain open. |
| 03 | Bootstrap independence | Partial | Concurrent offline boot and post-founder `~wes` join succeeded from a pre-provisioned pill for `-F` ships, whereas offline non-fake comet boot exited `1` on `comet-stars.jam`. Independent Azimuth RPC and live galaxy bootstrap remain Untested. |
| 04 | Founding node failure | Pass in this fixture | Single-host `-F` boundary: after `~zod` exited and `operator-a/zod` was permanently deleted, surviving `~nec` and `~bud` continued operating, clean `~wes` booted and installed `%commonwealth` from `~nec`, and `~nec` admitted `~wes` to publish a verified post-founder greeting. |
| 05 | Portable identity | Partial | Shutting down `~bud` after `~zod` deletion, moving `operator-c/bud` to `operator-c-migrated/bud` and restarting offline in `0.34 s` preserved Arvo event state (`227`), `crub` public key, queued `\|hi` delivery and bidirectional loopback Ames. Real Azimuth key custody, escape/breach rotation and multi-host recovery remain open. |
| 06 | Encrypted correspondence | Pass in this fixture | Single-host `-F` boundary: `~zod` sealed a secret payload for `~bud` via intermediary `~nec` (`408`-char hex ciphertext); `~nec` failed decryption (`decrypt-failed`) with `0` plaintext hits in JSON state and `.urb` storage, `~wes` failed decryption and `~bud` decrypted the exact payload after `~zod` deletion. |
| 07 | Membership authorization | Pass in this fixture | Single-host `-F` boundary: `~zod` admitted `~bud` and co-steward `~nec`, `~bud` published pre-founder, `~nec` revoked `~bud`'s membership post-founder (`0.35 s` propagation to `~wes`), `~nec` and `~wes` rejected subsequent writes and `~bud`'s `@p` identity persisted via direct Ames `\|hi ~wes`. |
| 08 | Application development | Partial | The repository team wrote and deployed `hello.hoon` (`417` total/non-empty lines, `377` non-comment Hoon lines) in the `%commonwealth` Clay desk against `zuse 408` and `%base` interfaces. An unrelated third-party developer build remains open. |
| 09 | Scoped permissions | Pass in this fixture | Single-host `-F` boundary: `%alpha` and `%control` were granted, `%beta` stayed ungranted, `%alpha` succeeded, `%beta` was rejected, `~nec` revoked `%alpha` (`0.36 s` propagation to `~wes`), `%alpha` retries were denied at both `~nec` and `~wes` and `%control` remained permitted. |
| 10 | Independent distribution | Pass in this fixture | After `~zod` deletion, clean `~wes` installed `%commonwealth` directly from `~nec` (`2.60 s`) matching `~zod`'s Clay `%cz` root and SHA-256 digests (`c2d7e638...`, `328e26ec...`), 1-byte edits failed `sha256sum --check` (`exit 1`) and changed Clay `%cz`, and invalid Hoon failed installation; `vere-v4.6` and `urbit-v4.6.pill` still required online provisioning. |
| 11 | Data continuity | Pass in this fixture | Single-host `-F` boundary: clean `~wes` synced `~bud`'s pre-founder `%alpha` greeting and sealed ledger from `~nec` (`0.37 s`) after `~zod` deletion. Per-ship resource cost measured `~794`–`817 MiB` cold-boot peak RSS and `570`–`589 MiB` allocated disk per pier. |
| 12 | Member usability | Untested | All commands were automated. |

Separately, the [Layer 1 sponsorship record](sponsorship.md) covers only the in-memory Azimuth and Ecliptic contracts. The [license inventory](../../research/component-licenses.md) tracks software freedom separately.

**Within fake-ship loopback isolation, Clay software distribution and Gall state machine governance survived founder deletion while carrying ~800 MiB cold-boot peak RSS, ~575 MiB per-pier disk footprint and non-fake upstream onboarding dependencies.**
