# 09 — Community Services Architecture and Implementation Roadmap

**Status:** Proposed post-ratification community services architecture and phased implementation roadmap on the ratified **Pear 3.8.0 / Hypercore 11.41.2** foundation (ADR 0001 Accepted). Hosting providers, legal structure and permanent member service commitments remain open; no hosting provider, legal structure or permanent member application has been selected.

**Companion documents:** [01 — Philosophical and Technical Foundation](digital-commonwealth-foundation.md) · [02 — Platform and Launch Requirements](digital-commonwealth-platform-requirements.md) · [04 — Threat Model and Architectural Invariants](digital-commonwealth-threat-model.md) · [06 — Finalist Architecture Comparison](../research/digital-commonwealth-finalist-comparison.md) · [07 — Foundational Architecture Decision Record](../adr/0001-foundational-architecture-decision.md) · [08 — Reference Deployment Specification](digital-commonwealth-reference-deployment.md) · [10 — Monorepo, Portable CI and Replaceable Bootstrap Infrastructure](../adr/0002-monorepo-portable-ci-and-bootstrap-infrastructure.md) · [12 — Host-Network Linux Operator Packaging and Serverless Tier Removal](../adr/0003-host-network-linux-operators-and-serverless-removal.md)

## 1. Post-ratification architectural baseline

On 2026-12-07, [07 — Foundational Architecture Decision Record](../adr/0001-foundational-architecture-decision.md) ratified **Pear `3.8.0` / Hypercore `11.41.2` (`Track B`, Compose, `Bare 1.40.0` runtime)** as the founding substrate after multi-candidate trials across Freenet, Pear / Hypercore and Urbit. The founding core pairs this runtime with a portable Ed25519 2-of-3 co-steward charter, GF(256) Shamir 2-of-3 social key recovery and an X25519 + ChaCha20-Poly1305 AEAD correspondence layer.

This work follows the doctrine in [02 — Platform and Launch Requirements (§IV–§V)](digital-commonwealth-platform-requirements.md): **adopt first, compose where necessary, build only where justified** and **the organization establishes the foundation; the community builds the ecosystem**. The founding organization builds an auditable charter and SDK core on top of Holepunch transport and replication modules instead of writing a new peer-to-peer transport or running centralized services. Independent builders and autonomous operators then deploy community services over the shared eight-capability boundary without central gatekeeping.

Two validated interoperability bridges remain in the post-ratification plan without altering the primary foundation. The **Urbit `%commonwealth` Clay desk** ([lab/urbit/desk/app/hello.hoon](../lab/urbit/desk/app/hello.hoon)) lets peers on Urbit ships verify portable Ed25519 Commonwealth signatures and participate from their own piers without forcing other members to run an `~800 MiB` ship or write Hoon. Optional **Nostr** signed-event export ([lab/nostr/README.md](../lab/nostr/README.md)) syndicates explicitly public announcements.

```mermaid
flowchart TD
    subgraph L4["Layer 4: Prioritized community services and companion bridges"]
        T1["Tier 1: Channels and Archives, Internal E2EE Mail, Git and pear:// Exchange"]
        T2["Tier 2: Urbit %commonwealth Clay Bridge Desk and Nostr Public Feeds"]
        T3["Tier 3: Deferred SMTP Gateway, Real-Time Media, Vaults and Privacy Transports"]
    end
    subgraph L3["Layer 3: Shared 8-capability builder SDK"]
        SDK["@commonwealth/sdk (Bare and Node.js contract for 02 §VI capabilities)"]
    end
    subgraph L2["Layer 2: Core charter and identity substrate"]
        CHARTER["@commonwealth/charter (Ed25519 master key, device subkeys, Shamir 2-of-3 recovery)"]
        LEDGER["cw-invite:v0 credentials, DueProcessLedger and X25519 + ChaCha20-Poly1305 AEAD"]
    end
    subgraph L1["Layer 1: Autonomous operator mesh"]
        OPA["Operator A (Genesis steward, scheduled for survival-drill deletion)"]
        OPB["Operator B (hyperdht --bootstrap, blind-relay, pear seed, 2-of-3 Hypercore replica)"]
        OPC["Operator C (hyperdht --bootstrap, blind-relay, pear seed, 2-of-3 Hypercore replica)"]
        OPA --- OPB
        OPB --- OPC
        OPC --- OPA
    end
    T1 --> SDK
    T2 --> SDK
    T3 --> SDK
    SDK --> CHARTER
    SDK --> LEDGER
    CHARTER --> OPA
    CHARTER --> OPB
    CHARTER --> OPC
    LEDGER --> OPB
    LEDGER --> OPC
```

