# Documentation and roadmap

This index maps every document, specification and operator guide in the repository.
Start with the [Front Page](../README.md) for a quick overview before reading the charter, architecture and runbooks below.

## Document map

| Document | Focus |
|---|---|
| [Front Page](../README.md) | Newcomer overview, five pillars, stack summary and quickstart |
| [Charter and Principles](foundation.md) | Charter, classical liberal principles, five sovereignty pillars and three operating rules |
| [System Architecture](architecture.md) | Four-layer P2P architecture, member services, optional bridges and NixOS packaging |
| [Protocol Specifications](specifications.md) | Keys, invites, `contact-bundle.json`, `.cwbackup`, 8-capability SDK and safety rules |
| [Security and Drills](security-and-drills.md) | Trust boundaries, 3-operator topology, four survival drills and 3-person onboarding check |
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
The remaining steps test multi-node WAN resilience, build a daily client and verify onboarding with real volunteers.

| Milestone | Status | Details |
|---|---|---|
| Tier 0 core (`@commonwealth/charter`, `@commonwealth/mesh`, `@commonwealth/sdk`, `cw`) | Complete | Passes `26/26` local tests covering keys, invites, relays, backups, drills and UDP daemon |
| Tier 1 member services (`ChannelsService`, `MailService`, `GitExchangeService`) | Complete | Passes `4/4` multi-node tests for encrypted rooms, `[INTERNAL-E2EE]` mail and `git bundle` sharing |
| Tier 2 optional bridges (`Urbit`, `Nostr`) | Complete | Passes `4/4` tests (`34/34` total across `commonwealth/`) for `%commonwealth` ship links and public posts |
| Operator packaging (`flake.nix`, `deploy/`) | Complete | Reproducible NixOS flake targets, Starlink outbound profile and plain `systemd` installer |
| Six-shard portable CI ([scripts/run-shard.sh](../scripts/run-shard.sh)) | Complete | Runs `repo-integrity`, `infra-and-operator`, `charter-and-cli`, `mesh-and-drills`, `sdk` and `services-and-bridges` |
| Live 3-operator WAN and Starlink drill | Next | Provision two public VPS nodes and one home Starlink server to run all four survival drills |
| Interactive daily member client | Queued | Terminal client or local `127.0.0.1` UI built over `@commonwealth/sdk` |
| 3-person onboarding check and clearnet signpost | Deferred | Runs after daily DNS-free peering works smoothly between founding members |

### Next steps

1. **Live 3-operator WAN and Starlink drill ([Issue #1](https://github.com/a-schaefers/digital-commonwealth/issues/1)):**
   Stand up `OVHcloud US` and `Hetzner Europe` NixOS bootstrap VPS nodes.
   Connect the home dedicated NixOS server outbound over Starlink CGNAT (`--outbound-only`).
   Run all four survival drills across those nodes, including permanent Node A destruction.

2. **Interactive daily member client:**
   Ship a daily terminal client or local `127.0.0.1` UI over `@commonwealth/sdk`.
   Use it for encrypted rooms, private `[INTERNAL-E2EE]` mail and `git bundle` code sharing.

3. **Onboarding usability check and deferred signpost:**
   Run the 3-person consenting onboarding check ([Issue #2](https://github.com/a-schaefers/digital-commonwealth/issues/2)) when ready.
   Keep optional clearnet domains and external SMTP bridges ([future-legacy-services.md](future-legacy-services.md)) deferred until daily DNS-free peering runs smoothly.

## Open questions and historical archive

Long-term multi-operator hosting diversity, legal structure and permanent member applications remain open.
No single host, legal entity or permanent application flow is selected yet.
Historical pre-cutover platform research and prototype trials are archived at Git tag `archive/founding-research-v0`.

### Local documentation checks

Verify Markdown links and repository integrity before opening a pull request:

```bash
python3 -B tests/tools/check_markdown_links.py
./scripts/run-shard.sh repo-integrity
```

**Trust the mathematics. Verify the software. Make the infrastructure disposable.**
