# Security model and survival drills

The Digital Commonwealth assumes individual devices, networks and server hosts will fail or turn hostile. Every security control isolates authority so no single operator or founder can read private mail, forge member signatures or shut down the network.

## Trust boundaries

Every layer in [architecture.md](architecture.md) and [specifications.md](specifications.md) restricts who holds keys and what an operator can observe:

| Domain | Who holds authority | What relay operators cannot do |
|---|---|---|
| Member keys and recovery shares | The member and their 2-of-3 trusted friends | Read root secrets, impersonate members or recover keys alone |
| Invites and app permissions | Issuing steward (`cw-invite:v0:`) and the member | Invent admissions without 2-of-3 quorum or widen app scopes |
| Private rooms and mail | Sender and recipient keyholders only | Decrypt `[INTERNAL-E2EE]` payloads or strip AEAD headers |
| Public feeds and `pear://` apps | Signed publisher (`Ed25519` + `SHA-256`) | Alter published archives or slip unsigned app updates past clients |
| Operator nodes and backups | Each independent host operator (`scrypt` + AEAD) | Read another operator's raw state without its backup passphrase |

### Visible network metadata

Relay and bootstrap operators never hold decryption keys for private envelopes. Direct UDP peering over `HyperDHT` and `Hyperswarm` still exposes packet timing, payload sizes and peer IP addresses on the wire.

Members who need protection against network traffic analysis must route traffic through optional Tier 3 Tor, I2P or Veilid adapters when added.

## Three-operator separation and Starlink CGNAT topology

Live network validation requires at least three independent operators running on separate networks. Operators share zero OS accounts, SSH keys, cloud projects, backup passphrases or signing keys.

Our locked-in initial WAN drill topology ([Issue #1](https://github.com/a-schaefers/digital-commonwealth/issues/1)) uses three distinct Linux hosts configured from [flake.nix](../flake.nix) and [deploy/](../deploy/README.md):

| Operator node | Network role | Isolation and recovery setup |
|---|---|---|
| Operator A (`OVHcloud US`) | Public numeric `49737/udp` bootstrap VPS | Separate Linux host, steward key and `contact-bundle.json` signer |
| Operator B (`Hetzner Europe`) | Public numeric `49737/udp` bootstrap VPS | Separate provider, `BlindMirrorStore` relay and `.cwbackup` target |
| Operator C (Home NixOS server) | `outboundOnly = true` behind Starlink CGNAT | Closed inbound UDP ports, BIOS power-on and `Persistent = true` SSH backup pulls |

Setting `outboundOnly = true` (`--outbound-only`) on the home dedicated NixOS server behind Starlink CGNAT skips binding a public `BootstrapNode` and leaves `allowedUDPPorts` closed.

Operators also set `Restore on AC Power Loss: Power On` in the home server BIOS and use `Persistent = true` `systemd` timers. When power returns after a 1-day outage, `Hyperswarm` fast-forwards missed `Hypercore` blocks and the timer immediately pulls missed encrypted `.cwbackup` snapshots over SSH.

## Four mandatory survival drills

The automated `npm run drills` harness tests four failure scenarios in software and across the live three-operator WAN.

### 1. Founder destruction and DNS denial

Operators wipe Founder A's keys, disk and network routes, then disable DNS resolution across the test hosts. Surviving Operators B and C must still admit fresh member E, verify signed `contact-bundle.json` records and sync charter state.

### 2. Device loss and subkey rotation

A member moves their identity to a replacement device using 2-of-3 Shamir recovery shares or device subkey delegation. The member wipes the old device and confirms a revoked subkey fails authentication.

### 3. Relay inspection and isolated revocation

A member routes encrypted mail through Operator B, then inspects Operator B's on-disk `BlindMirrorStore` to confirm decryption fails with Operator B's keys. The drill also revokes one app scope without breaking unrelated grants, then revokes community membership without breaking standalone identity signatures.

### 4. Tampered package rejection and cold backup restore

The harness flips a single byte in a `pear://` app bundle and confirms `sha256-bundle-manifest-v0` verification rejects it before execution. Operators then wipe Operator B completely and restore it onto a fresh host from its encrypted `.cwbackup` archive.

```bash
cd commonwealth
npm run drills
node cli/cw.js drills --json
```

## Three-person onboarding usability check

Software survival fails if regular friends cannot join on their own. The consenting onboarding usability check ([Issue #2](https://github.com/a-schaefers/digital-commonwealth/issues/2)) tests whether three nontechnical newcomers can complete onboarding without live help.

Each consenting participant receives only a one-page sheet and a `cw-invite:v0:` code, then installs the client and sends a private message. Observers record `elapsedSeconds`, `unassistedCompletion` and friction notes through `cw record-test12`:

- **Explicit consent gate:** Requires `consentObtained === true` and a pseudonymous `participantAlias`.
- **Automatic PII rejection:** Scans input fields and strips personal names, emails, IP addresses and raw timestamps before writing any summary for Git.

**Assume every host is temporary and verify survival with live drills.**
