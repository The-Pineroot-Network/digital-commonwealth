# Principles and governance

<!-- BEGIN: SIMPLE

**Libertas · Communitas · Scientia** · *Planted 2026*

**Rooted in liberty.** Pineroot is a private network that no single company, server host or founder can own.

## What Pineroot stands for

Pineroot is an invitation-only, noncommercial network grounded in classical liberal principles: free speech, freedom of conscience, private correspondence and voluntary cooperation. People join through personal invites, so conversations stay candid.

Invites collect no personal data. Members may disagree openly with the founders or propose new rules without risking their identity or losing access to their past work.

## Five promises to every member

- **Invitation and fair treatment:** Members join through personal invites under written rules that forbid political kickouts.
- **You hold your own keys:** Your identity stays on your own computer while relay servers pass locked envelopes they cannot open.
- **Your history stays portable:** Conversations and shared projects live in open, portable files on your own hardware.
- **Right to fork:** Members can fork the network onto fresh hardware in ten minutes if leadership turns bad or disappears.
- **Direct connections:** Devices connect straight to one another over ordinary internet links.

## Simple for members, open for builders

Regular members paste one invite code into the local app and start talking. They never register a phone number or manage hosting.

Programmers can build new apps in any language that reads and writes JSON and share them directly across the network.

END: SIMPLE -->

**Libertas · Communitas · Scientia** · *Planted 2026*

**Rooted in liberty.**

## Who we are

The Pineroot Network is an invitation-only, noncommercial, community-supported and nonpartisan digital commonwealth.
The name "root" has two meanings. Members hold cryptographic root access to their own identity and data, and they put down permanent roots outside corporate platforms.
Pineroot rests on classical liberal principles:

- Individual liberty and personal responsibility.
- Freedom of speech, conscience and association.
- Privacy of correspondence and private property.
- Free and open-source software (100 percent permissive licenses) and voluntary cooperation.
- Limited steward authority, written due process and equal protection for members who disagree with the founders.

Membership depends on personal trust and conduct instead of corporate accounts or political conformity.

## Five pillars

### 1. Membership and stewards

Members join through single-use `cw-invite:v0:` invite codes that collect zero personal data.
Governance launches with 1-of-1 founder-steward authority (`threshold: 1`) on `CharterLedger` to avoid day-one committee deadlock.
As trust grows, `ROTATE_STEWARD` upgrades stewardship to 2-of-3 co-stewards.
`DueProcessLedger` bans political kickouts, and operator servers have no vote.

### 2. Member keys and recovery

Members generate and hold their own Ed25519 signing keys and X25519 encryption keys on their own hardware.
Backup recovery splits across 2-of-3 trusted friends using Shamir shares.
Relay operators store only encrypted envelopes they cannot read.

### 3. Hosts and data

Pineroot runs across independent public Linux bootstrap hosts paired with outbound-only private mirrors behind NAT, CGNAT or inbound firewalls (`--outbound-only`).
Operators distribute nodes across separate networks and jurisdictions.
Community data lives in open Hypercore logs, `git bundle` feeds and encrypted `.cwbackup` snapshots.

### 4. Founder independence

Members hold their own keys, local message logs, `git bundle` repos and free software separate from steward approval.
Automated founder-loss drills wipe the founding node completely, and the remaining members confirm they can keep chatting, shipping code and inviting newcomers.
If a founder turns corrupt or vanishes, `cw init-stewards --fork-from` lets members [fork the network](specifications.md) onto any Linux host in 10 minutes. Every member keeps their identity, roster and history.

### 5. Network transport and optional anonymity

Nodes punch direct encrypted UDP tunnels by numeric public key without DNS or router port forwarding.
Tor, I2P and Veilid adapters are not added yet. When they are, members keep their identity and membership history.

## Three operating rules

### 1. One network, two ways to take part

Regular members join with one invite code and never set up a server.
Builders extend Pineroot in any language that reads and writes JSON, against eight plain JSON contracts in [capabilities-v0.json](../specs/capabilities-v0.json).

### 2. Identity separated from membership

Your personal cryptographic key, your Pineroot membership, per-app permissions and server operator rights stay separate.
Leaving, revoking an app or forking the network never erases a person's identity or breaks historical signatures.

### 3. Small foundation, member-built world

*"Adopt first, compose where necessary, build only where justified."*
Core `@commonwealth/*` packages cover invites, key recovery, transport and the capability SDK.
Hosting providers stay replaceable.
Members build and share tools over `pear://` and `git bundle` feeds.

<!-- BEGIN: SHARED -->

**Root access to your own identity. Deep roots. Your keys.**

<!-- END: SHARED -->
