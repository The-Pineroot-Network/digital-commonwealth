# Documentation and roadmap

This index maps every document, specification and operator guide for **The Pineroot Network** (**Pineroot**, `pineroot.net`), an independent digital commonwealth built on the open `@commonwealth/*` stack.
Start with the [Front Page](../README.md) for a two-minute overview before reading our principles, architecture and runbooks below.

<!-- BEGIN: SIMPLE

A guide to where Pineroot stands today, what the network is working on next and where to read further across our principles and documentation.

## Where Pineroot stands today

Pineroot is live and working. Invited members can join from their own computers, talk in private rooms and share software repositories directly with peers.

Members can also exchange private internal mail, send and receive everyday `@pineroot.net` email with the outside world and use the local paper-and-pine browser app.

## What we are working on next

- **First-time member walkthroughs:** Watch non-technical friends join without coaching so we can smooth out any rough edges in setup.
- **Shared co-steward leadership:** Grow from single-founder launch stewardship to a shared council as trusted long-term members settle in.
- **Open network questions:** Long-term hosting diversity, legal structure and permanent membership applications remain open.

END: SIMPLE -->

## Document map

| Document | Focus |
|---|---|
| [Front Page](../README.md) | Pineroot pitch, motto, five pillars, stack summary and quickstart |
| [Principles and Governance](foundation.md) | Classical liberal principles, five pillars, `1-of-1` to `2-of-3` stewardship and 10-minute right to fork |
| [System Architecture](architecture.md) | Four-layer P2P stack, distributed operator topology, services, bridges and NixOS packaging |
| [Protocol Specifications](specifications.md) | Keys, invites, `1-of-1` to `2-of-3` steward ledger, `--fork-from`, `contact-bundle.json` and 8 capabilities |
| [Security and Drills](security-and-drills.md) | Zero server-count voting, public bootstrap and outbound-only mirror separation, four survival drills and onboarding check |
| [Gatehouse and Member Email](future-legacy-services.md) | Static `pineroot.net` gatehouse, `you@pineroot.net` zero-plaintext mail bridge and GitHub 6-shard CI mirror |
| [Capability Schema](../specs/capabilities-v0.json) | Language-agnostic 8-capability JSON schema for app builders |
| [JavaScript Workspace](../commonwealth/README.md) | JavaScript workspace layout, test commands and `cw` CLI usage |
| [Operator Deployment](../deploy/README.md) | NixOS `nixos-anywhere`, custom ISO, outbound-only CGNAT mirrors and plain `systemd` operator setup |
| [Terraform Guardrails](../terraform/README.md) | GitHub `main` branch rulesets, `pineroot.net` Cloudflare edge and Resend DNS records |

### Suggested reading paths

- **Newcomers:** Read the [Front Page](../README.md) and [Principles and Governance](foundation.md).
- **Builders:** Read [System Architecture](architecture.md), [Protocol Specifications](specifications.md) and [capabilities-v0.json](../specs/capabilities-v0.json).
- **Operators:** Read [Security and Drills](security-and-drills.md) and [Operator Deployment](../deploy/README.md).

## Current status and active roadmap

Pineroot's core software, multi-region operator mesh (distributed public bootstrap hosts paired with outbound-only private mirrors), daily member client and zero-plaintext `you@pineroot.net` mail bridge are live and verified.
The next milestone confirms zero-assistance onboarding with three consenting volunteers before opening broader stewardship.

| Milestone | Status | Details |
|---|---|---|
| Tier 0 core (`@commonwealth/charter`, `@commonwealth/mesh`, `@commonwealth/sdk`, `cw`) | Complete | Multi-node test suites covering keys, invites, `1-of-1` and `2-of-3` stewards, `--fork-from`, relays, backups and the raw-UDP operator daemon |
| Tier 1 member services (`ChannelsService`, `MailService`, `GitExchangeService`) | Complete | Multi-node tests for encrypted rooms, `[INTERNAL-E2EE]` mail and chunked `git bundle` sharing |
| Tier 2 optional bridges (`Urbit`, `Nostr`, `Resend`) | Complete | Automated tests covering `%commonwealth` ship links, BIP-340 public posts and the zero-plaintext `pineroot.net` mail bridge |
| Operator packaging (`flake.nix`, `deploy/`) | Complete | Reproducible NixOS flake targets, outbound-only mirror profile and plain `systemd` installer |
| Six-shard portable CI ([scripts/run-shard.sh](../scripts/run-shard.sh)) | Complete | Runs `repo-integrity`, `infra-and-operator`, `charter-and-cli`, `mesh-and-drills`, `sdk` and `services-and-bridges` |
| Clearnet gatehouse (`pineroot.net`) and Terraform edge ([terraform/](../terraform/README.md)) | Complete | Live zero-tracker `pineroot.net` static site (Overview and Technical reading modes) behind Cloudflare DNSSEC/TLS and Resend DKIM and SPF DNS records |
| Daily member client (`cw app`, `cw room`, `cw mail`, `cw git`) | Complete | Loopback-only `127.0.0.1` paper-and-pine browser UI and scriptable member CLI commands over `@commonwealth/sdk` |
| Multi-region operator mesh | Complete | Distributed NixOS bootstrap hosts and outbound-only private mirrors with verified live failover, P2P `git bundle` sync and automated `Persistent=true` `.cwbackup` replication |
| Live `you@pineroot.net` mail bridge | Complete | Inbound Resend MX, ACME TLS Svix webhook daemon (`commonwealth-mail-bridge`) sealing to member `X25519` keys in RAM and outbound Resend delivery in `cw app` |
| Three-person onboarding check | Queued | Verify zero-assistance onboarding with three consenting newcomers via `cw record-test12` |

### Recommended next steps

1. **Newcomer onboarding usability check:**
   Verify zero-assistance onboarding with three consenting newcomers via `cw record-test12`.

2. **Co-steward `2-of-3` threshold upgrade and independent operator growth:**
   Expand stewardship from `1-of-1` founder launch governance to `2-of-3` co-stewards via `ROTATE_STEWARD` as trusted long-term members join.

## Open questions and historical archive

Long-term multi-operator hosting diversity, legal structure and permanent member applications remain open.
Historical pre-cutover platform research and prototype trials are archived at Git tag `archive/founding-research-v0`.

### Local documentation checks

Verify Markdown links and repository integrity before opening a pull request:

```bash
python3 -B tests/tools/check_markdown_links.py
python3 -B tests/tools/check_repo_docs.py
```

<!-- BEGIN: SHARED -->

**Deep roots. Your keys. Make the infrastructure disposable.**

<!-- END: SHARED -->
