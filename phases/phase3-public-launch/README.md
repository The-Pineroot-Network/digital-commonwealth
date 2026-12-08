# Phase 3 — Public Project Launch

**Status:** Active Phase 3 reference deliverable. Three finalists (**Freenet**, **Pear / Hypercore** and **Urbit**) advance head-to-head; no single foundational technology, hosting provider, implementation language, legal structure or member application has been selected.

**Companion documents:** [01 — Philosophical and Technical Foundation](../../docs/digital-commonwealth-foundation.md) · [02 — Platform and Launch Requirements](../../docs/digital-commonwealth-platform-requirements.md) · [06 — Finalist Architecture Comparison](../../research/digital-commonwealth-finalist-comparison.md) · [07 — Foundational Architecture Decision Record](../../adr/0001-foundational-architecture-decision.md) · [08 — Reference Deployment Specification](../../docs/digital-commonwealth-reference-deployment.md) · [Next Steps and Development Roadmap](../../research/digital-commonwealth-next-steps.md)

## 1. Purpose and Scope

Phase 3 delivers the public launch portal, machine-readable builder interface contracts and reproducible multi-finalist distribution packaging specified in [Next Steps (§8)](../../research/digital-commonwealth-next-steps.md) and [Platform Requirements (§V–§VI)](../../docs/digital-commonwealth-platform-requirements.md). All member-facing applications (mail, chat, file storage, social publishing and Git hosting) remain deferred until foundation selection completes under [07 — Foundational Architecture Decision Record](../../adr/0001-foundational-architecture-decision.md).

## 2. Deliverables

| Artifact | Path | Role |
|---|---|---|
| Self-contained static portal | [site/](../../site/index.html) | Zero-external-dependency HTML5 and CSS portal covering overview, charter, finalists, builder APIs and autonomous operator drills |
| Shared capabilities specification | [specs/capabilities-v0.json](specs/capabilities-v0.json) | Foundation-neutral `0.1.0-draft` contract covering envelopes, cryptographic proofs, error codes, scopes and all eight APIs in `02 §VI` |
| Validator and packager | [launch_packager.py](launch_packager.py) | Python 3 standard-library tool validating HTML5 structure, offline purity, internal links, 8-API completeness and deterministic bundles |
| Automated test suite | [test_phase3.py](test_phase3.py) | `unittest` suite checking positive and negative HTML, link, schema and deterministic SHA-256 bundle invariants |

## 3. Portal Pages (`site/`)

Every page in `site/` avoids remote fonts, external scripts, third-party stylesheets and tracking beacons so the portal renders identically offline inside Freenet, Pear, Urbit or conventional static web hosting. Every page carries an explicit notice that no single foundational technology has been selected.

| Page | Source | Covered material |
|---|---|---|
| Overview | [site/index.html](../../site/index.html) | Project abstract, three-finalist slate, portal index and pending selection status |
| Charter & Governance | [site/charter.html](../../site/charter.html) | Classical liberal principles, nonpartisan due process, identity-membership separation and sovereign doctrine |
| Finalists & Gates | [site/finalists.html](../../site/finalists.html) | Head-to-head comparison of Freenet, Pear / Hypercore and Urbit, primary eliminations and ADR 07 gates |
| Builders & APIs | [site/builders.html](../../site/builders.html) | All eight Shared Application Capabilities (`0.1.0-draft`) and permission-scoped extension without central gatekeepers |
| Operators | [site/operators.html](../../site/operators.html) | Credential separation, DNS-free contact bundles, encrypted backups and the four founder-independence drills |
| Stylesheet | [site/style.css](../../site/style.css) | System-font accessible stylesheet with light and dark color schemes and zero external imports |

## 4. Multi-Finalist Distribution Packaging

Running `launch_packager.py build` produces reproducible, SHA-256-manifested bundles containing `site/` and `specs/capabilities-v0.json` for all three approved finalists without selecting any single foundation:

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

**Publish identically across every finalist until unrelated operators and ordinary members choose one.**
