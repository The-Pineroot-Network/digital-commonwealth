# <picture><source media="(prefers-color-scheme: dark)" srcset="images/brand/wordmark-dark.webp"><img src="images/brand/wordmark.webp" alt="The Pineroot Network" width="420"></picture>

<!-- readme-only -->
<picture><source media="(prefers-color-scheme: dark)" srcset="images/heroes/dark/home-planted-2026-wide.webp"><img src="images/heroes/home-planted-2026-wide.webp" alt="A white pine on a grassy rise with its roots spread through the soil below, a white pine-tree flag beside it and an amber star in a sage sky." width="100%"></picture>
<!-- /readme-only -->

**`LIBERTAS · COMMUNITAS · SCIENTIA`** · *Planted 2026 · A Digital Commonwealth*

**Root access to your own identity.** A free network for free people.

<!-- BEGIN: SIMPLE

## Your own corner of the internet

Most online groups rent space inside advertising platforms. One policy shift, sudden account lock or corporate buyout can erase years of shared conversations overnight. Pineroot connects members directly to one another on their own computers, so the community belongs to the people in it.

## What you can do in Pineroot

Pineroot starts with everyday essentials and grows as members build and share new services:

- **Talk in private rooms:** Hold group discussions and keep shared reading archives off search engines and AI scrapers by default.
- **Send private mail and regular email:** Exchange private letters directly with other members and use a `you@pineroot.net` address to reach anyone outside the network.
- **Share projects and member-built tools:** Publish code repositories and install community apps straight from other members without an app store gatekeeper.
- **Recover a lost computer through friends:** Give recovery pieces to three trusted friends so any two of them can restore your account if a laptop breaks or disappears.

## Why nobody can trap you

Newcomers join with a single invite code and never hand over a legal name, phone number or corporate login. Your identity lives on your own hardware, so no single company, server host or administrator can lock you out of your own name.

If the founders or server operators ever lose the network's trust or vanish, members can branch off and plant a new network in ten minutes. Every member keeps their identity, friend list and past conversations intact. Read our [Principles](docs/foundation.md) or check the [Roadmap](docs/README.md) to explore further.

END: SIMPLE -->

## Abstract (TL;DR)

- **What this is ([Principles and Governance](docs/foundation.md)):** The Pineroot Network is an invitation-only, noncommercial, nonpartisan digital commonwealth and independent builder network grounded in classical liberal principles. No single country, government, corporation, cloud host, domain registry, administrator or founder can trap its members or shut it down ([Security and Drills](docs/security-and-drills.md)).
- **How it runs ([Architecture](docs/architecture.md) and [Specifications](docs/specifications.md)):** Members connect peer-to-peer over Holepunch (`Pear` and `Hypercore`) under `100%` permissive free software licenses with zero central servers, Docker layers or required DNS domains. Distributed public Linux bootstrap hosts handle encrypted UDP rendezvous alongside outbound-only private mirrors (`--outbound-only`) across independent networks and jurisdictions for live failover ([flake.nix](flake.nix) and [deploy/](deploy/README.md)). A `300`-line layer adds `1-of-1` founder-steward governance (upgradable to `2-of-3` co-stewards) with a 10-minute member right to fork, `2-of-3` friend key recovery, encrypted mail and optional Urbit and Nostr bridges.
- **What works today and what comes next ([commonwealth/](commonwealth/README.md) and [Documentation and Roadmap](docs/README.md)):** Cross-region WAN peering, the loopback `127.0.0.1` member client (`cw app`), P2P `git bundle` replication and the zero-plaintext `you@pineroot.net` mail bridge ([Gatehouse and Mail](docs/future-legacy-services.md)) are live and verified. Passing multi-node tests cover invites, encrypted rooms, community forks (`cw init-stewards --fork-from`) and survival drills. Next up are the newcomer onboarding usability check and `2-of-3` co-steward progression. Long-term hosting diversity, legal structure and permanent member applications remain open.

## Founding doctrine and project brief

Pineroot is a digital commonwealth rooted in three commitments: **Sovereignty, Community and Free Software** ([docs/foundation.md](docs/foundation.md)). Protocol details, operator guides and our full roadmap live in [docs/README.md](docs/README.md). Every piece of our infrastructure enforces one of five plain rules:

| Sovereignty pillar | How Pineroot enforces it |
|---|---|
| `1. Principles and membership` | Members join by personal invitation with zero personal data harvested, transparent founder-steward governance (upgradable to `2-of-3` co-stewards) and due-process rules banning political kickouts |
| `2. Cryptographic sovereignty` | Members hold root access to their own keys on their own hardware, split backup recovery shares across `2-of-3` trusted members and store only unreadable ciphertext on relay nodes |
| `3. Infrastructure and data sovereignty` | Runs across distributed public Linux bootstrap hosts and outbound-only private mirrors, storing everything in open `Hypercore` logs, `git bundle` files and encrypted backups |
| `4. Institutional founder-independence` | Members keep their own keys, local message logs and free software so they can fork and plant a new digital commonwealth on any commodity Linux host in 10 minutes (`cw init-stewards --fork-from`) if a founder turns corrupt or vanishes |
| `5. Network sovereignty and privacy` | Nodes punch encrypted UDP tunnels across NAT, CGNAT and stateful firewalls by numeric public key without port forwarding, with optional Tor, I2P or Veilid privacy routing later |