## 2. Mapping the eight shared capabilities onto Pear and Hypercore

The functional contract in [02 — Platform and Launch Requirements (§VI)](digital-commonwealth-platform-requirements.md) and its machine-readable draft schema ([capabilities-v0.json](../phases/phase3-public-launch/specs/capabilities-v0.json)) define eight capability boundaries so independent applications never couple directly to storage or transport internals. The table below maps each capability to its Holepunch / Bare target composition and its validated repository baseline.

| Capability (`02 §VI`) | Contract summary (`capabilities-v0.json`) | Holepunch / Bare composition target | Validated repository baseline |
|---|---|---|---|
| `Identity API` | Portable Ed25519 authentication, device subkey rotation, HKDF unlinkable personas and key export independent of membership (`verify_identity`, `rotate_device_key`, `export_identity_bundle`) | `bare-crypto` / `sodium-native` Ed25519 signing and X25519 derivation wrapped in `@commonwealth/charter` with GF(256) Shamir 2-of-3 recovery | [lab/pear/README.md](../lab/pear/README.md) · [phase2-membership](../phases/phase2-membership/README.md) · [phase4-founding-community](../phases/phase4-founding-community/README.md) |
| `Authorization API` | Explicit member consent for narrowly scoped grants (`<capability>:<action>[:<resource>]`) and immediate isolated revocation (`issue_grant`, `check_grant`, `revoke_grant`) | `Autobase` multi-writer linearized view over 2-of-3 co-steward `Hypercore` authority logs plus local Bare runtime scope ledger | [lab/pear/README.md](../lab/pear/README.md) · [phase2-membership](../phases/phase2-membership/README.md) · [phase6-applications](../phases/phase6-applications/README.md) |
| `Storage API` | Sandboxed per-member, per-application encrypted storage and portable data export (`put_object`, `get_object`, `export_namespace`) | `Corestore` namespaced `Hypercore` logs, `Hyperbee` key-value indexes and `Hyperdrive` file trees encrypted client-side with HKDF-derived ChaCha20-Poly1305 keys | [lab/pear/README.md](../lab/pear/README.md) · [phase6-applications](../phases/phase6-applications/README.md) |
| `Communications API` | Authenticated E2EE peer and store-and-forward correspondence with explicit confidentiality boundary checks (`send_message`, `receive_messages`) | `Hyperswarm` Noise peer streams, `HyperDHT` rendezvous, zero-knowledge `blind-relay` CGNAT traversal/blind mirroring and X25519 + ChaCha20-Poly1305 AEAD envelopes | [lab/pear/README.md](../lab/pear/README.md) · [phase5-federation](../phases/phase5-federation/README.md) · [phase6-applications](../phases/phase6-applications/apps/cw_mail.py) |
| `Publishing API` | Signed public feeds, opt-in public archives and SHA-256 + Ed25519 verified artifact publication (`publish_entry`, `fetch_feed`) | Replicated `Hypercore` append-only signed logs, `Hyperbee` feed indexes and `Hyperdrive` artifact trees | [phase3-public-launch](../phases/phase3-public-launch/README.md) · [phase6-applications](../phases/phase6-applications/apps/cw_git_publish.py) |
| `Federation API` | Autonomous operator discovery, DNS-free numeric contact bundle validation, peering policy and state sync (`verify_contact_bundle`, `sync_state`) | `hyperdht --bootstrap` numeric endpoints, `Hyperswarm` replication across independent operator stores and signed contact bundles with warm-sidecar restart supervision | [phase1-reference-deployment](../phases/phase1-reference-deployment/README.md) · [phase5-federation](../phases/phase5-federation/README.md) |
| `Event API` | Scoped event emission and revocation-checked subscription delivery across local and replicated apps (`emit_event`, `subscribe_topic`) | Local Bare event bus paired with `Hypercore` append tail watchers gated by active `Authorization API` grants | [capabilities-v0.json](../phases/phase3-public-launch/specs/capabilities-v0.json) · [phase6-applications](../phases/phase6-applications/README.md) |
| `Application discovery` | Non-gatekept signed application manifest feeds, integrity checks and user-approved installs (`list_manifests`, `verify_manifest`, `authorize_install`) | `pear stage`, `pear seed` and `pear install` over `Hyperdrive` / `Hypercore` bundles backed by decentralized signed `pear://` directory feeds | [lab/pear/README.md](../lab/pear/README.md) · [phase3-public-launch](../phases/phase3-public-launch/README.md) · [phase6-applications](../phases/phase6-applications/README.md) |

