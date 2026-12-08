# Digital Commonwealth

**Status:** Foundational architecture ratified ([07 — ADR 0001](adr/0001-foundational-architecture-decision.md) Accepted 2026-12-07): **Pear `3.8.0` / Hypercore `11.41.2` (`Track B — Compose`)** with the portable Ed25519 2-of-3 co-steward charter, Shamir recovery and ChaCha20-Poly1305 AEAD layer is enacted as the primary foundation, paired with the validated **Urbit `%commonwealth` Clay desk** as an optional companion bridge and optional **Nostr** signed-event export for public feeds. Hosting providers, legal structure and permanent member service commitments remain open; no hosting provider, legal structure or permanent member application has been selected.

## Abstract (TL;DR)

The Digital Commonwealth is a proposed invitation-only, noncommercial, nonpartisan community and builder network engineered so that no corporation, hosting provider, domain registry or founder is indispensable. Rather than commit to permanent member applications (mail, chat, publishing, storage and Git hosting) before validating the substrate, this repository subjected six open-source candidates to isolated multi-node founder-removal and DNS-denial experiments, audited transitive licenses, built finalist-portable Phase 1–6 reference infrastructure and enacted a ratified foundational platform decision.

Following Round 3 isolated namespace trials across six candidates and primary-source license audits, **GNUnet**, **I2P** and **Hyphanet** were removed from primary-foundation contention (retained as optional complementary layers), reference **Reticulum `1.6.2`** was excluded on non-free field-of-use licensing grounds and **three approved finalists** competed head-to-head across all eleven automatable acceptance tests and ten real-world evaluation categories:

