# CLAUDE.md

This file guides agents and contributors working in this repository.

## What this repository is

This repository holds the open digital-commonwealth software substrate (`commonwealth/`), NixOS and Linux operator packaging (`flake.nix`, `nix/` and `deploy/`), capability schema (`specs/capabilities-v0.json`) and focused documentation (`docs/`) powering **The Pineroot Network** (`pineroot.net`, **Pineroot** in conversation, `Planted 2026`): an invitation-only, noncommercial, nonpartisan digital commonwealth and independent builder network grounded in classical liberal principles (`Libertas · Communitas · Scientia` / `Sovereignty · Community · Free Software`).

What is built, and what is still open:
- **Peer-to-peer core (`commonwealth/`):** Runs on Holepunch (`Pear 3.8.0`, `Hypercore 11.41.2`, `HyperDHT 6.37.0`, `Hyperswarm 4.17.2` and `Bare 1.40.0`) under `100%` permissive free software licenses (`Apache-2.0`, `MIT` and `ISC` across all `81` locked packages). A `300`-line portable layer adds an Ed25519 steward ledger (`1-of-1` founder-steward by default, upgradable to `2-of-3` co-stewards, with zero server-count voting and a one-command `--fork-from` member right to fork), `2-of-3` friend key recovery and ChaCha20-Poly1305 encrypted mail, alongside encrypted member rooms, P2P `git bundle` sharing and optional Urbit (`%commonwealth`) and Nostr bridges.
- **Distributed host-network Linux operators (`flake.nix`, `nix/` and `deploy/`):** Combines **static-IP public Linux bootstrap hosts across independent networks and jurisdictions with outbound-only private mirrors (`--outbound-only`) behind NAT, CGNAT or inbound firewalls** for zero-downtime live rendezvous failover and off-site replication, with zero Docker containers, serverless bindings or required DNS domains for internal peering.
- **Clearnet gatehouse (`pineroot.net`), optional external mail bridge, WireGuard VPN exit gateway and portable CI (`docs/future-legacy-services.md`, `scripts/run-shard.sh` and `terraform/`):** Internal Pineroot mail stays peer-to-peer (`[INTERNAL-E2EE]`), external SMTP inbound encrypts in memory to the member's `X25519` public key (zero plaintext stored on disk) and authenticated outbound (`POST /v1/outbound`) relays via Resend on Cloudflare DNS. The Charter-backed WireGuard exit gateway (`commonwealth-vpn-gateway` / `nix/vpn-gateway-module.nix`) routes enrolled member traffic with `vpn:exit` subkeys and zero traffic logging. GitHub hosts our replaceable public code mirror and 6-shard Actions CI runner, backed by `GitExchangeService` `git bundle` feeds for a 15-minute exit to self-hosted Forgejo.
- **Open scope:** Long-term multi-operator hosting diversity, legal structure and permanent member applications remain open. Historical platform evaluations and prototype trials before architecture lock-in live strictly at Git tag `archive/founding-research-v0`.

## The document set

Every Markdown file in this repository follows the same plain-English, anti-slop and operational-discretion style rules. The seven website pages in `docs/*.md` carry dual `Overview` (`SIMPLE`) and `Technical` layers, while supporting repository docs (`CLAUDE.md`, `commonwealth/README.md`, `deploy/README.md`, `terraform/README.md` and `images/CREDITS.md`) are single-layer developer and operator references:

