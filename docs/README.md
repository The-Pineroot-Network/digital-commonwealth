# Documentation and roadmap

This index maps every document, specification and operator guide for **The Pineroot Network** (**Pineroot**, `pineroot.net`), an independent digital commonwealth built on the open `@commonwealth/*` stack.
Start with the [Front Page](../README.md) for a two-minute overview before reading the charter, architecture and runbooks below.

## Document map

| Document | Focus |
|---|---|
| [Front Page](../README.md) | Pineroot pitch, motto, five pillars, stack summary and quickstart |
| [Charter and Principles](foundation.md) | Classical liberal fellowship, five pillars, `1-of-1` to `2-of-3` stewardship and 10-minute right to fork |
| [System Architecture](architecture.md) | Four-layer P2P stack, phased 2-to-3 node topology, services, bridges and NixOS packaging |
| [Protocol Specifications](specifications.md) | Keys, invites, `1-of-1` to `2-of-3` steward ledger, `--fork-from`, `contact-bundle.json` and 8 capabilities |
| [Security and Drills](security-and-drills.md) | Zero server-count voting, phased VPS and home-ISP topology, four survival drills and onboarding check |
| [Gatehouse and Member Email](future-legacy-services.md) | Static `pineroot.net` gatehouse, `you@pineroot.net` zero-plaintext mail bridge and GitHub 6-shard CI mirror |
| [Capability Schema](../specs/capabilities-v0.json) | Language-agnostic 8-capability JSON schema for app builders |
| [JavaScript Workspace](../commonwealth/README.md) | JavaScript workspace layout, test commands and `cw` CLI usage |
| [Operator Deployment](../deploy/README.md) | NixOS `nixos-anywhere`, custom ISO, outbound home-ISP CGNAT and plain `systemd` operator setup |
| [Terraform Guardrails](../terraform/README.md) | GitHub `main` branch rulesets, `pineroot.net` Cloudflare edge and Resend DNS records |

### Suggested reading paths

- **Newcomers:** Read the [Front Page](../README.md) and [Charter and Principles](foundation.md).
- **Builders:** Read [System Architecture](architecture.md), [Protocol Specifications](specifications.md) and [capabilities-v0.json](../specs/capabilities-v0.json).
- **Operators:** Read [Security and Drills](security-and-drills.md) and [Operator Deployment](../deploy/README.md).

## Current status and active roadmap

Pineroot's core software and operator packaging are built and verified locally.
The next milestones verify live WAN and home-ISP resilience, ship the daily member client and `you@pineroot.net` mail bridge and confirm onboarding with real volunteers.

| Milestone | Status | Details |
|---|---|---|
| Tier 0 core (`@commonwealth/charter`, `@commonwealth/mesh`, `@commonwealth/sdk`, `cw`) | Complete | Passes `27/27` local tests covering keys, invites, `1-of-1` and `2-of-3` stewards, `--fork-from`, relays, backups and UDP daemon |
| Tier 1 member services (`ChannelsService`, `MailService`, `GitExchangeService`) | Complete | Passes `4/4` multi-node tests for encrypted rooms, `[INTERNAL-E2EE]` mail and `git bundle` sharing |
| Tier 2 optional bridges (`Urbit`, `Nostr`) | Complete | Passes `4/4` tests (`35/35` total across `commonwealth/`) for `%commonwealth` ship links and public posts |
| Operator packaging (`flake.nix`, `deploy/`) | Complete | Reproducible NixOS flake targets, outbound home-ISP profile and plain `systemd` installer |
| Six-shard portable CI ([scripts/run-shard.sh](../scripts/run-shard.sh)) | Complete | Runs `repo-integrity`, `infra-and-operator`, `charter-and-cli`, `mesh-and-drills`, `sdk` and `services-and-bridges` |
| Clearnet gatehouse (`pineroot.net`) and Terraform edge ([terraform/](../terraform/README.md)) | Complete | Live zero-JavaScript `pineroot.net` static site behind Cloudflare DNSSEC/TLS and Resend DKIM and SPF DNS records |
| Daily member client (`cw app`, `cw room`, `cw mail`, `cw git`) | Complete | Loopback-only `127.0.0.1` paper-and-pine browser UI and scriptable member CLI commands over `@commonwealth/sdk` |
| Live WAN and home-ISP drill | In progress | European NixOS operator live (`49737-49738/udp`) with verified Starlink charter replication; US VPS and home `--outbound-only` node next |
| Live `you@pineroot.net` mail bridge | Complete | Resend receiving MX (`receive.forge.rmta.net`), `inbound.pineroot.net` ACME TLS Svix webhook daemon (`commonwealth-mail-bridge`) and outbound Resend delivery in `cw app` |
| Three-person onboarding check | Queued | Verify zero-assistance onboarding with three consenting newcomers via `cw record-test12` |

### Recommended next steps

1. **Live WAN and home-ISP launch drill ([Issue #1](https://github.com/The-Pineroot-Network/digital-commonwealth/issues/1)):**
   Stand up `1` public `$5` NixOS VPS plus the `$0` home `--outbound-only` NixOS server (on ordinary cable, fiber, cellular or satellite CGNAT) for complete data survival.
   Verify live `Hypercore` mirroring, `git bundle` sync and encrypted SSH `.cwbackup` pulls, then expand to `OVHcloud US` + `Hetzner Europe` + home server for cross-region live failover and lower latency.

2. **Daily member client and `you@pineroot.net` mail bridge:**
   Ship the daily terminal or `127.0.0.1` client over `@commonwealth/sdk` so members can chat, read mail and sync Git repositories directly.
   Wire the zero-plaintext-at-rest `X25519` inbound and Resend outbound mail bridge ([future-legacy-services.md](future-legacy-services.md)).

3. **Three-person onboarding usability check ([Issue #2](https://github.com/The-Pineroot-Network/digital-commonwealth/issues/2)):**
   Verify zero-assistance onboarding with three consenting newcomers via `cw record-test12`.

## Open questions and historical archive

Long-term multi-operator hosting diversity, legal structure and permanent member applications remain open.
Historical pre-cutover platform research and prototype trials are archived at Git tag `archive/founding-research-v0` and summarized in [Why We Picked This Stack](https://gist.github.com/a-schaefers/bec5ba1ca584ac6e1d40f73421bf6a88).

### Local documentation checks

Verify Markdown links and repository integrity before opening a pull request:

```bash
python3 -B tests/tools/check_markdown_links.py
python3 -B tests/tools/check_repo_docs.py
```

**Deep roots. Your keys. Make the infrastructure disposable.**
