# Foundational technology research archive and decision summary

**Status:** This archive records the completed Round 2–5 foundational platform evaluation and [07 — ADR 0001](../adr/0001-foundational-architecture-decision.md) (accepted 2026-12-07). ADR 0001 ratified **Pear 3.8.0 / Hypercore 11.41.2** with a portable Ed25519 2-of-3 charter as the primary foundation, paired with an optional **Urbit %commonwealth Clay bridge** and optional **Nostr** public feeds. Hosting providers, legal structure and permanent member service commitments remain open; no hosting provider, legal structure or permanent member application has been selected.

**Companion documents:** [Project Overview](../README.md) · [03 — Round 2 Assessment](digital-commonwealth-round-2-research.md) · [05 — Round 3 Experimental Research](digital-commonwealth-round-3-research.md) · [06 — Finalist Architecture Comparison](digital-commonwealth-finalist-comparison.md) · [07 — Foundational Architecture Decision Record](../adr/0001-foundational-architecture-decision.md) · [11 — Infrastructure Portability Research](digital-commonwealth-infrastructure-portability-research.md) · [12 — Host-Network Linux Operator Packaging ADR](../adr/0003-host-network-linux-operators-and-serverless-removal.md) · [Component License Inventory](component-licenses.md) · [Next Steps Roadmap](digital-commonwealth-next-steps.md)

## 1. Study summary and candidate narrowing

The Digital Commonwealth study narrowed nine Round 2 candidate platforms to one primary substrate across four evaluation gates. Those gates are documented in [03 — Round 2 Assessment](digital-commonwealth-round-2-research.md), [05 — Round 3 Experimental Research](digital-commonwealth-round-3-research.md), [06 — Finalist Architecture Comparison](digital-commonwealth-finalist-comparison.md) and [07 — Foundational Architecture Decision Record](../adr/0001-foundational-architecture-decision.md):

1. **Gate 1 primary eliminations and licensing exclusion:** After [Round 2](digital-commonwealth-round-2-research.md) scored nine decentralized substrates, we removed **GNUnet**, **I2P** and **Hyphanet** from primary contention and kept them as optional complementary layers. We excluded reference **Reticulum `1.6.2`** on non-free licensing grounds because its reference license bans harm and AI training, unlike independent permissive implementations.
2. **Round 3 isolated multi-node validation:** Six remaining candidates (**Freenet**, **Pear / Hypercore**, **Holochain**, **Veilid**, **Nostr** and **Urbit**) ran in single-host Linux namespace trials. Each trial blocked conventional DNS, isolated network routes, destroyed founder keys and stores and tested post-founder enrollment across the eleven automatable tests in [05 — Round 3 Experimental Research](digital-commonwealth-round-3-research.md).
3. **Gate 2 transitive license audit and finalist slate:** The [Component License Inventory](component-licenses.md) audited transitive package trees across candidate runtimes and SDKs. Inspections covered `154/154` Rust crates for Freenet, `81/81` npm packages plus Bare `1.40.0` C/C++ libraries for Pear / Hypercore, `CAL-1.0` crates for Holochain and static binary links for Urbit `Vere`. Three finalists advanced to Phase 1–6 benchmarking: **Freenet `0.2.172`** (`Track A (Adopt)`, `80/100`), **Pear `3.8.0` / Hypercore `11.41.2`** (`Track B (Compose)`, `79/100`) and **Urbit `Vere 4.6` / `Azimuth`** (`Track C (Ecosystem Exception)`, `71/100`, founder exception).
4. **Ratified ADR 0001 verdict (2026-12-07):** Based on isolated lab results, WAN/CGNAT analysis and the ten-category comparison, [07 — ADR 0001](../adr/0001-foundational-architecture-decision.md) ratified **Pear `3.8.0` / Hypercore `11.41.2` (`Track B (Compose)`)**. The primary stack pairs that runtime with a portable Ed25519 2-of-3 co-steward charter, GF(256) Shamir recovery and ChaCha20-Poly1305 AEAD correspondence. It keeps **Urbit `%commonwealth`** and **Nostr** as optional bridges while holding **Freenet `0.2.172`** and **Holochain `0.7.2`** as Track A runner-up and reserve.

## 2. Plain-English decision guide and category winners

### What the three tracks mean

