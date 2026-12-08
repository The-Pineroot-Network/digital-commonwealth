# Urbit Vere continuity and pier portability record

**Status:** Round 3 component evidence. No foundational technology, hosting provider, implementation language, legal structure or member application has been selected.

**Companion documents** · [Lab procedure](../../lab/urbit/README.md) · [Layer 1 sponsorship record](sponsorship.md) · [Common acceptance specification](../../tests/README.md) · [05 — Round 3 Experimental Research](../../research/digital-commonwealth-round-3-research.md)

## 1. Environment and provisioning

The isolated namespace run completed with exit status `0` on 8 December 2026 UTC (`111.98 s` total wall time including downloads) on x86-64 Arch Linux (kernel `7.3.5-arch1-1`, Python `3.14.10`). The [lab procedure](../../lab/urbit/README.md) reproduces both the Layer 1 Azimuth exercise and this Vere ship continuity exercise. The [sanitized summary](ship-continuity.json) records the exact timings, ports, event counts and check flags.

| Artifact | Origin | Verified SHA-256 |
|---|---|---|
| `linux-x86_64.tgz` (`vere-v4.6`) | [Vere v4.6 release](https://github.com/urbit/vere/releases/tag/vere-v4.6) | `f332e96d66cb767f847fbf15e04b4f953fd078e610b449fbbc26629ea312a3ae` |
| `urbit-v4.6.pill` | `https://bootstrap.urbit.org/urbit-v4.6.pill` | `f8b08c53dd6d0aa9c4f7654f0a7bcd11e94089222888a3c99c0a10eedcbb377b` |

Running `vere-v4.6-linux-x86_64 -R` reported `urbit 4.6`, `gmp: 6.2.1`, `sigsegv: 2.14`, `openssl: OpenSSL 1.1.1w`, `libuv: 1.50.0`, `libh2o: 0.13.6`, `lmdb: 0.9.70` and `curl: 8.9.1`.

Before launching any ship inside `unshare --user --map-root-user --net --mount --fork`, the fixture bind-mounted `hosts: files` to `/etc/nsswitch.conf` and an empty file to `/etc/resolv.conf`, brought up `lo` only and verified all four isolation controls: `ip -4 route get 1.1.1.1` (`Network is unreachable`), `ip -6 route get 2606:4700:4700::1111` (failed), `getent ahosts urbit.org` (exit `2`) and `curl http://192.0.2.1/` (exit `7`).

## 2. Non-fake onboarding dependencies versus fake-ship (`-F`) execution

An initial test without `-B` inside the isolated namespace failed because `vere` attempted to download `https://bootstrap.urbit.org/urbit-v4.6.pill` at startup. Passing the pre-provisioned digest-verified pill with `-B` eliminated that runtime fetch.

Non-fake onboarding remains dependent on external infrastructure:

| Boot mode | Offline behavior observed or verified in source | Architectural dependency |
|---|---|---|
| Non-fake comet (`-c`, no `-F`) | Exited with status `1` in `5.31 s` inside the isolated namespace (`failed to fetch https://bootstrap.urbit.org/comet-stars.jam: Error`) | Requires upstream comet star list and reachable star UDP routing |
| Non-fake pointed ship (`-w` with `-k` or `-G`) | Source inspection of [dawn.c](https://github.com/urbit/vere/blob/vere-v4.6/pkg/vere/dawn.c) at `vere-v4.6` | Requires an Azimuth/Ethereum JSON-RPC endpoint (`-e`, defaulting to `https://roller.urbit.org/v1/azimuth`), galaxy DNS roots unless overridden with `-H` and live galaxy/sponsor UDP reachability |
| Fake ships (`-F zod` and `-F nec` with `-B`) | Booted and communicated offline over localhost UDP (`mesa: live on 31337` and `31338 (localhost only)`) | Uses deterministic fake networking keys; does not exercise Azimuth PKI verification or sponsorship routing |

## 3. Dual-ship loopback Ames and pier portability observations

The run used disposable fake ships `~zod` and `~nec` under separate operator directories (`operator-a/zod` and `operator-b/nec`) and migrated `~nec` to a replacement directory (`operator-c/nec`) with run token `20261208T011238Z-154babd8`.

| Stage | Elapsed | Observed result |
|---|---|---|
| Offline non-fake comet control | `5.31 s` | Exited `1` when unable to fetch `comet-stars.jam` |
| Concurrent offline initial boot (`~zod` and `~nec`) | `62.49 s` | Both ships booted from the verified pill, bound localhost Ames/Mesa ports (`31337` and `31338`) and confirmed identities `~zod` and `~nec` via loopback HTTP Lens (`12321` and `12322`) |
| Pre-move state pin and Ames `\|hi` | `0.92 s` | `~nec` pinned `=cw-state 'state-20261208T011238Z-154babd8'`; `~zod` sent `\|hi ~nec 'Commonwealth Hello ... pre-move'`, received `hi ~nec successful` and `~nec` logged `< ~zod: ... pre-move` (event `34`) |
| Stopped-peer negative control | `3.00 s` | `~nec` exited cleanly (`0`); `~zod` sent `\|hi ~nec '... while-stopped'` and received no `hi ~nec successful` acknowledgement while `~nec` was down |
| Pier migration and offline restart | `0.38 s` | Moving `operator-b/nec` to `operator-c/nec` and restarting offline reached `pier (89): live` on Ames port `31338` and Lens port `12322` |
| Post-move state and bidirectional Ames | `1.17 s` | `~nec` evaluated `cw-state` to `'state-20261208T011238Z-154babd8'`; `~nec` sent `\|hi ~zod '... post-move-nec-to-zod'` (`hi ~zod successful` on `~nec` and `< ~nec:` on `~zod`); `~zod` sent `\|hi ~nec '... post-move-zod-to-nec'` (`hi ~nec successful` on `~zod` and `< ~zod:` on `~nec`); `~nec` also received the queued `while-stopped` message after restart |

## 4. Acceptance scope

| Test | Result | Boundary |
|---|---|---|
| 01 Independent deployment | Partial | Two separately configured `vere` ships with distinct pier directories booted from one pinned binary and pill under one host administrator and exchanged native Ames `\|hi` operations. |
| 02 DNS independence | Partial | Fake-ship (`-F`) loopback Ames and pier restart succeeded from startup with `/etc/resolv.conf` empty and `getent ahosts urbit.org` failing. Non-fake onboarding and DNS-enabled-to-disabled transition remain open. |
| 03 Bootstrap independence | Partial | Concurrent offline boot from a pre-provisioned pill succeeded for `-F` ships, whereas offline non-fake comet boot exited `1` on `comet-stars.jam`. Independent Azimuth RPC and live galaxy bootstrap remain Untested. |
| 05 Portable identity | Partial | Shutting down `~nec`, moving its pier directory to a clean operator path and restarting offline preserved Arvo event state and bidirectional loopback Ames capability. Real Azimuth key custody, breach/escape key rotation and multi-host recovery remain open. |
| 06 Encrypted correspondence | Partial | Loopback Ames/Mesa authenticated and encrypted `\|hi` transport operated between `-F` ships with deterministic fake keys. Production PKI key exchange and third-party intermediary packet inspection were not run. |

Tests 04, 07, 08, 09, 10, 11 and 12 remain Untested in the Vere runtime. Separately, the [Layer 1 sponsorship record](sponsorship.md) covers only the in-memory Azimuth and Ecliptic contracts. The [license inventory](../../research/component-licenses.md) tracks software freedom separately.

**Fake-ship loopback Ames and offline pier migration succeeded once binary and pill were pre-provisioned, while non-fake onboarding remained blocked on upstream infrastructure.**
