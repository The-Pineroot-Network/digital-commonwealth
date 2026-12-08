# CLAUDE.md

This file guides agents working in this repository.

## What this repository is

This repository holds the founding documents, candidate experiments and core JavaScript workspace (`commonwealth/`) for the **Digital Commonwealth**: an invitation-only, noncommercial, nonpartisan community and builder network built on decentralized, federated and end-to-end encrypted software.

Foundational platform selection, monorepo conventions and host-network Linux operator packaging are complete. **On 2026-12-07, ADR 0001 ratified Pear `3.8.0` and Hypercore `11.41.2` (`Track B`, Compose) with a portable Ed25519 2-of-3 co-steward charter, Shamir social key recovery and ChaCha20-Poly1305 correspondence encryption as the primary foundation, paired with an optional Urbit `%commonwealth` Clay bridge desk and optional Nostr public feeds. ADR 0002 enacted the core recovery monorepo boundary, `README.md` as the canonical front page replacing `site/`, the host-agnostic `scripts/run-shard.sh` CI shard runner and `terraform/github.tf` repository rulesets. On 2026-12-08, ADR 0003 removed the Cloudflare serverless and Docker tiers in favor of declarative NixOS primary operator packaging (`flake.nix` and `nix/`) with a zero-Docker `systemd` fallback (`deploy/` and `scripts/bootstrap-operator.sh`). No exclusive hosting provider, legal structure or permanent member application has been selected, and long-term multi-operator hosting diversity remains open.** Every living document states what is ratified and what remains open. Edits must keep that distinction accurate.

## The document set

The documents carry numbers in their titles and cross-references, while their filenames carry no numbers:

| No. | File | Role | How it changes |
|---|---|---|---|
| None | `README.md` | Plain-English front page (`Abstract (TL;DR)` through `Quickstart`) | Keep concise, jargon-free and current as stages advance |
| None | `docs/README.md` | Technical roadmap, immediate next steps and full document index | Keep current whenever milestones, code or documents change |
| 01 | `docs/digital-commonwealth-foundation.md` | Philosophy, technical doctrine and defining principles | Keep stable; change only on explicit direction |
| 02 | `docs/digital-commonwealth-platform-requirements.md` | Requirements, evaluation criteria and acceptance criteria (Section X) | May evolve as practical constraints appear |
| 03 | `research/digital-commonwealth-round-2-research.md` | Scored candidate assessment, Round 3 tests (Section 18) and worksheet | Historical Round 2 baseline |
| 04 | `docs/digital-commonwealth-threat-model.md` | Threat model, trust boundaries and survival invariants | Living specification |
| 05 | `research/digital-commonwealth-round-3-research.md` | Isolated experimental evidence register and 12-test matrix | Living research record |
| 06 | `research/digital-commonwealth-finalist-comparison.md` | Finalist comparison, WAN/CGNAT analysis and category winners | Comparative decision record |
| 07 | `adr/0001-foundational-architecture-decision.md` | Accepted Foundational Architecture Decision Record | Accepted record; supersede with a new ADR if revisited |
| 08 | `docs/digital-commonwealth-reference-deployment.md` | Multi-operator validation drills, Test 12 protocol and profiles | Living validation specification |
| 09 | `docs/digital-commonwealth-services-roadmap.md` | Post-ratification community services architecture and rollout plan | Living service plan |
| 10 | `adr/0002-monorepo-portable-ci-and-bootstrap-infrastructure.md` | Accepted Monorepo, Portable CI and Bootstrap Infrastructure ADR | Accepted record; Section 4 partially superseded by ADR 0003 |
| 11 | `research/digital-commonwealth-infrastructure-portability-research.md` | Serverless, container, VPS and Kubernetes portability and cost evaluation | Comparative infrastructure study |
| 12 | `adr/0003-host-network-linux-operators-and-serverless-removal.md` | Accepted Host-Network Linux Operator Packaging and Serverless Removal ADR | Accepted record; supersede with a new ADR if revisited |
| None | `docs/future-legacy-services.md` | Clearnet front-porch policy, GitHub CI exit plan and deferred SMTP/DNS options | Update as gateway or legacy bridge decisions evolve |
| None | `research/README.md` | Archived candidate scorecard, track guide and Phase 1–6 index | Historical study summary |
| None | `research/digital-commonwealth-next-steps.md` | Project stages, checklist, lab layout and backlog | Living plan |