| File | Layering | Role and scope rule |
|---|---|---|
| `docs/index.md` | Dual (`Overview` + `Technical`) | Front page (`README.md` symlinks here): newcomer overview, summary, 5 pillars, module table and quickstart. It ends at `Quickstart` and the tagline |
| `docs/README.md` | Dual (`Overview` + `Technical`) | Documentation map and six-shard CI milestone table, with queued work as rows in that table |
| `docs/foundation.md` | Dual (`Overview` + `Technical`) | Pineroot principles and governance (`Planted 2026`), classical liberal digital commonwealth, five pillars and three operating rules |
| `docs/architecture.md` | Dual (`Overview` + `Technical`) | Four-layer stack, distributed operator topology, services, bridges and NixOS packaging |
| `docs/specifications.md` | Dual (`Overview` + `Technical`) | Key lifecycle, `1-of-1` to `2-of-3` steward ledger, `--fork-from`, `contact-bundle.json`, `.cwbackup` and 8 capabilities |
| `docs/security-and-drills.md` | Dual (`Overview` + `Technical`) | Trust boundaries, Sybil resistance, public bootstrap and outbound-only mirror separation, four survival drills and onboarding check |
| `docs/future-legacy-services.md` | Dual (`Overview` + `Technical`) | Static pine-tree gatehouse, `you@pineroot.net` zero-plaintext inbound and authenticated outbound mail bridge, WireGuard VPN exit gateway and GitHub 6-shard CI mirror |
| `specs/capabilities-v0.json` | JSON schema | Language-agnostic 8-capability envelopes, proofs, scopes and operations for app builders |
| `commonwealth/README.md` | Single (`Technical`) | JavaScript workspace table, targeted test commands and `cw` / `operator_daemon.js` / `mail_bridge_daemon.js` / `vpn_gateway_daemon.js` CLI reference |
| `deploy/README.md` | Single (`Technical`) | NixOS (`kexec`, `nixos-anywhere`, ISO, `mail-bridge-module.nix`, `vpn-gateway-module.nix`, outbound CGNAT mirror) and plain `systemd` runbook |
| `terraform/README.md` | Single (`Technical`) | Declarative GitHub branch protection and `pineroot.net` Cloudflare edge and mail DNS in `terraform/` |
| `images/CREDITS.md` | Single (`Technical`) | Asset pack structure, generation provenance, Wikimedia Commons seed attributions and MIT / CC BY-SA 4.0 licenses |
| `CLAUDE.md` | Single (`Agent rules`) | Authoritative repository architecture, style, opsec, CI/CD and living-documentation rules (`AGENTS.md` symlinks here) |

## Living documentation and synchronization mandate

Treat documentation and `CLAUDE.md` as required deliverables that ship in lockstep with every change rather than an afterthought:

1. **Keep code, website (`docs/*.md`), supporting READMEs and `CLAUDE.md` synchronized in the same change:** Whenever you add, rename, remove or alter a CLI flag, daemon, service, NixOS option, Terraform resource, build script, image asset or workflow rule, update every affected document in the same commit and pull request so nothing ever falls behind or gets neglected.
2. **Maintain all three documentation tiers together:**
   - **Website pages (`docs/*.md`):** Update the authoritative `TECHNICAL` layer and update the `SIMPLE` (`Overview`) layer whenever user-visible behavior, capabilities or milestones change. Keep top-level hero and opening lines timeless (defining Pineroot as an enduring digital home rather than advertising single built-in tools like email or chat in line 1).
   - **Supporting repository docs (`commonwealth/README.md`, `deploy/README.md`, `terraform/README.md`, `images/CREDITS.md` and `specs/capabilities-v0.json`):** Keep single-layer references accurate against actual filenames, flags and configurations under the exact same plain-English, anti-slop and opsec rules. Avoid brittle hardcoded test-count totals (`35/35`) that go stale when tests are added.
   - **`CLAUDE.md` (`AGENTS.md` symlink) and `The-Pineroot-Network/ops-notes`:** Update `CLAUDE.md` itself whenever repository conventions, layout, site build pipelines, architectural rules or agent workflows change so future agents always inherit current instructions. Update private `ops-notes` whenever live fleet hosts, vendors, plan rates or operational procedures change.

## Brand, tone, focus and governance rules

