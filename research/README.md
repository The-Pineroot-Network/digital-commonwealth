# Foundational Technology Research Archive & Decision Summary

**Status:** Completed Round 2–5 foundational platform evaluation archive culminating in [07 — ADR 0001](../adr/0001-foundational-architecture-decision.md) (Accepted 2026-12-07: **Pear 3.8.0 / Hypercore 11.41.2** primary foundation + portable Ed25519 2-of-3 charter + optional **Urbit %commonwealth Clay bridge** and **Nostr** public feeds). Hosting providers, legal structure and permanent member service commitments remain open; no hosting provider, legal structure or permanent member application has been selected.

**Companion documents:** [Project Overview](../README.md) · [03 — Round 2 Assessment](digital-commonwealth-round-2-research.md) · [05 — Round 3 Experimental Research](digital-commonwealth-round-3-research.md) · [06 — Finalist Architecture Comparison](digital-commonwealth-finalist-comparison.md) · [07 — Foundational Architecture Decision Record](../adr/0001-foundational-architecture-decision.md) · [Component License Inventory](component-licenses.md) · [Next Steps Roadmap](digital-commonwealth-next-steps.md)

## 1. Study Summary & Candidate Narrowing

The Digital Commonwealth foundational technology study narrowed nine Round 2 candidate platforms to a ratified primary substrate through four structured evaluation gates documented across [03 — Round 2 Assessment](digital-commonwealth-round-2-research.md), [05 — Round 3 Experimental Research](digital-commonwealth-round-3-research.md), [06 — Finalist Architecture Comparison](digital-commonwealth-finalist-comparison.md) and [07 — Foundational Architecture Decision Record](../adr/0001-foundational-architecture-decision.md):

1. **Gate 1 primary eliminations and licensing exclusion:** Following [Round 2](digital-commonwealth-round-2-research.md) scoring of nine decentralized substrates, **GNUnet**, **I2P** and **Hyphanet** were removed from primary-foundation contention and retained solely as optional complementary layers. Reference **Reticulum `1.6.2`** was excluded on non-free field-of-use licensing grounds (harm and AI-training prohibitions in its reference license, separate from permissive clean-room implementations).
2. **Round 3 isolated multi-node validation:** Six remaining candidates (**Freenet**, **Pear / Hypercore**, **Holochain**, **Veilid**, **Nostr** and **Urbit**) underwent reproducible single-host Linux namespace trials enforcing conventional DNS denial, network isolation, founder key/store destruction and post-founder enrollment across the eleven automatable acceptance tests in [05 — Round 3 Experimental Research](digital-commonwealth-round-3-research.md).
3. **Gate 2 transitive license audit and finalist slate:** Primary-source dependency inspection in the [Component License Inventory](component-licenses.md) audited transitive package trees across candidate runtimes and SDKs (`154/154` Rust crates for Freenet, `81/81` npm packages plus Bare `1.40.0` native C/C++ libraries for Pear / Hypercore, `CAL-1.0` compiler/SDK crates for Holochain and static binary linkages for Urbit `Vere`). Three approved finalists advanced to head-to-head comparison and Phase 1–6 portability benchmarking: **Freenet `0.2.172`** (`Track A — Adopt`, `80/100`), **Pear `3.8.0` / Hypercore `11.41.2`** (`Track B — Compose`, `79/100`) and **Urbit `Vere 4.6` / `Azimuth`** (`Track C — Ecosystem Exception`, `71/100` unchanged per founding rules).
4. **Ratified ADR 0001 verdict (2026-12-07):** Based on isolated lab results, public WAN/CGNAT traversal analysis and the 10-category **Battle of the Bands**, [07 — ADR 0001](../adr/0001-foundational-architecture-decision.md) ratified **Pear `3.8.0` / Hypercore `11.41.2` (`Track B — Compose`)** with a portable Ed25519 2-of-3 co-steward charter, GF(256) Shamir recovery and ChaCha20-Poly1305 AEAD correspondence layer as the primary foundation. **Urbit `%commonwealth`** is retained as an optional Clay companion bridge desk and **Nostr** as an optional signed-event export bridge for public feeds, while **Freenet `0.2.172`** and **Holochain `0.7.2`** remain documented Track A runner-up and reserve targets.

## 2. Plain-English Decision Guide & Battle of the Bands

### What the Three Tracks Actually Mean