| Track | Plain-English meaning | Finalist in this track |
|---|---|---|
| **Track A (Adopt)** | **Move into a ready-made decentralized web runtime.** The network runs shared WebAssembly contracts across peers (`127.0.0.1` in a browser), so you write contracts inside its sandbox instead of assembling networking and storage libraries. | [Freenet `0.2.172`](../results/freenet/README.md) ([Holochain `0.7.2`](../results/holochain/README.md) in reserve) |
| **Track B (Compose)** | **Snap together peer-to-peer components.** Combine an embeddable JS runtime (`Bare`), signed append-only logs (`Hypercore`), encrypted UDP hole-punching (`Hyperswarm` / `HyperDHT`) and peer-seeded app installs (`Pear`) with a `300`-line charter and encryption layer that we own. | [Pear `3.8.0` / Hypercore `11.41.2`](../results/pear/README.md) (+ optional [Nostr](../results/nostr/README.md) / [Veilid](../results/veilid/README.md)) |
| **Track C (Ecosystem Exception)** | **Run a persistent virtual personal computer.** Every member operates a virtual "ship" with its own OS (`Arvo`), language (`Hoon`), encrypted network (`Ames`) and app sync (`Clay`), included by founder friendship exception (`71/100` score unchanged). | [Urbit `Vere 4.6` / `Azimuth`](../results/urbit/README.md) |

### Plain-English scorecard (lab measurements, public WAN and onboarding research)

| Practical question | Freenet (Adopt) | Pear / Hypercore (Compose) | Urbit (Ecosystem Exception) |
|---|---|---|---|
| **Survives founder disappearing (data and new invites)** | Yes (`2` surviving nodes) | Yes (`2`-of-`3` co-steward feeds) | Caveat: only if you self-host Azimuth RPC, pills and galaxy DNS |
| **Survives domain or DNS seizure** | Yes: native numeric gateway keys | Yes: native cryptographic feed keys | Caveat: after boot yes; real first boot needs `-e` and `-H` overrides |
| **Home Wi-Fi and mobile hotspot NAT / CGNAT traversal** | Caveat: FrTP UDP hole-punch and multi-hop; alpha stability warnings | **Best** (`libudx` hole-punch and Noise `blind-relay` for symmetric CGNAT; powers Keet) | Caveat: UDP hole-punch and sponsor Star Relay; fresh planets can stall if star lags |
| **Mobile phone and cross-device support today** | No: no native mobile app yet (needs SSH/Tailscale tunnel to home node) | **Best** (desktop, headless `Bare` and iOS/Android `BareKit`) | Caveat: heavy for phones; most users rent cloud ship hosting |
| **Weekend indie hacker app velocity** | Caveat: must write Rust and WebAssembly | **Best** (normal JavaScript / TypeScript) | No: must learn Hoon, Nock and Gall (`zuse` crypto quirks) |
| **Laptop RAM and cheap `$5` VPS friendliness** | **Lightest** (`~1 MB` contract DB) | Yes: light (`~50 MB` Bare binary, KB logs) | No: heavy (`~800 MB` cold-boot RAM, `~575 MB` disk per pier) |
| **Peer-to-peer app updates without GitHub (`Test 10`)** | Yes: built-in signed web/WASM state | Yes: built-in (`pear seed` / `pear install`) | **Fastest once booted** (Clay `\|install` in `2.6 s`) |
| **Zero-copyleft permissive licensing (`Gate 2` audited)** | Caveat: `AGPL-3.0` core and `LGPL-3.0` contract SDK | **Best** (`100%` permissive `Apache-2.0` / `MIT` / `BSD` / `ISC`) | Caveat: `MIT` source, but static `vere` binary links `GPLv2+` `libsigsegv` and `LGPLv3` `gmp` |
| **Browser UI without extra setup** | Yes: serves straight to local browser | Caveat: desktop/CLI (or local loopback web UI) | Yes: serves Eyre web UI from local ship |
| **Ready for sensitive private messages today** | No: upstream warns against sensitive use in `0.2.x` alpha; all `GET`s are public | Yes: production Noise streams and client AEAD | Yes: encrypted Ames transport and Gall EtM envelopes |
| **Built-in Tor-grade IP anonymity** | No: not proven against adversaries | No: direct P2P (pair with VPN/Tor/Veilid if needed) | No: sponsor stars and peers see UDP IPs |

### Category-by-category winners

