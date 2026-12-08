# Digital Commonwealth

**Status:** Active foundational finalist evaluation and Phase 1–6 reference prototyping. Primary candidate eliminations and a three-finalist slate (**Freenet**, **Pear / Hypercore** and **Urbit**) are approved; no single foundational technology, hosting provider, implementation language, legal structure or permanent member application has been selected.

## Abstract (TL;DR)

The Digital Commonwealth is a proposed invitation-only, noncommercial, nonpartisan community and builder network engineered so that no corporation, hosting provider, domain registry or founder is indispensable. Rather than commit to permanent member applications (mail, chat, publishing, storage and Git hosting) before validating the substrate, this repository tests open-source foundations under founder removal and DNS denial and builds finalist-portable Phase 1–6 reference infrastructure.

Following Round 3 isolated namespace trials across six candidates and primary-source license audits, **GNUnet**, **I2P** and **Hyphanet** are approved for removal from primary-foundation contention (retained as optional complementary layers), reference **Reticulum `1.6.2`** is excluded on non-free field-of-use licensing grounds and **three approved finalists** advance head-to-head:

- **Finalist 1 — [Freenet `0.2.172`](results/freenet/README.md) (Track A — Adopt):** Enforced deterministic membership and write-scope revocations (`125`–`148 ms` propagation) plus AEAD state recovery inside a sandboxed Rust WebAssembly contract across two surviving peers with zero auxiliary relay daemons (`AGPL-3.0` core and `LGPL-3.0-only` `freenet-stdlib`). ([Holochain `0.7.2`](results/holochain/README.md) completed all 11 automatable lab checks and remains documented as the Track A reserve.)
- **Finalist 2 — [Pear `3.8.0` and Hypercore `11.41.2`](results/pear/README.md) (Track B — Compose):** Re-seeded verified Bare application installs from surviving replicas under permissive `Apache-2.0` and `MIT` licenses, using `300` lines of custom JavaScript (`568` lines of Holepunch wiring) for portable identity, AEAD correspondence and 2-of-3 co-steward governance that admits new members after founder key destruction. ([Nostr](results/nostr/README.md) and [Veilid `0.5.8`](results/veilid/README.md) remain available as complementary interoperability and private-routing layers.)
- **Finalist 3 — [Urbit `Vere 4.6` / `Azimuth`](results/urbit/README.md) (Track C — Approved Exception Finalist):** Advanced into the finals by explicit founder decision (preserving its unchanged `71/100` Round 2 technical score) and benchmarked across all 11 automatable tests (`01`–`11`) via a `377`-line Hoon Gall agent (`%hello`) and `%commonwealth` Clay desk across 3+1 isolated `-F` ships: surviving peers installed `%commonwealth` over loopback Ames in `2.60 s` after founder `~zod` deletion, migrated piers offline in `0.34 s` (`163.8 MiB` warm RSS) and propagated scope and membership revocations in `0.35`–`0.36 s` under `MIT` licensing, while requiring `~794`–`817 MiB` cold-boot peak RSS and `570`–`589 MiB` allocated disk per pier and failing non-fake offline boot unless upstream `bootstrap.urbit.org`, Azimuth RPC and galaxy DNS roots are replaced.
- **Current execution and study recommendation:** Full 11-test isolated benchmarking across all three finalists ([06](research/digital-commonwealth-finalist-comparison.md)), Gate 2 transitive dependency license closure ([component-licenses.md](research/component-licenses.md)), public NAT/CGNAT and onboarding friction analysis, live [GitHub Pages portal deployment](https://a-schaefers.github.io/digital-commonwealth/) and all six finalist-portable Phase 1–6 reference prototypes are complete and green across all nine GitHub Actions workflows. In the study's 10-category **Battle of the Bands** below, **Pear / Hypercore (`Track B — Compose`) with a portable Ed25519 2-of-3 co-steward charter layer** emerges as the recommended primary winner for an indie hacker community (paired with our **Urbit `%commonwealth` Clay desk** as an optional companion bridge for Urbit peers), awaiting formal founder ratification in [07 — Foundational Architecture Decision Record](adr/0001-foundational-architecture-decision.md).

## Document Index

| Document | Purpose |
|---|---|
| [01 — Philosophical and Technical Foundation](docs/digital-commonwealth-foundation.md) | Principles that an architecture must preserve |
| [02 — Platform and Launch Requirements](docs/digital-commonwealth-platform-requirements.md) | Requirements for members, builders and independent operators |
| [03 — Round 2 Foundational Technology Assessment](research/digital-commonwealth-round-2-research.md) | Provisional scores, candidate shortlist and original acceptance worksheet |
| [04 — Threat Model and Architectural Invariants](docs/digital-commonwealth-threat-model.md) | Assets, trust boundaries and survival conditions |
| [05 — Round 3 Experimental Research](research/digital-commonwealth-round-3-research.md) | Isolated multi-node experimental evidence and 12-test matrix |
| [06 — Finalist Architecture Comparison](research/digital-commonwealth-finalist-comparison.md) | Proposed comparison of surviving approaches and maintenance burdens |
| [07 — Foundational Architecture Decision Record](adr/0001-foundational-architecture-decision.md) | Proposed decision framework and pre-selection gates (no technology selected) |
| [08 — Reference Deployment Specification](docs/digital-commonwealth-reference-deployment.md) | Proposed multi-operator survival drills and Test 12 usability protocol |
| [Component License Inventory](research/component-licenses.md) | Primary-source license audit across candidate runtimes and SDKs |
| [Next Steps and Development Roadmap](research/digital-commonwealth-next-steps.md) | Research sequence and remaining human-gated backlog |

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
| **Pear / Hypercore** *(Study Recommended Winner)* | Launching a practical **indie hacker builder community** where members connect across real residential/mobile NATs, ship apps in familiar JS/TS under permissive `MIT`/`Apache-2.0` terms and still bridge cleanly to Urbit friends. | Maintaining our compact (`~300`-line) open-source 2-of-3 co-steward identity, charter and AEAD governance module. |
| **Freenet** *(Track A Runner-Up)* | Betting on a **pure browser-native decentralized web** with minimal daemon count and deterministic Rust WASM state contracts. | Living on `0.2.x` alpha/beta software without native mobile apps, writing Rust WASM contracts under `LGPL-3.0`/`AGPL-3.0` and encrypting every byte against public `GET` reads. |
| **Urbit** *(Companion Bridge / Guild Option)* | Living specifically **inside the Urbit ship ecosystem** where every member wants a persistent `@p` personal server and writes Hoon. | `~800 MB` cold-boot RAM and `~575 MB` disk per user, steep Hoon builder friction and running your own Azimuth RPC + pill mirror to remove `urbit.org` choke points. |

### Recommended Study Verdict (Awaiting Founder Ratification)

For the Digital Commonwealth defined in [01](docs/digital-commonwealth-foundation.md) and [02](docs/digital-commonwealth-platform-requirements.md), this study recommends **ratifying Pear / Hypercore (`Track B — Compose`) with the portable Ed25519 2-of-3 co-steward charter substrate as the primary foundation**, while keeping our tested **Urbit `%commonwealth` Clay desk** ([lab/urbit/desk/](lab/urbit/desk/app/hello.hoon)) as an optional **companion bridge/clubhouse desk** so Urbit friends can verify Commonwealth member signatures and participate from their own ships (and preserving optional **Nostr** signed-event export for public feeds). Formal ratification remains open in [07 — Foundational Architecture Decision Record](adr/0001-foundational-architecture-decision.md) until founder sign-off.

Candidate environments belong in `lab/`, common acceptance procedures in `tests/`, reproducible observations in `results/` and the live static launch portal at [a-schaefers.github.io/digital-commonwealth](https://a-schaefers.github.io/digital-commonwealth/). [Architecture decisions](adr/README.md) follow experimental validation.

**Adopt first, compose where necessary, build only where justified.**