How they depend on each other:
- 02 is a companion to 01, and 03 builds on both. A companion document does not modify earlier documents.
- The next-steps checklist (Section 3) adapts the 12 acceptance tests in 03 §18. Keep them aligned.
- Candidate scores appear in 03 (§3, §19) and next-steps §2. Keep them consistent.
- Next-steps §9 tracks documents **04–12**. New numbered documents open with a `**Status:**` line and `**Companion documents:**` links, and close with a short bold tagline.

## Content and governance rules

- **Keep `README.md` plain-English, marketing-clear and bounded at `### Quickstart`.** Write `README.md` for newcomers in plain KISS / ELI5 English (`## Abstract (TL;DR)`, plain-English `## Founding doctrine and project brief`, plain-English `## Architecture and active software stack` and `### Quickstart`, closing with the bold tagline). Never pack cryptographic acronym soup, detailed milestone tables or full file indexes into `README.md`; put technical specifications, roadmaps and complete document maps in `docs/README.md`, `docs/` and `research/`. Update `README.md` and `docs/README.md` together whenever code, findings, decisions or stages advance.
- **Separate proposals from decisions.** Gate 1 eliminations, the three-finalist slate, the Gate 2 license audit, ADRs 0001 through 0003, the initial three-operator Issue #1 WAN drill topology (`OVHcloud US`, `Hetzner Europe` and an outbound-only Starlink home NixOS server), the three-step post-architecture execution queue and the clearnet front-porch policy in `docs/future-legacy-services.md` (retaining GitHub with portable seven-shard CI via `scripts/run-shard.sh`, and defaulting any future vanity domain plus opt-in external SMTP gateway to Cloudflare Registrar/Free DNS plus Amazon SES with zero member keys or internal mail on cloud providers) are locked-in decisions. Long-term multi-operator hosting diversity, legal structures, service rollout dates in Document 09, permanent member applications and lab fixtures remain open.
- **Scores are qualitative judgments**, weighted as 03 §3 describes. Free licensing is a separate eligibility gate. Urbit entered the finals as an explicit founder exception without changing its `71/100` score. Reference Reticulum `1.6.2` is excluded on licensing grounds.
- **Cite primary sources for verified facts.** Release versions and figures in 03 came from an earlier conversation without hands-on verification, and every 03 worksheet cell stays `Untested`. Record verified facts and experimental measurements in Round 3 and later logs with exact commands or source citations.
- **"Adopt first, compose where necessary, build only where justified"** (02 §IV) governs engineering scope. Keep first-party software small (`@commonwealth/charter`, `@commonwealth/mesh` and `@commonwealth/sdk`) while community services sit above the 8-capability boundary.
- **Use relative Markdown links** between repository files and verify they resolve with `python3 -B tests/tools/check_markdown_links.py`.

## Anti-slop writing and UI craft rules

