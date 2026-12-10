# Security model and survival drills

**The Pineroot Network** (`pineroot.net`, `Planted 2026`) assumes individual devices, networks and server hosts will fail or turn hostile.
Every security control isolates authority so no single operator or founder can read private mail, forge member signatures or shut down Pineroot.

<!-- BEGIN: SIMPLE

Pineroot assumes laptops break, servers go dark and operators can lose trust. We test recovery continuously with automated disaster drills so the network outlives real-world failures.

## Built for the worst day

Most online services ask you to hope their company servers never get breached, sold or shut down. Pineroot assumes individual computers and servers will eventually fail or turn hostile and protects your community when they do. Every security rule keeps your private keys on your own hardware so no volunteer host or founder can impersonate you or lock you out.

## More servers never buy more votes

Volunteer relay servers pass locked mail and offline updates while holding zero power to read messages, mint invites, censor rooms or outvote stewards. An outsider spinning up hundreds of servers gains zero control over the network. If a founder disappears or loses trust, members can carry their existing identities and history to a fresh steward team in minutes.

## Proven with automated disaster drills

Pineroot runs four automated disaster drills on live software so members know recovery works before an emergency arrives:

- **The founder vanishes and the website goes dark:** Members keep talking, inviting friends and syncing shared work even when the domain name and founder hardware disappear.
- **A laptop is lost or stolen:** The owner restores their account through two trusted friends and locks out the missing device without losing past messages.
- **A relay operator tries to read stored mail:** Stored envelopes stay unreadable gibberish to the server holding them. Revoking one app permission leaves other approvals intact.
- **An app download is tampered with:** The client catches even a single altered byte in a community package and blocks it before it runs, while operators restore wiped servers from encrypted archives.

END: SIMPLE -->

## Trust boundaries

Every layer in [architecture.md](architecture.md) and [specifications.md](specifications.md) restricts who holds keys and what an operator can observe:

| Domain | Who holds authority | What relay operators cannot do |
|---|---|---|
| Member keys and recovery shares | The member and their `2-of-3` trusted friends | Read root secrets, impersonate members or recover keys alone |
| Invites and steward ledger | Issuing steward (`1-of-1` or `2-of-3` quorum) | Invent admissions, alter network rules or vote with server count |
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
Someone spinning up 6 or 600 servers cannot outvote a steward, mint invites, kick members, alter network rules or read private mail.
On day one, `cw init-stewards` defaults to `1-of-1` founder-steward governance (`threshold: 1`) so an early community avoids committee deadlock or co-steward coups while logging every action publicly.
Member Ed25519 keys, local `Hypercore` history, `git bundle` repos and `100%` open-source code stay independent of any steward.
If a founder turns corrupt or vanishes, members run `cw init-stewards --fork-from charter-ledger.json` on any Linux host and swap `contact-bundle.json` to fork in 10 minutes with all identities intact.
As long-term trust matures, governance upgrades to `2-of-3` co-stewards via `ROTATE_STEWARD` or `cw init-stewards --stewards 3 --threshold 2`.

## Public bootstrap and outbound-only mirror separation

Pineroot separates public rendezvous hosts from outbound-only private mirrors across independent networks and jurisdictions:

| Operator role | Network role | Isolation and recovery setup |
|---|---|---|
| Public bootstrap hosts | Numeric `49737/udp` rendezvous and `49738/udp` blind relay | Independent Linux hosts, isolated operator keys and multiple `contact-bundle.json` endpoints for live failover |
| Outbound-only private mirrors | `outboundOnly = true` behind NAT, CGNAT or inbound firewalls | Closed inbound UDP ports, unattended power recovery and `Persistent = true` off-site `.cwbackup` SSH pulls |

Firewalled and CGNAT networks lack inbound port forwarding, so outbound-only mirrors dial out to public bootstrap hosts.
Omitting outbound-only mirrors from `contact-bundle.json` keeps upstream IP changes or local power interruptions (`Restore on AC Power Loss: Power On` plus `Persistent = true` timers) invisible to members.
Outbound-only mirrors replicate every `Hypercore` log and `git bundle` and pull encrypted `.cwbackup` snapshots over SSH so state survives for a five-minute rebuild onto any replacement Linux host.
Distributed public bootstrap hosts maintain live rendezvous failover across independent networks.

## Four mandatory survival drills

The automated `npm run drills` harness tests four failure scenarios in software, in multi-node simulations and across live wide-area operators:

### 1. Founder destruction and DNS denial

Operators wipe Founder A's keys, disk and network routes, then disable DNS resolution across the test hosts.
Surviving operators or forked stewards still admit fresh member E, verify signed `contact-bundle.json` records and sync membership state.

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
The consenting onboarding check tests whether three nontechnical newcomers can complete onboarding without live help.
Each participant receives only a one-page sheet and a `cw-invite:v0:` code, installs the client and sends a private message.
Then `cw record-test12` checks `consentObtained === true` and strips all personal names, emails, IPs and timestamps.

<!-- BEGIN: SHARED -->

**Assume every host is temporary and verify survival with live drills.**

<!-- END: SHARED -->
