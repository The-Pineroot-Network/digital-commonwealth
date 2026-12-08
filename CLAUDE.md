# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this repository is

A small set of founding documents for the **Digital Commonwealth**: an invitation-only, noncommercial, nonpartisan community whose platform is meant to be decentralized, federated and encrypted. This public research repository holds founding documents, validation procedures and disposable candidate experiments.

The project is in the research stage. **No foundational technology, hosting provider, implementation language, legal structure or member application has been selected.** Every document says so, and edits must keep it true.

## The document set

The documents are numbered in their own cross-references, though the filenames carry no numbers:

| No. | File | Role | How it changes |
|---|---|---|---|
| — | `README.md` | Project overview, `Abstract (TL;DR)` and document index | Keep continuously up to date; must never fall behind research or project progress |
| 01 | `docs/digital-commonwealth-foundation.md` | Philosophy, technical doctrine and defining principles | Meant to stay stable; change only on explicit direction |
| 02 | `docs/digital-commonwealth-platform-requirements.md` | Requirements, evaluation criteria and research acceptance criteria (Section X) | May evolve as practical constraints appear |
| 03 | `research/digital-commonwealth-round-2-research.md` | Scored assessment of candidate platforms, Round 3 acceptance tests (Section 18) and evaluation worksheet | Historical Round 2 baseline |
| 04 | `docs/digital-commonwealth-threat-model.md` | Threat model, trust boundaries and survival invariants | Living specification |
| 05 | `research/digital-commonwealth-round-3-research.md` | Hands-on experimental evidence register and 12-test matrix | Living research record |
| 06 | `research/digital-commonwealth-finalist-comparison.md` | Proposed surviving-candidate comparison and maintenance burdens | Updates as experimental evidence and decisions advance |
| 07 | `adr/0001-foundational-architecture-decision.md` | Proposed Foundational Architecture Decision Record and pre-decision gates | Remains `Proposed` until human sign-off and multi-operator gates close |
| 08 | `docs/digital-commonwealth-reference-deployment.md` | Multi-operator validation drills, Test 12 usability protocol and deployment profiles | Living validation specification |
| — | `research/digital-commonwealth-next-steps.md` | Roadmap: project stages, research tracks, validation checklist, planned lab, backlog | Living plan |

How they depend on each other:
- 02 is a companion to 01, and 03 builds on both. A companion document does not modify the documents before it; 03 says this explicitly.
- The next-steps checklist (Section 3) adapts the 12 acceptance tests in 03 §18. If one changes, check the other.
- The candidate scores and shortlist appear in 03 (§3, §19) and are repeated in next-steps §2. Keep them consistent.
- Next-steps §9 plans documents **04–08**: Threat Model and Architectural Invariants, Round 3 Experimental Research, Finalist Architecture Comparison, Foundational Architecture Decision Record, and Reference Deployment Specification. New documents should follow that numbering and those titles, and open with a status line and companion-document links as the existing ones do.

## Rules for editing the documents

- **Keep `README.md` and its `Abstract (TL;DR)` current.** Update `README.md` and the `## Abstract (TL;DR)` section whenever experimental findings, candidate statuses, documents or project stages advance so the front-page summary never falls behind the research.
- **Keep proposals apart from decisions.** The candidate eliminations, the order of investigation, the lab layout and the "Commonwealth Hello" test application are recommendations, not approved decisions. Do not word them as settled unless the user approves them.
- **Scores are provisional qualitative judgments**, weighted as 03 §3 describes; free licensing is a separate eligibility gate. Urbit is kept as an explicit exception for professional reasons, which must never add to its technical score. Reticulum is excluded for licensing, though it has a technical score.
- **Treat evidence as unverified.** Release versions, dates and network measurements in 03 are carried over from an earlier conversation and have not been rechecked; Round 2 included no hands-on tests and every historical worksheet cell reads `Untested`. Record new hands-on evidence separately in Round 3. Do not present these as verified. When you do verify one against a primary source, say so and cite that source.
- **"Adopt first, compose where necessary, build only where justified"** (02 §IV) is the governing research policy. Application work (mail, chat, storage, Git hosting and so on) stays deferred until the foundation is chosen.
- **Match the house style:** formal and measured, plain declarative sentences, and lists without the serial comma ("speech, conscience and association"). Use tables for comparisons, and close a document with a short bold tagline. Docs 01–02 number their sections with Roman numerals; 03 and next-steps use Arabic numerals.
- Links between documents are relative Markdown links. Keep them working if a file is renamed.

## Research repository

The layout follows next-steps §4. Put experimental deployments in `lab/<candidate>/`, common procedures in `tests/`, evidence in `results/` and public CI in `.github/workflows/`. Use at least three independently configured nodes and a clean client for the full acceptance exercise. Lab tools do not select production infrastructure or languages.