The Round 3 Pear lab exercised `Hypercore 11.41.2`, `HyperDHT 6.37.0`, `Hyperswarm 4.17.2`, `Pear 3.8.0` and `Bare 1.40.0` alongside `node:crypto` Ed25519, X25519 and ChaCha20-Poly1305 primitives. Phases 1–6 exercised the charter, membership, public launch, cohort, federation and application contracts in standard-library Python and OpenSSL prototypes. The native JavaScript workspace in **[commonwealth/](../commonwealth/README.md)** consolidates Tiers 0, 1 and 2 on the Gate-2-audited `hypercore@11.41.2`, `hyperdht@6.37.0` and `hyperswarm@4.17.2` primitives (`32/32` passing `node --test` suites). Live multi-ASN human WAN drills and three-person consenting Test 12 observations remain the final human checks before cohort invitations.

## 3. Prioritized community service tiers

Every candidate application area listed in [02 — Platform and Launch Requirements (§VII)](digital-commonwealth-platform-requirements.md) is assigned to one of four rollout tiers. Tier 0 closes pre-cohort engineering and operational prerequisites. Tier 1 establishes the initial founding community. Tier 2 adds companion interoperability bridges. Tier 3 holds deferred capabilities for later member demand or independent builders.

| Tier | Workstream | `02 §VII` category | Core mechanism | Repository reference |
|---|---|---|---|---|
| **Tier 0** | `0.1` Live 3-operator WAN and CGNAT mesh | Prerequisite infrastructure | `hyperdht --bootstrap`, `blind-relay`, `pear seed` and four [08](digital-commonwealth-reference-deployment.md) operational drills across three independent ASNs | [08 — Reference Deployment](digital-commonwealth-reference-deployment.md) · [phase1-reference-deployment](../phases/phase1-reference-deployment/README.md) |
| **Tier 0** | `0.2` `@commonwealth/charter` and Test 12 client | Prerequisite identity and onboarding | Portable Ed25519/X25519 identity, device subkeys, GF(256) Shamir 2-of-3 recovery, `cw-invite:v0`, `DueProcessLedger` and 3-participant Test 12 validation | [phase2-membership](../phases/phase2-membership/README.md) · [phase4-founding-community](../phases/phase4-founding-community/README.md) |
| **Tier 0** | `0.3` `@commonwealth/sdk` and `pear://` app feed | Prerequisite builder platform | Bare/Node.js implementation of all eight [capabilities-v0.json](../phases/phase3-public-launch/specs/capabilities-v0.json) APIs plus signed `pear://` app directory | [capabilities-v0.json](../phases/phase3-public-launch/specs/capabilities-v0.json) · [phase6-applications](../phases/phase6-applications/README.md) |
| **Tier 1** | `1.1` Commonwealth Channels and Knowledge Archives | Real-time communications (text) and public knowledge archives | `Autobase` E2EE channels (`non_indexable` and `prohibit_ai_training` by default) separated from explicit opt-in public archives | [cw_channels.py](../phases/phase6-applications/apps/cw_channels.py) |
| **Tier 1** | `1.2` Commonwealth Mail (Internal E2EE) | Internal mail | Asynchronous store-and-forward X25519 + ChaCha20-Poly1305 mailboxes across authorized operator blind-mirror Hypercores with `[INTERNAL-E2EE]` indicators | [cw_mail.py](../phases/phase6-applications/apps/cw_mail.py) |
| **Tier 1** | `1.3` Commonwealth Git and Package Exchange | Software development | Signed `git bundle` and `Hyperdrive` repository publishing, issue/patch feeds and `pear://` package syndication without GitHub | [cw_git_publish.py](../phases/phase6-applications/apps/cw_git_publish.py) |
| **Tier 2** | `2.1` Urbit `%commonwealth` Companion Bridge | Interoperability bridge (Urbit peers) | Optional Clay desk verifying portable Ed25519 charter/member signatures and exchanging authenticated channel posts via member-run Bare-to-Ship relay adapter | [hello.hoon](../lab/urbit/desk/app/hello.hoon) |
| **Tier 2** | `2.2` Nostr Public Announcement Bridge | Publishing and public feeds | Optional export of explicitly public announcements and opt-in public feeds to Nostr relays with zero private roster exposure | [lab/nostr/README.md](../lab/nostr/README.md) |
| **Tier 3** | External SMTP email gateway | External mail | Strictly separated external addresses, `[EXTERNAL-UNENCRYPTED-GATEWAY]` warnings and zero silent downgrade of internal mail | [cw_mail.py](../phases/phase6-applications/apps/cw_mail.py) |
| **Tier 3** | Real-time voice, video and screen sharing | Real-time communications (media) | Native `Hyperswarm` / `libudx` media rooms or Keet interoperability once text channels and CGNAT relays stabilize | [02 §VII](digital-commonwealth-platform-requirements.md) |
| **Tier 3** | Encrypted personal and shared `Hyperdrive` vaults | File storage | Large encrypted personal/shared `Hyperdrive` workspaces with cross-operator pinning policies and portable export | [02 §VII](digital-commonwealth-platform-requirements.md) |
| **Tier 3** | Long-form publishing, forums, calendars and extensions | Publishing, social networking and other extensions | Federated websites, blogs, forums, collaborative office tools, password managers, contacts, search, AI assistants, games and media services | [02 §VII](digital-commonwealth-platform-requirements.md) |
| **Tier 3** | High-risk IP-privacy transport adapters | Private networking and anonymity | Optional SOCKS5/Tor, I2P or Veilid `v0.5.8` private routing adapters for threat profiles requiring endpoint IP concealment | [02 §VIII](digital-commonwealth-platform-requirements.md) · [07 — ADR 0001](../adr/0001-foundational-architecture-decision.md) |

