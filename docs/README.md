# Documentation and roadmap

This index maps every document, specification and operator guide in the repository.
Start with the [Front Page](../README.md) for a quick overview before reading the charter, architecture and runbooks below.

## Document map

| Document | Focus |
|---|---|
| [Front Page](../README.md) | Newcomer overview, five pillars, stack summary and quickstart |
| [Charter and Principles](foundation.md) | Classical liberal principles, five pillars, founder-steward governance and 10-minute right to fork |
| [System Architecture](architecture.md) | Four-layer P2P stack, phased 2-to-3 node topology, services, bridges and NixOS packaging |
| [Protocol Specifications](specifications.md) | Keys, invites, `1-of-1` to `2-of-3` steward ledger, `--fork-from`, `contact-bundle.json` and 8 capabilities |
| [Security and Drills](security-and-drills.md) | Zero server-count voting, phased Starlink and VPS topology, four survival drills and onboarding check |
| [Clearnet Signpost Policy](future-legacy-services.md) | Disposable clearnet signpost, GitHub 6-shard CI mirror and deferred Cloudflare DNS plus Amazon SES bridge |
| [Capability Schema](../specs/capabilities-v0.json) | Language-agnostic 8-capability JSON schema for app builders |
| [JavaScript Workspace](../commonwealth/README.md) | JavaScript workspace layout, test commands and `cw` CLI usage |
| [Operator Deployment](../deploy/README.md) | NixOS `nixos-anywhere`, custom ISO, Starlink CGNAT and plain `systemd` operator setup |
| [Terraform Guardrails](../terraform/README.md) | GitHub `main` branch rulesets and secret-scanning guardrails |

### Suggested reading paths

- **Newcomers:** Read the [Front Page](../README.md) and [Charter and Principles](foundation.md).
- **Builders:** Read [System Architecture](architecture.md), [Protocol Specifications](specifications.md) and [capabilities-v0.json](../specs/capabilities-v0.json).
- **Operators:** Read [Security and Drills](security-and-drills.md) and [Operator Deployment](../deploy/README.md).

## Current status and active roadmap

Core software and operator packaging are built and verified locally.
The remaining steps test live WAN and Starlink resilience, ship a daily client and verify onboarding with real volunteers.

| Milestone | Status | Details |
|---|---|---|
| Tier 0 core (`@commonwealth/charter`, `@commonwealth/mesh`, `@commonwealth/sdk`, `cw`) | Complete | Passes `27/27` local tests covering keys, invites, `1-of-1` and `2-of-3` stewards, `--fork-from`, relays, backups and UDP daemon |
| Tier 1 member services (`ChannelsService`, `MailService`, `GitExchangeService`) | Complete | Passes `4/4` multi-node tests for encrypted rooms, `[INTERNAL-E2EE]` mail and `git bundle` sharing |
| Tier 2 optional bridges (`Urbit`, `Nostr`) | Complete | Passes `4/4` tests (`35/35` total across `commonwealth/`) for `%commonwealth` ship links and public posts |
| Operator packaging (`flake.nix`, `deploy/`) | Complete | Reproducible NixOS flake targets, Starlink outbound profile and plain `systemd` installer |
| Six-shard portable CI ([scripts/run-shard.sh](../scripts/run-shard.sh)) | Complete | Runs `repo-integrity`, `infra-and-operator`, `charter-and-cli`, `mesh-and-drills`, `sdk` and `services-and-bridges` |
| Live WAN and Starlink drill | Next | Launch 1 public `$5` NixOS VPS plus home Starlink `--outbound-only` server, then expand to 3-node failover |
| Interactive daily member client | Queued | Terminal client or local `127.0.0.1` UI built over `@commonwealth/sdk` |
| 3-person onboarding check and clearnet signpost | Deferred | Runs after daily DNS-free peering works smoothly between founding members |

### Next steps

1. **Live WAN and Starlink drill ([Issue #1](https://github.com/a-schaefers/digital-commonwealth/issues/1)):**
   Launch on one public `$5` NixOS VPS (`49737/udp`) paired with the `$0` home dedicated NixOS server behind Starlink CGNAT (`--outbound-only`).
   Verify live `Hypercore` mirroring, `git bundle` sync and encrypted SSH `.cwbackup` pulls between those two nodes.
   Expand to the three-node multi-region setup (`OVHcloud US` + `Hetzner Europe` + home Starlink server) as the community grows and run all four survival drills.

2. **Interactive daily member client:**
   Ship a daily terminal client or local `127.0.0.1` UI over `@commonwealth/sdk`.
   Use it for encrypted rooms, private `[INTERNAL-E2EE]` mail and `git bundle` code sharing.

3. **Onboarding usability check and deferred signpost:**
   Run the 3-person consenting onboarding check ([Issue #2](https://github.com/a-schaefers/digital-commonwealth/issues/2)) when ready.
   Keep optional clearnet domains and external SMTP bridges ([future-legacy-services.md](future-legacy-services.md)) deferred until daily DNS-free peering runs smoothly.

## Open questions and historical archive

Long-term multi-operator hosting diversity, legal structure and permanent member applications remain open.
No single host, legal entity or permanent application flow is selected yet.
Historical pre-cutover platform research and prototype trials are archived at Git tag `archive/founding-research-v0` and summarized in [Why We Picked This Stack](https://gist.github.com/a-schaefers/bec5ba1ca584ac6e1d40f73421bf6a88).

### Local documentation checks

Verify Markdown links and repository integrity before opening a pull request:

```bash
python3 -B tests/tools/check_markdown_links.py
./scripts/run-shard.sh repo-integrity
```

**Trust the mathematics. Verify the software. Make the infrastructure disposable.**
