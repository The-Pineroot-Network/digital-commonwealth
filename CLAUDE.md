# CLAUDE.md

This file guides agents and contributors working in this repository.

## What this repository is

This repository holds the open digital-commonwealth software substrate (`commonwealth/`), NixOS and Linux operator packaging (`flake.nix`, `nix/` and `deploy/`), capability schema (`specs/capabilities-v0.json`) and focused documentation (`docs/`) powering **The Pineroot Network** (`pineroot.net`, **Pineroot** in conversation, `Planted 2026`): an invitation-only, noncommercial, nonpartisan digital commonwealth and independent builder network grounded in classical liberal principles (`Libertas · Communitas · Scientia` / `Sovereignty · Fellowship · Free Software`).

Our architecture is settled and implemented:
- **Peer-to-peer core (`commonwealth/`):** Runs on Holepunch (`Pear 3.8.0`, `Hypercore 11.41.2`, `HyperDHT 6.37.0`, `Hyperswarm 4.17.2` and `Bare 1.40.0`) under `100%` permissive free software licenses (`Apache-2.0`, `MIT` and `ISC` across all `81` locked packages). A `300`-line portable layer adds an Ed25519 charter ledger (`1-of-1` founder-steward by default, upgradable to `2-of-3` co-stewards, with zero server-count voting and a one-command `--fork-from` member right to fork), `2-of-3` friend key recovery and ChaCha20-Poly1305 encrypted mail, alongside encrypted fellowship rooms, P2P `git bundle` sharing and optional Urbit (`%commonwealth`) and Nostr bridges.
- **Phased host-network Linux operators (`flake.nix`, `nix/` and `deploy/`):** Launches practically on **1 public `$5` Linux VPS plus 1 `$0` home dedicated NixOS server (`--outbound-only`)**, scaling to the **3-node multi-region target (`OVHcloud US` + `Hetzner Europe` + home server)** for zero-downtime cross-region live rendezvous failover and lower latency, with zero Docker containers, serverless bindings or required DNS domains for internal peering.
- **Clearnet gatehouse (`pineroot.net`), optional external mail bridge and portable CI (`docs/future-legacy-services.md`, `scripts/run-shard.sh` and `terraform/`):** Internal Pineroot mail stays peer-to-peer (`[INTERNAL-E2EE]`), while external SMTP inbound encrypts in memory to the member's `X25519` public key (`zero` plaintext stored on disk) and outbound relays via Amazon SES on Cloudflare Free DNS. GitHub acts as our replaceable public code mirror and free 6-shard Actions CI runner, backed by `GitExchangeService` `git bundle` feeds for a 15-minute exit to self-hosted Forgejo.
- **Open scope:** Long-term multi-operator hosting diversity, legal structure and permanent member applications remain open. Historical platform evaluations and prototype trials before architecture lock-in live strictly at Git tag `archive/founding-research-v0`.

## The document set

Every document in this repository is short, plain-English and focused strictly on who we are and what we build:

| File | Role | Scope rule |
|---|---|---|
| `docs/index.md` | Front page (`README.md` symlinks here) | Pineroot abstract, founding principles, 5 pillars, module table and quickstart; ends at `Quickstart` + tagline |
| `docs/README.md` | Documentation map and active roadmap | Document index, `35/35` test baseline and recommended execution queue |
| `docs/foundation.md` | Charter and founding principles | Pineroot charter (`Planted 2026`), classical liberal digital commonwealth, five pillars and operating rules |
| `docs/architecture.md` | System architecture | Four-layer stack, phased 2-node to 3-node topology, services, bridges and NixOS packaging |
| `docs/specifications.md` | Protocol and capability specifications | Key lifecycle, `1-of-1` to `2-of-3` charter ledger, `--fork-from`, `contact-bundle.json`, `.cwbackup` and 8 capabilities |
| `docs/security-and-drills.md` | Security model and survival drills | Trust boundaries, Sybil resistance, phased VPS/home topology, four survival drills and onboarding check |
| `docs/future-legacy-services.md` | Clearnet gatehouse (`pineroot.net`) and mail bridge | `you@pineroot.net` zero-plaintext-at-rest mail bridge, static pine-tree gatehouse and GitHub 6-shard CI mirror |
| `specs/capabilities-v0.json` | Machine-readable 8-capability contract | Language-agnostic JSON envelopes, proofs, scopes and operations for app builders |
| `commonwealth/README.md` | JavaScript workspace guide | `@commonwealth/*` substrate table, test commands and `cw` / `operator_daemon.js` CLI reference |
| `deploy/README.md` | Operator deployment runbook | NixOS (`nixos-anywhere`, ISO, outbound home-ISP CGNAT) and plain `systemd` commands |
| `terraform/README.md` | GitHub guardrails and Cloudflare edge | Declarative GitHub and `pineroot.net` Cloudflare settings in `terraform/` |

