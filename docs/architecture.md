# System architecture

**The Pineroot Network** (**Pineroot**, `pineroot.net`, `Planted 2026`) is an independent peer-to-peer digital commonwealth (`Libertas · Communitas · Scientia`) running directly on Linux hosts and member hardware.
Members talk, share private mail and exchange Git repositories without central databases, Docker containers or required DNS names.

```mermaid
flowchart TD
    M["Pineroot Members (Hackers, Builders and Self-Hosters)"] --> T1["Fellowship Services (Encrypted Channels, you@pineroot.net Mail, P2P Git and pear://)"]
    A["Allied Communities (Urbit Ships and Nostr Readers)"] --> T2["Optional Bridges (Urbit %commonwealth and Nostr Public Feed)"]
    T1 --> SDK["@commonwealth/sdk (8 Plain JSON App Capabilities)"]
    T2 --> SDK
    SDK --> CH["@commonwealth/charter (Ed25519 Keys, 1-of-1 to 2-of-3 Stewards, Friend Recovery, 10-Min Fork)"]
    SDK --> MS["@commonwealth/mesh (Hyperswarm Noise Mesh and BlindMirrorStore Relays)"]
    CH --> OP["Operator Nodes (1 $5 Public VPS + $0 Home Server, Scaling to US and Europe)"]
    MS --> OP
```

## Core monorepo and Holepunch P2P runtime

Everything needed to recover Pineroot from bare metal sits in one Git repository and one `git bundle`.
No external cloud database, proprietary SaaS account or container registry holds society state.

The peer runtime builds on Holepunch (`Pear 3.8.0`, `Hypercore 11.41.2`, `HyperDHT 6.37.0`, `Hyperswarm 4.17.2` and `Bare 1.40.0`).
All `81` locked npm packages carry `100%` permissive licenses (`Apache-2.0`, `MIT` and `ISC`).
A `300`-line portable layer adds founder-steward and co-steward governance, community forking, friend key recovery and encrypted mail above Holepunch.

## Four software layers

### 1. Charter and identity (`@commonwealth/charter`)

Members generate Ed25519 signing keys, X25519 encryption keys and per-device subkeys locally.
Three trusted friends hold `2-of-3` Shamir recovery shares so a lost laptop never locks a member out permanently.
Newcomers join through single-use `cw-invite:v0:` invite codes that require zero legal names, email addresses or phone numbers.
`cw init-stewards` starts with light-handed `1-of-1` founder-steward governance (`threshold: 1`) on `CharterLedger` paired with `DueProcessLedger`.
As trust grows, stewards upgrade to `2-of-3` co-stewards via `ROTATE_STEWARD`.
Members can fork anytime via `cw init-stewards --fork-from charter-ledger.json` onto any `$5` VPS in 10 minutes while keeping their keys, active roster and signatures.

### 2. Peer mesh and offline delivery (`@commonwealth/mesh`)

Peers discover and verify each other using signed numeric `contact-bundle.json` files over `49737/udp` without DNS.
`Hyperswarm` establishes Noise-authenticated direct streams between online devices and operator nodes.
When a laptop or phone is offline or behind strict NAT, `BlindMirrorStore` relays store encrypted envelopes they cannot read.
Operators and members export cold `.cwbackup` snapshots, while home servers behind cable, fiber, cellular or satellite CGNAT dial outbound with `--outbound-only`.

### 3. Eight-part app SDK (`@commonwealth/sdk`)

Hackers and builders write applications against `@commonwealth/sdk` and the language-agnostic contract in [capabilities-v0.json](../specs/capabilities-v0.json).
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

## Phased deployment topology

Pineroot launches on two machines (`~$5/month`) and grows to three machines (`~$10/month`) alongside `1-of-1` to `2-of-3` governance.
On day one, one static-IP `$5` Linux VPS (`49737/udp`) handles public UDP rendezvous and `BlindMirrorStore` relays alongside a `$0` home NixOS server (`--outbound-only`).
Home internet and CGNAT (cable, fiber, cellular or satellite) often lack static IPs or router port forwarding, so the home server dials outbound to the VPS like Tailscale.
Keeping the home server out of `contact-bundle.json` means home ISP IP changes or 1-day power outages never break member connections.
Meanwhile, the home server mirrors every `Hypercore` log and `git bundle` and pulls encrypted `.cwbackup` snapshots over SSH so zero data is lost if the VPS dies.
That launch pair guarantees complete data survival for a 5-minute rebuild onto any fresh `$5` VPS, though a single offline VPS pauses new incoming connections until rebuilt.
Adding a second `$5` VPS in another region (`OVHcloud US` + `Hetzner Europe` + home server) delivers zero-downtime cross-region live rendezvous failover and lower cross-region latency.

| Operator role | Network path | Software profile |
|---|---|---|
| Public bootstrap VPS (`OVHcloud US`, `Hetzner Europe`) | Direct inbound and outbound `49737/udp` | `services.commonwealth-operator` or plain `systemd` |
| Home NixOS server (home internet and CGNAT) | Outbound-only `49737/udp` (`--outbound-only`) | `outboundOnly = true` (`nixosConfigurations.commonwealth-operator-starlink`) |
| Member desktop or laptop | Direct peer-to-peer or `BlindMirrorStore` relay | `cw` CLI and `@commonwealth/sdk` local runtime |

## Operator packaging and six-shard CI

Operators run `commonwealth/cli/operator_daemon.js` directly on host Linux UDP sockets with zero Docker layers.
Declarative NixOS configurations in [flake.nix](../flake.nix) and [nix/module.nix](../nix/module.nix) build reproducible VPS hosts, custom ISO installers and outbound-only home servers.
Operators on standard Ubuntu or Debian hosts use the plain `systemd` installer in [deploy/README.md](../deploy/README.md) and [scripts/bootstrap-operator.sh](../scripts/bootstrap-operator.sh).
Portable six-shard CI via [scripts/run-shard.sh](../scripts/run-shard.sh) runs identically locally, on GitHub Actions or on self-hosted Forgejo.

**Trust the mathematics. Verify the software. Make the infrastructure disposable.**