All prose and HTML in this repository must read like direct human engineering writing. Copy and visual rules below incorporate guidance adapted from [unslop](https://github.com/heydamir/unslop) by Damir Sokolovsky (`@heydamir`, CC BY 4.0).

1. **Plain, active sentences:** Name the concrete actor and use a direct finite verb. Average 12 to 25 words per sentence. Split sentences past 35 words into two sentences, and keep paragraphs to 2 to 4 sentences.
2. **No double negatives or murky abstractions:** Write `"The community can run without any single country, government, corporation, host, domain registry, administrator or founder"` instead of `"no ... is ever indispensable"`. Write `"required runtime"` instead of `"indispensable runtime"`.
3. **No em-dashes (`—`) in prose:** Do not use ` — ` to splice clauses, parenthetical remarks, definitions or punchlines. Use a period, comma, colon or parentheses. Reserve `—` strictly for numbered document titles (`01 — ...`) where cross-references require them.
4. **Lists without the serial comma:** Write `"speech, conscience and association"`, never `"speech, conscience, and association"`.
5. **Sentence case and clean punctuation:** Use sentence case in section headings (`## Founding doctrine and project brief`) and spell out `and` instead of `&` in headings. Do not put exclamation marks (`!`) in prose or UI copy. Do not put trailing periods on headings, short labels, buttons or table headers.
6. **No emoji:** Never put emoji (`✅`, `⚠️`, `❌`, `🏆`, `✨`, `🚀`, `👋`) in Markdown prose, headings, badges, tables or UI labels. Use plain words (`Yes`, `Caveat`, `No`).
7. **No AI throat-clearing or tail clauses:**
   - Do not open sentences with negative parallelisms (`"Not X, not Y, just Z"`, `"It is not merely X; it is Y"`, `"Rather than X, we Y"`). State what the system does first.
   - Do not append participial tail clauses (`", ensuring..."`, `", culminating in..."`, `", highlighting..."`, `", underscoring..."`, `", enabling..."`).
   - Do not dodge `"is"` or `"uses"` with `"serves as"`, `"stands as"` or `"acts as"`.
8. **Banned slop vocabulary:** Never use `seamless`, `seamlessly`, `robust`, `comprehensive`, `meticulous`, `rigorous`, `pivotal`, `crucial`, `vital`, `indispensable`, `delve`, `tapestry`, `landscape`, `testament`, `underscores`, `showcases`, `leverage`, `leveraging`, `utilize`, `facilitate`, `foster`, `bolster`, `paradigm`, `synergy`, `holistic`, `streamline`, `empower`, `supercharge`, `unlock`, `magic`, `revolutionize`, `game-changing`, `cutting-edge`, `battle-tested`, `production-grade`, `rock-solid`, `first-class`, `high-signal`, `out of the box`, `clean`, `modern`, `sleek`, `minimal` (state exact line or dependency counts instead), `premium`, `importantly`, `notably`, `furthermore`, `moreover`, `additionally`, `in summary` or `in conclusion`.
9. **Specificity ("template check"):** If a heading, summary or claim would still fit after swapping in another project's name, rewrite it with this project's actual nouns, cryptographic primitives and measured figures. Never invent unverified claims or placeholder numbers.
10. **UI and portal restraint (member apps and web views):** Use one quiet neutral surface ramp, three text roles (`primary`, `secondary`, `muted`), `4.5:1` contrast, one restrained accent, a `4px` spacing grid, font weights `400` to `600` (never `800`–`900`), sentence-case labels without wide uppercase tracking, `tabular-nums` for figures and zero hue gradients, glows, decorative blobs or looping animations.

## CI/CD, pull requests and local testing rules

1. **Protected `main` branch (pull requests only):** `main` is branch-protected on GitHub (`enforce_admins: true`, pull request required, `Commonwealth CI Gate` required, force-push and deletion blocked). Never push directly to `main`. Create a feature branch (`git checkout -b <topic>`), commit focused changes, push the branch (`git push -u origin <topic>`) and open a pull request (`gh pr create`).
2. **Do not run the full test suite locally:** All full-suite verification runs on GitHub Actions CI across parallel shards (`.github/workflows/ci.yml`). Never run `npm test` or full multi-directory test sweeps on the local machine. When adding or modifying a test, you may run that single targeted test file once locally before pushing; skip local test execution otherwise so iteration stays fast.
3. **Shard CI as the repository grows:** Keep `.github/workflows/ci.yml` split across fast, independent parallel matrix shards that fan in to the `Commonwealth CI Gate` status check. `.github/workflows/ci.yml` delegates shard execution to `scripts/run-shard.sh <shard>` so CI remains portable across Git hosts. Add new shards whenever a new package, service or test group would slow down wall-clock CI runtime.
4. **PR test reporting and owner-only automerge:** `.github/workflows/pr-report-and-automerge.yml` posts a shard-by-shard pass/fail summary comment onto every pull request and squash-merges passing pull requests **only** when authored by verified repository owner `a-schaefers` (`user.id == 26800291`) from a branch in `a-schaefers/digital-commonwealth`. External and stranger pull requests never automerge. Add label `no-automerge` to hold an owner pull request open.
5. **Non-blocking background PR monitoring (no sleeping, no breaks):** After pushing a pull request, fork CI/merge monitoring (`gh pr checks <num> --watch` or `gh run watch`) to a background task (`WaitMsBeforeAsync: 500` to `1000` with `NotificationTimeoutSeconds`) and move straight to the next task. Never run `sleep` commands or sit idle between tasks while waiting on CI.

## Repository layout

Active Pear and Hypercore code lives in `commonwealth/`, declarative NixOS operator packaging lives in `flake.nix` and `nix/`, and the zero-Docker `systemd` fallback lives in `deploy/` and `scripts/bootstrap-operator.sh`. Portable CI shard execution lives in `scripts/run-shard.sh`, GitHub repository guardrails (`github.tf`) live in `terraform/` and active sharded CI/automerge workflows live in `.github/workflows/ci.yml` and `.github/workflows/pr-report-and-automerge.yml`. Historical candidate trials live in `lab/<candidate>/`, shared acceptance procedures in `tests/`, experimental transcripts in `results/`, disposable three-finalist reference prototypes in `phases/` and disabled manual-dispatch study workflows in `.github/workflows/`.
