# Phase 3 — Public Project Launch

**Status:** Active Phase 3 reference deliverable reflecting ADR 0001 ratification (2026-12-07). **Pear `3.8.0` / Hypercore `11.41.2` (`Track B — Compose`)** with the portable Ed25519 2-of-3 co-steward charter, Shamir recovery and AEAD correspondence layer is ratified as the primary foundation, paired with the optional **Urbit `%commonwealth` Clay companion bridge desk**, optional **Nostr** signed-event public feeds and **Freenet `0.2.172`** retained as completed Track A runner-up and static mirror target. No hosting provider, legal structure or permanent member application has been selected.

**Companion documents:** [01 — Philosophical and Technical Foundation](../../docs/digital-commonwealth-foundation.md) · [02 — Platform and Launch Requirements](../../docs/digital-commonwealth-platform-requirements.md) · [06 — Finalist Architecture Comparison](../../research/digital-commonwealth-finalist-comparison.md) · [07 — Foundational Architecture Decision Record](../../adr/0001-foundational-architecture-decision.md) · [08 — Reference Deployment Specification](../../docs/digital-commonwealth-reference-deployment.md) · [Next Steps and Development Roadmap](../../research/digital-commonwealth-next-steps.md)

## 1. Purpose and Scope

Phase 3 delivers the public launch portal, machine-readable builder interface contracts and reproducible multi-finalist distribution packaging specified in [Next Steps (§8)](../../research/digital-commonwealth-next-steps.md) and [Platform Requirements (§V–§VI)](../../docs/digital-commonwealth-platform-requirements.md). Under [07 — Foundational Architecture Decision Record](../../adr/0001-foundational-architecture-decision.md), Pear / Hypercore is ratified as the primary foundation with Urbit `%commonwealth` and Freenet static mirror support retained, while all permanent member-facing applications (mail, chat, file storage, social publishing and Git hosting) remain unselected pending Tier 0 hardening and Phase 1 WAN validation.

## 2. Deliverables

| Artifact | Path | Role |
|---|---|---|
| Self-contained static portal | [site/](../../site/index.html) | Zero-external-dependency HTML5 and CSS portal covering overview, charter, finalists, builder APIs and autonomous operator drills |
| Shared capabilities specification | [specs/capabilities-v0.json](specs/capabilities-v0.json) | Ratified-foundation `0.1.0-draft` contract (`pear-hypercore` primary, `urbit` and `nostr` bridges) covering envelopes, cryptographic proofs, error codes, scopes and all eight APIs in `02 §VI` |
| Validator and packager | [launch_packager.py](launch_packager.py) | Python 3 standard-library tool validating HTML5 structure, offline purity, internal links, 8-API completeness and deterministic bundles |
| Automated test suite | [test_phase3.py](test_phase3.py) | `unittest` suite checking positive and negative HTML, link, schema and deterministic SHA-256 bundle invariants |

## 3. Portal Pages (`site/`)

Every page in `site/` avoids remote fonts, external scripts, third-party stylesheets and tracking beacons so the portal renders identically offline inside Pear, Urbit, Freenet or conventional static web hosting. Every page announces ADR 0001 ratification and carries an explicit notice that no hosting provider, legal structure or permanent member application has been selected.

| Page | Source | Covered material |
|---|---|---|
| Overview | [site/index.html](../../site/index.html) | Project abstract, ADR 0001 ratified foundation verdict, Community Services Roadmap (Document 09) and portal index |
| Charter & Governance | [site/charter.html](../../site/charter.html) | Classical liberal principles, nonpartisan due process, identity-membership separation and sovereign doctrine |
| Finalists & Gates | [site/finalists.html](../../site/finalists.html) | Head-to-head comparison of Freenet, Pear / Hypercore and Urbit, primary eliminations and ADR 07 ratification and launch gates |
| Builders & APIs | [site/builders.html](../../site/builders.html) | All eight Shared Application Capabilities (`0.1.0-draft`), Pear / Bare primary runtime and portable cross-substrate contracts |
| Operators | [site/operators.html](../../site/operators.html) | Credential separation, DNS-free contact bundles, encrypted backups, Profile B1 primary ops and the four founder-independence drills |
| Stylesheet | [site/style.css](../../site/style.css) | System-font accessible stylesheet with light and dark color schemes and zero external imports |

## 4. Multi-Finalist Distribution Packaging

Running `launch_packager.py build` produces reproducible, SHA-256-manifested bundles containing `site/` and `specs/capabilities-v0.json` for the ratified primary runtime (`pear-bare`), the optional Urbit companion bridge (`urbit-clay-desk`) and the Freenet static mirror (`freenet-website`):

| Bundle directory | Target finalist | Packaged layout |
|---|---|---|
| `freenet-website/` | Freenet `0.2.172` | `freenet.toml`, `web/` asset tree, deterministic `website-archive.tar.xz` and `manifest.json` |
| `pear-bare/` | Pear `3.8.0` / Hypercore `11.41.2` | `package.json`, offline loopback `index.js` launcher, `assets/` tree and `manifest.json` |
| `urbit-clay-desk/` | Urbit (`Vere 4.6`) | `desk.bill`, `sys.kelvin`, Clay `web/` desk tree and `manifest.json` |

## 5. Verification

Run the Python 3 standard-library validator, unit tests and Markdown link check from the repository root:

```sh
python3 -B phases/phase3-public-launch/launch_packager.py validate
python3 -B -m unittest discover -s phases/phase3-public-launch -p 'test_*.py'
python3 -B tests/tools/check_markdown_links.py phases/phase3-public-launch/README.md
```

**Ratify the foundation openly and publish identically across primary, bridge and static mirror targets.**