### Tier 0: Core founding substrate (pre-cohort prerequisite)

Tier 0 completes the mandatory engineering and operational gates from [07 — Foundational Architecture Decision Record (§5)](../adr/0001-foundational-architecture-decision.md) and [08 — Reference Deployment Specification (§5–§6)](digital-commonwealth-reference-deployment.md) before any founding cohort member is invited.

- **`0.1` Live three-operator WAN and mobile CGNAT deployment:** Stand up at least three administratively separated nodes (`Founder A`, `Operator B` and `Operator C`) running `hyperdht --bootstrap`, zero-knowledge Noise `blind-relay` daemons and `pear seed` mirrors. Run them under deterministic process-restart supervision for bootstrap rotation. Execute and archive sanitized transcripts for all four operational drills in [08 §5](digital-commonwealth-reference-deployment.md), including permanent `Founder A` destruction and fresh post-founder onboarding.
- **`0.2` Production `@commonwealth/charter` package and onboarding client:** Consolidate the portable Ed25519 master identity, bounded device subkeys, GF(256) Shamir 2-of-3 social recovery and `cw-invite:v0` invitation redemption into a dependency-free open-source module. Include HKDF-SHA256 unlinkable personas, `DueProcessLedger` auditability and RFC 8439 ChaCha20-Poly1305 correspondence envelopes. Verify the module against RFC 8032 and RFC 8439 test vectors. Validate onboarding usability with at least three consenting nontechnical participants under the Test 12 zero-assistance protocol ([08 §6](digital-commonwealth-reference-deployment.md)).
- **`0.3` `@commonwealth/sdk` and signed `pear://` directory feed:** Deliver the reference Bare / Node.js binding for the eight-capability contract ([capabilities-v0.json](../phases/phase3-public-launch/specs/capabilities-v0.json)). Because the capability envelopes and RFC 8032 / RFC 8439 wire formats are language-agnostic, builders can write applications in Rust, C, Go, Zig, Python, Hoon or JavaScript via local JSON IPC or native Bare C addons. Enforce capability isolation, user-consented scope grants and a non-gatekept signed `pear://` community application directory feed.

