# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this repository is

A small set of founding documents for the **Digital Commonwealth**: an invitation-only, noncommercial, nonpartisan community whose platform is meant to be decentralized, federated and encrypted. This public research repository holds founding documents, validation procedures and disposable candidate experiments.

The project has completed foundational architecture selection and is moving into founding infrastructure validation and community service design. **On 2026-12-07, ADR 0001 ratified Pear `3.8.0` / Hypercore `11.41.2` (`Track B — Compose`) with a portable Ed25519 2-of-3 co-steward charter, Shamir recovery and ChaCha20-Poly1305 AEAD correspondence layer as the primary foundation, paired with an optional Urbit `%commonwealth` Clay companion bridge desk and optional Nostr signed-event public feeds. No hosting provider, legal structure or permanent member application has been selected.** Every living document states what is ratified and what remains open, and edits must keep that distinction true.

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
| 06 | `research/digital-commonwealth-finalist-comparison.md` | Surviving-candidate comparison, WAN/CGNAT analysis and Battle of the Bands | Historical and comparative decision record |
| 07 | `adr/0001-foundational-architecture-decision.md` | Accepted Foundational Architecture Decision Record (Pear / Hypercore + portable Ed25519 + Urbit bridge) | Accepted record; supersede via a new ADR if revisited |
| 08 | `docs/digital-commonwealth-reference-deployment.md` | Multi-operator validation drills, Test 12 usability protocol and deployment profiles | Living validation specification |
| 09 | `docs/digital-commonwealth-services-roadmap.md` | Post-ratification community services architecture and phased implementation roadmap | Living service plan |
| — | `research/digital-commonwealth-next-steps.md` | Roadmap: project stages, research tracks, validation checklist, lab and backlog | Living plan |

How they depend on each other:
- 02 is a companion to 01, and 03 builds on both. A companion document does not modify the documents before it; 03 says this explicitly.
- The next-steps checklist (Section 3) adapts the 12 acceptance tests in 03 §18. If one changes, check the other.
- The candidate scores and shortlist appear in 03 (§3, §19) and are repeated in next-steps §2. Keep them consistent.
- Next-steps §9 tracks documents **04–09**: Threat Model and Architectural Invariants, Round 3 Experimental Research, Finalist Architecture Comparison, Foundational Architecture Decision Record, Reference Deployment Specification and Community Services Architecture and Implementation Roadmap. New documents should follow that numbering and open with a status line and companion-document links as the existing ones do.

## Rules for editing the documents

- **Keep `README.md` and its `Abstract (TL;DR)` current.** Update `README.md` and the `## Abstract (TL;DR)` section whenever experimental findings, candidate statuses, architecture decisions, service roadmaps, documents or project stages advance so the front-page summary never falls behind.
- **Keep proposals apart from decisions.** Gate 1 eliminations, the three-finalist slate, the Gate 2 license audit and the ADR 0001 foundational platform selection (Pear / Hypercore + portable Ed25519 charter + optional Urbit `%commonwealth` companion bridge and Nostr public feeds) are approved decisions. Specific hosting providers, legal entities, service rollout schedules in Document 09 and the "Commonwealth Hello" lab fixtures remain proposals unless the user explicitly approves them.
- **Scores are provisional qualitative judgments**, weighted as 03 §3 describes; free licensing is a separate eligibility gate. Urbit is kept as an explicit exception for professional reasons, which must never add to its technical score (`71/100`). Reticulum is excluded for licensing, though it has a technical score.
- **Treat evidence as unverified.** Release versions, dates and network measurements in 03 are carried over from an earlier conversation and have not been rechecked; Round 2 included no hands-on tests and every historical worksheet cell reads `Untested`. Record hands-on evidence separately in Round 3 and subsequent validation logs. When you verify a fact against a primary source, say so and cite that source.
- **"Adopt first, compose where necessary, build only where justified"** (02 §IV) is the governing policy. With the foundation ratified in ADR 0001, first-party software remains minimal (core charter, identity recovery and shared 8-capability SDK) while community services follow the phased architecture in Document 09.
- **Match the house style:** formal and measured, plain declarative sentences, and lists without the serial comma ("speech, conscience and association"). Use tables for comparisons, and close a document with a short bold tagline. Docs 01–02 number their sections with Roman numerals; 03 and next-steps use Arabic numerals.
- Links between documents are relative Markdown links. Keep them working if a file is renamed.

## Research repository

The layout follows next-steps §4. Put experimental deployments in `lab/<candidate>/`, common procedures in `tests/`, evidence in `results/` and historical study CI/CD definitions in `.github/workflows/` (kept for archival reproducibility with automatic triggers disabled post-ratification). Use at least three independently configured nodes and a clean client for the full acceptance exercise. Lab tools do not select production infrastructure or languages.
