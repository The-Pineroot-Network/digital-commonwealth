# Clearnet signpost and deferred legacy gateways

The Digital Commonwealth keeps public web infrastructure strictly outside the peer-to-peer network. You can replace or delete the clearnet signpost at any moment without affecting member rooms, private mail or code replication.

## Clearnet signpost versus the peer network

The peer network runs without domain names, cloud accounts or central servers. Public Git mirrors, free CI runners, optional vanity landing pages and opt-in external email relays sit strictly on the disposable clearnet front porch under three rules:

1. **Zero secrets on cloud hosts:** Member private keys, charter ledgers and `[INTERNAL-E2EE]` mail never reside on third-party cloud providers.
2. **DNS-free mesh peering:** Nodes inside the mesh peer exclusively through signed numeric `contact-bundle.json` records on `49737/udp` ([specifications.md](specifications.md)).
3. **Sub-15-minute exit path:** Every clearnet mirror remains replaceable within 15 minutes using `GitExchangeService` `git bundle` feeds and [run-shard.sh](../scripts/run-shard.sh).

## GitHub mirror and six-shard CI

GitHub is our public clearnet code mirror where indie builders inspect source files and open pull requests. Free `ubuntu-latest` GitHub Actions runners execute all six parallel test shards via [run-shard.sh](../scripts/run-shard.sh):

- **Repo and operator checks:** `repo-integrity` and `infra-and-operator` validate links, schemas, NixOS packaging and operator scripts.
- **Core and app checks:** `charter-and-cli`, `mesh-and-drills`, `sdk` and `services-and-bridges` exercise the JavaScript runtime and four survival drills.

### Why we offload CI from operator nodes

Offloading CI to GitHub Actions keeps `$5` operator VPS RAM and CPU dedicated to live `HyperDHT` UDP traffic instead of heavy `nix build` jobs. GitHub hosts zero runtime secrets, private keys or member data.

### Fifteen-minute Forgejo exit

`GitExchangeService` continuously replicates signed `git bundle` snapshots onto the home dedicated NixOS server. If GitHub ever changes terms, operators can point `git push` and run the exact same shards on self-hosted Forgejo in under 15 minutes:

```bash
./scripts/run-shard.sh repo-integrity
./scripts/run-shard.sh infra-and-operator
./scripts/run-shard.sh charter-and-cli
./scripts/run-shard.sh mesh-and-drills
./scripts/run-shard.sh sdk
./scripts/run-shard.sh services-and-bridges
```

## Deferred domain and external SMTP bridge

Clearnet domain and email spending follows a strict two-stage schedule tied to real operational milestones.

### Now (Stage 1)

Stage 1 covers the live WAN and Starlink drill ([Issue #1](https://github.com/a-schaefers/digital-commonwealth/issues/1)), daily member client rollout and the three-person onboarding check ([Issue #2](https://github.com/a-schaefers/digital-commonwealth/issues/2)).
Operators launch on one public `$5` NixOS VPS plus the home Starlink `--outbound-only` NixOS server for full data survival.
As the community grows, they expand to the three-node multi-region setup (`OVHcloud US` + `Hetzner Europe` + home Starlink server) for live failover and lower cross-region latency:

- **Zero domain spend:** Operators spend `$0` on domain names, DNS zones or SMTP relays.
- **Native onboarding:** Stewards admit newcomers with single-use `cw-invite:v0:` tokens and signed `contact-bundle.json` files.
- **Encrypted mail only:** Members exchange private correspondence exclusively through `[INTERNAL-E2EE]` `MailService`.

### Later if needed (Stage 2)

- **Trigger milestone:** Vanity URLs and opt-in `[EXTERNAL-UNENCRYPTED-GATEWAY]` email bridges wait until daily DNS-free client operation runs smoothly.
- **Locked-in clearnet default:** Our default pairs **Cloudflare Registrar + Free DNS** (`~$10/year` wholesale) with **Amazon SES** (`$0.10` per `1,000` emails via three DKIM and MX DNS records).
- **Why Amazon SES without Route 53:** Amazon SES is AWS's high-deliverability SMTP relay that bypasses `$5` VPS port-25 blocks and Gmail or Outlook spam filtering. Paid AWS Route 53 DNS is skipped because Cloudflare DNS is free.

### Billing-privacy fallback

- **Anonymous registrar option:** Operators may decide that registrar billing anonymity outweighs external SMTP inbox deliverability and register a domain through `Njalla` instead.
- **Authoritative NixOS DNS:** Static authoritative zones run on NixOS `services.nsd` across `OVHcloud US` and `Hetzner Europe` without third-party DNS panels.
- **Loopback resolver:** Local DNS resolution runs on NixOS `services.unbound` bound strictly to `127.0.0.1` and `::1`.

## Clearnet signpost policy rules

Any future landing page or external email bridge follows four strict boundaries from [foundation.md](foundation.md) and [security-and-drills.md](security-and-drills.md):

- **Explicit downgrade labeling:** External email bridges always mark outbound and inbound messages as `[EXTERNAL-UNENCRYPTED-GATEWAY]` so members never confuse legacy SMTP with internal AEAD mail.
- **No core dependency:** Removing the domain name or SMTP relay never stops existing members from peering, chatting or recovering keys.
- **No paid static hosting:** Optional landing pages use static artifacts verified by `sha256-bundle-manifest-v0` rather than rented application servers.
- **No member directory exposure:** Public web pages never list member rosters, active IP endpoints or private room keys.

**Keep the clearnet signpost disposable and keep the peer mesh independent.**
