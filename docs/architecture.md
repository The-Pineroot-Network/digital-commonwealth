# System architecture

The Digital Commonwealth runs as a peer-to-peer network on standard Linux hosts and member devices.
Members talk, share private mail and exchange Git repositories directly without central databases, Docker containers or required DNS names.

```mermaid
flowchart TD
    M["Members and Indie Builders"] --> T1["Member Services (Encrypted Channels, Private Mail, P2P Git and pear://)"]
    A["Allied Communities (Urbit Ships and Nostr Readers)"] --> T2["Optional Bridges (Urbit %commonwealth and Nostr Public Feed)"]
    T1 --> SDK["@commonwealth/sdk (8 Plain JSON App Capabilities)"]
    T2 --> SDK
    SDK --> CH["@commonwealth/charter (Ed25519 Keys, 2-of-3 Stewards, Friend Recovery)"]
    SDK --> MS["@commonwealth/mesh (Hyperswarm Noise Mesh and BlindMirrorStore Relays)"]
    CH --> OP["Operator Nodes ($0 Home Hardware behind Starlink or $5 Linux VPS)"]
    MS --> OP
```

## Core monorepo and Holepunch P2P runtime

Everything needed to recover the community from bare metal sits in one Git repository and one `git bundle`.
No external cloud database, proprietary SaaS account or container registry holds community state.

The peer runtime builds on Holepunch (`Pear 3.8.0`, `Hypercore 11.41.2`, `HyperDHT 6.37.0`, `Hyperswarm 4.17.2` and `Bare 1.40.0`).
All `81` locked npm packages carry `100%` permissive licenses (`Apache-2.0`, `MIT` and `ISC`).
A `300`-line portable layer adds co-steward voting, friend key recovery and encrypted mail above Holepunch.

## Four software layers

### 1. Charter and identity (`@commonwealth/charter`)

Members generate Ed25519 signing keys, X25519 encryption keys and per-device subkeys locally.
Three trusted friends can hold 2-of-3 recovery shares so a lost laptop never locks a member out permanently.
Newcomers join through single-use `cw-invite:v0:` invite codes that require zero legal names, email addresses or phone numbers.
Governance runs through a 2-of-3 co-steward `CharterLedger` paired with a dissent-protected `DueProcessLedger`.

### 2. Peer mesh and offline delivery (`@commonwealth/mesh`)

Peers discover and verify each other using signed numeric `contact-bundle.json` files over `49737/udp` without DNS.
`Hyperswarm` establishes Noise-authenticated direct streams between online devices and operator nodes.
When a laptop or phone is offline or behind strict NAT, `BlindMirrorStore` relays store encrypted envelopes they cannot read.
Operators and members export cold `.cwbackup` snapshots.
Home servers behind Starlink CGNAT connect using `--outbound-only` mode without opening inbound firewall ports.

### 3. Eight-part app SDK (`@commonwealth/sdk`)

Community builders write applications against `@commonwealth/sdk` and the language-agnostic contract in [capabilities-v0.json](../specs/capabilities-v0.json).
The runtime exposes eight sandboxed JSON capabilities:

- `identity` and `authorization` for key proofs and scoped grants.
- `storage` and `communications` for encrypted logs and peer messaging.
- `publishing` and `federation` for signed feeds and cross-network links.
- `event` and `applicationDiscovery` for local notifications and peer app catalogs.

Any language that reads and writes JSON (`JavaScript`, `Rust`, `C`, `Go`, `Zig`, `Python` or `Hoon`) can build apps.
Builders distribute apps directly over `pear://` links without an app-store gatekeeper.

### 4. Member services and optional bridges (`commonwealth/services/` and `commonwealth/bridges/`)

Tier 1 services provide the daily tools members need:

- `ChannelsService` for private encrypted rooms and explicit opt-in public archives.
- `MailService` for `[INTERNAL-E2EE]` private member mail with anti-downgrade checks.
- `GitExchangeService` for peer-to-peer `git bundle` and `pear://` code replication.

Tier 2 bridges connect outward optionally without exposing private member data.
Urbit users link `%commonwealth` ships with two-way Ed25519 proofs.
Nostr bridges export public announcements only and never forward private messages.

## Physical deployment topology

Operator nodes are interchangeable Linux hosts running on public VPS providers or home hardware:

| Operator role | Network path | Software profile |
|---|---|---|
| Public bootstrap VPS (`OVHcloud US`, `Hetzner Europe`) | Direct inbound and outbound `49737/udp` | `services.commonwealth-operator` or plain `systemd` |
| Home dedicated NixOS server behind Starlink CGNAT | Outbound-only `49737/udp` (`--outbound-only`) | `commonwealth-operator-starlink` with encrypted backups |
| Member desktop or laptop | Direct peer-to-peer or `BlindMirrorStore` relay | `cw` CLI and `@commonwealth/sdk` local runtime |

## Operator packaging and six-shard CI

Operators run `commonwealth/cli/operator_daemon.js` directly on host Linux UDP sockets with zero Docker layers.
Declarative NixOS configurations in [flake.nix](../flake.nix) and [nix/module.nix](../nix/module.nix) build reproducible VPS hosts, custom ISO installers and outbound-only Starlink nodes.
Operators on standard Ubuntu or Debian hosts use the plain `systemd` installer documented in [deploy/README.md](../deploy/README.md) and [scripts/bootstrap-operator.sh](../scripts/bootstrap-operator.sh).

Portable continuous integration runs across six parallel shards via [scripts/run-shard.sh](../scripts/run-shard.sh):
`repo-integrity`, `infra-and-operator`, `charter-and-cli`, `mesh-and-drills`, `sdk` and `services-and-bridges`.
That script works identically locally, on GitHub Actions or on any self-hosted Forgejo runner.

**Trust the mathematics. Verify the software. Make the infrastructure disposable.**
