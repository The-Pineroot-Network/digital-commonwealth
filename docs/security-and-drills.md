# Security model and survival drills

**The Pineroot Network** (`pineroot.net`, `Planted 2026`) assumes individual devices, networks and server hosts will fail or turn hostile.
Every security control isolates authority so no single operator or founder can read private mail, forge member signatures or shut down Pineroot.

## Trust boundaries

Every layer in [architecture.md](architecture.md) and [specifications.md](specifications.md) restricts who holds keys and what an operator can observe:

| Domain | Who holds authority | What relay operators cannot do |
|---|---|---|
| Member keys and recovery shares | The member and their `2-of-3` trusted friends | Read root secrets, impersonate members or recover keys alone |
| Invites and steward ledger | Issuing steward (`1-of-1` or `2-of-3` quorum) | Invent admissions, alter the charter or vote with server count |
| Private rooms and mail | Sender and recipient keyholders only | Decrypt `[INTERNAL-E2EE]` payloads or strip AEAD headers |
| Public feeds and `pear://` apps | Signed publisher (`Ed25519` + `SHA-256`) | Alter published archives or slip unsigned app updates past clients |
| Operator nodes and backups | Each independent host operator (`scrypt` + AEAD) | Read another operator's raw state without its backup passphrase |

Internal member-to-member mail runs peer-to-peer (`[INTERNAL-E2EE]`), while external SMTP mail to a member's `you@pineroot.net` Pineroot address ([future-legacy-services.md](future-legacy-services.md)) encrypts on arrival in RAM to the member's `X25519` public key.
Sealed messages enter `BlindMirrorStore` tagged `[EXTERNAL-UNENCRYPTED-GATEWAY]` with zero plaintext stored on disk and zero silent downgrade (`ERR_DOWNGRADE_BLOCKED`).

### Visible network metadata

Relay and bootstrap operators never hold decryption keys for private envelopes.
Direct UDP peering over `HyperDHT` and `Hyperswarm` still exposes packet timing, payload sizes and peer IP addresses on the wire.
Members who need protection against network traffic analysis must route traffic through optional Tor, I2P or Veilid adapters when added.

## Zero server-count voting and 10-minute right to fork

Operator servers are dumb encrypted pipes and blind storage with zero voting power.
Someone spinning up 6 or 600 servers cannot outvote a steward, mint invites, kick members, alter the charter or read private mail.
On day one, `cw init-stewards` defaults to `1-of-1` founder-steward governance (`threshold: 1`) so an early community avoids committee deadlock or co-steward coups while logging every action publicly.
Member Ed25519 keys, local `Hypercore` history, `git bundle` repos and `100%` open-source code stay independent of any steward.
If a founder turns corrupt or vanishes, members run `cw init-stewards --fork-from charter-ledger.json` on any `$5` VPS and swap `contact-bundle.json` to fork in 10 minutes with all identities intact.
As long-term trust matures, governance upgrades to `2-of-3` co-stewards via `ROTATE_STEWARD` or `cw init-stewards --stewards 3 --threshold 2`.

## Phased operator separation for home internet and CGNAT

Pineroot launches on two independent Linux hosts (`~$5/month`) and expands to three (`~$10/month`) for full multi-region WAN drills ([Issue #1](https://github.com/The-Pineroot-Network/digital-commonwealth/issues/1)):

| Operator node | Network role | Isolation and recovery setup |
|---|---|---|
| Operator A (`OVHcloud US`, day-one VPS) | Public numeric `49737/udp` rendezvous and relay | Separate Linux host, steward key and `contact-bundle.json` signer |
| Operator B (`Hetzner Europe`, multi-region expansion) | Second public `49737/udp` bootstrap and relay | Adds zero-downtime live failover and lower cross-region latency |
| Operator C (Home NixOS server) | `outboundOnly = true` on home internet and CGNAT | Closed inbound UDP ports, BIOS power-on and `Persistent = true` SSH pulls |

Home internet and CGNAT (cable, fiber, cellular or satellite) often lack static IPs or router port forwarding, so Operator C dials outbound to the VPS like Tailscale.
Because `--outbound-only` omits Operator C from `contact-bundle.json`, home ISP IP shifts or 1-day power outages (`Restore on AC Power Loss: Power On` plus `Persistent = true` timers) never break member connections.
Meanwhile, Operator C continuously mirrors every `Hypercore` log and `git bundle` and pulls encrypted `.cwbackup` snapshots over SSH so zero data is lost if a VPS dies.
That day-one pair guarantees complete data survival for a 5-minute rebuild onto any fresh `$5` VPS, while adding the second VPS in Europe delivers cross-region live rendezvous failover and faster regional peering.

## Four mandatory survival drills

The automated `npm run drills` harness tests four failure scenarios in software and across the live three-operator WAN:

### 1. Founder destruction and DNS denial

Operators wipe Founder A's keys, disk and network routes, then disable DNS resolution across the test hosts.
Surviving operators or forked stewards still admit fresh member E, verify signed `contact-bundle.json` records and sync charter state.

### 2. Device loss and subkey rotation

A member moves their identity to a replacement device using `2-of-3` Shamir recovery shares or device subkey delegation.
The member wipes the old device and confirms a revoked subkey fails authentication.

### 3. Relay inspection and isolated revocation

A member routes encrypted mail through Operator B, then inspects Operator B's on-disk `BlindMirrorStore` to confirm decryption fails with Operator B's keys.
The drill revokes one app scope without breaking unrelated grants, then revokes community membership without breaking standalone identity signatures.

### 4. Tampered package rejection and cold backup restore

The harness flips a single byte in a `pear://` app bundle and confirms `sha256-bundle-manifest-v0` verification rejects it before execution.
Operators then wipe Operator B completely and restore it onto a fresh host from its encrypted `.cwbackup` archive.

```bash
cd commonwealth
npm run drills
node cli/cw.js drills --json
```

## Three-person onboarding usability check

Software survival fails if regular friends cannot join on their own.
The consenting onboarding check ([Issue #2](https://github.com/The-Pineroot-Network/digital-commonwealth/issues/2)) tests whether three nontechnical newcomers can complete onboarding without live help.
Each participant receives only a one-page sheet and a `cw-invite:v0:` code, installs the client and sends a private message.
Then `cw record-test12` checks `consentObtained === true` and strips all personal names, emails, IPs and timestamps.

**Assume every host is temporary and verify survival with live drills.**
