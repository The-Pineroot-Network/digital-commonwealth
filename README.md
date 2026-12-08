# The Digital Commonwealth

**`LIBERTAS · COMMUNITAS · SCIENTIA`** · *Est. 2026 · Independent Digital Society*

**A free network for free people.** Independent by design. United by choice.

## Abstract (TL;DR)

- **A place to belong ([Charter](docs/foundation.md)):** The Commonwealth is an invite-only, noncommercial, nonpartisan digital society for hackers, Linux users, programmers, self-hosters and tinkerers tired of corporate platforms. Members share their own infrastructure, identity, culture and institutions that no government, company, cloud host or founder can trap or shut down ([Security](docs/security-and-drills.md)).
- **Your identity, your address, your community ([Architecture](docs/architecture.md) and [Member Email](docs/future-legacy-services.md)):** Members hold their own keys, fellowship rooms, knowledge archives and P2P `git bundle` repos. Every member also gets a Commonwealth address (`you@example.net`) for `git` commits, websites and business cards. Internal mail runs peer-to-peer with end-to-end encryption, while incoming outside mail encrypts in RAM to your `X25519` key with zero plaintext on disk.
- **How it runs and what comes next ([Specs](docs/specifications.md), [Why This Stack](https://gist.github.com/a-schaefers/bec5ba1ca584ac6e1d40f73421bf6a88) and [Roadmap](docs/README.md)):** The Commonwealth builds on Holepunch (`Pear` and `Hypercore`) under `100%` free software licenses. It launches on one `$5` VPS plus a `$0` home NixOS server (`--outbound-only`) ([flake.nix](flake.nix), [deploy/](deploy/README.md)). Working code passes `35/35` multi-node tests across invites, `1-of-1` to `2-of-3` stewardship, 10-minute member forks (`cw init-stewards --fork-from`) and `2-of-3` friend recovery. Next up are our live WAN drill ([Issue #1](https://github.com/a-schaefers/digital-commonwealth/issues/1)), the daily client plus `you@example.net` mail bridge and our 3-person onboarding check ([Issue #2](https://github.com/a-schaefers/digital-commonwealth/issues/2)). Domain selection, long-term hosting diversity, legal structure and permanent member applications remain open.

## Founding doctrine and project brief

The Commonwealth rests on three commitments: **Sovereignty, Fellowship and Free Software** ([docs/foundation.md](docs/foundation.md)). Protocol details, operator guides and our full roadmap live in [docs/README.md](docs/README.md). Every piece of our infrastructure enforces one of five plain rules:

| Sovereignty pillar | How The Commonwealth enforces it |
|---|---|
| `1. Civic charter and fellowship` | Members join by personal invitation with zero personal data harvested, transparent founder-steward governance (upgradable to `2-of-3` co-stewards) and due-process rules banning political kickouts |
| `2. Cryptographic sovereignty` | Members hold their own keys on their own hardware, split backup recovery shares across `2-of-3` trusted fellows and store only unreadable ciphertext on relay nodes |
| `3. Infrastructure and data sovereignty` | Launches on one `$5` VPS plus a `$0` home NixOS server (scaling to US and European VPS failover), storing everything in open `Hypercore` logs, `git bundle` files and encrypted backups |
| `4. Institutional founder-independence` | Members keep their own keys, local message logs and free software so they can fork The Commonwealth onto any `$5` VPS in 10 minutes (`cw init-stewards --fork-from`) if a founder turns corrupt or vanishes |
| `5. Network sovereignty and privacy` | Nodes punch encrypted UDP tunnels across home routers and CGNAT by numeric public key without port forwarding, with optional Tor, I2P or Veilid privacy routing later |

Three practical rules from [docs/foundation.md](docs/foundation.md) keep The Commonwealth welcoming to everyday members and open to builders:

- **One society, two ways to participate:** Every member joins with a single invite code, claims their identity and address and never touches legal names or phone verification. Builders and tinkerers can extend The Commonwealth in any language (JavaScript, Rust, C, Go, Zig, Python or Hoon) against eight plain JSON contracts ([capabilities-v0.json](specs/capabilities-v0.json)).
- **Identity separated from membership:** Your personal cryptographic key, your Commonwealth membership, your per-app permissions and server operator rights are four separate things. Leaving, forking the network or revoking an app never erases your identity or breaks your past signatures.
- **Small foundation, member-built world:** *"Adopt first, compose where necessary, build only where justified."* Core code covers invites, key recovery, encrypted transport and the 8-part app SDK. Members build and share their own tools over peer-to-peer `pear://` and `git bundle` feeds without a corporate gatekeeper.

## Architecture and active software stack

```mermaid
flowchart TD
    M["Commonwealth Members (Hackers, Builders and Self-Hosters)"] --> T1["Fellowship Services (Encrypted Rooms, you@example.net Mail, P2P Git and pear://)"]
    A["Allied Communities (Urbit Ships and Nostr Readers)"] --> T2["Optional Bridges (Urbit %commonwealth Desk and Nostr Public Feed)"]
    T1 --> SDK["@commonwealth/sdk (8 App Capabilities in Plain JSON)"]
    T2 --> SDK
    SDK --> CH["@commonwealth/charter (Invites, Steward Ledger, Friend Recovery, 10-Min Fork)"]
    SDK --> MS["@commonwealth/mesh (Direct Encrypted P2P Sync and Blind Offline Mailboxes)"]
    CH --> OP["Independent Operator Nodes (1 $5 Public VPS + $0 Home Server, Scaling to US and Europe)"]
    MS --> OP
```

| Workspace module | Role | What it does in plain English |
|---|---|---|
| [commonwealth/packages/charter/](commonwealth/packages/charter/index.js) | `@commonwealth/charter` | Member keys, device subkeys, `2-of-3` friend key recovery, single-use invites, `1-of-1` to `2-of-3` steward ledger and 10-minute fork support |
| [commonwealth/packages/mesh/](commonwealth/packages/mesh/index.js) | `@commonwealth/mesh` | Direct peer-to-peer sync without DNS, zero-knowledge offline message relays, encrypted backups and survival drills |
| [commonwealth/packages/sdk/](commonwealth/packages/sdk/index.js) | `@commonwealth/sdk` | Eight-part sandboxed app toolkit (`identity`, `authorization`, `storage`, `communications`, `publishing`, `federation`, `event` and `applicationDiscovery`) |
| [commonwealth/cli/](commonwealth/cli/cw.js) | `cw` CLI and daemon | Command-line tool for invites, onboarding, community forks (`--fork-from`), key recovery, backups, drills and the operator daemon |
| [commonwealth/services/](commonwealth/services/index.js) | Fellowship services | End-to-end encrypted rooms, opt-in knowledge archives, private member mail and peer-to-peer `git bundle` code hosting |
| [commonwealth/bridges/](commonwealth/bridges/index.js) | Optional bridges | Optional two-way identity link for Urbit ships (`%commonwealth`) and optional public announcer for Nostr readers |
| [flake.nix](flake.nix) · [nix/](nix/module.nix) | NixOS server packaging | One-command reproducible Linux server image, firewall rules, automated off-site SSH backup timer and outbound home-ISP mode |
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

**Own your identity. Own your data. Build your world.**
