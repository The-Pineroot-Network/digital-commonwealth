# Clearnet gateway, CI hosting and deferred legacy services

**Status:** Locked-in clearnet signpost, CI hosting and deferred Tier 3 gateway architecture. GitHub stays the public clearnet code mirror and 7-shard Actions CI engine ([scripts/run-shard.sh](../scripts/run-shard.sh)), backed by P2P `GitExchangeService` `git bundle` replication for a sub-15-minute Forgejo exit. When a human vanity domain or opt-in external `[EXTERNAL-UNENCRYPTED-GATEWAY]` email bridge activates later, the locked-in default pairs **Cloudflare Registrar + Free DNS** with **Amazon SES**. Option B (`Njalla` plus self-hosted NixOS `services.nsd` and loopback `services.unbound`) stays documented if registrar billing anonymity ever outweighs external SMTP deliverability. Deployment of any domain or SMTP relay remains deferred behind [Issue #1](https://github.com/a-schaefers/digital-commonwealth/issues/1) and the interactive member client. Long-term multi-operator hosting diversity, legal structure and permanent member applications remain open; no exclusive hosting provider, legal structure or permanent member application has been selected.

**Companion documents:** [Architecture and Document Index](README.md) · [01 — Philosophical and Technical Foundation](digital-commonwealth-foundation.md) · [02 — Platform and Launch Requirements](digital-commonwealth-platform-requirements.md) · [04 — Threat Model and Architectural Invariants](digital-commonwealth-threat-model.md) · [08 — Reference Deployment Specification](digital-commonwealth-reference-deployment.md) · [09 — Community Services Architecture and Implementation Roadmap](digital-commonwealth-services-roadmap.md) · [10 — Monorepo, Portable CI and Replaceable Bootstrap Infrastructure](../adr/0002-monorepo-portable-ci-and-bootstrap-infrastructure.md) · [11 — Infrastructure Portability, Simplicity and Deployment Architecture Research](../research/digital-commonwealth-infrastructure-portability-research.md) · [12 — Host-Network Linux Operator Packaging and Serverless Tier Removal](../adr/0003-host-network-linux-operators-and-serverless-removal.md)

## 1. Architectural boundary: the clearnet signpost versus the P2P network

The Digital Commonwealth draws a strict boundary between its disposable clearnet front porch and the sovereign peer-to-peer house inside. Public Git mirrors, free CI runners, vanity domain landing pages and optional legacy SMTP relays sit on the clearnet signpost. Active peer coordination runs inside the encrypted mesh on `HyperDHT`, `Hyperswarm`, `Hypercore`, the `Ed25519` 2-of-3 charter and `cw-invite:v0:` numeric tokens.

Using free or at-cost commodity platforms (`GitHub`, `Cloudflare Registrar/DNS` and `Amazon SES`) strictly on the clearnet signpost fits [01 — Philosophical and Technical Foundation](digital-commonwealth-foundation.md) (§II–§III: *"Hosting providers are resources, not allegiances"*). That separation holds only when three invariants stay intact:

1. **Zero secrets on clearnet vendors:** No member private keys, charter authorities or internal `[INTERNAL-E2EE]` correspondence ever touch GitHub, Cloudflare or AWS.
2. **DNS-free active peering:** Active members connect through cached numeric IPv4 and IPv6 `ContactBundle` endpoints. `ContactBundle` verification rejects DNS hostnames (`DNS_HOSTNAME_FORBIDDEN`), so losing a domain or GitHub organization causes zero P2P downtime.
3. **Sub-15-minute mesh exit:** Repository history and CI scripts replicate inside the P2P mesh via `GitExchangeService` `git bundle` feeds and [scripts/run-shard.sh](../scripts/run-shard.sh) ([10 — ADR 0002](../adr/0002-monorepo-portable-ci-and-bootstrap-infrastructure.md)). Operators can leave any clearnet vendor in under 15 minutes.

## 2. Locked-in GitHub mirror and 7-shard CI policy

Moving off GitHub before a builder community establishes critical mass hurts adoption and strains volunteer servers. The Digital Commonwealth locks in GitHub as its public clearnet code mirror and free 7-shard Actions CI engine ([.github/workflows/ci.yml](../.github/workflows/ci.yml)). Running `ubuntu-latest` CI jobs keeps `$5` operator VPS RAM and CPU focused on live `HyperDHT` traffic rather than `nix build` workloads. Meanwhile, [scripts/run-shard.sh](../scripts/run-shard.sh) and `GitExchangeService` `git bundle` replication guarantee a sub-15-minute exit to self-hosted Forgejo if GitHub ever changes terms.

| Dimension | Keep GitHub mirror and free 7-shard Actions CI | Move early to self-hosted Forgejo and Woodpecker or Hydra CI |
|---|---|---|
| Public discovery and code audit | Public code stays visible where indie builders discover, audit and fork repositories | Hides public code from indie hackers who audit and discover projects on GitHub |
| Compute and VPS RAM cost | `$0/month` unlimited `ubuntu-latest` minutes for public repos (7 parallel VMs per PR) | Burns CPU and `2` to `4 GB` RAM during `nix build` runs on `$5` operator VPS nodes needed for live `HyperDHT` UDP traffic |
| Untrusted PR execution risk | GitHub isolates untrusted pull-request code inside ephemeral Microsoft-hosted VMs | Forces volunteer operators to sandbox untrusted pull-request code execution on their own servers |
| Lock-in and exit readiness | Zero lock-in: `scripts/run-shard.sh` holds all CI logic, and `GitExchangeService` replicates signed `git bundle` snapshots onto the home dedicated NixOS server | Immediate independence from GitHub, paired with high day-one sysadmin maintenance |

GitHub remains the locked-in public mirror and primary CI runner while the network grows. Self-hosted `Forgejo` paired with a 15-line webhook runner calling [scripts/run-shard.sh](../scripts/run-shard.sh) stays ready as a cold escape hatch rather than a day-one maintenance chore.

## 3. Clearnet signpost domain, DNS and legacy SMTP gateway design

### Clarifying AWS Route 53 versus Amazon SES

Operators sometimes confuse Route 53 with email delivery. **Amazon Route 53** is strictly a DNS hosting service (`$0.50/month` per hosted zone plus query fees) and does **not** send or receive SMTP email. **Amazon SES (Simple Email Service)** is AWS's SMTP relay (`$0.10 per 1,000` emails) with managed DKIM signing and high IP reputation.

When a domain already sits on Cloudflare, Cloudflare DNS costs `$0/month`. Paying for Route 53 adds redundant cost and extra configuration. Amazon SES handles SMTP delivery through three DNS records (`TXT` or `CNAME` DKIM and `MX`) placed directly in Cloudflare DNS.

### Comparing three clearnet gateway options

| Option | Cost | SMTP inbox deliverability (Gmail and Outlook) | Operator identity privacy | Maintenance burden | Best fit |
|---|---|---|---|---|---|
| **Option A: Commodity Clearnet Gateway** (`Cloudflare Registrar + Free DNS` + `Amazon SES`) | `~$10/year` wholesale ICANN domain (`$0` markup), `$0` anycast DNS, `$0.10` per `1,000` SES emails | High: avoids VPS port `25` restrictions and raw-IP spam filtering on Gmail and Microsoft Outlook | Low to medium: public WHOIS is redacted, yet real-world billing identity sits on Cloudflare and AWS | Low: three static DNS records and managed DKIM | Reliable low-cost vanity URL plus external SMTP notifications |
| **Option B: Privacy-Shielded Clearnet Gateway** (`Njalla` domain + self-hosted `NSD` and `Unbound` on NixOS) | `~€15` to `€30/year` registrar fee plus `$0` extra on `OVHcloud US` and `Hetzner Europe` hosts | Poor on raw VPS IPs without an external relay: new `$5` VPS IPs often hit port `25` blocks or Gmail/Outlook spam folders | High: shields personal operator names from registrar billing and WHOIS records; accepts cryptocurrency | Medium to high: manage zone files, DNSSEC keys, RRL and outbound mail reputation | Operators prioritizing registrar billing anonymity over external SMTP delivery |
| **Option C: Zero Clearnet Domain** (GitHub `README.md` + `cw-invite:v0:` numeric invites) | `$0/year` | Not applicable (internal `[INTERNAL-E2EE]` `MailService` only) | Maximum clearnet isolation: zero registrar accounts or DNS zones | Zero | Founding cohort validation and daily DNS-free operation |

**Option A (`Cloudflare Registrar + Free DNS` paired with `Amazon SES`)** is the locked-in default design whenever a vanity domain or opt-in external email relay activates later. New `$5` VPS IPs on OVH and Hetzner often have port `25` blocked and get spam-foldered by Gmail and Microsoft Outlook even with valid `SPF`, `DKIM` and `DMARC`. Skipping AWS Route 53 avoids redundant DNS fees, while Amazon SES (`$0.10` per `1,000` emails via three DKIM and MX DNS records) bypasses raw VPS IP reputation problems.

Zero member keys, zero charter state and zero internal `[INTERNAL-E2EE]` mail ever touch Cloudflare or AWS. **Option B (`Njalla` plus self-hosted NixOS `services.nsd` and loopback `services.unbound`)** stays documented if registrar billing anonymity ever outweighs external SMTP deliverability.

Under Option B, once `OVHcloud US` (`ns1`) and `Hetzner Europe` (`ns2`) run, both NixOS hosts satisfy RFC 2182 two-ASN authoritative DNS diversity. [flake.nix](../flake.nix) can compile identical static zone files directly into `services.nsd` on public `53/udp` and `53/tcp` with Response Rate Limiting enabled and zero `AXFR` plumbing. Operators must bind `services.unbound` strictly to `127.0.0.1` and `::1`, talking directly to DNS root hints with QNAME minimization and DNSSEC validation to prevent UDP amplification abuse.

Internal member-to-member correspondence runs end-to-end encrypted over `Hyperswarm` and `BlindMirrorStore` (`MailService` `[INTERNAL-E2EE]`) and never routes over SMTP or DNS `MX` lookups. Any future Tier 3 external SMTP gateway ([09 §3](digital-commonwealth-services-roadmap.md)) stays strictly opt-in per member with mandatory `[EXTERNAL-UNENCRYPTED-GATEWAY]` warnings and zero silent downgrade.

## 4. Locked-in phased execution plan

1. **Stage 1 (Now: Issue #1 WAN drill and interactive member client):** Spend `$0` and zero hours on domains or SMTP. Use GitHub as the public clearnet mirror and free 7-shard Actions CI runner ([scripts/run-shard.sh](../scripts/run-shard.sh)), onboard peers via `cw-invite:v0:` numeric tokens and run `[INTERNAL-E2EE]` `MailService`.
2. **Stage 2 (Deferred until needed: optional clearnet signpost and legacy email bridge):** Activate a domain only after daily DNS-free operation runs smoothly and a vanity URL or opt-in `[EXTERNAL-UNENCRYPTED-GATEWAY]` relay adds value. The locked-in default uses **Cloudflare Registrar + Free DNS** (`~$10/year` wholesale, skipping Route 53) paired with **Amazon SES** (`$0.10` per `1,000` emails) with zero member keys or `[INTERNAL-E2EE]` mail on either vendor. Retain **Option B** (`Njalla` plus self-hosted `services.nsd` and `services.unbound`) only if registrar billing anonymity outweighs SMTP deliverability.
3. **Stage 3 (Optional self-hosted `NSD` and `Unbound` later):** Move authoritative DNS onto `OVHcloud US` (`ns1`) and `Hetzner Europe` (`ns2`) via [flake.nix](../flake.nix) `services.nsd` only if third-party DNS query privacy becomes a priority.

**Keep the clearnet signpost disposable; run the peer network without domains, registries or cloud lock-in.**
