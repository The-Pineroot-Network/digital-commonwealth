# 12 — Host-Network Linux Operator Packaging and Serverless Tier Removal Decision Record

**Status:** Accepted (Ratified 2026-12-08). Partially supersedes Section 4 of [10 — ADR 0002](0002-monorepo-portable-ci-and-bootstrap-infrastructure.md). ADR 0002's core recovery monorepo boundary, Markdown-first `README.md` front page replacing `site/`, seven-shard `scripts/run-shard.sh` CI runner and `terraform/github.tf` repository rulesets remain active. This record removes the Cloudflare Workers, D1 and R2 serverless tier and excludes Docker and OCI container runtimes. It enacts declarative NixOS (`flake.nix` and `nix/`) as the primary operator platform alongside a plain `systemd` and `cloud-init` fallback (`deploy/` and `scripts/bootstrap-operator.sh`). Long-term multi-operator hosting diversity, legal structure and permanent member service commitments remain open; no exclusive hosting provider, legal structure or permanent member application has been selected.

**Companion documents:** [01 — Philosophical and Technical Foundation](../docs/digital-commonwealth-foundation.md) · [02 — Platform and Launch Requirements](../docs/digital-commonwealth-platform-requirements.md) · [04 — Threat Model and Architectural Invariants](../docs/digital-commonwealth-threat-model.md) · [07 — Foundational Architecture Decision Record](0001-foundational-architecture-decision.md) · [08 — Reference Deployment Specification](../docs/digital-commonwealth-reference-deployment.md) · [09 — Community Services Architecture and Implementation Roadmap](../docs/digital-commonwealth-services-roadmap.md) · [10 — Monorepo, Portable CI and Replaceable Bootstrap Infrastructure Decision Record](0002-monorepo-portable-ci-and-bootstrap-infrastructure.md) · [11 — Infrastructure Portability, Simplicity and Deployment Architecture Research](../research/digital-commonwealth-infrastructure-portability-research.md) · [Host-Network Linux Operator Packaging](../deploy/README.md)

## 1. Context and Gate 0 raw UDP audit

Under [07 — ADR 0001](0001-foundational-architecture-decision.md), the Digital Commonwealth runs on `Pear 3.8.0` and `Hypercore 11.41.2` with `HyperDHT`, `Hyperswarm` and `libudx`. Peer hole-punching and zero-knowledge Noise `blind-relay` forwarding require raw inbound and outbound UDP sockets with strict source-port preservation. Applying Gate 0 (raw UDP and persistent process eligibility) from [11 — Infrastructure Portability Research](../research/digital-commonwealth-infrastructure-portability-research.md) rules out every HTTP-only serverless and middlebox PaaS platform for operator nodes.

Cloudflare Workers, Google Cloud Run and AWS Lambda terminate HTTP or TCP at managed proxies and block arbitrary inbound UDP sockets for persistent P2P daemons. Default Kubernetes (`EKS`, `GKE`, `DOKS` or `k3s`) applies `kube-proxy` or CNI Source NAT to pod traffic and remaps UDP ports unless pods bypass service networking with `hostNetwork: true`. Anycast PaaS platforms such as `Fly.io` force a `$2/month` dedicated IPv4 surcharge, platform-specific `fly-global-services` socket binds and metered egress through Anycast proxies.

The native substrate also makes a second HTTP discovery database redundant. `Hypercore` append-only feeds, `GitExchangeService`, `BlindMirrorStore` and signed `cw-invite:v0:` tokens already distribute release manifests, encrypted offline mailboxes and bootstrap records over `Hyperswarm`. Removing Cloudflare Workers, D1 and R2 cuts a second SQLite schema, proprietary runtime bindings and a dual-plane sync surface out of the core repository.

## 2. Decision 1: Remove the Cloudflare serverless and Docker container tiers

The repository retires the Cloudflare serverless discovery and object storage tier: `edge/discovery-worker/`, `terraform/d1.tf` and `terraform/r2.tf`. Section 4 of [10 — ADR 0002](0002-monorepo-portable-ci-and-bootstrap-infrastructure.md) is superseded wherever it specifies Cloudflare Workers, D1 or R2 as bootstrap infrastructure.

