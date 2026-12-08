# Digital Commonwealth

## Abstract (TL;DR)

- **What this is:** The Digital Commonwealth is an invitation-only, noncommercial, nonpartisan community and indie builder network grounded in classical liberal principles ([01 — Foundation](docs/digital-commonwealth-foundation.md)). No single country, government, corporation, cloud host, domain registry, administrator or founder can capture it or shut it down ([04 — Threat Model](docs/digital-commonwealth-threat-model.md)).
- **How it runs ([ADR 0001](adr/0001-foundational-architecture-decision.md), [ADR 0002](adr/0002-monorepo-portable-ci-and-bootstrap-infrastructure.md) and [ADR 0003](adr/0003-host-network-linux-operators-and-serverless-removal.md)):** Members connect peer-to-peer over Holepunch (`Pear` and `Hypercore`) under `100%` permissive licenses with zero central servers, Docker layers or required domains. Anyone can run an operator node on a `$0` home machine (even behind Starlink CGNAT) or a `$5` Linux VPS using NixOS ([flake.nix](flake.nix)) or plain `systemd` ([deploy/](deploy/README.md)). A small `300`-line layer adds 2-of-3 co-steward voting, 2-of-3 friend key recovery and end-to-end encrypted mail, plus optional Urbit and Nostr bridges.
- **What works today and what comes next ([commonwealth/](commonwealth/README.md) and [Technical Documentation Index](docs/README.md)):** Working JavaScript code passes `34/34` multi-node tests across member invites, encrypted chat, private mail, P2P `git bundle` sharing and founder-loss drills. Next up are (1) a live 3-operator WAN and Starlink drill ([Issue #1](https://github.com/a-schaefers/digital-commonwealth/issues/1)), (2) a daily-driver member app and (3) a 3-person usability check ([Issue #2](https://github.com/a-schaefers/digital-commonwealth/issues/2)). Optional web signposts and external email gateways stay deferred ([Clearnet Gateway Policy](docs/future-legacy-services.md)), while long-term hosting diversity, legal structure and permanent member applications remain open.

## Founding doctrine and project brief

The Commonwealth separates its core principles ([01](docs/digital-commonwealth-foundation.md)) from software requirements ([02](docs/digital-commonwealth-platform-requirements.md)) and security rules ([04](docs/digital-commonwealth-threat-model.md)). Deep technical specs, architecture decisions and the full document map live in [docs/README.md](docs/README.md). Every part of the software enforces one of five plain rules:

| Sovereignty pillar (`01`) | How the software enforces it |
|---|---|
| `1. Civic and philosophical charter` | Members join through single-use invite codes with zero personal data collected, 2-of-3 co-steward voting and written due-process rules that ban political purge kickouts |
| `2. Cryptographic sovereignty` | Members hold their own keys on their own devices, split backup recovery shares across 2-of-3 trusted friends and store only unreadable encrypted envelopes on relay nodes |
| `3. Infrastructure and data sovereignty` | Independent volunteers run interchangeable `$0` to `$6` Linux boxes, store data in open `Hypercore` logs and `git bundle` files and pull encrypted off-site backups |
| `4. Institutional founder-independence` | Automated drills wipe the original founder's keys, disk and domain name, then verify that remaining members keep chatting, shipping code and inviting newcomers |
| `5. Network sovereignty and privacy` | Nodes punch direct encrypted UDP tunnels across home routers and Starlink CGNAT by numeric public key, with optional Tor, I2P or Veilid privacy routing later |

Three practical rules from [02 — Platform and Launch Requirements](docs/digital-commonwealth-platform-requirements.md) keep the network approachable for regular members and open to indie builders:

- **One network, two experiences:** Regular members join with a single invite code and never touch server setup, legal names or phone numbers. Indie builders can write apps in any language (JavaScript, Rust, C, Go, Zig, Python or Hoon) against eight plain JSON capability contracts ([capabilities-v0.json](phases/phase3-public-launch/specs/capabilities-v0.json)).
- **Identity separated from membership:** Your personal cryptographic key, your community membership, your per-app permissions and server operator rights are four separate things. Leaving the community or revoking an app never erases your identity or breaks your past signatures.
- **Small foundation, community ecosystem:** *"Adopt first, compose where necessary, build only where justified."* The core repo maintains only invites, key recovery, encrypted transport and the 8-part app SDK. Community builders publish their own apps over peer-to-peer `pear://` links without an app-store gatekeeper.

## Architecture and active software stack

```mermaid
flowchart TD
    M["Members and Indie Builders"] --> T1["Community Apps (Encrypted Rooms, Private Mail, P2P Git and pear:// Sharing)"]
    A["Allied Communities (Urbit Ships and Nostr Readers)"] --> T2["Optional Bridges (Urbit %commonwealth Desk and Nostr Public Feed)"]
    T1 --> SDK["@commonwealth/sdk (8 App Capabilities in Plain JSON)"]
    T2 --> SDK
    SDK --> CH["@commonwealth/charter (Invites, 2-of-3 Stewards, Friend Key Recovery)"]
    SDK --> MS["@commonwealth/mesh (Direct Encrypted P2P Sync and Blind Offline Mailboxes)"]
    CH --> OP["Independent Operator Nodes ($0 Home Hardware or $5 Linux VPS, No DNS Required)"]
    MS --> OP
```

| Workspace module | Role | What it does in plain English |
|---|---|---|
| [commonwealth/packages/charter/](commonwealth/packages/charter/index.js) | `@commonwealth/charter` | Member keys, device subkeys, 2-of-3 friend key recovery, single-use invite codes and 2-of-3 steward voting |
| [commonwealth/packages/mesh/](commonwealth/packages/mesh/index.js) | `@commonwealth/mesh` | Direct peer-to-peer sync without DNS, zero-knowledge offline message relays, encrypted backups and survival drills |
| [commonwealth/packages/sdk/](commonwealth/packages/sdk/index.js) | `@commonwealth/sdk` | Eight-part sandboxed app toolkit (`identity`, `authorization`, `storage`, `communications`, `publishing`, `federation`, `event` and `applicationDiscovery`) |
| [commonwealth/cli/](commonwealth/cli/cw.js) | `cw` CLI and daemon | Command-line tool for invites, onboarding, key recovery, backups, survival drills and the always-on operator daemon |
| [commonwealth/services/](commonwealth/services/index.js) | Tier 1 member services | End-to-end encrypted chat channels, opt-in public archives, private member mail and peer-to-peer `git bundle` code sharing |
| [commonwealth/bridges/](commonwealth/bridges/index.js) | Tier 2 optional bridges | Optional two-way identity link for Urbit ships (`%commonwealth`) and optional public announcer for Nostr readers |
| [flake.nix](flake.nix) · [nix/](nix/module.nix) | NixOS server packaging | One-command reproducible Linux server image, firewall rules, automated off-site SSH backup timer and Starlink outbound mode |
| [deploy/](deploy/README.md) | Standard Linux fallback | Plain `systemd` setup script (`scripts/bootstrap-operator.sh`) for running an operator node on Ubuntu or Debian without NixOS or Docker |
| [terraform/](terraform/README.md) | GitHub safety rules | Protects the `main` branch on the public GitHub mirror with required tests and secret-leak blocking |
| [scripts/run-shard.sh](scripts/run-shard.sh) | Portable test runner | Runs all seven parallel test suites locally, on GitHub Actions or on any future self-hosted Git runner |

### Quickstart

```bash
cd commonwealth
npm test
npm run drills
node cli/cw.js --help
```

**Trust the mathematics. Verify the software. Make the infrastructure disposable.**