- **The Pineroot Network (`pineroot.net`), a digital commonwealth:** Our public community and network name is **The Pineroot Network** (called **Pineroot** in conversation, `Planted 2026`), while **digital commonwealth** ("a digital commonwealth" or "the digital-commonwealth substrate") names our civic model and open `@commonwealth/*` software engine. Refer to Pineroot straightforwardly as a **network** (or community), to participants as **members** rather than "a fellowship" or "fellows" and to our foundational rules as **principles** / **network rules** / **steward ledger** rather than "the charter" (while keeping internal code symbols such as `@commonwealth/charter` and `CharterLedger` intact). Keep the tone serious, adult, understated and focused on network sovereignty and engineering rather than clubhouse slogans or vanity perks ("root" means both cryptographic root access to your own identity and permanent roots outside corporate platforms, and the emblem is a pine tree with its roots showing). Core taglines include *"Deep roots. Your keys."*, *"Rooted in liberty."*, *"Root access to your own identity."* and *"Planted 2026."* alongside `Libertas · Communitas · Scientia` (`Sovereignty · Community · Free Software`).
- **Use the plain-English `README.md` tone in every file across the repository.** Write all Markdown files (both dual-layer `docs/*.md` pages and single-layer supporting `README.md` / `CREDITS.md` / `CLAUDE.md` files) in direct, approachable, jargon-light human English so any builder or member can read a file in two minutes. Keep `README.md` bounded at `### Quickstart` (plus the closing bold tagline), and keep individual `docs/*.md` files concise (`60` to `130` lines per layer).
- **State what we build, and never compare it with rejected systems.** Never pad documents with historical scorecards or comparisons against candidate platforms, cloud databases or container tools we do not use. Historical comparisons belong only at Git tag `archive/founding-research-v0`.
- **Separate locked-in decisions from open questions.** Our Pineroot (`pineroot.net`) brand and two-lane `you@pineroot.net` mail architecture (`docs/future-legacy-services.md`), Holepunch + Ed25519 steward-ledger stack, `1-of-1` founder-steward launch governance with cryptographic right to fork (upgradable to `2-of-3` co-stewards as Pineroot grows), distributed operator separation (public Linux bootstrap hosts paired with `--outbound-only` private mirrors) and NixOS + plain `systemd` packaging are locked in. Long-term multi-operator hosting diversity, legal structures and permanent member applications remain open.
- **Keep public documentation institutional, vendor-neutral and operationally discreet (three-tier public/private/secret split).** Write public documentation in this repository for any independent operator or builder. Never disclose live server counts, geographic regions, residential or satellite hosting, backup schedules, live webhook paths, personal server prices, billing tiers, VPS vendor endorsements, personal ISP names, live operator IPs, internal hostnames or personal Gists in public files. Record live fleet size, locations, operator IPs, hostnames, specific hosting providers, plan rates and host runbooks in the private `The-Pineroot-Network/ops-notes` repository. Keep private signing seeds, API tokens and passphrases strictly inside local `0700` and `0600` workstation storage (`~/.local/share/pineroot/`).
- **"Adopt first, compose where necessary, build only where justified"** governs code scope. Keep core first-party software small (`@commonwealth/charter`, `@commonwealth/mesh` and `@commonwealth/sdk`) while community apps sit above the 8-capability boundary (`specs/capabilities-v0.json`).
- **Verify links, schema and doc hygiene** with `python3 -B tests/tools/check_markdown_links.py` and `python3 -B tests/tools/check_repo_docs.py`.

## Writing rules against slop and AI-isms

These rules bind every sentence written for this repository:
- both layers of `docs/*.md`, the supporting READMEs, `images/CREDITS.md` and `CLAUDE.md`
- site strings in `scripts/build_docs_html.py` (`PAGE_SOCIAL` descriptions, mode captions, the 404 text) and the social card text
- member client and `pineroot.net` gatehouse UI copy, and the descriptions in `specs/capabilities-v0.json`
- commit messages and pull request bodies

The owner adopted them on 2026-12-16 from the house style of the owner's other publishing work, where readers who spot one AI-ism stop trusting the rest. They apply to our own sentences only, never to what we quote, to code or to log output.

### The four tests

- **The deletion test:** Delete the sentence in your head. If every fact, step, command and needed transition survives, the sentence was ceremony. Cut it.
- **The room test:** Read it aloud to a room of builders and new members. Rewrite any sentence nobody would say to that room.
- **The deep tell:** The writing is smooth and empty. Every sentence is the safest one available, and the reader could have guessed it from the heading. The cure is the particular fact: the file, the flag, the port, the primitive, the byte count, the date, the number that does not round off.
- **The absurdity test:** Ask what the opposite claim would be. If no serious project would claim the opposite ("untested", "badly designed", "insecure by design"), the claim is table stakes. Delete it.

### Cut first, never synonym-swap

