# Charter and founding principles

**`LIBERTAS · COMMUNITAS · SCIENTIA`** · *Est. 2026 · Independent Digital Society*

**A free network for free people.** Independent by design. United by choice.
The Digital Commonwealth (called **The Commonwealth** in everyday conversation) is an independent digital society with its own infrastructure, cryptographic identity, culture and institutions.

## Who belongs in The Commonwealth

The Commonwealth is an invitation-only, noncommercial, community-supported and nonpartisan fellowship for hackers, Linux enthusiasts, programmers, decentralization advocates, self-hosters and tinkerers.
It rests on classical liberal principles:

- Individual liberty and personal responsibility.
- Freedom of speech, conscience and association.
- Privacy of correspondence and private property.
- Free and open-source software (`100%` permissive licenses) and voluntary cooperation.
- Limited steward authority, written due process and equal protection for members who disagree with the founders.

Membership rests on trust, craft and conduct rather than corporate accounts or political conformity.
Every member receives a recognizable Commonwealth digital address (`you@example.net` placeholder until domain selection) to display proudly on `git` commits, personal websites and business cards.

## Five sovereignty pillars

**Sovereignty, Fellowship and Free Software** govern every technical choice in this repository.
**Sovereignty comes from software architecture, not the physical location of a server.**

### 1. Civic charter, light-handed stewardship and right to fork

Members join through single-use `cw-invite:v0:` invite codes that collect zero personal data.
Governance launches with `1-of-1` founder-steward authority (`threshold: 1`) on `CharterLedger` to avoid day-one committee deadlock.
As long-term trust matures alongside multi-region hosts, `ROTATE_STEWARD` upgrades stewardship to `2-of-3` co-stewards.
`DueProcessLedger` bans political kickouts, operator servers have zero voting power and members can run `cw init-stewards --fork-from` to fork the network in 10 minutes.

### 2. Cryptographic sovereignty

Members generate and hold their own Ed25519 signing keys and X25519 encryption keys on their own hardware.
Backup recovery splits across `2-of-3` trusted fellows using Shamir shares.
Relay operators store only unreadable encrypted envelopes and never see plaintext messages.

### 3. Infrastructure and data sovereignty

The Commonwealth launches on one `$5` public Linux VPS paired with one `$0` home NixOS server on ordinary cable, fiber, cellular or satellite CGNAT (`--outbound-only`).
As the fellowship grows, operators expand to US and European VPS hosts (`OVHcloud US` and `Hetzner Europe`) alongside the home server.
Community data lives in open `Hypercore` logs, `git bundle` feeds and encrypted `.cwbackup` snapshots instead of proprietary databases.

### 4. Institutional founder-independence

Members hold their own keys, local message logs, `git bundle` repos and free software separate from steward approval.
Automated founder-loss drills wipe the founding node completely so remaining members verify they can keep chatting, shipping code and inviting newcomers.
If a founder turns corrupt or vanishes permanently, `cw init-stewards --fork-from` preserves every member's identity, roster and history on a new `$5` VPS in 10 minutes.

### 5. Network sovereignty and optional anonymity by choice

Nodes punch direct encrypted UDP tunnels by numeric public key without DNS or router port forwarding.
Members can add optional Tor, I2P or Veilid routing later without changing their identity or charter history.

## Three operating rules

Three practical rules keep daily life simple for everyday fellows and open for builders.

### 1. One society, two ways to participate

Regular members join with one invite code and face zero personal-data forms or server chores.
Builders extend The Commonwealth in any language against eight plain JSON contracts in [capabilities-v0.json](../specs/capabilities-v0.json).

### 2. Identity separated from membership

Your personal cryptographic key, your Commonwealth membership, per-app permissions and server operator rights stay separate.
Leaving, revoking an app or forking the network never erases a person's identity or breaks historical signatures.

### 3. Small foundation, member-built world

*"Adopt first, compose where necessary, build only where justified."*
Hosting providers are replaceable resources, not allegiances, so members build and share tools over peer feeds without a corporate gatekeeper.

**A free network for free people. Own your identity. Own your data. Build your world.**
