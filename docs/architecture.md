# System architecture

Pineroot runs peer-to-peer on Linux hosts and member hardware.
Members connect, communicate and run shared services directly with one another.

<!-- BEGIN: SIMPLE

## Where your conversations live

Pineroot connects member computers directly over encrypted peer-to-peer links. Conversations and shared projects live on the machines of the people taking part in them.

## What happens when a friend is offline

With direct links alone, a message cannot arrive unless both devices are awake at the same moment.

Pineroot uses blind community mailboxes run by independent volunteer operators. Those relay nodes hold locked envelopes until your friend comes back online, and they never hold the keys to open them.

## Small core, member-built tools

The built-in app covers identity, invites, private rooms, mail and code sharing. The Pineroot layer on top of the peer-to-peer runtime is 300 lines of code.

Builders on the network can create new tools on top of that layer. Members can share reading rooms and publishing apps straight from computer to computer, while optional operator gateways provide `@pineroot.net` outside email and WireGuard VPN exit tunnels.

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

The peer runtime is Holepunch (Pear, Hypercore, HyperDHT, Hyperswarm and Bare), with versions pinned in `commonwealth/package-lock.json`.
All 81 locked npm packages carry permissive licenses (Apache-2.0, MIT and ISC).
A 300-line portable layer adds founder-steward and co-steward governance, community forking, friend key recovery and encrypted mail above Holepunch.

## Four software layers

### 1. Identity and governance (`@commonwealth/charter`)

Members generate Ed25519 signing keys, X25519 encryption keys and per-device subkeys locally.
Three trusted friends hold 2-of-3 Shamir recovery shares.
Newcomers join through single-use `cw-invite:v0:` invite codes.
`cw init-stewards` starts a 1-of-1 founder-steward `CharterLedger` (`threshold: 1`) and a `DueProcessLedger`.
As trust grows, stewards upgrade to 2-of-3 co-stewards via `ROTATE_STEWARD`.
Members can [fork the network](specifications.md) with `cw init-stewards --fork-from charter-ledger.json` and keep their keys, active roster and signatures.

### 2. Peer mesh and offline delivery (`@commonwealth/mesh`)

Peers discover and verify each other using signed numeric `contact-bundle.json` files over `49737/udp` without DNS.
Hyperswarm establishes Noise-authenticated direct streams between online devices and operator nodes.
When a laptop or phone is offline or behind strict NAT, `BlindMirrorStore` relays store encrypted envelopes they cannot read.
Operators and members export cold `.cwbackup` snapshots.
Private mirrors behind NAT, CGNAT or inbound firewalls dial outbound with `--outbound-only`.

### 3. Eight-part app SDK (`@commonwealth/sdk`)

Independent builders write applications against `@commonwealth/sdk` and the language-agnostic contract in [capabilities-v0.json](../specs/capabilities-v0.json).
The runtime exposes eight sandboxed JSON capabilities:

- `identity` and `authorization` for key proofs and scoped grants.
- `storage` and `communications` for encrypted logs and peer messaging.
- `publishing` and `federation` for signed feeds and cross-network links.
- `event` and `applicationDiscovery` for local notifications and peer app catalogs.

Any language that reads and writes JSON (JavaScript, Rust, C, Go, Zig, Python or Hoon) can build apps.
Builders distribute apps directly over `pear://` links.

### 4. Member services and optional bridges (`commonwealth/services/` and `commonwealth/bridges/`)

Tier 1 services are `ChannelsService` for encrypted rooms and opt-in public archives, `MailService` for private mail and `GitExchangeService` for P2P `git bundle` sharing.
Internal member-to-member mail runs peer-to-peer (`[INTERNAL-E2EE]`).
The [`you@pineroot.net` mail bridge](future-legacy-services.md) (`commonwealth-mail-bridge`) seals outside SMTP mail to the member's X25519 public key in RAM, relays authenticated outbound mail (`POST /v1/outbound`) and writes zero plaintext to disk.
The Charter-backed WireGuard exit gateway (`commonwealth-vpn-gateway`) routes enrolled member device traffic through kernel `wg0` using `vpn:exit` device subkeys.
Tier 2 bridges export public data only.
Urbit links `%commonwealth` ships with two-way Ed25519 proofs, and Nostr exports public announcements.

## Distributed operator topology

Static-IP public bootstrap hosts (`49737/udp` and `49738/udp`) provide numeric HyperDHT rendezvous and `BlindMirrorStore` ciphertext relays.
Outbound-only private mirrors (`--outbound-only`) dial out from behind NAT, CGNAT or strict inbound firewalls without static IP addresses or port forwarding.

Omitting outbound-only mirrors from `contact-bundle.json` keeps mirror IP changes and downtime invisible to members.
Those private mirrors replicate every Hypercore log and `git bundle` and pull encrypted `.cwbackup` archives over SSH.
Running several public bootstrap hosts on separate networks gives rendezvous failover.
Off-site mirrors preserve full state for a rebuild onto a replacement Linux host.

| Operator role | Network path | Software profile |
|---|---|---|
| Public bootstrap host | Direct inbound and outbound `49737/udp` and `49738/udp` | `services.commonwealth-operator` or plain `systemd` |
| Outbound-only private mirror | Outbound-only `49737/udp` (`--outbound-only`) | `outboundOnly = true` (`nixosConfigurations.commonwealth-operator-outbound`) |
| Member desktop or laptop | Direct peer-to-peer or `BlindMirrorStore` relay | `cw` CLI and `@commonwealth/sdk` local runtime |

## Operator packaging and six-shard CI

Operators run `commonwealth/cli/operator_daemon.js` directly on host Linux UDP sockets.
Declarative NixOS configurations in [flake.nix](../flake.nix), [nix/module.nix](../nix/module.nix), [nix/mail-bridge-module.nix](../nix/mail-bridge-module.nix) and [nix/vpn-gateway-module.nix](../nix/vpn-gateway-module.nix) build reproducible VPS hosts, custom ISO installers, outbound-only private mirrors, mail bridges and WireGuard VPN gateways.
Operators on standard Ubuntu or Debian hosts use the plain `systemd` installer in [deploy/README.md](../deploy/README.md) and [scripts/bootstrap-operator.sh](../scripts/bootstrap-operator.sh).
Portable six-shard CI via [scripts/run-shard.sh](../scripts/run-shard.sh) runs locally, on GitHub Actions or on self-hosted Forgejo.

<!-- BEGIN: SHARED -->

**Trust the mathematics. Verify the software. Make the infrastructure disposable.**

<!-- END: SHARED -->