| # | Category | Category winner | Why it won |
|---:|---|---|---|
| 1 | **Founder-death and DNS-loss survival** | **Tie: Freenet and Pear / Hypercore** | Both survived founder key/store destruction and admitted new members with zero external servers; non-fake Urbit blocked on `urbit.org` unless self-hosted replacements run. |
| 2 | **Home Wi-Fi, mobile hotspot (CGNAT) and mobile reach** | **Pear / Hypercore** | `hyperdht`, `libudx`, zero-knowledge `blind-relay` and iOS/Android `BareKit` are used in production by Keet; Freenet lacks mobile apps and Urbit relies on star relays. |
| 3 | **Indie hacker developer velocity** | **Pear / Hypercore** | Web and systems developers can ship JS/TS on Bare/Node immediately without learning Hoon or debugging WASM ABI guest boundaries. |
| 4 | **Transitive license simplicity (`Gate 2`)** | **Pear / Hypercore** | All `81` npm packages and every C/C++ native library in Bare `v1.40.0` are permissive (`Apache-2.0` / `MIT` / `BSD` / `ISC`) with zero copyleft binary obligations. |
| 5 | **Smallest per-node footprint and daemon count** | **Freenet** | Two Rust gateway daemons (`~1 MB` DB) run an entire overlay with zero separate bootstrap or relay binaries. |
| 6 | **Zero-server local browser experience** | **Freenet** | Opens directly in a standard browser tab against the local peer without an Electron shell or `600 MB` virtual machine. |
| 7 | **In-network app syndication (`Test 10`)** | **Tie: Pear / Hypercore and Urbit** | `pear seed`/`install` and Urbit Clay `\|install ~nec %commonwealth` (`2.60 s` Merkle-verified install) both worked reliably after founder deletion. |
| 8 | **Confidentiality readiness today** | **Pear / Hypercore** | Combines Noise-encrypted peer streams with AEAD envelopes in released software, whereas Freenet `0.2.x` contract `GET`s are world-readable and carry upstream alpha warnings. |
| 9 | **Cohesive personal server philosophy** | **Urbit** | Single-computer persistence (`0.34 s` warm pier move and `1.01x` Nock `jam` wire compactness) fits users already committed to running a ship. |
| 10 | **Cross-ecosystem interoperability and escape hatch** | **Pear / Hypercore (with portable Ed25519)** | Standard Ed25519 charter keys let Urbit friends verify Commonwealth signatures and bridge channels via our `%commonwealth` Clay desk without forcing everyone onto Hoon. |

**Final tally:** **Pear / Hypercore wins 6 categories outright + 2 ties** · **Freenet wins 2 categories outright + 1 tie** · **Urbit wins 1 category outright + 1 tie**.

### Use-case selector

| Choose | If your top priority is | What you accept as the trade-off |
|---|---|---|
| **Pear / Hypercore** *(Ratified primary foundation, ADR 0001)* | Launching a practical **indie hacker builder community** where members connect across residential and mobile NATs, ship apps in JS/TS under permissive `MIT`/`Apache-2.0` terms and bridge directly to Urbit friends. | Maintaining our `~300`-line open-source 2-of-3 co-steward identity, charter and AEAD governance module (`@commonwealth/charter`). |
| **Freenet** *(Track A runner-up and static mirror)* | Betting on a **browser-native decentralized web** with two-daemon deployment and deterministic Rust WASM state contracts. | Living on `0.2.x` alpha/beta software without native mobile apps, writing Rust WASM contracts under `LGPL-3.0`/`AGPL-3.0` and encrypting every byte against public `GET` reads. |
| **Urbit** *(Ratified companion bridge / guild option)* | Living **inside the Urbit ship ecosystem** where every member wants a persistent `@p` personal server and writes Hoon. | `~800 MB` cold-boot RAM and `~575 MB` disk per user, steep Hoon builder friction and running your own Azimuth RPC and pill mirror to remove `urbit.org` choke points. |

## 3. Isolated candidate labs and evidence records

All six candidate lab harnesses and reproducible evidence records from Rounds 3–4 remain preserved under `lab/` and `results/`. The eight historical study CI/CD workflows under [`../.github/workflows/`](../.github/workflows/pear.yml) (`freenet.yml`, `holochain.yml`, `nostr.yml`, `pear.yml`, `phases.yml`, `research.yml`, `urbit.yml` and `veilid.yml`) stay in disabled manual-dispatch (`workflow_dispatch`) archival mode after ADR 0001 ratification.