- **Ratified Primary Foundation — [Pear `3.8.0` and Hypercore `11.41.2`](results/pear/README.md) (Track B — Compose, ADR 0001 Accepted):** Won 6 of 10 **Battle of the Bands** categories outright and tied 2 more. Re-seeded verified Bare (`1.40.0`) application installs from surviving replicas under `100%` permissive licenses (`81/81` npm packages + native C/C++ libraries under `Apache-2.0`, `MIT`, `BSD` and `ISC`), handles real home Wi-Fi and mobile hotspot CGNAT via `libudx` UDP hole-punching + zero-knowledge Noise `blind-relay` + `BareKit` mobile reach and uses `300` lines of custom JavaScript (`568` lines of Holepunch wiring) for portable Ed25519 identity, ChaCha20-Poly1305 AEAD correspondence and 2-of-3 co-steward governance that admits new members after founder key destruction.
- **Ratified Companion Bridge — [Urbit `Vere 4.6` / `Azimuth`](results/urbit/README.md) (Track C — Optional `%commonwealth` Clay Clubhouse Desk):** Advanced into the finals by explicit founder decision (preserving its unchanged `71/100` Round 2 technical score) and validated across all 11 automatable tests (`01`–`11`) via a `377`-line Hoon Gall agent (`%hello`) and `%commonwealth` Clay desk (`2.60 s` post-founder Clay `|install`, `0.34 s` warm pier move and `0.35`–`0.36 s` revocations under `MIT`). Because cold boot requires `~794`–`817 MiB` RAM, `~575 MiB` disk per pier and self-hosted Azimuth/bootstrap overrides, `%commonwealth` is retained as an **optional companion bridge desk** so peers on Urbit ships can verify portable Ed25519 Commonwealth signatures and participate without forcing every indie hacker to run a ship or write Hoon. ([Nostr](results/nostr/README.md) and [Veilid `0.5.8`](results/veilid/README.md) remain available for public signed-event export and optional private routing.)
- **Completed Track A Runner-Up — [Freenet `0.2.172`](results/freenet/README.md) (Track A — Adopt):** Enforced deterministic membership and write-scope revocations (`125`–`148 ms` propagation) plus AEAD state recovery inside a sandboxed Rust WebAssembly contract across two surviving peers (`AGPL-3.0` core and `LGPL-3.0-only` `freenet-stdlib`), remaining documented as migration insurance and a static launch-portal mirror target alongside Track A reserve [Holochain `0.7.2`](results/holochain/README.md).
- **Post-ratification implementation ([commonwealth/](commonwealth/README.md) & [09 — Community Services Architecture and Implementation Roadmap](docs/digital-commonwealth-services-roadmap.md)):** With [07 — Foundational Architecture Decision Record](adr/0001-foundational-architecture-decision.md) ratified and the nine historical study CI/CD workflows under `.github/workflows/` preserved in disabled archival (`workflow_dispatch`) mode, the native JavaScript / Holepunch founding workspace in **[commonwealth/](commonwealth/README.md)** implements and verifies (`32/32` passing `node --test` suites on locked `hypercore@11.41.2`, `hyperdht@6.37.0` and `hyperswarm@4.17.2`): **Tier 0** (`@commonwealth/charter`, `@commonwealth/mesh` with zero-knowledge `BlindMirrorStore` and four live multi-operator survival drills, `@commonwealth/sdk` 8-capability runtime and the `cw` CLI), **Tier 1** (`ChannelsService` encrypted rooms and opt-in public archives, `MailService` blind-mirrored `[INTERNAL-E2EE]` correspondence and `GitExchangeService` `git bundle` / `pear://` package replication) and **Tier 2** (Urbit `%commonwealth` `@p` + raw Ed25519 bridge with [commonwealth-bridge.hoon](commonwealth/bridges/urbit/desk/app/commonwealth-bridge.hoon) and zero-dependency BIP-340 Schnorr NIP-01 Nostr public announcement export). Live multi-ASN WAN survival testing ([Issue #1](https://github.com/a-schaefers/digital-commonwealth/issues/1)), backlogged 3-person consenting Test 12 usability observations ([Issue #2](https://github.com/a-schaefers/digital-commonwealth/issues/2)), hosting providers and legal structure remain open.

## Document Index

| Document | Purpose |
|---|---|
| [01 — Philosophical and Technical Foundation](docs/digital-commonwealth-foundation.md) | Principles that an architecture must preserve |
| [02 — Platform and Launch Requirements](docs/digital-commonwealth-platform-requirements.md) | Requirements for members, builders and independent operators |
| [03 — Round 2 Foundational Technology Assessment](research/digital-commonwealth-round-2-research.md) | Provisional scores, candidate shortlist and original acceptance worksheet |
| [04 — Threat Model and Architectural Invariants](docs/digital-commonwealth-threat-model.md) | Assets, trust boundaries and survival conditions |
| [05 — Round 3 Experimental Research](research/digital-commonwealth-round-3-research.md) | Isolated multi-node experimental evidence and 12-test matrix |
| [06 — Finalist Architecture Comparison](research/digital-commonwealth-finalist-comparison.md) | Three-finalist comparison, WAN/CGNAT analysis and 10-category Battle of the Bands |
| [07 — Foundational Architecture Decision Record](adr/0001-foundational-architecture-decision.md) | **Accepted (Ratified 2026-12-07):** Pear / Hypercore + portable Ed25519 charter + Urbit companion bridge |
| [08 — Reference Deployment Specification](docs/digital-commonwealth-reference-deployment.md) | Multi-operator WAN survival drills (`Profile B1` primary) and Test 12 usability protocol |
| [09 — Community Services Architecture and Implementation Roadmap](docs/digital-commonwealth-services-roadmap.md) | Post-ratification Tier 0–3 community services architecture and phased execution plan |
| [Component License Inventory](research/component-licenses.md) | Gate 2 complete transitive license audit across candidate runtimes and SDKs |
| [Next Steps and Development Roadmap](research/digital-commonwealth-next-steps.md) | Project stage progression and post-ratification execution backlog |

## Phase 1–6 Reference Prototypes (Three-Finalist Portable)

| Phase | Directory | Deliverable and Verification Status |
|---|---|---|
| Phase 1 — Reference Deployment | [phases/phase1-reference-deployment/](phases/phase1-reference-deployment/README.md) | Credential-isolated 5-role topology generator (`freenet`, `pear`, `urbit`), Ed25519 DNS-free contact bundles, `scrypt`+ChaCha20-Poly1305 cold backup/restore and founder-decommissioning preflight |
| Phase 2 — Membership Infrastructure | [phases/phase2-membership/](phases/phase2-membership/README.md) | 2-of-3 threshold `CharterLedger`, steward rotation, single-use zero-PII invitations, multi-device subkeys, GF(256) Shamir 2-of-3 social key recovery and Freenet/Pear/Urbit jam state serializers |
| Phase 3 — Public Project Launch | [site/](site/index.html) · [phases/phase3-public-launch/](phases/phase3-public-launch/README.md) | Offline zero-external-asset HTML5 launch portal, machine-readable 8-API specification (`capabilities-v0.json`) and deterministic SHA-256 packager for Freenet, Pear/Bare and Urbit Clay |
| Phase 4 — Founding Community | [phases/phase4-founding-community/](phases/phase4-founding-community/README.md) | Portable `cw-invite:v0:...` onboarding packets, unlinkable HKDF persona derivation, dissent-protected `DueProcessLedger`, one-page Test 12 member quickstarts and PII-free usability recorder |
| Phase 5 — Independent Federation | [phases/phase5-federation/](phases/phase5-federation/README.md) | 6-operator partial-service manifests, selective non-universal peering, Byzantine `Operator X` quarantine, live member/bundle migration and permanent `Founder A` decommissioning across all 3 finalist adapters |
| Phase 6 — Application Ecosystem | [phases/phase6-applications/](phases/phase6-applications/README.md) | Disposable 8-API Builder SDK (`cw_sdk.py`) across all 3 finalist adapters plus `cw_mail` (E2EE anti-downgrade), `cw_channels` (private vs opt-in public archives) and `cw_git_publish` (decentralized `git bundle` exchange) |

## Plain-English Decision Guide & Battle of the Bands

### What the Three Tracks Actually Mean

| Track | Plain-English Meaning | Finalist in This Track |
|---|---|---|
| **Track A — Adopt** | **Move into a ready-made decentralized web runtime.** The network itself runs shared WebAssembly application contracts across peers (`127.0.0.1` in a browser), so you write contracts inside its sandbox rather than assemble your own networking and storage libraries. | [Freenet `0.2.172`](results/freenet/README.md) ([Holochain `0.7.2`](results/holochain/README.md) in reserve) |
| **Track B — Compose** | **Snap together proven peer-to-peer LEGO bricks.** Combine an embeddable JS runtime (`Bare`), signed append-only logs (`Hypercore`), encrypted UDP hole-punching (`Hyperswarm` / `HyperDHT`) and peer-seeded app installs (`Pear`) with a thin (`300`-line) charter and encryption layer that we own. | [Pear `3.8.0` / Hypercore `11.41.2`](results/pear/README.md) (+ optional [Nostr](results/nostr/README.md) / [Veilid](results/veilid/README.md)) |
| **Track C — Ecosystem (Explicit Exception)** | **Live inside a self-contained virtual personal mainframe.** Every member runs a persistent virtual computer ("ship") with its own OS (`Arvo`), language (`Hoon`), encrypted network (`Ames`) and built-in app sync (`Clay`), included by founder friendship exception (`71/100` score unchanged). | [Urbit `Vere 4.6` / `Azimuth`](results/urbit/README.md) |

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

### Ratified Architecture Verdict & Community Services Roadmap

On 2026-12-07, [07 — Foundational Architecture Decision Record](adr/0001-foundational-architecture-decision.md) ratified **Pear / Hypercore (`Track B — Compose`) with the portable Ed25519 2-of-3 co-steward charter substrate as the primary foundation**, paired with our validated **Urbit `%commonwealth` Clay desk** ([lab/urbit/desk/](lab/urbit/desk/app/hello.hoon)) as an optional **companion bridge/clubhouse desk** for Urbit peers and optional **Nostr** signed-event export for public feeds.

Post-ratification execution follows the four tiers charted in [09 — Community Services Architecture and Implementation Roadmap](docs/digital-commonwealth-services-roadmap.md) and implemented in the **[commonwealth/](commonwealth/README.md)** JavaScript / Holepunch founding workspace (`32/32` automated multi-node tests passing; live multi-ASN human WAN drills, consenting 3-person Test 12 checks, hosting providers and legal structure remain open):

| Tier | Workspace Module | Implemented Deliverables & Verification |
|---|---|---|
| **Tier 0 — Core Founding Substrate** | [commonwealth/packages/](commonwealth/README.md) · [commonwealth/cli/cw.js](commonwealth/cli/cw.js) | `@commonwealth/charter` (RFC 8032 Ed25519, Shamir 2-of-3 recovery, `cw-invite:v0:`, 2-of-3 `CharterLedger` & dissent-protected due process), `@commonwealth/mesh` (live `HyperDHT`, `Hyperswarm`, zero-knowledge `BlindMirrorStore`, DNS-free `ContactBundle`, encrypted cold backup and 4 live survival drills), `@commonwealth/sdk` (8 sandboxed capabilities) and `cw` CLI + PII-free Test 12 recorder |
| **Tier 1 — Founding Cohort Services** | [commonwealth/services/](commonwealth/services/index.js) | `ChannelsService` (`channels.js`: private E2EE channels with epoch key rotation vs explicit opt-in public knowledge archives), `MailService` (`mail.js`: blind-mirrored offline store-and-forward `[INTERNAL-E2EE]` mail with anti-downgrade refusal) and `GitExchangeService` (`git_exchange.js`: verified `git bundle` repo replication, signed patch feeds and `pear://` package exchange) |
| **Tier 2 — Interoperability Bridges** | [commonwealth/bridges/](commonwealth/bridges/index.js) | Urbit `%commonwealth` bridge (`urbit_bridge.js` + [commonwealth-bridge.hoon](commonwealth/bridges/urbit/desk/app/commonwealth-bridge.hoon): `@p` bidirectional Ed25519 link attestations & opt-in `%commonwealth-fact` export) and Nostr NIP-01 bridge (`bip340.js` + `nostr_bridge.js`: pure BIP-340 Schnorr signing with private-leakage refusal) |
| **Tier 3 — Community Extensions** | Deferred to community demand | Opt-in external SMTP gateway (explicit `[EXTERNAL-UNENCRYPTED-GATEWAY]` boundary), voice/video/Keet room interop, `Hyperdrive` shared vaults, long-form publishing and SOCKS5/Tor/I2P/Veilid IP-privacy adapters |

Candidate environments belong in `lab/`, common acceptance procedures in `tests/`, reproducible observations in `results/`, archived manual-dispatch study workflows in `.github/workflows/` (disabled post-ratification for historical preservation) and the live static launch portal at [a-schaefers.github.io/digital-commonwealth](https://a-schaefers.github.io/digital-commonwealth/). [Architecture decisions](adr/README.md) follow experimental validation.

**Adopt first, compose where necessary, build only where justified.**