### Tier 1: Initial founding cohort services (minimum viable community)

Tier 1 supplies the minimum set of community tools needed for founding members and independent builders to coordinate, exchange sensitive correspondence and ship software without relying on commercial platforms.

- **`1.1` Commonwealth Channels and opt-in knowledge archives:** Adapt [cw_channels.py](../phases/phase6-applications/apps/cw_channels.py) to build `Autobase`-backed encrypted discussion channels and direct/group message threads. Every channel defaults to private, end-to-end encrypted, `non_indexable` and `prohibit_ai_training`. Public searchable knowledge archives require explicit opt-in metadata at channel creation and clear pre-post notice. That policy stops private conversations from being repurposed for public indexing or AI training ([02 §VII](digital-commonwealth-platform-requirements.md)).
- **`1.2` Commonwealth Mail (internal federated E2EE correspondence):** Adapt [cw_mail.py](../phases/phase6-applications/apps/cw_mail.py) to build asynchronous store-and-forward X25519 + ChaCha20-Poly1305 encrypted mail. Replicate mailboxes across sender, recipient and authorized operator blind-mirror `Hypercore` stores so offline devices receive mail without exposing plaintext or internal routing to relays. Enforce explicit `[INTERNAL-E2EE]` indicators and strict anti-downgrade refusal. External internet email (SMTP) gatewaying stays deferred to Tier 3.
- **`1.3` Commonwealth Git and builder package exchange:** Adapt [cw_git_publish.py](../phases/phase6-applications/apps/cw_git_publish.py) to pair signed `git bundle` objects and `Hyperdrive` repository snapshots with Ed25519-signed commit-bundle manifests. Add decentralized issue/patch feeds and `pear://` package syndication so independent builders can collaborate and distribute Commonwealth tools without GitHub.

### Tier 2: Companion ecosystem and public interoperability bridges

Tier 2 extends reach to allied communities and public readers while preserving the cryptographic and operational autonomy of the Pear / Hypercore core.