| Candidate | Finalist or archive status | Isolated lab harness | Evidence record | Measured scope |
|---|---|---|---|---|
| **Pear `3.8.0` / Hypercore `11.41.2`** | **Ratified Primary Foundation (ADR 0001)** | [`lab/pear/`](../lab/pear/README.md) | [`results/pear/`](../results/pear/README.md) | Live HyperDHT + Pear sidecar replication, `Bare 1.40.0` `pear seed`/`pear install` tamper rejection and 2-of-3 co-steward post-founder enrollment (`300` JS protocol lines atop `568` Holepunch lines) |
| **Urbit `Vere 4.6` / `Azimuth`** | **Ratified Companion Bridge (`%commonwealth`)** | [`lab/urbit/`](../lab/urbit/README.md) | [`results/urbit/`](../results/urbit/README.md) · [`sponsorship.md`](../results/urbit/sponsorship.md) | `3+1` fake-key (`-F`) ship continuity (`2.60 s` Clay `\|install`, `0.34 s` warm pier move, `0.35`–`0.36 s` revocations), `377`-line `%hello` Gall agent, L1 sponsor escape and offline non-fake boot finding |
| **Freenet `0.2.172`** | **Track A Runner-Up and Static Mirror** | [`lab/freenet/`](../lab/freenet/README.md) | [`results/freenet/`](../results/freenet/README.md) | Four-node DNS-denied loopback overlay, signed static web archive + `463 KB` `commonwealth_hello.wasm` ledger (`125`–`148 ms` revocation propagation and AEAD payloads) |
| **Holochain `0.7.2`** | **Track A Reserve** | [`lab/holochain/`](../lab/holochain/README.md) | [`results/holochain/`](../results/holochain/README.md) | `3+1` isolated conductors (`hdi 0.8.2`, `hdk 0.7.2`, Kitsune2 `0.5.4`), native `membrane_proof` enforcement, `CapGrant` revocation and `.happ` tamper rejection |
| **Veilid `0.5.8`** | **Optional Privacy-Routing Candidate** | [`lab/veilid/`](../lab/veilid/README.md) | [`results/veilid/`](../results/veilid/README.md) | Six-node DNS-denied DHT on dual-stack synthetic `PublicInternet` addresses, `B01T` bootstrap, VLD0 key portability and `cached_dh`/`encrypt_aead` routing |
| **Nostr (`nak 0.22.3` + NIP-42)** | **Ratified Optional Public Feed Export** | [`lab/nostr/`](../lab/nostr/README.md) | [`results/nostr/`](../results/nostr/README.md) | DNS-denied `nak` baseline + `160`-line SQLite NIP-42 authorizing relays demonstrating cold-restart persistence, scoped tag revocation and post-founder enrollment |

## 4. Phase 1–6 reference prototypes (three-finalist portable)

These disposable Python and OpenSSL reference prototypes validated cross-finalist portability across Freenet, Pear / Hypercore and Urbit prior to ADR 0001 ratification and directly informed the active JavaScript / Holepunch workspace in [`commonwealth/`](../commonwealth/README.md).

| Phase | Directory | Deliverable and verification status |
|---|---|---|
| Phase 1: Reference deployment | [`phases/phase1-reference-deployment/`](../phases/phase1-reference-deployment/README.md) | Credential-isolated 5-role topology generator (`freenet`, `pear`, `urbit`), Ed25519 DNS-free contact bundles, `scrypt`+ChaCha20-Poly1305 cold backup/restore and founder-decommissioning preflight |
| Phase 2: Membership infrastructure | [`phases/phase2-membership/`](../phases/phase2-membership/README.md) | 2-of-3 threshold `CharterLedger`, steward rotation, single-use zero-PII invitations, multi-device subkeys, GF(256) Shamir 2-of-3 social key recovery and Freenet/Pear/Urbit jam state serializers |
| Phase 3: Public project launch | [`phases/phase3-public-launch/`](../phases/phase3-public-launch/README.md) | Markdown-first monorepo launch validation (`README.md` replacing retired `site/`), machine-readable 8-API specification (`capabilities-v0.json`) and deterministic SHA-256 packager for Freenet, Pear/Bare and Urbit Clay |
| Phase 4: Founding community | [`phases/phase4-founding-community/`](../phases/phase4-founding-community/README.md) | Portable `cw-invite:v0:...` onboarding packets, unlinkable HKDF persona derivation, dissent-protected `DueProcessLedger`, one-page Test 12 member quickstarts and PII-free usability recorder |
| Phase 5: Independent federation | [`phases/phase5-federation/`](../phases/phase5-federation/README.md) | 6-operator partial-service manifests, selective non-universal peering, Byzantine `Operator X` quarantine, live member/bundle migration and permanent `Founder A` decommissioning across all 3 finalist adapters |
| Phase 6: Application ecosystem | [`phases/phase6-applications/`](../phases/phase6-applications/README.md) | Disposable 8-API Builder SDK (`cw_sdk.py`) across all 3 finalist adapters plus `cw_mail` (E2EE anti-downgrade), `cw_channels` (private vs opt-in public archives) and `cw_git_publish` (decentralized `git bundle` exchange) |

**Adopt first, compose where necessary, build only where justified.**