## Brand, tone, focus and governance rules

- **The Pineroot Network (`pineroot.net`), a digital commonwealth:** Our public community and network name is **The Pineroot Network** (called **Pineroot** in conversation, `Planted 2026`), while **digital commonwealth** ("a digital commonwealth" or "the digital-commonwealth substrate") names our civic model and open `@commonwealth/*` software engine. Keep the tone serious, adult, understated and focused on network sovereignty and engineering rather than clubhouse slogans or vanity perks ("root" meaning both cryptographic root access to your own identity and permanent roots outside corporate platforms; emblem motif: a pine tree with its roots showing). Core taglines include *"Deep roots. Your keys."*, *"Rooted in liberty."*, *"Root access to your own identity."* and *"Planted 2026."* alongside `Libertas · Communitas · Scientia` (`Sovereignty · Fellowship · Free Software`).
- **Use the plain-English `README.md` tone in every file across the repository.** Write all Markdown files in direct, approachable, jargon-light human English so any builder or member can read a file in two minutes. Keep `README.md` bounded at `### Quickstart` (plus the closing bold tagline), and keep individual `docs/*.md` files concise (`60` to `130` lines).
- **State what we build; zero comparisons with rejected systems.** Never pad documents with historical scorecards or comparisons against candidate platforms, cloud databases or container tools we do not use. Historical comparisons belong only at Git tag `archive/founding-research-v0`.
- **Separate locked-in decisions from open questions.** Our Pineroot (`pineroot.net`) brand and two-lane `you@pineroot.net` mail architecture (`docs/future-legacy-services.md`), Holepunch + Ed25519 charter stack, `1-of-1` founder-steward launch governance with cryptographic right to fork (upgradable to `2-of-3` co-stewards as Pineroot grows), phased operator topology (starting with `1` public `$5` VPS + home `--outbound-only` NixOS server and scaling to `OVHcloud US` + `Hetzner Europe` + home server) and NixOS + plain `systemd` packaging are locked in. Long-term multi-operator hosting diversity, legal structures and permanent member applications remain open.
- **"Adopt first, compose where necessary, build only where justified"** governs code scope. Keep core first-party software small (`@commonwealth/charter`, `@commonwealth/mesh` and `@commonwealth/sdk`) while community apps sit above the 8-capability boundary (`specs/capabilities-v0.json`).
- **Verify links, schema and doc hygiene** with `python3 -B tests/tools/check_markdown_links.py` and `python3 -B tests/tools/check_repo_docs.py`.

## Anti-slop writing and UI craft rules

