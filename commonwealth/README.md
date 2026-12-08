# Digital Commonwealth: Pear and Hypercore founding workspace

**Status:** Post-ratification founding workspace for the Digital Commonwealth under [07 — Foundational Architecture Decision Record](../adr/0001-foundational-architecture-decision.md) (Accepted 2026-12-07). This workspace enacts **Pear `3.8.0` and Hypercore `11.41.2`, Track B (Compose)** as the primary foundation, paired with an optional **Urbit `%commonwealth` Clay companion bridge** and optional **Nostr** public signed-event export. Hosting providers, legal structure and permanent member service commitments remain open; **no hosting provider, legal structure or permanent member application has been selected**.

**Companion documents:** [07 — Foundational Architecture Decision Record](../adr/0001-foundational-architecture-decision.md) · [08 — Reference Deployment Specification](../docs/digital-commonwealth-reference-deployment.md) · [09 — Community Services Architecture and Implementation Roadmap](../docs/digital-commonwealth-services-roadmap.md) · [Component License Inventory](../research/component-licenses.md) · [Project Overview](../README.md)

## 1. Purpose and architectural boundary

This workspace implements the Tier 0 founding substrate, Tier 1 community service primitives and Tier 2 companion interoperability bridges defined in [09 — Community Services Architecture and Implementation Roadmap](../docs/digital-commonwealth-services-roadmap.md). Under the policy of **adopt first, compose where necessary, build only where justified**, Holepunch modules handle network transport, Noise-authenticated peer discovery and append-only replication. Portable cryptographic identity, 2-of-3 co-steward governance, application sandboxing and companion bridges live in separate modules decoupled from storage internals. While this reference runtime is written in JavaScript for Bare and Node.js, the eight-capability JSON contract (`capabilities-v0.json`) and RFC 8032 / RFC 8439 wire envelopes are language-agnostic so builders in Rust, C, Go, Zig, Python or Hoon can integrate over local IPC or native Bare C addons without writing JavaScript.

## 2. Workspace layout

| Path | Package and tier | Responsibilities |
|---|---|---|
| [packages/charter/](packages/charter/index.js) | `@commonwealth/charter` (Tier `0.2`) | RFC 8032 Ed25519 and X25519 portable identities, bounded device subkeys, GF(256) Shamir 2-of-3 social recovery, HKDF unlinkable personas, single-use zero-PII `cw-invite:v0:` invitations, 2-of-3 co-steward `CharterLedger` and dissent-protected `DueProcessLedger` |
| [packages/mesh/](packages/mesh/index.js) | `@commonwealth/mesh` (Tier `0.1`) | Numeric `HyperDHT` bootstrapper, `Hyperswarm` Noise multi-core replication, zero-knowledge `BlindMirrorStore` for mobile CGNAT and offline delivery, DNS-free signed `ContactBundle`, `scrypt` plus ChaCha20-Poly1305 cold backup/restore, warm bootstrap rotation supervisor and four live multi-operator survival drills |
| [packages/sdk/](packages/sdk/index.js) | `@commonwealth/sdk` (Tier `0.3`) | Native JavaScript 8-capability sandboxed runtime (`identity`, `authorization`, `storage`, `communications`, `publishing`, `federation`, `event` and `applicationDiscovery`) with encrypted-at-rest Hypercore namespaces and non-gatekept `pear://` bundle verification |
| [cli/](cli/cw.js) | `cw` CLI and Test 12 recorder (Tier `0.2`) | Zero-dependency member, steward and operator CLI (`init-stewards`, `invite`, `onboard`, `recover`, `contact-verify`, `backup`, `restore`, `record-test12` and `drills`) |
| [services/](services/index.js) | Tier 1 community services | `channels.js` (private E2EE channels with epoch key rotation and opt-in public knowledge archives), `mail.js` (`[INTERNAL-E2EE]` blind-mirrored store-and-forward correspondence with anti-downgrade guards) and `git_exchange.js` (signed `git bundle` repository replication, patch feeds and `pear://` builder package exchange) |
| [bridges/](bridges/index.js) | Tier 2 companion bridges | `urbit/` (`@p` bidirectional Ed25519 link attestations, opt-in `%commonwealth-fact` export and [commonwealth-bridge.hoon](bridges/urbit/desk/app/commonwealth-bridge.hoon) Gall agent) and `nostr/` (zero-dependency pure BIP-340 secp256k1 Schnorr NIP-01 public announcement exporter with private-leakage refusal) |

## 3. Dependency and license baseline

The workspace manifest pins `hypercore@11.41.2`, `hyperdht@6.37.0` and `hyperswarm@4.17.2` with zero unapproved native or runtime additions. All `81/81` locked Holepunch npm packages match the Gate 2 `100%` permissive (`Apache-2.0`, `MIT` and `ISC`) transitive license audit recorded in [Component License Inventory](../research/component-licenses.md).

## 4. Verification and test commands

Run the full workspace suite or individual package, CLI, service and bridge suites from `commonwealth/`:

```bash
cd commonwealth

# Full test suite across charter, mesh, sdk, cli, services and bridges
npm test

# Targeted layer suites
npm run test:charter
npm run test:mesh
npm run test:sdk
npm run test:cli
npm run test:services
npm run test:bridges

# Execute the four multi-operator survival drills (Founder loss, device loss, blind-mirror/revocation and cold restore)
npm run drills
```

## 5. CLI usage (`cli/cw.js`)

The `cw` CLI (`node cli/cw.js`) exposes member onboarding, steward governance, operator verification, encrypted backup and Test 12 usability recording without external CLI dependencies:

```bash
cd commonwealth

# 1. Initialize a 2-of-3 co-steward genesis directory and signed contact bundle
node cli/cw.js init-stewards --dir ./stewards --name "Digital Commonwealth" --bootstrap 127.0.0.1:49737

# 2. Verify a DNS-free signed contact bundle
node cli/cw.js contact-verify --bundle ./stewards/contact-bundle.json

# 3. Issue a single-use zero-PII invitation packet from an active steward
node cli/cw.js invite --dir ./stewards --steward steward-a --ttl 86400 --hint founding-cohort

# 4. Onboard a member device and generate 2-of-3 GF(256) Shamir recovery shares
node cli/cw.js onboard --dir ./alice --label alice --invite "cw-invite:v0:..." --passphrase "passphrase" --stewards-dir ./stewards

# 5. Recover member identity from any two Shamir shares
node cli/cw.js recover --share1 ./alice/shamir-share-1.json --share2 ./alice/shamir-share-3.json --label alice --out ./alice-recovered --passphrase "passphrase"

# 6. Create and restore an encrypted scrypt + ChaCha20-Poly1305 operator cold backup
node cli/cw.js backup --source ./stewards --out ./stewards.cwbackup --passphrase "backup-passphrase" --operator steward-b
node cli/cw.js restore --in ./stewards.cwbackup --target ./stewards-restored --passphrase "backup-passphrase"

# 7. Validate and strip PII from a consenting Test 12 usability observation
node cli/cw.js record-test12 --in ./raw-test12.json --out ./sanitized-test12.json

# 8. Run the four survival drills (pass --json for machine-readable output)
node cli/cw.js drills --json
```

**Compose the smallest verifiable substrate on permissive code and prove every survival invariant before inviting the community.**
