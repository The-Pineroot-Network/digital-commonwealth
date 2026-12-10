# System architecture

**The Pineroot Network** (**Pineroot**, `pineroot.net`, `Planted 2026`) is an independent peer-to-peer digital commonwealth (`Libertas · Communitas · Scientia`) running directly on Linux hosts and member hardware.
Members connect, communicate and run shared services directly with one another without central databases, Docker containers or required DNS names.

<!-- BEGIN: SIMPLE

Pineroot connects member computers directly to one another without a central company database. Your conversations and shared work live with the people taking part in them, backed by blind volunteer mailboxes whenever a friend is offline.

## How Pineroot runs without a central server

Traditional apps route every message through a company database. When that server goes down or changes its rules, everyone inside loses access at once.

Pineroot connects member computers directly over encrypted peer-to-peer links. Conversations and shared projects live on the machines of the people taking part in them, so no central warehouse holds the community's records.

## What happens when a friend is offline

Pure peer-to-peer tools often stall when someone closes their laptop. A message cannot arrive if both devices have to sit awake at the same moment.

Pineroot uses blind community mailboxes run by independent volunteer operators. Those relay nodes hold locked envelopes until your friend returns online and never hold the keys to open or read what is inside.

## Small core, member-built tools

The built-in app covers everyday essentials: identity, invites, private rooms, mail and code sharing. Keeping the foundation compact makes the software easier to inspect and verify.

Builders on the network can create new tools on top of that foundation without asking a company for permission. Members can share reading rooms, wikis and publishing apps straight from computer to computer.

END: SIMPLE -->

```mermaid
flowchart TD
    M["Pineroot Members and Independent Builders"] --> T1["Member Services (Encrypted Channels, Private Mail, P2P Git and pear://)"]
    A["Allied Communities (Urbit Ships and Nostr Readers)"] --> T2["Optional Bridges (Urbit %commonwealth and Nostr Public Feed)"]
    T1 --> SDK["@commonwealth/sdk (8 Plain JSON App Capabilities)"]
    T2 --> SDK
    SDK --> CH["@commonwealth/charter (Ed25519 Keys, 1-of-1 to 2-of-3 Stewards, Friend Recovery, 10-Min Fork)"]
    SDK --> MS["@commonwealth/mesh (Hyperswarm Noise Mesh and BlindMirrorStore Relays)"]
    CH --> OP["Operator Nodes (Distributed Public Bootstrap Hosts + Outbound-Only Mirrors)"]
    MS --> OP
```

## Core monorepo and Holepunch P2P runtime

Everything needed to recover Pineroot from bare metal sits in one Git repository and one `git bundle`.
No external cloud database, proprietary SaaS account or container registry holds society state.

The peer runtime builds on Holepunch (`Pear 3.8.0`, `Hypercore 11.41.2`, `HyperDHT 6.37.0`, `Hyperswarm 4.17.2` and `Bare 1.40.0`).
All `81` locked npm packages carry `100%` permissive licenses (`Apache-2.0`, `MIT` and `ISC`).
A `300`-line portable layer adds founder-steward and co-steward governance, community forking, friend key recovery and encrypted mail above Holepunch.

## Four software layers

### 1. Identity and governance (`@commonwealth/charter`)

Members generate Ed25519 signing keys, X25519 encryption keys and per-device subkeys locally.
Three trusted friends hold `2-of-3` Shamir recovery shares so a lost laptop never locks a member out permanently.
Newcomers join through single-use `cw-invite:v0:` invite codes that require zero legal names, email addresses or phone numbers.
`cw init-stewards` starts with light-handed `1-of-1` founder-steward governance (`threshold: 1`) on `CharterLedger` paired with `DueProcessLedger`.
As trust grows, stewards upgrade to `2-of-3` co-stewards via `ROTATE_STEWARD`.
Members can fork anytime via `cw init-stewards --fork-from charter-ledger.json` onto any Linux host in 10 minutes while keeping their keys, active roster and signatures.

### 2. Peer mesh and offline delivery (`@commonwealth/mesh`)

