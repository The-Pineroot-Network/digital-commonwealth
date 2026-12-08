# Charter and founding principles

**`LIBERTAS · COMMUNITAS · SCIENTIA`** · *Planted 2026 · A Digital Commonwealth*

**Rooted in liberty.** **The Pineroot Network** (called **Pineroot** in conversation) is an independent digital commonwealth with its own servers, cryptographic identity, culture and fellowship, built as a place to belong for life.

## Who belongs in Pineroot

Pineroot is a private network for our crew, built as an invitation-only, noncommercial, community-supported and nonpartisan digital commonwealth for hackers, Linux enthusiasts, programmers, decentralization advocates, self-hosters and tinkerers.
The name "root" carries two meanings here: members hold cryptographic root access to their own identity and data while putting down deep, permanent roots outside corporate platforms.
Our fellowship rests on classical liberal principles:

- Individual liberty and personal responsibility.
- Freedom of speech, conscience and association.
- Privacy of correspondence and private property.
- Free and open-source software (`100%` permissive licenses) and voluntary cooperation.
- Limited steward authority, written due process and equal protection for members who disagree with the founders.

Membership rests on trust, craft and conduct rather than corporate accounts or political conformity.
Every member receives a `you@pineroot.net` address for `git` commits, personal websites and business cards.

## Five sovereignty pillars

**Sovereignty, Fellowship and Free Software** govern every technical choice in this repository.
**Sovereignty comes from software architecture, not the physical location of a server.**

### 1. Civic charter, light-handed stewardship and right to fork

Members join through single-use `cw-invite:v0:` invite codes that collect zero personal data.
Governance launches with `1-of-1` founder-steward authority (`threshold: 1`) on `CharterLedger` to avoid day-one committee deadlock.
As long-term trust matures alongside multi-region hosts, `ROTATE_STEWARD` upgrades stewardship to `2-of-3` co-stewards.
`DueProcessLedger` bans political kickouts, operator servers have zero voting power and members can run `cw init-stewards --fork-from` to fork Pineroot in 10 minutes.

### 2. Cryptographic sovereignty

Members generate and hold their own Ed25519 signing keys and X25519 encryption keys on their own hardware.
Backup recovery splits across `2-of-3` trusted fellows using Shamir shares.
Relay operators store only unreadable encrypted envelopes and never see plaintext messages.

### 3. Infrastructure and data sovereignty

Pineroot launches on one `$5` public Linux VPS paired with one `$0` home NixOS server on ordinary cable, fiber, cellular or satellite CGNAT (`--outbound-only`).
As our fellowship grows, operators expand to US and European VPS hosts (`OVHcloud US` and `Hetzner Europe`) alongside the home server.
Community data lives in open `Hypercore` logs, `git bundle` feeds and encrypted `.cwbackup` snapshots instead of proprietary databases.

### 4. Institutional founder-independence

Members hold their own keys, local message logs, `git bundle` repos and free software separate from steward approval.
Automated founder-loss drills wipe the founding node completely so remaining members verify they can keep chatting, shipping code and inviting newcomers.
If a founder turns corrupt or vanishes permanently, `cw init-stewards --fork-from` lets members fork and plant a new digital commonwealth on any `$5` VPS in 10 minutes. Every member keeps their identity, roster and history.

### 5. Network sovereignty and optional anonymity by choice

Nodes punch direct encrypted UDP tunnels by numeric public key without DNS or router port forwarding.
Members can add optional Tor, I2P or Veilid routing later without changing their identity or charter history.

## Three operating rules

Three practical rules keep daily life simple for everyday fellows and open for builders.

### 1. One society, two ways to participate

Regular members join with one invite code and face zero personal-data forms or server chores.
Builders extend Pineroot in any language against eight plain JSON contracts in [capabilities-v0.json](../specs/capabilities-v0.json).

### 2. Identity separated from membership

Your personal cryptographic key, your Pineroot membership, per-app permissions and server operator rights stay separate.
Leaving, revoking an app or forking the network never erases a person's identity or breaks historical signatures.

### 3. Small foundation, member-built world

*"Adopt first, compose where necessary, build only where justified."*
Core `@commonwealth/*` packages cover invites, key recovery, transport and the capability SDK, while hosting providers remain replaceable resources rather than allegiances.
Members build and share tools over peer feeds without a corporate gatekeeper.

**Root access to your own identity. Deep roots. Your keys.**
