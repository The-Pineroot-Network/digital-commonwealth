# Phase 3: Public project launch

**Status:** Active Phase 3 reference deliverable reflecting ADR 0001 ratification (2026-12-07). **Pear `3.8.0` / Hypercore `11.41.2` (`Track B: Compose`)** is the ratified primary foundation with the portable Ed25519 2-of-3 co-steward charter, Shamir recovery and AEAD correspondence layer. Optional **Urbit `%commonwealth` Clay companion bridge desk**, optional **Nostr** signed-event public feeds and **Freenet `0.2.172`** static mirrors remain supported. No hosting provider, legal structure or permanent member application has been selected.

**Companion documents:** [01 — Philosophical and Technical Foundation](../../docs/digital-commonwealth-foundation.md) · [02 — Platform and Launch Requirements](../../docs/digital-commonwealth-platform-requirements.md) · [06 — Finalist Architecture Comparison](../../research/digital-commonwealth-finalist-comparison.md) · [07 — Foundational Architecture Decision Record](../../adr/0001-foundational-architecture-decision.md) · [08 — Reference Deployment Specification](../../docs/digital-commonwealth-reference-deployment.md) · [Next Steps and Development Roadmap](../../research/digital-commonwealth-next-steps.md)

## 1. Purpose and scope

Phase 3 packages the canonical Markdown front page, machine-readable builder contracts and reproducible multi-finalist bundles specified in [Next Steps (§8)](../../research/digital-commonwealth-next-steps.md) and [Platform Requirements (§V–§VI)](../../docs/digital-commonwealth-platform-requirements.md). Under [07 — Foundational Architecture Decision Record](../../adr/0001-foundational-architecture-decision.md), Pear and Hypercore form the primary foundation while Urbit `%commonwealth` and Freenet static mirrors stay supported. Permanent member applications (mail, chat, file storage, social publishing and Git hosting) remain unselected pending Tier 0 hardening and Phase 1 WAN validation.

## 2. Deliverables

| Artifact | Path | Role |
|---|---|---|
| Canonical Markdown front page | [README.md](../../README.md) | Repository front page linking founding doctrine, requirements, threat model, architecture records and active software modules |
| Shared capabilities specification | [specs/capabilities-v0.json](specs/capabilities-v0.json) | Ratified-foundation `0.1.0-draft` contract covering envelopes, cryptographic proofs, error codes, scopes and all eight APIs in `02 §VI` |
| Validator and packager | [launch_packager.py](launch_packager.py) | Python 3 standard-library tool validating UTF-8 Markdown docs, offline purity, relative links, 8-API completeness and deterministic bundles |
| Automated test suite | [test_phase3.py](test_phase3.py) | `unittest` suite checking positive and negative Markdown, link, schema and deterministic SHA-256 bundle invariants |

## 3. Canonical Markdown launch documents

The repository Markdown tree replaces the retired static HTML site as the canonical public publication surface. Validation rejects active HTML tags (`<script>`, `<iframe>`, `<object>`, `<embed>`), remote stylesheets, tracking images and root-relative links outside fenced code blocks. Every build also checks that [README.md](../../README.md) keeps an explicit notice stating that hosting providers, legal structure and permanent member applications remain open.

| Document | Source | Covered material |
|---|---|---|
| Front page and roadmap | [README.md](../../README.md) | Project abstract, ADR 0001 verdict, active `commonwealth/` modules and repository document index |
| Architecture records index | [adr/README.md](../../adr/README.md) | Index of accepted and proposed architecture decision records |
| Foundational ADR 0001 | [adr/0001-foundational-architecture-decision.md](../../adr/0001-foundational-architecture-decision.md) | Ratification of Pear `3.8.0` and Hypercore `11.41.2` with Urbit and Nostr bridges |
| Foundation doctrine | [docs/digital-commonwealth-foundation.md](../../docs/digital-commonwealth-foundation.md) | Classical liberal charter, five sovereignty pillars and operational principles |
| Platform requirements | [docs/digital-commonwealth-platform-requirements.md](../../docs/digital-commonwealth-platform-requirements.md) | Member experience, builder requirements, evaluation criteria and the eight shared capabilities |
| Threat model | [docs/digital-commonwealth-threat-model.md](../../docs/digital-commonwealth-threat-model.md) | Protected assets, adversary model, trust boundaries and survival invariants |
| Reference deployment | [docs/digital-commonwealth-reference-deployment.md](../../docs/digital-commonwealth-reference-deployment.md) | Multi-operator WAN validation drills, Test 12 protocol and operator profiles |
| Services roadmap | [docs/digital-commonwealth-services-roadmap.md](../../docs/digital-commonwealth-services-roadmap.md) | Post-ratification Tier 0 through Tier 3 community services plan |

## 4. Multi-finalist distribution packaging

Running `launch_packager.py build` packages the canonical Markdown documents and [specs/capabilities-v0.json](specs/capabilities-v0.json) into deterministic, SHA-256-manifested bundles. It writes identical source trees for the primary runtime (`pear-bare`), the Urbit companion bridge (`urbit-clay-desk`) and the Freenet static mirror (`freenet-website`).

| Bundle directory | Target finalist | Packaged layout |
|---|---|---|
| `freenet-website/` | Freenet `0.2.172` | `freenet.toml` (`entrypoint = "README.md"`), `web/` Markdown tree, deterministic `website-archive.tar.xz` and `manifest.json` |
| `pear-bare/` | Pear `3.8.0` / Hypercore `11.41.2` | `package.json` (`entrypoint = "assets/README.md"`), loopback `127.0.0.1` `index.js` Markdown server, `assets/` tree and `manifest.json` |
| `urbit-clay-desk/` | Urbit (`Vere 4.6`) | `desk.bill`, `sys.kelvin`, Clay `web/` Markdown tree and `manifest.json` |

## 5. Verification

Run the Python 3 standard-library validator, unit tests and Markdown link check from the repository root:

```sh
python3 -B phases/phase3-public-launch/launch_packager.py validate
python3 -B -m unittest discover -s phases/phase3-public-launch -p 'test_*.py'
python3 -B tests/tools/check_markdown_links.py
```

**Publish the foundation documents openly and verify every mirror from identical digests.**