When a phrase fails these rules, delete the whole sentence or lop off the clause. Nearly every time, that is the fix. Never trade the bad phrase for a thesaurus neighbour ("live and verified" for "fully operational", "seamless" for "frictionless"). That puts a new coat on the same disease. A sentence that adds no concrete fact about Pineroot, its code or its members goes. Shorter beats padded. A reader can scroll to what they want, so do not summarize what sits a screen away. The owner's verdict on padded copy elsewhere was "too much words", and "be more interesting, shorter and concise".

### Ceremonial AI-speak (twelve kinds)

Ceremonial language performs a virtue of good writing (fairness, rigor, depth, punch) instead of doing the work.
1. **Rating:** grading the thing before stating it ("a powerful feature", "an important note", "a serious threat model", "famous", "notable", "interesting", "significant").
2. **Performed credit:** "to its credit", "in fairness to the old design".
3. **Performed honesty:** "to be clear", "honestly", "to be candid", "we must admit".
4. **Reflex contrast:** "not X, but Y" where nobody claimed X, "Rather than X, we Y", "It is not merely X. It is Y.", or the same shape repeated nearby. State what the system does first.
5. **Pointing:** "Note that", "Notice", "It is worth noting", "Keep in mind", "Importantly".
6. **Stingers:** a closing line that restates the paragraph or adds only cadence ("That is the whole point.", "No servers required."). The page's one bold closing tagline in `SHARED` is the only exception.
7. **Ventriloquism:** what an absent party (a founder, an attacker, a regulator, "most users") would think or do, with nothing behind it.
8. **Fake dialogue:** a question no real reader would ask, answered at once ("Why does this matter?", "What does this mean for you?").
9. **Stage directions:** "Let's look at", "Below we cover", "As we will see", "Next, we turn to".
10. **Metaphor on autopilot:** a figure extended after it stops adding meaning. The pine and root figure belongs to the taglines. Prose about the system uses the technical word ("fork the network", never "branch off and plant a new one" twice in a page).
11. **Authority garnish:** a quotation, standard, RFC or well-known name decorating a point already made.
12. **Doc-talk:** a sentence whose subject is the page, the section, the document or its plan ("This page explains", "The next section covers", "As described below"). Open a section with the fact, the case or the command. End it on the last fact, not a pointer. A cross-reference is a plain link on the words it is about ("see [Specifications](docs/specifications.md)").

### Machine fingerprints