Peers discover and verify each other using signed numeric `contact-bundle.json` files over `49737/udp` without DNS.
`Hyperswarm` establishes Noise-authenticated direct streams between online devices and operator nodes.
When a laptop or phone is offline or behind strict NAT, `BlindMirrorStore` relays store encrypted envelopes they cannot read.
Operators and members export cold `.cwbackup` snapshots, while private mirrors behind NAT, CGNAT or inbound firewalls dial outbound with `--outbound-only`.

### 3. Eight-part app SDK (`@commonwealth/sdk`)

Independent builders write applications against `@commonwealth/sdk` and the language-agnostic contract in [capabilities-v0.json](../specs/capabilities-v0.json).
The runtime exposes eight sandboxed JSON capabilities:

- `identity` and `authorization` for key proofs and scoped grants.
- `storage` and `communications` for encrypted logs and peer messaging.
- `publishing` and `federation` for signed feeds and cross-network links.
- `event` and `applicationDiscovery` for local notifications and peer app catalogs.

Any language that reads and writes JSON (`JavaScript`, `Rust`, `C`, `Go`, `Zig`, `Python` or `Hoon`) can build apps.
Builders distribute apps directly over `pear://` links without an app-store gatekeeper.

### 4. Member services and optional bridges (`commonwealth/services/` and `commonwealth/bridges/`)

Tier 1 services provide daily tools for members: `ChannelsService` for encrypted rooms and opt-in public archives, `MailService` for private mail and `GitExchangeService` for P2P `git bundle` sharing.
Internal member-to-member mail runs peer-to-peer (`[INTERNAL-E2EE]`).
External SMTP mail to a member's `you@pineroot.net` Pineroot address ([future-legacy-services.md](future-legacy-services.md)) encrypts on arrival in RAM to the member's `X25519` public key.
Sealed messages enter `BlindMirrorStore` tagged `[EXTERNAL-UNENCRYPTED-GATEWAY]` with zero plaintext stored on disk and zero silent downgrade (`ERR_DOWNGRADE_BLOCKED`).
Tier 2 bridges connect outward optionally without exposing private member data: Urbit links `%commonwealth` ships with two-way Ed25519 proofs, while Nostr exports public announcements only.

## Distributed operator topology

Independent operators run two complementary roles across the mesh: static-IP public bootstrap hosts (`49737/udp` and `49738/udp`) provide numeric `HyperDHT` rendezvous and `BlindMirrorStore` ciphertext relays across independent jurisdictions.
Outbound-only private mirrors (`--outbound-only`) dial out from behind NAT, CGNAT or strict inbound firewalls without static IP addresses or port forwarding.

Omitting outbound-only mirrors from `contact-bundle.json` keeps upstream IP changes or local power interruptions invisible to members.
Those private mirrors replicate every `Hypercore` log and `git bundle` and pull encrypted `.cwbackup` archives over SSH.
Running multiple public bootstrap hosts across separate networks delivers zero-downtime live rendezvous failover and lower regional latency.
Off-site mirrors preserve full state for a five-minute rebuild onto any replacement Linux host.

| Operator role | Network path | Software profile |
|---|---|---|
| Public bootstrap host | Direct inbound and outbound `49737/udp` and `49738/udp` | `services.commonwealth-operator` or plain `systemd` |
| Outbound-only private mirror | Outbound-only `49737/udp` (`--outbound-only`) | `outboundOnly = true` (`nixosConfigurations.commonwealth-operator-outbound`) |
| Member desktop or laptop | Direct peer-to-peer or `BlindMirrorStore` relay | `cw` CLI and `@commonwealth/sdk` local runtime |

## Operator packaging and six-shard CI

Operators run `commonwealth/cli/operator_daemon.js` directly on host Linux UDP sockets with zero Docker layers.
Declarative NixOS configurations in [flake.nix](../flake.nix) and [nix/module.nix](../nix/module.nix) build reproducible VPS hosts, custom ISO installers and outbound-only private mirrors.
Operators on standard Ubuntu or Debian hosts use the plain `systemd` installer in [deploy/README.md](../deploy/README.md) and [scripts/bootstrap-operator.sh](../scripts/bootstrap-operator.sh).
Portable six-shard CI via [scripts/run-shard.sh](../scripts/run-shard.sh) runs identically locally, on GitHub Actions or on self-hosted Forgejo.

<!-- BEGIN: SHARED -->

**Trust the mathematics. Verify the software. Make the infrastructure disposable.**

<!-- END: SHARED -->