- **`2.1` Urbit `%commonwealth` companion clubhouse and signature bridge:** Adapt [lab/urbit/desk/app/hello.hoon](../lab/urbit/desk/app/hello.hoon) to maintain an optional `%commonwealth` Clay desk for peers operating Urbit ships. The bridge verifies portable Ed25519 Commonwealth charter and member signatures and displays opt-in federated announcements and channels inside Urbit. It exchanges authenticated messages through a member-operated Bare-to-Ship relay adapter without imposing Hoon or `~800 MiB` piers on general members.
- **`2.2` Nostr signed-event public announcement bridge:** Adapt [lab/nostr/README.md](../lab/nostr/README.md) to provide optional NIP-01/NIP-42 signed-event export for explicitly public Commonwealth announcements and opt-in public archive or blog feeds. Private membership rosters, internal mail and non-indexable channels remain excluded from Nostr export.

### Tier 3: Deferred and community-built extensions

Tier 3 gathers capabilities from [02 §VII–§VIII](digital-commonwealth-platform-requirements.md) that are intentionally deferred past initial cohort launch and expected to emerge primarily through community builders or independent operator initiatives:

- **Opt-in external SMTP email gateway and vanity DNS:** Dual-boundary extension adding external addressing with mandatory `[EXTERNAL-UNENCRYPTED-GATEWAY]` warnings, explicit per-message user consent, zero silent downgrade of internal federated recipients and deferred legacy DNS bridges ([Clearnet Gateway and Legacy Services](future-legacy-services.md)).
- **Real-time voice, video and screen sharing:** Native `Hyperswarm` / `libudx` media streams or Keet room interoperability layered onto Tier 1 channels once mobile CGNAT `blind-relay` capacity is measured under load.
- **Encrypted `Hyperdrive` file vaults and long-form publishing:** Large encrypted personal and shared storage vaults, federated member websites, blogs, social feeds and follower graphs.
- **Community extensions:** Traditional forums, collaborative office suites, general-purpose password managers, calendars, contacts, traditional search, AI assistants, games and media services. Under [02 §VII](digital-commonwealth-platform-requirements.md), the founding organization need not operate these extensions itself.
- **Optional IP-privacy transport adapters:** Documented SOCKS5/Tor, I2P and Veilid `v0.5.8` private routing adapters for members whose threat models require concealing endpoint IP addresses from direct `Hyperswarm` peers ([07 — ADR 0001 (§4)](../adr/0001-foundational-architecture-decision.md)).

## 4. Phased execution milestones and decision boundaries

Implementation proceeds through five sequential milestones. Each milestone requires verifiable artifacts and passes an explicit exit check before the next milestone opens to members.

| Milestone | Scope | Entry criteria | Concrete deliverables | Exit check |
|---|---|---|---|---|
| **Milestone 1: Live WAN substrate and drills (Tier `0.1`)** | 3-operator Bare / `hyperdht` / `blind-relay` / `pear seed` mesh | ADR 0001 Accepted; deterministic deployment tooling in [phase1-reference-deployment](../phases/phase1-reference-deployment/README.md) | Three independent operator hosts across distinct ASNs; `systemd` bootstrap-restart supervisors; DNS-denial test harness | All four [08 §5](digital-commonwealth-reference-deployment.md) operational drills pass across live WAN and mobile CGNAT with sanitized transcripts archived in `results/` |
| **Milestone 2: Charter core and Test 12 onboarding (Tier `0.2`)** | `@commonwealth/charter` and nontechnical enrollment | Milestone 1 exit check passed | Audited `@commonwealth/charter` package (Ed25519, device subkeys, GF(256) Shamir 2-of-3, `cw-invite:v0`, `DueProcessLedger`, RFC 8439 AEAD); member onboarding client | RFC 8032 and RFC 8439 vector suites pass; three consenting nontechnical participants complete [08 §6](digital-commonwealth-reference-deployment.md) Test 12 onboarding |
| **Milestone 3: Bare 8-capability SDK and app feed (Tier `0.3`)** | `@commonwealth/sdk` and non-gatekept discovery | Milestone 2 exit check passed | Bare/Node.js SDK implementing all eight [capabilities-v0.json](../phases/phase3-public-launch/specs/capabilities-v0.json) contracts; signed `pear://` directory feed and developer quickstart | Independent sample app installs from `pear://` without central gatekeeping, enforces narrow capability revocation and produces a verifiable member data export |
| **Milestone 4: Founding cohort community services (Tier 1)** | Channels/Archives, Internal E2EE Mail and Git/Package Exchange | Milestone 3 exit check passed; founding cohort invitation batch approved | Production-ready `cw-channels`, `cw-mail` and `cw-git` Bare/Pear applications using `@commonwealth/sdk` | Policy invariant suites pass (`non_indexable`/`prohibit_ai_training` defaults, zero silent mail downgrade, `git bundle verify` and `pear install` after `Founder A` offline) |
| **Milestone 5: Companion bridges and open ecosystem (Tiers 2–3)** | Urbit bridge, Nostr public export and community-built extensions | Milestone 4 steady-state cohort operation | Urbit `%commonwealth` Clay bridge desk + Bare relay adapter; Nostr public feed exporter; community extension registry guidelines and optional privacy transport docs | Urbit ship peer verifies Commonwealth Ed25519 signatures and exchanges opt-in channel messages; Nostr feed exports public notices with zero private roster leakage |