| Track | Plain-English Meaning | Finalist in This Track |
|---|---|---|
| **Track A — Adopt** | **Move into a ready-made decentralized web runtime.** The network itself runs shared WebAssembly application contracts across peers (`127.0.0.1` in a browser), so you write contracts inside its sandbox rather than assemble your own networking and storage libraries. | [Freenet `0.2.172`](../results/freenet/README.md) ([Holochain `0.7.2`](../results/holochain/README.md) in reserve) |
| **Track B — Compose** | **Snap together proven peer-to-peer LEGO bricks.** Combine an embeddable JS runtime (`Bare`), signed append-only logs (`Hypercore`), encrypted UDP hole-punching (`Hyperswarm` / `HyperDHT`) and peer-seeded app installs (`Pear`) with a thin (`300`-line) charter and encryption layer that we own. | [Pear `3.8.0` / Hypercore `11.41.2`](../results/pear/README.md) (+ optional [Nostr](../results/nostr/README.md) / [Veilid](../results/veilid/README.md)) |
| **Track C — Ecosystem (Explicit Exception)** | **Live inside a self-contained virtual personal mainframe.** Every member runs a persistent virtual computer ("ship") with its own OS (`Arvo`), language (`Hoon`), encrypted network (`Ames`) and built-in app sync (`Clay`), included by founder friendship exception (`71/100` score unchanged). | [Urbit `Vere 4.6` / `Azimuth`](../results/urbit/README.md) |

### Plain-English Scorecard (Lab Measurements + Public WAN & Onboarding Research)

| Practical Question | Freenet (Adopt) | Pear / Hypercore (Compose) | Urbit (Ecosystem Exception) |
|---|---|---|---|
| **Survives founder disappearing (data + new invites)** | ✅ Yes (`2` surviving nodes) | ✅ Yes (`2`-of-`3` co-steward feeds) | ⚠️ Only if you self-host Azimuth RPC, pills and galaxy DNS |
| **Survives domain / DNS seizure** | ✅ Native numeric gateway keys | ✅ Native cryptographic feed keys | ⚠️ After boot yes; real first boot needs `-e`/`-H` overrides |
| **Home Wi-Fi & mobile hotspot NAT / CGNAT traversal** | ⚠️ FrTP UDP hole-punch + multi-hop; alpha stability warnings | ✅ **Best** (`libudx` hole-punch + Noise `blind-relay` for symmetric CGNAT; powers Keet) | ⚠️ UDP hole-punch + sponsor Star Relay; fresh planets can stall if star lags |
| **Mobile phone & cross-device support today** | ❌ No native mobile app yet (needs SSH/Tailscale tunnel to home node) | ✅ **Best** (desktop + headless `Bare` + iOS/Android `BareKit`) | ⚠️ Heavy for phones; most users rent cloud ship hosting |
| **Weekend indie hacker app velocity** | ⚠️ Must write Rust + WebAssembly | ✅ **Best** (normal JavaScript / TypeScript) | ❌ Must learn Hoon, Nock and Gall (`zuse` crypto quirks) |
| **Laptop RAM & cheap `$5` VPS friendliness** | ✅ **Lightest** (`~1 MB` contract DB) | ✅ Light (`~50 MB` Bare binary, KB logs) | ❌ Heavy (`~800 MB` cold-boot RAM, `~575 MB` disk per pier) |
| **Peer-to-peer app updates without GitHub (`Test 10`)** | ✅ Built-in signed web/WASM state | ✅ Built-in (`pear seed` / `pear install`) | ✅ **Slickest once booted** (Clay `\|install` in `2.6 s`) |
| **Zero-copyleft permissive licensing (`Gate 2` audited)** | ⚠️ `AGPL-3.0` core + `LGPL-3.0` contract SDK | ✅ **Best** (`100%` permissive `Apache-2.0` / `MIT` / `BSD` / `ISC`) | ⚠️ `MIT` source, but static `vere` binary links `GPLv2+` `libsigsegv` & `LGPLv3` `gmp` |
| **Browser UI out of the box** | ✅ Serves straight to local browser | ⚠️ Desktop/CLI (or local loopback web UI) | ✅ Serves Eyre web UI from local ship |
| **Ready for sensitive private messages today** | ❌ Upstream warns against sensitive use in `0.2.x` alpha; all `GET`s are public | ✅ Production Noise streams + client AEAD | ✅ Encrypted Ames transport + Gall EtM envelopes |
| **Built-in Tor-grade IP anonymity** | ❌ Not proven against adversaries | ❌ Direct P2P (pair with VPN/Tor/Veilid if needed) | ❌ Sponsor stars and peers see UDP IPs |

### Battle of the Bands: Category-by-Category Winners

