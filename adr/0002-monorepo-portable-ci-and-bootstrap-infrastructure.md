# 10 — Monorepo, Portable CI and Replaceable Bootstrap Infrastructure Decision Record

**Status:** Accepted (Ratified 2026-12-07; Section 4 Cloudflare serverless tier superseded 2026-12-08 by [12 — ADR 0003](0003-host-network-linux-operators-and-serverless-removal.md)). This decision enacts the **core recovery monorepo boundary**, replaces `site/` and GitHub Pages with `README.md` and standardizes a host-agnostic seven-shard CI runner (`scripts/run-shard.sh`) alongside `terraform/github.tf` rulesets. Long-term multi-operator hosting diversity, legal structure and permanent member service commitments remain open; no exclusive hosting provider, legal structure or permanent member application has been selected.

**Companion documents:** [01 — Philosophical and Technical Foundation](../docs/digital-commonwealth-foundation.md) · [02 — Platform and Launch Requirements](../docs/digital-commonwealth-platform-requirements.md) · [04 — Threat Model and Architectural Invariants](../docs/digital-commonwealth-threat-model.md) · [07 — Foundational Architecture Decision Record](0001-foundational-architecture-decision.md) · [08 — Reference Deployment Specification](../docs/digital-commonwealth-reference-deployment.md) · [09 — Community Services Architecture and Implementation Roadmap](../docs/digital-commonwealth-services-roadmap.md) · [12 — Host-Network Linux Operator Packaging and Serverless Tier Removal Decision Record](0003-host-network-linux-operators-and-serverless-removal.md)

## 1. Context and deployment velocity requirements

Founding operators and contributors need rapid bare-metal redeployment from a single Git clone or `git bundle`. Splitting core recovery software across multiple repositories creates version skew between charter specifications, capability schemas and reference code. Maintaining a separate static HTML portal under `site/` and GitHub Pages also adds provider-specific build steps and duplicates documentation already kept in Markdown.

Under [01 — Philosophical and Technical Foundation (§II–§III)](../docs/digital-commonwealth-foundation.md), hosting providers are replaceable resources rather than allegiances. The project needs a `$0` to `$5` per month bootstrap deployment path that accelerates early operator drills without storing plaintext member secrets on third-party infrastructure. Every hosted component must remain easy to replace with local disks, standard SQLite and self-hosted Git runners.

## 2. Decision 1: Core recovery monorepo and non-gatekept ecosystem boundary

Everything required to rebuild the Digital Commonwealth from bare metal lives in one atomic repository and one portable `git bundle`. That boundary covers founding documents (`docs/`), architecture decisions (`adr/`), the JavaScript substrate (`commonwealth/`), bootstrap edge workers (`edge/`), infrastructure definitions (`terraform/`), portable CI runners (`scripts/`) and verification suites (`tests/`). A single commit hash locks `capabilities-v0.json`, `@commonwealth/charter`, `@commonwealth/mesh`, `@commonwealth/sdk` and Tier 1 services together with zero cross-repository URL drift.

Third-party member applications remain independent outside this repository in accordance with [02 — Platform and Launch Requirements (§V–§VII)](../docs/digital-commonwealth-platform-requirements.md). External builders write software in any programming language against the eight-capability boundary and distribute packages over signed `pear://` or `git bundle` feeds. Contributors ship community tools without requesting pull-request merge access to the founding monorepo.

## 3. Decision 2: Host-agnostic CI shard runner and Markdown-first front page

All continuous integration verification commands live in `scripts/run-shard.sh` across seven independent shards: `repo-integrity`, `infra-and-edge`, `charter-and-cli`, `mesh-and-drills`, `sdk`, `services-and-bridges` and `reference-phases`. The GitHub Actions workflow in `.github/workflows/ci.yml` wraps `scripts/run-shard.sh` with a thin matrix dispatch block. Moving CI to Forgejo Actions, GitLab CI, Woodpecker or a plain POSIX webhook runner on a VPS requires roughly 15 lines of pipeline configuration.

The static `site/` HTML directory and its GitHub Pages deployment workflow are retired. `README.md` and relative Markdown links across `docs/`, `adr/`, `commonwealth/` and `research/` form the canonical public front page. Every Git forge, terminal browser and local Markdown reader renders the full project index without provider-specific static site generators.

## 4. Decision 3: Replaceable GitHub and Cloudflare bootstrap stack via Terraform

During initial bootstrap, GitHub hosts the public monorepo and runs the seven sharded CI checks. Cloudflare Free and `$5` tiers provide D1 serverless SQLite for public `ContactBundle`, manifest and blind-pointer indexes, R2 zero-egress S3 object storage for client-side encrypted `ColdBackup` snapshots, signed bundles and opaque `ChaCha20-Poly1305` blind-mirror blobs, plus stateless Workers in `edge/discovery-worker/`. Declarative Terraform files in `terraform/` (`r2.tf`, `d1.tf`, `github.tf`) manage durable R2 bucket state, D1 database existence and GitHub branch rulesets.

Wrangler (`edge/discovery-worker/wrangler.jsonc`) handles stateless worker deployments (`src/worker.js`) and portable SQLite schema migrations (`migrations/0001_public_index.sql`). No CI secrets enter pull-request runs. Member private keys, charter authorities and correspondence stay client-side encrypted with `Ed25519`, `X25519`, `ChaCha20-Poly1305` and `Hypercore`, so Cloudflare holds zero plaintext secrets.

No exclusive hosting provider, legal structure or permanent member application has been selected. Long-term multi-operator hosting diversity across independent autonomous systems remains an open operational requirement.

## 5. Exit path and provider-replacement triggers

Operators must abandon or replace GitHub or Cloudflare immediately if pricing changes, account suspensions, hostile terms, API rate limits or regional network blocks occur. Exiting GitHub takes under 10 minutes: create one `git bundle` from any full clone, push the mirror to another Git host or bare SSH remote and invoke `scripts/run-shard.sh` locally or from a self-hosted runner.

Exiting Cloudflare takes one standard export and a `$5` virtual private server. Operators load `edge/discovery-worker/migrations/0001_public_index.sql` directly into `node:sqlite` or `sqlite3` on local disk because the schema uses zero vendor extensions. Encrypted R2 objects copy over standard S3 tooling to a local directory or self-hosted MinIO instance with zero client re-encryption.

**Keep recovery in one Git bundle and keep every hosted provider one command away from replacement.**