`terraform/` now narrows strictly to `github.tf` repository guardrails, managing `main` branch protection rulesets, secret scanning and push protection. The core recovery monorepo boundary, Markdown-first `README.md` front page replacing `site/` and portable seven-shard `scripts/run-shard.sh` CI runner stay active.

The repository also excludes Docker and OCI container runtimes. Container boundaries leave host kernel UDP sysctls, firewall rules, SSH hardening and package upgrades drifting imperatively outside the image. `dockerd` also mutates host `iptables` chains and introduces container bridge-NAT hazards on raw-UDP peer traffic.

## 3. Decision 2: Enact declarative NixOS primary operator packaging and plain systemd fallback

Founding and community operators run one standardized entry point, `commonwealth/cli/operator_daemon.js`. That daemon starts a numeric `BootstrapNode`, an `OperatorMeshNode` with a `BlindMirrorStore` replica and signed `contact-bundle.json` generation. Two zero-Docker Linux deployment paths run the daemon directly on un-SNATted kernel UDP sockets:

| Target | Repository artifacts | Socket mode | Role and operator fit |
|---|---|---|---|
| Declarative NixOS (`Primary`) | `flake.nix`, `nix/package.nix`, `nix/module.nix` and `nix/disko.nix` | Native host sockets (`49737/udp` open) | Hermetic `importNpmLock` and `autoPatchelfHook` build, kernel UDP buffer sysctls, hardened `systemd` unit, `nixos-anywhere` `kexec` deploy over SSH and bootable `nixosConfigurations.commonwealth-operator-iso` |
| Plain `systemd` and `cloud-init` (`Fallback`) | `deploy/systemd/commonwealth-operator.service`, `deploy/cloud-init/operator-cloud-init.yaml` and `scripts/bootstrap-operator.sh` | Native host sockets (`49737/udp` open) | ~80-line escape hatch for an unrelated co-steward (`Test 01`) running `operator_daemon.js` on an existing Debian, Ubuntu or Raspberry Pi host without wiping the disk |

Declarative NixOS is the primary operator platform. `nix/package.nix` builds `commonwealth-operator` hermetically using `importNpmLock` and `autoPatchelfHook` with locked dependencies. `nix/module.nix` tunes kernel UDP buffers, opens `49737/udp` in the host firewall and runs the daemon under a hardened `systemd` unit. Operators deploy identically via `nixos-anywhere` (`kexec` over SSH with `nix/disko.nix`) or boot a custom `nixosConfigurations.commonwealth-operator-iso` image.

The zero-Docker plain `systemd` and `cloud-init` fallback stays intentionally small (~80 lines in `scripts/bootstrap-operator.sh`). An unrelated co-steward (`Test 01`) on an existing Debian, Ubuntu or Raspberry Pi host can start `operator_daemon.js` without wiping their machine. On every pull request, CI shard `infra-and-operator` in `scripts/run-shard.sh` verifies `nix build .#commonwealth-operator`, NixOS configuration evaluation, Terraform GitHub guardrails and live loopback UDP `operator_daemon.test.js`. Operators supply only a public numeric IPv4 or IPv6 address and a local state directory outside version control.

## 4. Consequences and five-minute host migration

Any operator can stand up or move a node in under five minutes across `$0` home Raspberry Pi or mini-PC hardware or `$4.50` to `$6.50/month` OVH, Hetzner, Vultr or DigitalOcean Linux hosts. A running operator node uses one peer-to-peer protocol, roughly `50 MB` of resident RAM, zero cloud API bindings and zero container runtime layers. Moving hosts requires copying the encrypted state directory or cold backup and re-provisioning via `nixos-anywhere` or `scripts/bootstrap-operator.sh`. The replacement node then publishes an updated signed `contact-bundle.json`.

No exclusive hosting provider, legal structure or permanent member application has been selected. Long-term multi-operator hosting diversity across independent autonomous systems, legal structure and permanent member service commitments remain open.

**Run peer transport directly on declarative NixOS or host Linux sockets and move any operator between providers in under five minutes.**