| # | Category | Category Winner | Why It Won |
|---:|---|---|---|
| 1 | **Founder-Death & DNS-Loss Survival** | **Tie: Freenet & Pear / Hypercore** | Both survived founder key/store destruction and admitted new members with zero external servers; non-fake Urbit blocked on `urbit.org` unless self-hosted replacements are run. |
| 2 | **Home Wi-Fi, Mobile Hotspot (CGNAT) & Mobile Reach** | **Pear / Hypercore** | `hyperdht` + `libudx` + zero-knowledge `blind-relay` + iOS/Android `BareKit` are battle-tested in Keet; Freenet lacks mobile apps and Urbit relies on star relays. |
| 3 | **Indie Hacker Developer Velocity** | **Pear / Hypercore** | Every web/systems hacker can ship JS/TS on Bare/Node immediately without learning Hoon or debugging WASM ABI guest boundaries. |
| 4 | **Transitive License Simplicity (`Gate 2`)** | **Pear / Hypercore** | All `81` npm packages and every C/C++ native library in Bare `v1.40.0` are permissive (`Apache-2.0` / `MIT` / `BSD` / `ISC`) with zero copyleft binary obligations. |
| 5 | **Smallest Per-Node Footprint & Daemon Count** | **Freenet** | Two lightweight Rust gateway daemons (`~1 MB` DB) run an entire overlay with zero separate bootstrap or relay binaries. |
| 6 | **Zero-Server Local Browser Experience** | **Freenet** | Opens directly in a standard browser tab against the local peer without an Electron shell or `600 MB` virtual machine. |
| 7 | **In-Network App Syndication (`Test 10`)** | **Tie: Pear / Hypercore & Urbit** | `pear seed`/`install` and Urbit Clay `\|install ~nec %commonwealth` (`2.60 s` Merkle-verified install) both worked seamlessly after founder deletion. |
| 8 | **Confidentiality Readiness Today** | **Pear / Hypercore** | Combines Noise-encrypted peer streams with AEAD envelopes in production software, whereas Freenet `0.2.x` contract `GET`s are world-readable and carry upstream alpha warnings. |
| 9 | **Cohesive Personal Server Philosophy** | **Urbit** | Unmatched single-computer persistence (`0.34 s` warm pier move and `1.01x` Nock `jam` wire compactness) for users already committed to running a ship. |
| 10 | **Cross-Ecosystem Interoperability & Escape Hatch** | **Pear / Hypercore (+ Portable Ed25519)** | Standard Ed25519 charter keys let Urbit friends verify Commonwealth signatures and bridge channels via our `%commonwealth` Clay desk without forcing everyone onto Hoon. |

**Final Tally:** **Pear / Hypercore wins 6 categories outright + 2 ties** · **Freenet wins 2 categories outright + 1 tie** · **Urbit wins 1 category outright + 1 tie**.

### Use-Case Selector ("Choose This If...")

| Choose... | If Your Top Priority Is... | What You Accept as the Trade-Off |
|---|---|---|
| **Pear / Hypercore** *(Ratified Primary Foundation — ADR 0001)* | Launching a practical **indie hacker builder community** where members connect across real residential/mobile NATs, ship apps in familiar JS/TS under permissive `MIT`/`Apache-2.0` terms and still bridge cleanly to Urbit friends. | Maintaining our compact (`~300`-line) open-source 2-of-3 co-steward identity, charter and AEAD governance module (`@commonwealth/charter`). |
| **Freenet** *(Track A Runner-Up & Static Mirror)* | Betting on a **pure browser-native decentralized web** with minimal daemon count and deterministic Rust WASM state contracts. | Living on `0.2.x` alpha/beta software without native mobile apps, writing Rust WASM contracts under `LGPL-3.0`/`AGPL-3.0` and encrypting every byte against public `GET` reads. |
| **Urbit** *(Ratified Companion Bridge / Guild Option)* | Living specifically **inside the Urbit ship ecosystem** where every member wants a persistent `@p` personal server and writes Hoon. | `~800 MB` cold-boot RAM and `~575 MB` disk per user, steep Hoon builder friction and running your own Azimuth RPC + pill mirror to remove `urbit.org` choke points. |

## 3. Isolated Candidate Labs & Evidence Records

All six candidate lab harnesses and reproducible evidence records from Rounds 3–4 remain preserved under `lab/` and `results/`. The nine historical study CI/CD workflows under [`../.github/workflows/`](../.github/workflows/pear.yml) (`freenet.yml`, `holochain.yml`, `nostr.yml`, `pages.yml`, `pear.yml`, `phases.yml`, `research.yml`, `urbit.yml` and `veilid.yml`) are preserved in disabled manual-dispatch (`workflow_dispatch`) archival mode following ADR 0001 ratification.

