# <picture><source media="(prefers-color-scheme: dark)" srcset="images/brand/wordmark-dark.webp"><img src="images/brand/wordmark.webp" alt="The Pineroot Network" width="420"></picture>

<!-- readme-only -->
<picture><source media="(prefers-color-scheme: dark)" srcset="images/heroes/dark/home-planted-2026-wide.webp"><img src="images/heroes/home-planted-2026-wide.webp" alt="A white pine on a grassy rise with its roots spread through the soil below, a white pine-tree flag beside it and an amber star in a sage sky." width="100%"></picture>
<!-- /readme-only -->

**Libertas · Communitas · Scientia** · *Planted 2026 · A digital commonwealth*

**Root access to your own identity.** A free network for free people.

<!-- BEGIN: SIMPLE

## A network that runs on members' computers

Most online groups rent space inside advertising platforms. One policy shift, sudden account lock or corporate buyout can erase years of shared conversations overnight. Pineroot connects members directly to one another on their own computers.

## What you can do in Pineroot

Pineroot starts with everyday essentials and grows as members build and share new services:

- **Talk in private rooms:** Hold group discussions and keep shared reading archives off search engines and AI scrapers by default.
- **Send private mail and regular email:** Exchange private letters directly with other members and use a `you@pineroot.net` address to reach anyone outside the network.
- **Share projects and member-built tools:** Publish code repositories and install community apps straight from other members.
- **Recover a lost computer through friends:** Give recovery pieces to three trusted friends so any two of them can restore your account if a laptop breaks or disappears.

## Why nobody can trap you

Newcomers join with a single invite code and never hand over a legal name, phone number or corporate login. Your identity lives on your own hardware, so no single company, server host or administrator can lock you out of your own name.

If the founders or server operators ever lose the network's trust or vanish, members can [fork the network](docs/foundation.md) in ten minutes. Every member keeps their identity, friend list and past conversations.

END: SIMPLE -->

## What Pineroot is

The Pineroot Network is an invitation-only, noncommercial and nonpartisan network grounded in classical liberal [principles](docs/foundation.md).
Pineroot can run without any single country, government, corporation, cloud host, domain registry, administrator or founder.
Members connect peer-to-peer over Holepunch (Pear and Hypercore), and all 81 locked npm packages carry permissive free software licenses.
Public Linux bootstrap hosts handle encrypted UDP rendezvous, and outbound-only private mirrors (`--outbound-only`) replicate state from behind NAT.
Long-term hosting diversity, legal structure and permanent member applications remain open ([roadmap](docs/README.md)).

## Five pillars and three operating rules

| Pillar | How Pineroot enforces it |
|---|---|
| 1. Membership and stewards | Members join by personal invitation under founder-steward governance (upgradable to 2-of-3 co-stewards) and due-process rules that ban political kickouts |
| 2. Member keys and recovery | Members hold their own keys on their own hardware and split recovery shares across 2-of-3 trusted friends. Relay nodes store only ciphertext |
| 3. Hosts and data | Public Linux bootstrap hosts and outbound-only private mirrors carry the mesh. State lives in open Hypercore logs, `git bundle` files and encrypted backups |
| 4. Founder independence | Members keep their own keys, local message logs and free software, so they can fork the network in 10 minutes with `cw init-stewards --fork-from` if a founder turns corrupt or vanishes |
| 5. Network transport and optional anonymity | Nodes punch encrypted UDP tunnels across NAT, CGNAT and stateful firewalls by numeric public key without port forwarding. Tor, I2P and Veilid adapters are not added yet |

Pineroot follows three operating rules:

- **One network, two experiences:** Regular members join with a single invite code and never touch server setup, legal names or phone verification. Independent builders can extend Pineroot in any language that reads and writes JSON, against eight JSON contracts in [capabilities-v0.json](specs/capabilities-v0.json).
- **Identity separated from membership:** Your personal cryptographic key, your Pineroot membership, your per-app permissions and server operator rights are four separate things.
- **Small foundation, member-built world:** *"Adopt first, compose where necessary, build only where justified."* Core `@commonwealth/*` packages cover invites, key recovery, encrypted transport and the 8-part app SDK. Members build and share their own tools over peer-to-peer `pear://` and `git bundle` feeds.

## Architecture and workspace modules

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
| [commonwealth/packages/charter/](commonwealth/packages/charter/index.js) | `@commonwealth/charter` | Member keys, device subkeys, 2-of-3 friend key recovery, single-use invites, 1-of-1 to 2-of-3 steward ledger and 10-minute fork support |
| [commonwealth/packages/mesh/](commonwealth/packages/mesh/index.js) | `@commonwealth/mesh` | Direct peer-to-peer sync without DNS, zero-knowledge offline message relays, encrypted backups and survival drills |
| [commonwealth/packages/sdk/](commonwealth/packages/sdk/index.js) | `@commonwealth/sdk` | Eight-part sandboxed app toolkit (`identity`, `authorization`, `storage`, `communications`, `publishing`, `federation`, `event` and `applicationDiscovery`) |
| [commonwealth/cli/](commonwealth/cli/cw.js) | `cw` CLI and daemons | Command-line tool for invites, onboarding, rooms, mail, Git bundles, community forks (`--fork-from`), key recovery, backups, drills, the operator daemon and the inbound mail-bridge daemon |
| [commonwealth/client/](commonwealth/client/index.js) | Member client | Loopback `127.0.0.1` browser app (`cw app`) plus persistent member session state over `@commonwealth/sdk` |
| [commonwealth/services/](commonwealth/services/index.js) | Member services | End-to-end encrypted rooms, opt-in knowledge archives, private member mail and peer-to-peer `git bundle` code hosting |
| [commonwealth/bridges/](commonwealth/bridges/index.js) | Optional bridges | Optional two-way identity link for Urbit ships (`%commonwealth`), public announcer for Nostr readers and the zero-plaintext `pineroot.net` mail bridge |
| [flake.nix](flake.nix) · [nix/](nix/module.nix) | NixOS server packaging | Reproducible Linux operator and mail-bridge modules, firewall rules, automated off-site SSH backup timer and outbound-only mirror mode |
| [deploy/](deploy/README.md) | Standard Linux fallback | Plain `systemd` setup script (`scripts/bootstrap-operator.sh`) for running an operator node on Ubuntu or Debian |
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
