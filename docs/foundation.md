# Principles and governance

<!-- BEGIN: SIMPLE

**`LIBERTAS · COMMUNITAS · SCIENTIA`** · *Planted 2026 · A Digital Commonwealth*

**Rooted in liberty.** Pineroot is a private network where human freedom comes first and no single company, server host or founder can ever own the community.

## What Pineroot stands for

Pineroot is an invitation-only, noncommercial network grounded in classical liberal principles: free speech, freedom of conscience, private correspondence and voluntary cooperation. People join through personal trust so conversations stay candid and durable over the long term.

The network sells no ads, charges no subscription fees and collects zero personal data. Members may disagree openly with the founders or propose new rules without risking their identity or losing access to their past work.

## Five promises to every member

- **Invitation and fair treatment:** Members join through personal invites under written rules that forbid political kickouts and protect open disagreement with the founders.
- **You hold your own keys:** Your identity stays on your own computer while relay servers pass locked envelopes they can never open or read.
- **Your history stays portable:** Conversations and shared projects live in open, portable files on your own hardware.
- **Freedom to branch off together:** Members can fork the community onto fresh hardware in ten minutes if leadership ever turns bad or disappears.
- **Direct connection without exposure:** Devices connect straight to one another over ordinary internet links without exposing personal phone numbers or requiring domain registrations.

## Simple for members, open for builders

Regular members paste one invite code into the local app and start talking right away with zero server chores. You never register a phone number or manage hosting just to stay in touch with friends.

Programmers can also build new apps in any programming language and share them directly across the network. The same rules protect both everyday readers and independent toolmakers.

END: SIMPLE -->

**`LIBERTAS · COMMUNITAS · SCIENTIA`** · *Planted 2026 · A Digital Commonwealth*

**Rooted in liberty.** **The Pineroot Network** (**Pineroot**) separates its founding principles from its software architecture and hardware choices. Every technical rule exists to protect human liberty and keep the community independent of any single host or founder.

## Who we are

The Pineroot Network is an invitation-only, noncommercial, community-supported and nonpartisan digital commonwealth and independent builder network.
The name "root" carries two meanings here: members hold cryptographic root access to their own identity and data while putting down permanent roots outside corporate platforms.
Our network rests on classical liberal principles:

- Individual liberty and personal responsibility.
- Freedom of speech, conscience and association.
- Privacy of correspondence and private property.
- Free and open-source software (`100%` permissive licenses) and voluntary cooperation.
- Limited steward authority, written due process and equal protection for members who disagree with the founders.

Membership depends on personal trust and conduct instead of corporate accounts or political conformity.
Any member may criticize the founders or propose changes without losing their identity or historical work.

## Five sovereignty pillars

**Sovereignty, Community and Free Software** govern every technical choice in this repository.
**Sovereignty comes from software architecture, not the physical location of a server.**

### 1. Membership rules, light-handed stewardship and right to fork

Members join through single-use `cw-invite:v0:` invite codes that collect zero personal data.
Governance launches with `1-of-1` founder-steward authority (`threshold: 1`) on `CharterLedger` to avoid day-one committee deadlock.
As long-term trust matures alongside multi-region hosts, `ROTATE_STEWARD` upgrades stewardship to `2-of-3` co-stewards.
`DueProcessLedger` bans political kickouts, operator servers have zero voting power and members can run `cw init-stewards --fork-from` to fork Pineroot in 10 minutes.

### 2. Cryptographic sovereignty

Members generate and hold their own Ed25519 signing keys and X25519 encryption keys on their own hardware.
Backup recovery splits across `2-of-3` trusted members using Shamir shares.
Relay operators store only unreadable encrypted envelopes and never see plaintext messages.

### 3. Infrastructure and data sovereignty

Pineroot runs across independent public Linux bootstrap hosts paired with outbound-only private mirrors behind NAT, CGNAT or inbound firewalls (`--outbound-only`).
Operators distribute nodes across separate networks and jurisdictions so no single provider or outage controls the mesh.
Community data lives in open `Hypercore` logs, `git bundle` feeds and encrypted `.cwbackup` snapshots instead of proprietary databases.

### 4. Institutional founder-independence

Members hold their own keys, local message logs, `git bundle` repos and free software separate from steward approval.
Automated founder-loss drills wipe the founding node completely so remaining members verify they can keep chatting, shipping code and inviting newcomers.
If a founder turns corrupt or vanishes permanently, `cw init-stewards --fork-from` lets members fork and plant a new digital commonwealth on any Linux host in 10 minutes. Every member keeps their identity, roster and history.

### 5. Network sovereignty and optional anonymity by choice

Nodes punch direct encrypted UDP tunnels by numeric public key without DNS or router port forwarding.
Members can add optional Tor, I2P or Veilid routing later without changing their identity or membership history.

## Three operating rules

Three practical rules keep daily life simple for everyday members and open for builders.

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

<!-- BEGIN: SHARED -->

**Root access to your own identity. Deep roots. Your keys.**

<!-- END: SHARED -->