Three practical rules from [docs/foundation.md](docs/foundation.md) keep Pineroot approachable for members and open to independent builders:

- **One network, two experiences:** Regular members join with a single invite code and never touch server setup, legal names or phone verification. Independent builders can extend Pineroot in any language (JavaScript, Rust, C, Go, Zig, Python or Hoon) against eight plain JSON contracts ([capabilities-v0.json](specs/capabilities-v0.json)).
- **Identity separated from membership:** Your personal cryptographic key, your Pineroot membership, your per-app permissions and server operator rights are four separate things. Leaving, forking the network or revoking an app never erases your identity or breaks your past signatures.
- **Small foundation, member-built world:** *"Adopt first, compose where necessary, build only where justified."* Core `@commonwealth/*` packages cover invites, key recovery, encrypted transport and the 8-part app SDK. Members build and share their own tools over peer-to-peer `pear://` and `git bundle` feeds without a corporate gatekeeper.

## Architecture and active software stack

```mermaid
flowchart TD
    M["Pineroot Members and Independent Builders"] --> T1["Member Services (Encrypted Rooms, Private Mail, P2P Git and pear://)"]
    A["Allied Communities (Urbit Ships and Nostr Readers)"] --> T2["Optional Bridges (Urbit %commonwealth Desk and Nostr Public Feed)"]
    T1 --> SDK["@commonwealth/sdk (8 App Capabilities in Plain JSON)"]
    T2 --> SDK
    SDK --> CH["@commonwealth/charter (Invites, Steward Ledger, Friend Recovery, 10-Min Fork)"]
    SDK --> MS["@commonwealth/mesh (Direct Encrypted P2P Sync and Blind Offline Mailboxes)"]
    CH --> OP["Independent Operator Nodes (Distributed Public Bootstrap Hosts + Outbound-Only Mirrors)"]
    MS --> OP
```

| Workspace module | Role | What it does in plain English |
|---|---|---|
| [commonwealth/packages/charter/](commonwealth/packages/charter/index.js) | `@commonwealth/charter` | Member keys, device subkeys, `2-of-3` friend key recovery, single-use invites, `1-of-1` to `2-of-3` steward ledger and 10-minute fork support |
| [commonwealth/packages/mesh/](commonwealth/packages/mesh/index.js) | `@commonwealth/mesh` | Direct peer-to-peer sync without DNS, zero-knowledge offline message relays, encrypted backups and survival drills |
| [commonwealth/packages/sdk/](commonwealth/packages/sdk/index.js) | `@commonwealth/sdk` | Eight-part sandboxed app toolkit (`identity`, `authorization`, `storage`, `communications`, `publishing`, `federation`, `event` and `applicationDiscovery`) |
| [commonwealth/cli/](commonwealth/cli/cw.js) | `cw` CLI and daemons | Command-line tool for invites, onboarding, rooms, mail, Git bundles, community forks (`--fork-from`), key recovery, backups, drills, the operator daemon and the inbound mail-bridge daemon |
| [commonwealth/client/](commonwealth/client/index.js) | Member client | Loopback `127.0.0.1` browser app (`cw app`) in our paper-and-pine theme plus persistent member session state over `@commonwealth/sdk` |
| [commonwealth/services/](commonwealth/services/index.js) | Member services | End-to-end encrypted rooms, opt-in knowledge archives, private member mail and peer-to-peer `git bundle` code hosting |
| [commonwealth/bridges/](commonwealth/bridges/index.js) | Optional bridges | Optional two-way identity link for Urbit ships (`%commonwealth`), public announcer for Nostr readers and the zero-plaintext `pineroot.net` mail bridge |
| [flake.nix](flake.nix) · [nix/](nix/module.nix) | NixOS server packaging | Reproducible Linux operator and mail-bridge modules, firewall rules, automated off-site SSH backup timer and outbound-only mirror mode |
| [deploy/](deploy/README.md) | Standard Linux fallback | Plain `systemd` setup script (`scripts/bootstrap-operator.sh`) for running an operator node on Ubuntu or Debian without NixOS or Docker |
| [terraform/](terraform/README.md) | GitHub and Cloudflare edge | Protects `main` on GitHub and manages `pineroot.net` Cloudflare DNSSEC, TLS and Resend mail records |
| [scripts/run-shard.sh](scripts/run-shard.sh) | Portable test runner | Runs all six parallel test suites locally, on GitHub Actions or on any future self-hosted Git runner |

### Quickstart

```bash
cd commonwealth
npm test
npm run drills
node cli/cw.js --help
```

<!-- readme-only -->
<img src="images/decor/footer-forest.webp" alt="Rolling hills of pines in layered teal and pine-green washes with small amber lanterns." width="100%">

<p align="center"><picture><source media="(prefers-color-scheme: dark)" srcset="images/brand/seal-dark.webp"><img src="images/brand/seal.webp" alt="The Pineroot seal: a pine with roots over a crossed key and quill, ringed by THE PINEROOT NETWORK and PLANTED 2026." width="160"></picture></p>
<!-- /readme-only -->

<!-- BEGIN: SHARED -->

**Deep roots. Your keys. Rooted in liberty.**

<!-- END: SHARED -->
