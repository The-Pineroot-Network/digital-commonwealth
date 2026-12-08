# Digital Commonwealth

## Abstract (TL;DR)

- **What this is:** The Digital Commonwealth is an invitation-only, noncommercial, nonpartisan community and indie builder network grounded in classical liberal principles ([Charter and Principles](docs/foundation.md)). No single country, government, corporation, cloud host, domain registry, administrator or founder can trap its members or shut it down ([Security and Drills](docs/security-and-drills.md)).
- **How it runs ([Architecture](docs/architecture.md), [Specifications](docs/specifications.md) and [Why We Picked This Stack](https://gist.github.com/a-schaefers/bec5ba1ca584ac6e1d40f73421bf6a88)):** Members connect peer-to-peer over Holepunch (`Pear` and `Hypercore`) under `100%` permissive licenses with zero central servers, Docker layers or required domains. Launching takes one `$5` Linux VPS plus a `$0` home Starlink server (`--outbound-only`). Adding a second `$5` VPS in another region brings live failover and faster cross-region peering ([flake.nix](flake.nix) and [deploy/](deploy/README.md)). A `300`-line layer adds light-handed `1-of-1` founder-steward governance (upgradable to `2-of-3` co-stewards) with a 10-minute member right to fork, `2-of-3` friend key recovery, encrypted mail and optional Urbit and Nostr bridges.
- **What works today and what comes next ([commonwealth/](commonwealth/README.md) and [Documentation and Roadmap](docs/README.md)):** Working JavaScript code passes `35/35` multi-node tests across member invites, encrypted chat, private mail, P2P `git bundle` sharing, community forks and survival drills. Next up are (1) a live WAN and Starlink drill ([Issue #1](https://github.com/a-schaefers/digital-commonwealth/issues/1)), (2) a daily-driver member app and (3) a 3-person usability check ([Issue #2](https://github.com/a-schaefers/digital-commonwealth/issues/2)). Optional web signposts and external email gateways stay deferred ([Clearnet Signpost Policy](docs/future-legacy-services.md)), while long-term hosting diversity, legal structure and permanent member applications remain open.

## Founding doctrine and project brief

The Commonwealth separates its founding charter ([docs/foundation.md](docs/foundation.md)) from its software architecture ([docs/architecture.md](docs/architecture.md)) and security boundaries ([docs/security-and-drills.md](docs/security-and-drills.md)). Protocol details, operator guides and the active roadmap live in [docs/README.md](docs/README.md). Every part of the software enforces one of five plain rules:

| Sovereignty pillar | How the software enforces it |
|---|---|
| `1. Civic and philosophical charter` | Members join through single-use invite codes with zero personal data collected, transparent founder-steward governance (upgradable to `2-of-3` co-stewards) and due-process rules that ban political kickouts |
| `2. Cryptographic sovereignty` | Members hold their own keys on their own devices, split backup recovery shares across 2-of-3 trusted friends and store only unreadable encrypted envelopes on relay nodes |
| `3. Infrastructure and data sovereignty` | Runs day one on one `$5` VPS plus a `$0` home Starlink server (scaling to US and European VPS failover), storing data in open `Hypercore` logs, `git bundle` files and encrypted backups |
| `4. Institutional founder-independence` | Members keep their own keys, local message logs and open code so they can fork the community onto any `$5` VPS in 10 minutes (`cw init-stewards --fork-from`) if a founder ever turns corrupt or vanishes |
| `5. Network sovereignty and privacy` | Nodes punch encrypted UDP tunnels across home routers and Starlink CGNAT by numeric public key without port forwarding, with optional Tor, I2P or Veilid privacy routing later |

Three practical rules from [docs/foundation.md](docs/foundation.md) keep the network approachable for regular members and open to indie builders:

- **One network, two experiences:** Regular members join with a single invite code and never touch server setup, legal names or phone numbers. Indie builders can write apps in any language (JavaScript, Rust, C, Go, Zig, Python or Hoon) against eight plain JSON capability contracts ([capabilities-v0.json](specs/capabilities-v0.json)).
- **Identity separated from membership:** Your personal cryptographic key, your community membership, your per-app permissions and server operator rights are four separate things. Leaving, forking the network or revoking an app never erases your identity or breaks your past signatures.
- **Small foundation, community ecosystem:** *"Adopt first, compose where necessary, build only where justified."* The core repo maintains only invites, key recovery, encrypted transport and the 8-part app SDK. Community builders publish their own apps over peer-to-peer `pear://` links without an app-store gatekeeper.

## Architecture and active software stack

```mermaid
flowchart TD
    M["Members and Indie Builders"] --> T1["Community Apps (Encrypted Rooms, Private Mail, P2P Git and pear:// Sharing)"]
    A["Allied Communities (Urbit Ships and Nostr Readers)"] --> T2["Optional Bridges (Urbit %commonwealth Desk and Nostr Public Feed)"]
    T1 --> SDK["@commonwealth/sdk (8 App Capabilities in Plain JSON)"]
    T2 --> SDK
    SDK --> CH["@commonwealth/charter (Invites, Founder or Co-Steward Ledger, Friend Recovery, 10-Min Fork)"]
    SDK --> MS["@commonwealth/mesh (Direct Encrypted P2P Sync and Blind Offline Mailboxes)"]
    CH --> OP["Operator Nodes (1 $5 Public VPS + $0 Home Starlink Server, Scaling to Multi-Region VPS)"]
    MS --> OP
```

| Workspace module | Role | What it does in plain English |
|---|---|---|
| [commonwealth/packages/charter/](commonwealth/packages/charter/index.js) | `@commonwealth/charter` | Member keys, device subkeys, `2-of-3` friend key recovery, single-use invites, `1-of-1` to `2-of-3` steward ledger and community fork support |
| [commonwealth/packages/mesh/](commonwealth/packages/mesh/index.js) | `@commonwealth/mesh` | Direct peer-to-peer sync without DNS, zero-knowledge offline message relays, encrypted backups and survival drills |
| [commonwealth/packages/sdk/](commonwealth/packages/sdk/index.js) | `@commonwealth/sdk` | Eight-part sandboxed app toolkit (`identity`, `authorization`, `storage`, `communications`, `publishing`, `federation`, `event` and `applicationDiscovery`) |
| [commonwealth/cli/](commonwealth/cli/cw.js) | `cw` CLI and daemon | Command-line tool for invites, onboarding, community forks (`--fork-from`), key recovery, backups, drills and the operator daemon |
| [commonwealth/services/](commonwealth/services/index.js) | Tier 1 member services | End-to-end encrypted chat channels, opt-in public archives, private member mail and peer-to-peer `git bundle` code sharing |
| [commonwealth/bridges/](commonwealth/bridges/index.js) | Tier 2 optional bridges | Optional two-way identity link for Urbit ships (`%commonwealth`) and optional public announcer for Nostr readers |
| [flake.nix](flake.nix) · [nix/](nix/module.nix) | NixOS server packaging | One-command reproducible Linux server image, firewall rules, automated off-site SSH backup timer and Starlink outbound mode |
| [deploy/](deploy/README.md) | Standard Linux fallback | Plain `systemd` setup script (`scripts/bootstrap-operator.sh`) for running an operator node on Ubuntu or Debian without NixOS or Docker |
| [terraform/](terraform/README.md) | GitHub safety rules | Protects the `main` branch on the public GitHub mirror with required tests and secret-leak blocking |
| [scripts/run-shard.sh](scripts/run-shard.sh) | Portable test runner | Runs all six parallel test suites locally, on GitHub Actions or on any future self-hosted Git runner |

### Quickstart

```bash
cd commonwealth
npm test
npm run drills
node cli/cw.js --help
```

**Trust the mathematics. Verify the software. Make the infrastructure disposable.**
