# Security model and survival drills

Pineroot assumes individual devices, networks and server hosts will fail or turn hostile.
No single operator or founder can read private mail, forge member signatures or shut down Pineroot.

<!-- BEGIN: SIMPLE

Pineroot assumes laptops break, servers go dark and operators can lose trust.

## Your keys stay with you

Your private keys stay on your own hardware, so no volunteer host or founder can impersonate you or lock you out.

## More servers never buy more votes

Volunteer relay servers pass locked mail and offline updates, and they have no power to read messages, mint invites, censor rooms or outvote stewards. An outsider spinning up hundreds of servers gains no vote. If a founder disappears or loses trust, members can carry their existing identities and history to a fresh steward team in minutes.

## Private browsing through exit gateways

When a member enrolls a laptop or phone on an operator's WireGuard exit gateway, the device receives its own scoped key separate from their mail keys. Gateways keep zero traffic logs, block direct email sending ports to stop spam abuse, isolate the host's own management services from tunnel clients and drop tunnel access automatically if a membership ends or a device lease expires.

## Proven with automated disaster drills

Pineroot's test suite runs four automated disaster drills:

- **The founder vanishes and the website goes dark:** Members keep talking, inviting friends and syncing shared work even when the domain name and founder hardware disappear.
- **A laptop is lost or stolen:** The owner restores their account through two trusted friends and locks out the missing device without losing past messages.
- **A relay operator tries to read stored mail:** Stored envelopes stay unreadable gibberish to the server holding them. The same drill revokes one app permission and confirms the member's other approvals stay intact.
- **An app download is tampered with:** The client catches even a single altered byte in a community package and blocks it before it runs. The same drill wipes an operator's server and restores it from an encrypted archive.

END: SIMPLE -->

## Trust boundaries

| Domain | Who holds authority | What relay operators cannot do |
|---|---|---|
| Member keys and recovery shares | The member and their 2-of-3 trusted friends | Read root secrets, impersonate members or recover keys alone |
| Invites and steward ledger | Issuing steward (1-of-1 or 2-of-3 quorum) | Invent admissions, alter network rules or vote with server count |
| Private rooms and mail | Sender and recipient keyholders only | Decrypt `[INTERNAL-E2EE]` payloads or strip AEAD headers |
| Public feeds and `pear://` apps | Signed publisher (Ed25519 and SHA-256) | Alter published archives or slip unsigned app updates past clients |
| Operator nodes and backups | Each independent host operator (scrypt and AEAD) | Read another operator's raw state without its backup passphrase |
| WireGuard VPN exit | Member device (`vpn:exit` subkey) and `CharterLedger` | Read mail keys, log tunnel traffic, reach host SSH or metrics or send outbound SMTP |

Outside SMTP mail enters through the [`you@pineroot.net` mail bridge](future-legacy-services.md), which seals each message to the member's X25519 public key in RAM.

### WireGuard VPN exit trust boundaries

- Members enroll WireGuard peers using `delegateDeviceSubkey` with scope `vpn:exit`, keeping tunnel keys isolated from master Ed25519 and mail X25519 keys.
- `commonwealth-vpn-gateway` runs as unprivileged user `commonwealth-vpn` with only `CAP_NET_ADMIN`, never reads `/etc/wireguard/wg0.key` and keeps zero traffic logs.
- Reconciling `CharterLedger` removes peers automatically on `REVOKE_MEMBERSHIP`, device revocation or certificate expiry.
- Firewall rules drop outbound TCP `25`, `465` and `587` from tunnel clients to block spam relay abuse.
- Host-service isolation drops inbound tunnel traffic targeting host SSH, metrics and loopback services, allowing only ICMP and local Unbound DNS on the gateway IP.

### Visible network metadata

Direct UDP peering over HyperDHT and Hyperswarm exposes packet timing, payload sizes and peer IP addresses on the wire.
Tor, I2P and Veilid adapters, which would hide this metadata, are not added yet.

## Servers get no vote, and members can fork

Operator servers are dumb encrypted pipes and blind storage with no voting power.
Someone spinning up 6 or 600 servers cannot outvote a steward, mint invites, kick members, alter network rules or read private mail.
Governance lives in the [steward ledger](specifications.md), which starts at 1-of-1 founder-steward governance (`threshold: 1`) and upgrades to 2-of-3 co-stewards.
Member Ed25519 keys, local Hypercore history, `git bundle` repos and open-source code stay independent of any steward.
If a founder turns corrupt or vanishes, members run `cw init-stewards --fork-from charter-ledger.json` on any Linux host and swap `contact-bundle.json` to fork with all identities intact.

## Public bootstrap and outbound-only mirror separation

| Operator role | Network role | Isolation and recovery setup |
|---|---|---|
| Public bootstrap hosts | Numeric `49737/udp` rendezvous and `49738/udp` blind relay | Independent Linux hosts, isolated operator keys and multiple `contact-bundle.json` endpoints for failover |
| Outbound-only private mirrors | `outboundOnly = true` behind NAT, CGNAT or inbound firewalls | Closed inbound UDP ports and `Persistent = true` off-site `.cwbackup` SSH pulls |

Firewalled and CGNAT networks lack inbound port forwarding, so outbound-only mirrors dial out to public bootstrap hosts.
The [operator topology](architecture.md#distributed-operator-topology) keeps outbound-only mirrors out of `contact-bundle.json` and replicates state to them.

## Four survival drills

The automated `npm run drills` harness tests four failure scenarios in multi-node simulations:

### 1. Founder destruction and DNS denial

Operators wipe Founder A's keys, disk and network routes, then disable DNS resolution across the test hosts.
Surviving operators or forked stewards still admit fresh member E, verify signed `contact-bundle.json` records and sync membership state.

### 2. Device loss and subkey rotation

A member moves their identity to a replacement device using 2-of-3 Shamir recovery shares or device subkey delegation.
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

The consenting onboarding check tests whether three nontechnical newcomers can complete onboarding without live help.
Each participant receives only a one-page sheet and a `cw-invite:v0:` code, installs the client and sends a private message.
Then `cw record-test12` checks `consentObtained === true` and strips all personal names, emails, IPs and timestamps.

<!-- BEGIN: SHARED -->

**Assume every host is temporary and verify survival with live drills.**

<!-- END: SHARED -->