| Candidate | Finalist / Archive Status | Isolated Lab Harness | Evidence Record | Measured Scope |
|---|---|---|---|---|
| **Pear `3.8.0` / Hypercore `11.41.2`** | **Ratified Primary Foundation (ADR 0001)** | [`lab/pear/`](../lab/pear/README.md) | [`results/pear/`](../results/pear/README.md) | Live HyperDHT + Pear sidecar replication, `Bare 1.40.0` `pear seed`/`pear install` tamper rejection and 2-of-3 co-steward post-founder enrollment (`300` JS protocol lines atop `568` Holepunch lines) |
| **Urbit `Vere 4.6` / `Azimuth`** | **Ratified Companion Bridge (`%commonwealth`)** | [`lab/urbit/`](../lab/urbit/README.md) | [`results/urbit/`](../results/urbit/README.md) · [`sponsorship.md`](../results/urbit/sponsorship.md) | `3+1` fake-key (`-F`) ship continuity (`2.60 s` Clay `\|install`, `0.34 s` warm pier move, `0.35`–`0.36 s` revocations), `377`-line `%hello` Gall agent, L1 sponsor escape and offline non-fake boot finding |
| **Freenet `0.2.172`** | **Track A Runner-Up & Static Mirror** | [`lab/freenet/`](../lab/freenet/README.md) | [`results/freenet/`](../results/freenet/README.md) | Four-node DNS-denied loopback overlay, signed static web archive + `463 KB` `commonwealth_hello.wasm` ledger (`125`–`148 ms` revocation propagation and AEAD payloads) |
| **Holochain `0.7.2`** | **Track A Reserve** | [`lab/holochain/`](../lab/holochain/README.md) | [`results/holochain/`](../results/holochain/README.md) | `3+1` isolated conductors (`hdi 0.8.2`, `hdk 0.7.2`, Kitsune2 `0.5.4`), native `membrane_proof` enforcement, `CapGrant` revocation and `.happ` tamper rejection |
| **Veilid `0.5.8`** | **Optional Privacy-Routing Candidate** | [`lab/veilid/`](../lab/veilid/README.md) | [`results/veilid/`](../results/veilid/README.md) | Six-node DNS-denied DHT on dual-stack synthetic `PublicInternet` addresses, `B01T` bootstrap, VLD0 key portability and `cached_dh`/`encrypt_aead` routing |
| **Nostr (`nak 0.22.3` + NIP-42)** | **Ratified Optional Public Feed Export** | [`lab/nostr/`](../lab/nostr/README.md) | [`results/nostr/`](../results/nostr/README.md) | DNS-denied `nak` baseline + `160`-line SQLite NIP-42 authorizing relays demonstrating cold-restart persistence, scoped tag revocation and post-founder enrollment |

## Phase 1–6 Reference Prototypes (Three-Finalist Portable)

These disposable Python and OpenSSL reference prototypes validated cross-finalist portability across Freenet, Pear / Hypercore and Urbit prior to ADR 0001 ratification and directly informed the active JavaScript / Holepunch workspace in [`commonwealth/`](../commonwealth/README.md).

| Phase | Directory | Deliverable and Verification Status |
|---|---|---|
| Phase 1 — Reference Deployment | [`phases/phase1-reference-deployment/`](../phases/phase1-reference-deployment/README.md) | Credential-isolated 5-role topology generator (`freenet`, `pear`, `urbit`), Ed25519 DNS-free contact bundles, `scrypt`+ChaCha20-Poly1305 cold backup/restore and founder-decommissioning preflight |
| Phase 2 — Membership Infrastructure | [`phases/phase2-membership/`](../phases/phase2-membership/README.md) | 2-of-3 threshold `CharterLedger`, steward rotation, single-use zero-PII invitations, multi-device subkeys, GF(256) Shamir 2-of-3 social key recovery and Freenet/Pear/Urbit jam state serializers |
| Phase 3 — Public Project Launch | [`site/`](../site/index.html) · [`phases/phase3-public-launch/`](../phases/phase3-public-launch/README.md) | Offline zero-external-asset HTML5 launch portal, machine-readable 8-API specification (`capabilities-v0.json`) and deterministic SHA-256 packager for Freenet, Pear/Bare and Urbit Clay |
| Phase 4 — Founding Community | [`phases/phase4-founding-community/`](../phases/phase4-founding-community/README.md) | Portable `cw-invite:v0:...` onboarding packets, unlinkable HKDF persona derivation, dissent-protected `DueProcessLedger`, one-page Test 12 member quickstarts and PII-free usability recorder |
| Phase 5 — Independent Federation | [`phases/phase5-federation/`](../phases/phase5-federation/README.md) | 6-operator partial-service manifests, selective non-universal peering, Byzantine `Operator X` quarantine, live member/bundle migration and permanent `Founder A` decommissioning across all 3 finalist adapters |
| Phase 6 — Application Ecosystem | [`phases/phase6-applications/`](../phases/phase6-applications/README.md) | Disposable 8-API Builder SDK (`cw_sdk.py`) across all 3 finalist adapters plus `cw_mail` (E2EE anti-downgrade), `cw_channels` (private vs opt-in public archives) and `cw_git_publish` (decentralized `git bundle` exchange) |

**Adopt first, compose where necessary, build only where justified.**
