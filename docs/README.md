# Documentation and roadmap

<!-- BEGIN: SIMPLE

## Where Pineroot stands today

Invited members can join from their own computers, talk in private rooms and share software repositories directly with peers.

Members can also exchange private internal mail, send and receive everyday `@pineroot.net` email through the mail bridge, use WireGuard VPN exit gateways on phones or laptops and run the Pineroot browser app on their own computer.

## What we are working on next

- **First-time member walkthroughs:** Watch non-technical friends join without coaching.
- **Shared co-steward leadership:** Grow from single-founder launch stewardship to 2-of-3 co-stewards as trusted long-term members settle in.

Long-term hosting diversity, legal structure and permanent membership applications remain open.

END: SIMPLE -->

## Document map

| Document | Focus |
|---|---|
| [Front page](../README.md) | Overview, five pillars, operating rules, module table and quickstart |
| [Principles and governance](foundation.md) | Classical liberal principles, five pillars, 1-of-1 to 2-of-3 stewardship and the 10-minute right to fork |
| [System architecture](architecture.md) | Four-layer P2P stack, distributed operator topology, services, bridges and NixOS packaging |
| [Protocol and capability specifications](specifications.md) | Keys, invites, 1-of-1 to 2-of-3 steward ledger, `--fork-from`, `contact-bundle.json` and 8 capabilities |
| [Security model and survival drills](security-and-drills.md) | Trust boundaries, server voting, public bootstrap and outbound-only mirror separation, four survival drills and onboarding check |
| [Clearnet gatehouse, mail bridge and VPN exit](future-legacy-services.md) | Static `pineroot.net` gatehouse, two-lane `you@pineroot.net` mail bridge, WireGuard VPN exit gateway and GitHub six-shard CI mirror |
| [Capability schema](../specs/capabilities-v0.json) | Language-agnostic 8-capability JSON schema for app builders |
| [JavaScript workspace](../commonwealth/README.md) | JavaScript workspace layout, test commands and `cw` CLI usage |
| [Operator deployment](../deploy/README.md) | NixOS `nixos-anywhere`, custom ISO, outbound-only CGNAT mirrors and plain `systemd` operator setup |
| [Terraform guardrails](../terraform/README.md) | GitHub `main` branch rulesets, `pineroot.net` Cloudflare edge and Resend DNS records |

### Suggested reading paths

- **Newcomers:** Read the [front page](../README.md) and [Principles and governance](foundation.md).
- **Builders:** Read [System architecture](architecture.md), [Protocol and capability specifications](specifications.md) and [capabilities-v0.json](../specs/capabilities-v0.json).
- **Operators:** Read [Security model and survival drills](security-and-drills.md) and [Operator deployment](../deploy/README.md).

## Status and roadmap

| Milestone | Status | Details |
|---|---|---|
| Tier 0 core (`@commonwealth/charter`, `@commonwealth/mesh`, `@commonwealth/sdk`, `cw`) | Complete | Multi-node test suites covering keys, invites, 1-of-1 and 2-of-3 stewards, `--fork-from`, relays, backups and the raw-UDP operator daemon |
| Tier 1 member services (`ChannelsService`, `MailService`, `GitExchangeService`) | Complete | Multi-node tests for encrypted rooms, `[INTERNAL-E2EE]` mail and chunked `git bundle` sharing |
| Tier 2 optional bridges (Urbit, Nostr, Resend) | Complete | Automated tests covering `%commonwealth` ship links, BIP-340 public posts and the zero-plaintext `pineroot.net` mail bridge |
| Operator packaging (`flake.nix`, `deploy/`) | Complete | Reproducible NixOS flake targets, outbound-only mirror profile and plain `systemd` installer |
| Six-shard portable CI ([scripts/run-shard.sh](../scripts/run-shard.sh)) | Complete | Runs `repo-integrity`, `infra-and-operator`, `charter-and-cli`, `mesh-and-drills`, `sdk` and `services-and-bridges` |
| Clearnet gatehouse (`pineroot.net`) and Terraform edge ([terraform/](../terraform/README.md)) | Complete | Static `pineroot.net` site with Overview and Technical reading modes, behind Cloudflare DNSSEC and TLS, plus Resend DKIM and SPF DNS records |
| Daily member client (`cw app`, `cw room`, `cw mail`, `cw git`) | Complete | Loopback-only `127.0.0.1` browser UI and scriptable member CLI commands over `@commonwealth/sdk` |
| Operator mesh | Complete | Distributed NixOS bootstrap hosts and outbound-only private mirrors with rendezvous failover, P2P `git bundle` sync and automated `Persistent=true` `.cwbackup` replication |
| `you@pineroot.net` mail bridge | Complete | Inbound Resend MX, ACME TLS Svix webhook daemon (`commonwealth-mail-bridge`) sealing to member X25519 keys in RAM, authenticated `POST /v1/outbound` relay (`--enable-outbound-relay`) and `cw mail` / `cw app` relay delivery |
| WireGuard VPN exit gateway | Complete | Charter-backed `commonwealth-vpn-gateway` (`nix/vpn-gateway-module.nix`), `vpn:exit` subkey enrollment over HyperDHT or TLS, `cw vpn` CLI and `cw app` QR setup |
| Three-person onboarding check | Queued | Verify zero-assistance onboarding with three consenting newcomers via `cw record-test12` |
| Co-steward threshold upgrade | Queued | Expand stewardship from 1-of-1 founder launch governance to 2-of-3 co-stewards via `ROTATE_STEWARD` as trusted long-term members join |

## Open questions and historical archive

Long-term multi-operator hosting diversity, legal structure and permanent member applications remain open.
Historical pre-cutover platform research and prototype trials are archived at Git tag `archive/founding-research-v0`.

### Local documentation checks

Run these two checks before opening a pull request:

```bash
python3 -B tests/tools/check_markdown_links.py
python3 -B tests/tools/check_repo_docs.py
```

<!-- BEGIN: SHARED -->

**Deep roots. Your keys. Make the infrastructure disposable.**

<!-- END: SHARED -->