1. **Signature words:** seamless, seamlessly, robust, comprehensive, meticulous, rigorous, pivotal, crucial, vital, indispensable, delve, tapestry, landscape, testament, underscore, showcase, leverage, utilize, facilitate, foster, bolster, paradigm, synergy, holistic, streamline, empower, supercharge, unlock, magic, revolutionize, game-changing, cutting-edge, battle-tested, production-grade, rock-solid, first-class, high-signal, out of the box, clean, modern, sleek, minimal (state the exact line or dependency count instead), premium, intricate, vibrant, multifaceted, nuanced, embark, garner, boasts, interplay, indelible, quietly, load-bearing, deeply rooted, realm of, resonate with, navigate the, valuable insights. One may be the exact word. A cluster is a fingerprint. Use the plain word.
2. **Empty intensifiers:** truly, genuinely, profoundly, remarkably, incredibly, notably, importantly, furthermore, moreover, additionally.
3. **"Serves as" for "is":** "serves as", "stands as", "acts as", "functions as", "marks a shift", "represents a turning point". Write "is", "was", "has" or "uses".
4. **Significance asserted, not shown:** "a key role", "a lasting impact", "sets the stage", "a broader movement", and the trailing clause that adds it (", ensuring...", ", enabling...", ", highlighting...", ", underscoring...", ", reflecting...", ", culminating in...", ", paving the way..."). Give the fact that shows it, or cut.
5. **Vague attribution:** "experts agree", "security researchers note", "many users want". Name who, and where, or state the fact.
6. **Hedging disclaimers:** "should be read as ... rather than ...", "does not by itself", "details are limited". Say what is known, or leave it out. A qualification stays if it adds a distinction and goes if it only lowers the claim.
7. **Vague connection:** "associated with", "connected with", "integrates with", "works with", where the plain relation belongs (signs, stores, relays, calls, reads, seals).
8. **Elegant variation:** cycling names for one thing. Pineroot is "Pineroot" or "the network", never also "the commonwealth", "our digital home" and "the platform" in one page. A member is a member. A key is named by its kind every time ("the Ed25519 identity key").
9. **The reflexive three:** three adjectives or three clauses as a habit of rhythm. Give two when there are two.
10. **"From X to Y" and "whether ... or":** breadth gestured at with nothing named between. Name the things.
11. **Formula openers and closers:** "In today's world", "At its core", "In summary", "In conclusion", "remains relevant", and the closing paragraph that restates and ends on uplift ("Together, these pieces form...").
12. **Stiff synonyms:** utilize, facilitate, commence, prior to, in order to, authored. Write use, help or let, begin, before, to, wrote.
13. **Uniform rhythm and symmetry:** every bullet the same length, every section the same size, every table cell a full sentence. Give the weight where the matter is. Use short lines for verdicts and turns, and longer sentences joined by commas or "and" for walking through an example. A run of short sentences all the way through reads as a drum.
14. **This repository's own slop:**
    - **Feature stacking:** four or more products, flags, versions or figures crammed into one sentence with parenthetical asides. One claim per sentence. Version pins live in the lockfile and the module table, not in prose.
    - **Code font as decoration:** backticks mark only what a reader types or finds in code (commands, flags, paths, package names, identifiers, config keys, a port in a firewall rule). Never put numbers, ratios, percentages, years, slogans or plain product names in code font. Write 2-of-3, 300 lines, 100 percent and Planted 2026 as plain text.
    - **Link and path stuffing:** a link sits on the words it is about, once per section. Never trail a claim with "([flake.nix](flake.nix) and [deploy/](deploy/README.md))".
    - **Defining Pineroot by absence:** "zero Docker containers, serverless bindings or required DNS domains". Say what it runs on. "Zero" stays only for a measured fact a reader relies on (the mail bridge writes zero plaintext to disk), said once.
    - **Brand words as filler:** "digital commonwealth", "sovereignty", "sovereign" and "locked in" repeated for cadence. "Digital commonwealth" appears at most once a page, where it names the civic model.
    - **Ceremonial headings:** "Founding doctrine", "Abstract (TL;DR)", "Manifesto". A heading names what its section holds ("How invites work").
    - **Status narration:** "settled and implemented", "live and verified". A status appears once, in the roadmap table, with the test or date that shows it.
