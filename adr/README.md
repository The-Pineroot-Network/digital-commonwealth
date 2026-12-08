# Architecture decision records

**Status:** Foundational architecture, repository governance and operator packaging decisions ratified ([07 — ADR 0001](0001-foundational-architecture-decision.md) and [10 — ADR 0002](0002-monorepo-portable-ci-and-bootstrap-infrastructure.md) Accepted 2026-12-07; [12 — ADR 0003](0003-host-network-linux-operators-and-serverless-removal.md) Accepted 2026-12-08). Long-term multi-operator hosting diversity, legal structure and permanent member service commitments remain open; no exclusive hosting provider, legal structure or permanent member application has been selected.

| Record | Title | Status |
|---|---|---|
| [07 — ADR 0001](0001-foundational-architecture-decision.md) | Foundational Architecture Decision Record | **Accepted (Ratified 2026-12-07):** Pear `3.8.0` and Hypercore `11.41.2`, Track B (Compose), with portable Ed25519 2-of-3 co-steward charter, optional Urbit `%commonwealth` Clay companion bridge and Nostr public feeds |
| [10 — ADR 0002](0002-monorepo-portable-ci-and-bootstrap-infrastructure.md) | Monorepo, Portable CI and Replaceable Bootstrap Infrastructure Decision Record | **Accepted (Ratified 2026-12-07; Section 4 superseded 2026-12-08 by ADR 0003):** Core recovery monorepo boundary, `README.md` canonical front page replacing `site/`, host-agnostic `scripts/run-shard.sh` seven-shard CI and `terraform/github.tf` repository guardrails |
| [12 — ADR 0003](0003-host-network-linux-operators-and-serverless-removal.md) | Host-Network Linux Operator Packaging and Serverless Tier Removal Decision Record | **Accepted (Ratified 2026-12-08):** Declarative NixOS flake primary operator packaging (`flake.nix`, `disko`, `nixos-anywhere` and custom ISO) with plain `systemd` fallback (`deploy/`, `scripts/bootstrap-operator.sh`), and removal of Cloudflare serverless and Docker tiers |

**Decisions follow experimental validation and remain accountable to multi-operator survival.**