All prose and UI views in this repository must read like direct human engineering writing. Copy and visual rules below incorporate guidance adapted from [unslop](https://github.com/heydamir/unslop) by Damir Sokolovsky (`@heydamir`, CC BY 4.0).

1. **Plain, active sentences:** Name the concrete actor and use a direct finite verb. Average 12 to 25 words per sentence. Split sentences past 35 words into two sentences, and keep paragraphs to 2 to 4 sentences.
2. **No double negatives or murky abstractions:** Write `"Pineroot can run without any single country, government, corporation, host, domain registry, administrator or founder"` instead of `"no ... is ever indispensable"`. Write `"required runtime"` instead of `"indispensable runtime"`.
3. **No em-dashes (`—`) anywhere in prose or headings:** Do not use `—` to splice clauses, parenthetical remarks, titles or punchlines. Use a period, comma, colon or parentheses.
4. **Lists without the serial comma:** Write `"speech, conscience and association"`, never `"speech, conscience, and association"`.
5. **Sentence case and clean punctuation:** Use sentence case in section headings (`## Founding doctrine and project brief`) and spell out `and` instead of `&` in headings. Do not put exclamation marks (`!`) in prose or UI copy. Do not put trailing periods on headings, short labels, buttons or table headers.
6. **No emoji:** Never put emoji (`✅`, `⚠️`, `❌`, `🏆`, `✨`, `🚀`, `👋`) in Markdown prose, headings, badges, tables or UI labels. Use plain words (`Yes`, `Caveat`, `No`).
7. **No AI throat-clearing or tail clauses:**
   - Do not open sentences with negative parallelisms (`"Not X, not Y, just Z"`, `"It is not merely X; it is Y"`, `"Rather than X, we Y"`). State what the system does first.
   - Do not append participial tail clauses (`", ensuring..."`, `", culminating in..."`, `", highlighting..."`, `", underscoring..."`, `", enabling..."`).
   - Do not dodge `"is"` or `"uses"` with `"serves as"`, `"stands as"` or `"acts as"`.
8. **Banned slop vocabulary:** Never use `seamless`, `seamlessly`, `robust`, `comprehensive`, `meticulous`, `rigorous`, `pivotal`, `crucial`, `vital`, `indispensable`, `delve`, `tapestry`, `landscape`, `testament`, `underscores`, `showcases`, `leverage`, `leveraging`, `utilize`, `facilitate`, `foster`, `bolster`, `paradigm`, `synergy`, `holistic`, `streamline`, `empower`, `supercharge`, `unlock`, `magic`, `revolutionize`, `game-changing`, `cutting-edge`, `battle-tested`, `production-grade`, `rock-solid`, `first-class`, `high-signal`, `out of the box`, `clean`, `modern`, `sleek`, `minimal` (state exact line or dependency counts instead), `premium`, `importantly`, `notably`, `furthermore`, `moreover`, `additionally`, `in summary` or `in conclusion`.
9. **Specificity ("template check"):** If a heading, summary or claim would still fit after swapping in another project's name, rewrite it with this project's actual nouns, cryptographic primitives and measured figures. Never invent unverified claims or placeholder numbers.
10. **UI and portal restraint (member apps and `pineroot.net` gatehouse):** Use one quiet neutral surface ramp, three text roles (`primary`, `secondary`, `muted`), `4.5:1` contrast, one restrained natural pine accent, a single crisp pine-tree-with-roots mark, a `4px` spacing grid, font weights `400` to `600` (never `800`–`900`), sentence-case labels without wide uppercase tracking, `tabular-nums` for figures and zero hue gradients, glows, decorative blobs or looping animations.

## CI/CD, pull requests and local testing rules

1. **Protected `main` branch (pull requests only):** `main` is branch-protected on GitHub (`pull_request` required, `Commonwealth CI Gate` and `plan` required, force-push and deletion blocked with zero bypass actors). Never push directly to `main`. Create a feature branch (`git checkout -b <topic>`), commit focused changes, push the branch (`git push -u origin <topic>`) and open a pull request (`gh pr create`).
2. **Do not run the full test suite locally:** Full-suite verification runs on GitHub Actions CI across six parallel shards (`.github/workflows/ci.yml`). Never run `npm test` or full multi-directory test sweeps locally. When adding or modifying a test, run at most that single targeted test file once locally before pushing.
3. **Shard CI as the repository grows:** Keep `.github/workflows/ci.yml` split across fast parallel shards (`repo-integrity`, `infra-and-operator`, `charter-and-cli`, `mesh-and-drills`, `sdk` and `services-and-bridges`) delegated to `scripts/run-shard.sh <shard>` and fanning in to `Commonwealth CI Gate`.
4. **PR test reporting and owner-only automerge:** `.github/workflows/pr-report-and-automerge.yml` posts a shard-by-shard summary comment onto every pull request and squash-merges passing pull requests **only** when authored by verified repository owner `a-schaefers` (`user.id == 26800291`) from a branch in `The-Pineroot-Network/digital-commonwealth`. Add label `no-automerge` to hold an owner pull request open.
5. **Non-blocking background PR monitoring (no sleeping, no breaks):** After pushing a pull request, fork CI monitoring (`gh pr checks <num> --watch`) to a background task (`WaitMsBeforeAsync: 500` to `1000` with `NotificationTimeoutSeconds`) and move straight to the next task. Never run `sleep` commands or sit idle waiting on CI.
6. **Pipeline-only Terraform changes for GitHub and Cloudflare:** Change GitHub and Cloudflare settings strictly through `terraform/` pull requests and the `.github/workflows/terraform.yml` pipeline (`terraform-production` approval via `scripts/ci_approve.sh`). Never run `wrangler`, `gh`, `curl` or local `terraform apply` to change GitHub or Cloudflare settings locally (keep `gh` strictly for pull requests and CI runs). When a setting is unsupported by Terraform (or holds bootstrap billing, super-admin or secret state), change it only in the GitHub or Cloudflare web control panel dashboards.

## Repository layout

Active peer-to-peer JavaScript code lives in `commonwealth/`, the language-agnostic 8-capability schema lives in `specs/capabilities-v0.json`, focused project documentation lives in `docs/`, declarative NixOS operator packaging lives in `flake.nix` and `nix/`, and the plain `systemd` fallback lives in `deploy/` and `scripts/bootstrap-operator.sh`. Portable CI shard execution lives in `scripts/run-shard.sh`, GitHub and `pineroot.net` Cloudflare Terraform configurations (`github.tf`, `zone.tf` and `dns.tf`) live in `terraform/`, the site's image asset pack (with `images/manifest.json` describing every file and `images/CREDITS.md` crediting the Wikimedia Commons seed images) lives in `images/`, documentation and schema checks live in `tests/tools/` and CI, automerge and Terraform workflows live in `.github/workflows/`.