15. **Boasting of table stakes:** never advertise competence every serious project already has ("fully tested", "carefully designed", "secure by design", "privacy-first", "production-ready", "well-documented", "open and auditable"). Announcing basic competence sounds like an amateur trying to prove legitimacy. Name what only Pineroot has (2-of-3 friend key recovery, the `--fork-from` command, the mail bridge sealing to the member's X25519 key in memory) or say nothing.
16. **Universal claims:** "every", "all", "always", "never" and "any" appear only with a count, a test or the code behind them.
17. **Say it once and stop:** no tail that restates what the sentence said (", so members stay in control", "in a fully decentralized way"). End the sentence on its fact.
18. **Name the actor:** write Pineroot, the operator daemon, the member or the steward as the subject. Use "we" only for a decision the founders made, and never to praise the project.

**Never flagged:** a contrast that corrects something a real person or document actually claimed, a quotation that supplies the evidence, a short line that delivers a new claim, concrete plain writing with real objects in it, and a word used in its literal technical sense. Never flag anything only because it sounds like AI. Judge what the sentence does.

### House punctuation and sentence shape

- **No semicolon** in our sentences. Split the sentence or join it with a comma and "and".
- **No long dash,** em (`—`) or en (`–`). Write ranges as "60 to 130".
- **Colons** only after a bold lead-in label, before a list, table or code block, and inside code, quotations, titles, times and references. Never mid-sentence to stage a punchline.
- **Straight quotes only** (`"` and `'`), never curly quotes.
- **No serial comma:** "speech, conscience and association".
- **Sentence case** in headings, "and" never "&", no trailing period on headings, labels, buttons or table headers.
- **No exclamation marks and no emoji** in prose, headings, badges, tables or UI labels. Use plain words (Yes, Caveat, No).
- **Plain, active sentences:** name the concrete actor and use a direct finite verb. Average 12 to 25 words. Split any sentence past 35 words. Keep paragraphs to 2 to 4 sentences.
- **No double negatives or murky abstractions:** write "Pineroot can run without any single country, government, corporation, host, domain registry, administrator or founder", never "no ... is ever indispensable".
- **No ambiguous "it", "this" or "that".** Name the thing.
- **One sense per key term.** Introduce a technical term once, say it plainly, then use it without apology.
- **Quotations** keep their source's words and punctuation exactly, semicolons and dashes included.
- **The template check:** if a heading, summary or claim would still fit after swapping in another project's name, rewrite it with this project's own nouns, cryptographic primitives and measured figures. Never invent a claim or a placeholder number.

### How writing is checked

- **The mechanical list:** `tests/tools/check_repo_docs.py` fails CI on banned words and phrases, semicolons, em and en dashes, curly quotes, emoji, exclamation marks, trailing "-ing" clauses, reflex-contrast openers and doc-talk phrases in every Markdown file. This section is the only place exempt. When the owner bans a phrase, add it to `BANNED_SLOP_TERMS` or `SLOP_PATTERNS` in the same change.
- **The judgment list:** the deep tell, the twelve ceremonial kinds, elegant variation, the reflexive three, rhythm, stingers, feature stacking and code-font decoration need a reader. For a new page or a rewrite, a fresh agent that did not draft the text audits it read-only and fixes nothing. Each finding gives its place, the exact quote, its kind, why it does no work (one line), the fix (cut it, or a rewrite using only facts already there) and a confidence (high, medium or low). The audit reads the first and last sentence of every section for doc-talk and stingers, and ends with the five most overused patterns. A separate pass applies the findings. The writer never grades its own work.

### UI and portal restraint

These rules for member apps and the `pineroot.net` gatehouse adapt [unslop](https://github.com/heydamir/unslop) by Damir Sokolovsky (`@heydamir`, CC BY 4.0). Use one quiet neutral surface ramp, three text roles (`primary`, `secondary`, `muted`), 4.5:1 contrast, one restrained natural pine accent and a single crisp pine-tree-with-roots mark. Lay out on a 4px spacing grid with font weights 400 to 600 (never 800 or 900), sentence-case labels without wide uppercase tracking and `tabular-nums` for figures. Use no hue gradients, glows, decorative blobs or looping animations.

## CI/CD, pull requests and local testing rules

1. **Protected `main` branch (pull requests only):** `main` is branch-protected on GitHub (`pull_request` required, `Commonwealth CI Gate` and `plan` required, force-push and deletion blocked with zero bypass actors). Never push directly to `main`. Create a feature branch (`git checkout -b <topic>`), commit focused changes, push the branch (`git push -u origin <topic>`) and open a pull request (`gh pr create`).
2. **Do not run the full test suite locally:** Full-suite verification runs on GitHub Actions CI across six parallel shards (`.github/workflows/ci.yml`). Never run `npm test` or full multi-directory test sweeps locally. When adding or modifying a test, run at most that single targeted test file once locally before pushing.
3. **Shard CI as the repository grows:** Keep `.github/workflows/ci.yml` split across fast parallel shards (`repo-integrity`, `infra-and-operator`, `charter-and-cli`, `mesh-and-drills`, `sdk` and `services-and-bridges`) delegated to `scripts/run-shard.sh <shard>` and fanning in to `Commonwealth CI Gate`.
4. **PR test reporting and owner-only automerge:** `.github/workflows/pr-report-and-automerge.yml` posts a shard-by-shard summary comment onto every pull request and squash-merges passing pull requests **only** when opened by verified repository owner `a-schaefers` (`user.id == 26800291`) from a branch in `The-Pineroot-Network/digital-commonwealth`. Add label `no-automerge` to hold an owner pull request open.
5. **Non-blocking background PR monitoring (no sleeping, no breaks):** After pushing a pull request, fork CI monitoring (`gh pr checks <num> --watch`) to a background task (`WaitMsBeforeAsync: 500` to `1000` with `NotificationTimeoutSeconds`) and move straight to the next task. Never run `sleep` commands or sit idle waiting on CI.
6. **Pipeline-only Terraform changes for GitHub and Cloudflare:** Change GitHub and Cloudflare settings strictly through `terraform/` pull requests and the `.github/workflows/terraform.yml` pipeline (`terraform-production` approval via `scripts/ci_approve.sh`). Never run `wrangler`, `gh`, `curl` or local `terraform apply` to change GitHub or Cloudflare settings locally (keep `gh` strictly for pull requests and CI runs). When a setting is unsupported by Terraform (or holds bootstrap billing, super-admin or secret state), change it only in the GitHub or Cloudflare web control panel dashboards.
7. **Private operational documentation (`The-Pineroot-Network/ops-notes`):** Keep live operator IP addresses, hostnames, specific hosting vendors, plan rates, hardware inventory and internal infrastructure runbooks in the private `The-Pineroot-Network/ops-notes` organization repository rather than this public repository. Agents with organization access should consult `The-Pineroot-Network/ops-notes` during live deployments and must never commit secret keys, tokens, passphrases or payment card details to either repository.
8. **Fleet monitoring:** Prometheus and Grafana watch the live network, and their setup is documented in the maintainer's private `../a-new-network` repository, in `configs/pineroot/README.md`. A change that adds or renames an operator service, port, feed or workflow needs an update there too. Never copy addresses, hostnames or readings from it into this repository.

## Dual-layer documentation (Overview and Technical)

Every website Markdown file in `docs/*.md` (`docs/index.md`, `docs/README.md`, `docs/foundation.md`, `docs/architecture.md`, `docs/specifications.md`, `docs/security-and-drills.md` and `docs/future-legacy-services.md`) contains two static reading layers compiled into one HTML page by `scripts/build_docs_html.py`:

1. **`SIMPLE` (`Overview` mode, default on `pineroot.net`, hidden on GitHub):** Wrap approachable general-audience Markdown inside a single multi-line HTML comment starting with `<!-- BEGIN: SIMPLE` on its own line (without `-->`) and closing with `END: SIMPLE -->` on its own line. GitHub hides the comment automatically so repository Markdown stays developer-oriented.
2. **`TECHNICAL` (`Technical` mode, implicit default):** All unmarked Markdown outside `SIMPLE` and `SHARED` is authoritative technical documentation (explicit `<!-- BEGIN: TECHNICAL -->` and `<!-- END: TECHNICAL -->` markers are optional).
3. **`SHARED` (shown in both modes and on GitHub):** Wrap content suitable for both audiences (such as a page's closing bold tagline) between `<!-- BEGIN: SHARED -->` and `<!-- END: SHARED -->`.

Follow these editorial rules whenever creating or modifying `docs/*.md`:

- Update both layers whenever a user-visible capability or status changes, while treating `TECHNICAL` as the authoritative specification.
- Write `SIMPLE` as an independent editorial experience from a prospective member's perspective (*what it does for you, what you can accomplish and why nobody can trap you*), never as a mechanical subsection-by-subsection summary of technical minutiae.
- Omit cryptographic acronyms, wire-format field names, port numbers, RFC numbers and internal procedures from `SIMPLE` when they do not benefit a general reader.
- Keep all anti-slop writing rules and operational-security rules enforced across both `SIMPLE` and `TECHNICAL`, never invent unsupported marketing claims and never sacrifice technical depth for brevity.

## Site build, styling and images

The site at `pineroot.net` is built from `docs/*.md` and published by `.github/workflows/pages.yml`. Read this before changing how it looks.

- **Build and preview:** `scripts/build_docs_html.py` (Python standard library only) extracts and renders both `Overview` (`SIMPLE` + `SHARED`) and `Technical` (`TECHNICAL` + `SHARED`) layers into each HTML page alongside `site.css`, `site-mode.js` and `images/`. It also writes `404.html`, a root `favicon.ico`, `site.webmanifest` and `.nojekyll`. To preview, run `python3 -B scripts/build_docs_html.py --src docs --out <dir>` and then `python3 -m http.server 8765 -d <dir>`. Its tests are `tests/tools/test_build_docs_html.py` (`SiteArtTests` covers the art and share tags).
- **Light, dark and reading modes:** Color scheme follows the device setting through `prefers-color-scheme` with no theme toggle. `docs/site-mode.js` runs in `<head>` to persist the visitor's `Overview` or `Technical` choice in `localStorage` without flicker, while pure CSS `:has(#mode-technical:checked)` radio rules let visitors switch modes even when JavaScript is disabled. `docs/site.css` defines the palette as `:root` variables (`--paper #fefaf0`, `--ink`, `--ink-soft`, `--pine #265c3b`, `--pine-wash #e6efe8`, `--gold #b9822a`, `--teal #3d7c77`). A `@media (prefers-color-scheme: dark)` block redefines the same variables for dusky slate pine (`--paper #2d3a33`, `--pine #8bd4a4`). Style with the variables, never raw colours, so both schemes stay right.
- **Layout:** `--container` follows the Bootstrap 5 container widths (540, 720, 960, 1140 and 1320 px). The top bar, the side contents list, the text and the page-turn links share its edges. From 1200 px `#content` forms a two-column grid where the contents list (`--toc`, 16rem) is a `position: sticky` side column bounded inside `<main>` (so it scrolls away cleanly above `.page-turn` and `.foot-forest` without overlapping the footer) and the text fills the rest of the container.
- **Images go through the manifest:** `images/manifest.json` describes every file in `images/` (`path`, `width`, `height`, `alt`, `use`, `mode` and `dark_variant` or `light_variant`). Add an entry for every new image. Images the site does not show live in `images/unused/`, which keeps the same subfolders (`unused/heroes/`, `unused/icons/`, `unused/wikipedia/`). To use one again, move the file back out and drop the `unused/` prefix from its manifest `path` before the build uses it. Replaced images wait in the root `trash/` folder, in the same layout as `images/`, until they are deleted. The build never reads `trash/`. `_picture_html()` reads it and emits a `<picture>` whose `(prefers-color-scheme: dark)` source is the dark twin, so a dark variant appears with no extra code. Painted art has no frame, while other content images get a 1px paper-edge border.
- **Where the art goes:** These constants in `scripts/build_docs_html.py` place the art. `INDEX_HERO_ART` sets the home page painting. The inner pages (Principles through Roadmap) carry no page painting or heading spots. They show only the site-wide art shared with the home page. `PAGE_ART` holds only the `404` painting. The retired inner-page heroes stay in `images/heroes/` because `scripts/make_social_cards.sh` builds the share cards from them. `SEAL_ART` puts the seal atop every footer, and `WORDMARK_ART` puts the wordmark under the side contents list. The forest strip above the footer is `.foot-forest` in `docs/site.css`.
- **Share tags:** `PAGE_SOCIAL` gives every page its own description (160 characters at most) and its own 1200x630 card for `og:image` and `twitter:image`. The cards live in `images/social/` and come from `scripts/make_social_cards.sh` (ImageMagick and the P052 font). A new page needs a `PAGE_SOCIAL` entry, a card and a manifest entry.
- **README art:** `README.md` is a symlink to `docs/index.md`, so one file serves GitHub and the site's home page. The GitHub-only painting and seal sit between `<!-- readme-only -->` and `<!-- /readme-only -->` lines. The H1 is the wordmark image with alt text `The Pineroot Network`. `_site_markdown()` drops those blocks and turns the image H1 back into a text H1 before the site renders, because the home page has its own hero, wordmark and seal.

## Repository layout

Active peer-to-peer JavaScript code lives in `commonwealth/`, the language-agnostic 8-capability schema lives in `specs/capabilities-v0.json`, focused project documentation lives in `docs/`, declarative NixOS operator packaging lives in `flake.nix` and `nix/`, and the plain `systemd` fallback lives in `deploy/` and `scripts/bootstrap-operator.sh`. Portable CI shard execution lives in `scripts/run-shard.sh`, GitHub and `pineroot.net` Cloudflare Terraform configurations (`github.tf`, `zone.tf` and `dns.tf`) live in `terraform/`, the site's image asset pack (with `images/manifest.json` describing every file and `images/CREDITS.md` crediting the Wikimedia Commons seed images) lives in `images/` (light and dark variants, the repository is MIT licensed in `LICENSE`), documentation and schema checks live in `tests/tools/` and CI, automerge and Terraform workflows live in `.github/workflows/`.
