# Charter and founding principles

The Digital Commonwealth separates its social charter from its software architecture and hardware choices.
Every technical rule exists to protect human liberty and keep the community independent of any single host or founder.

## Who we are

The Digital Commonwealth is an invitation-only, noncommercial, community-supported, nonpartisan community and indie builder network.
It rests on classical liberal principles:

- Individual liberty and personal responsibility.
- Freedom of speech, conscience and association.
- Privacy of correspondence and private property.
- Open-source software and voluntary cooperation.
- Limited steward authority, written due process and equal protection for members who disagree with the founders.

Membership depends on personal trust and conduct instead of political conformity.
Any member may criticize the founders or propose changes without losing their identity or historical work.

## Five sovereignty pillars

**Sovereignty comes from software architecture, not the physical location of a server.**
Every module in the repository enforces five practical pillars.

### 1. Civic charter and due process

Members join through single-use invite codes that collect zero personal data.
Governance launches with light-handed `1-of-1` founder-steward authority (`threshold: 1`) to prevent day-one committee deadlock or premature co-steward coups.
As long-term trust matures alongside multi-region infrastructure, `CharterLedger` upgrades to `2-of-3` co-stewards via `ROTATE_STEWARD`.
Every admission and removal action records signed history on `CharterLedger`, and `DueProcessLedger` forbids political purges or unilateral kickouts.

### 2. Cryptographic sovereignty

Members generate and hold their own signing and encryption keys on their own devices.
Backup recovery splits across `2-of-3` trusted friends using Shamir shares.
Relay servers store only unreadable encrypted envelopes.

### 3. Infrastructure and data sovereignty

The network launches practically on one `$5` public Linux VPS paired with one `$0` home NixOS server behind Starlink CGNAT (`--outbound-only`), then scales to US and European VPS failover.
Operator servers are dumb encrypted pipes and blind storage with zero voting power.
Spinning up 6 or 600 servers never lets anyone outvote a steward, mint invites, kick members, alter the charter or read private mail.
Community data lives in open `Hypercore` logs, `git bundle` files and encrypted off-site snapshots.

### 4. Institutional founder-independence

Members keep their personal Ed25519 keys, local `Hypercore` logs, `git bundle` repos and `100%` open-source software separate from steward approval.
If a founder ever turns corrupt or vanishes permanently, members can run `cw init-stewards --fork-from charter-ledger.json` on any `$5` VPS and swap a `1 KB` `contact-bundle.json`.
That 10-minute fork preserves everyone's exact identities, active roster, friendships and historical signatures.
Automated drills also wipe the founding node completely so remaining members verify they can keep chatting, shipping code and inviting newcomers.

### 5. Network sovereignty and optional anonymity by choice

Nodes connect directly over encrypted UDP tunnels by numeric public key without DNS or central relays.
Members can add optional Tor, I2P or Veilid privacy routing later without changing their identity or charter history.

## Three operating rules

Three practical rules guide daily life for regular members and indie builders alike.

### 1. One network, two experiences

Regular members join with one invite code and zero personal data or server setup.
Indie builders extend the network in any language against eight plain JSON contracts ([capabilities-v0.json](../specs/capabilities-v0.json)).

### 2. Identity separated from membership

Personal cryptographic identity, community membership, per-app permissions and server operator rights stay separate.
Revoking membership or an app never destroys a person's identity or breaks historical signatures.

### 3. Small foundation, community ecosystem

*"Adopt first, compose where necessary, build only where justified."*
Hosting providers are replaceable resources instead of allegiances.
The goal is zero irreplaceable dependencies so any host, domain or founder can disappear without halting the community.

**Trust the mathematics. Verify the software. Make the infrastructure disposable.**