Governance and scope boundaries distinguish settled architectural choices from open operational, legal and service-launch decisions that still require explicit approval:

| Category | Ratified architectural decisions (`ADR 0001`, `ADR 0002` and `ADR 0003`) | Open decisions requiring separate approval |
|---|---|---|
| **Foundational runtime and transport** | **Pear `3.8.0` / Hypercore `11.41.2` (`Bare 1.40.0`)** with `libudx`, `HyperDHT` and zero-knowledge Noise `blind-relay` | Specific hosting providers, bare-metal or VPS hardware vendors and autonomous operator onboarding agreements |
| **Charter, identity and crypto primitives** | Portable Ed25519 master identity, device subkeys, GF(256) Shamir 2-of-3 recovery, `DueProcessLedger` and X25519 + ChaCha20-Poly1305 AEAD | External third-party cryptographic audit vendor selection, legal entity formation, jurisdiction and governance bylaws |
| **Companion interoperability** | Optional **Urbit `%commonwealth` Clay desk** and optional **Nostr** signed-event public export | Permanent bridge relay hosting policies and community-specific peering charters |
| **Community services and SLAs** | 8-capability SDK boundary (`02 §VI`) and non-gatekept `pear://` app discovery | Individual Tier 1–3 application launch approvals, permanent first-party service commitments, retention quotas and operator SLAs |
| **Repository, CI and operator packaging (`ADR 0002` and `ADR 0003`)** | Core recovery monorepo, Markdown-first `README.md`, seven-shard `scripts/run-shard.sh` CI, `terraform/github.tf` repository guardrails, declarative NixOS operator packaging (`flake.nix` and `nix/`) and zero-Docker `systemd` fallback (`deploy/`) | Multi-ASN community operator onboarding, long-term hosting diversity, legal entity formation and permanent member application approvals |

## 5. Open decisions and non-commitment boundary

[07 — Foundational Architecture Decision Record](../adr/0001-foundational-architecture-decision.md) ratifies **Pear `3.8.0` / Hypercore `11.41.2`** as the primary foundation alongside the optional **Urbit `%commonwealth` Clay desk** and **Nostr** public export bridges. However, **no hosting provider, legal structure or permanent member application has been selected**.

The service tiers, application concepts and five-step milestone sequence in this document are proposed post-ratification engineering priorities, not binding operational promises or service-level commitments. Under [02 — Platform and Launch Requirements (§V, §IX)](digital-commonwealth-platform-requirements.md), the founding organization commits only to establishing the charter, cryptographic substrate, reference documentation and validation gates. Permanent community applications, hosting arrangements and governance structures remain subject to separate decisions as autonomous operators and members build the ecosystem.

---

**Ratify the foundation once; keep the charter portable and let the community build the ecosystem.**
