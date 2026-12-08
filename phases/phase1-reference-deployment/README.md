# Phase 1: Reference deployment tooling

**Status:** Phase 1 reference deployment specification and tooling supporting all three Round 4 finalists (**Pear / Hypercore** ratified as primary foundation in ADR 0001, **Urbit** retained as optional companion bridge and **Freenet** preserved as Track A runner-up). No hosting provider, legal structure or permanent member application has been selected.

**Companion documents:** [04 — Threat Model and Architectural Invariants](../../docs/digital-commonwealth-threat-model.md) · [06 — Finalist Architecture Comparison](../../research/digital-commonwealth-finalist-comparison.md) · [08 — Reference Deployment Specification](../../docs/digital-commonwealth-reference-deployment.md) · [Next Steps Roadmap](../../research/digital-commonwealth-next-steps.md) · [Common acceptance specification](../../tests/README.md)

## 1. Purpose and scope

This directory holds the Phase 1 reference deployment, out-of-band contact handoff, encrypted off-host cold backup and founder-decommissioning tools for the three approved finalists. Every script uses only the Python 3 standard library and the OpenSSL CLI.

The tooling automates four operational boundaries defined in [08 — Reference Deployment Specification](../../docs/digital-commonwealth-reference-deployment.md):

1. **Multi-operator administrative separation:** Generates distinct role directories (`founder-a`, `operator-b`, `operator-c`, `clean-client-d` and `post-founder-client-e`) with zero shared steward keys, zero shared transport keys, separate SSH identity keys, distinct autonomous system declarations and distinct jurisdiction metadata.
2. **DNS-free numeric bootstrap handoff:** Signs and verifies Ed25519 contact bundles restricted to numeric IPv4 or IPv6 socket endpoints. Retiring `founder-a` removes all founder endpoints so `post-founder-client-e` sees only surviving operators `operator-b` and `operator-c`.
3. **Authenticated encrypted cold backup and restore:** Packages operator state into a deterministic tar archive, signs the manifest with the operator's Ed25519 key, derives keys with `scrypt` plus `HKDF-SHA256` and encrypts with RFC 8439 ChaCha20-Poly1305 AEAD. Restoring writes byte-identical files onto an empty replacement directory while rejecting wrong passphrases and single-byte tampering.
4. **Secret hygiene and founder-decommissioning preflight:** Audits mode `0700` secret directories, checks `0600` private key files and verifies zero private key leakage in public export bundles. It also confirms that surviving operators and post-founder clients hold zero dependencies on `founder-a`.

## 2. Finalist Phase 1 operational footprint

The table below compares the Phase 1 operational profile generated for each finalist across the primary foundation, companion bridge and Track A runner-up without committing production hosting infrastructure.

| Operational dimension | Profile A1: Freenet `v0.2.172` | Profile B1: Pear `v3.8.0` / Hypercore `11.41.2` | Profile C: Urbit `Vere v4.6` (explicit exception) |
|---|---|---|---|
| **Pinned runtime artifacts** | `freenet` (`7529fab4...`) and `fdev` (`d106173b...`) | `pear` `v3.8.0` (`1c496c52...`) and `bare` `v1.40.0` (`f1a693c4...`) | `vere-v4.6` (`f332e96d...`) and `urbit-v4.6.pill` (`f8b08c53...`) |
| **Always-on operator services** | Gateway peer (`--is-gateway --skip-load-from-network --disable-auto-update`) and loopback WebSocket API | `hyperdht --bootstrap` node, `pear seed` store and 2-of-3 co-steward Hypercore replica | Persistent Vere ship pier (`-B` pill, `-e` self-hosted Azimuth RPC and `-H` galaxy override) |
| **Bootstrap addressing** | Numeric `<ip:port>,<x25519_hex>` gateway descriptors | Numeric `--dht-bootstrap <ip:port>` list (sidecar restart required on change) | Numeric UDP Ames sockets with `-H` overrides replacing `bootstrap.urbit.org` and `roller.urbit.org` |
| **Client credential boundary** | Empty initial client `state/`; local API bound to `127.0.0.1` | Empty initial client `state/`; zero operator DHT or authority keys | Empty initial client `state/`; zero star or galaxy operator keys |
| **Cold backup target** | `state/config`, `state/data` and node metadata | Retained Pear store, authority feed state and node metadata | Persistent ship pier directory and pill verification metadata |

## 3. CLI reference

[reference_deployment.py](reference_deployment.py) provides the CLI entrypoints below and is also an importable Python module.

### Generate multi-operator bundles

```sh
python3 -B phases/phase1-reference-deployment/reference_deployment.py generate-topology \
  --candidate freenet \
  --output-dir /tmp/dc-phase1-freenet \
  --base-ip 198.51.100.10
```

Supported `--candidate` values are `freenet`, `pear` and `urbit`. Each generated deployment includes `topology.json`, `contact-bundle-v1.json`, `contact-bundle-post-founder-v2.json` and isolated role directories containing `secrets/` (`0700`), `public/` (run manifest, `systemd` unit template, `env-check.sh` and contact bundle) and `state/` (`0700`, empty for client roles).

### Sign, verify and retire contact bundles

```sh
python3 -B phases/phase1-reference-deployment/reference_deployment.py verify-contact-bundle \
  --bundle /tmp/dc-phase1-freenet/contact-bundle-post-founder-v2.json \
  --trusted-key "$(cat /tmp/dc-phase1-freenet/charter_verifying_key.hex)" \
  --require-founder-retired
```

Use `sign-contact-bundle` to sign canonical payloads and `retire-founder-bundle` to remove `founder-a`, increment the bundle sequence number and re-sign for `post-founder-client-e`.

### Encrypted off-host cold backup and restore

```sh
python3 -B phases/phase1-reference-deployment/reference_deployment.py backup-store \
  --state-dir /tmp/dc-phase1-freenet/operator-b/state \
  --output /tmp/operator-b-cold.dcbak \
  --passphrase-env DC_BACKUP_PASSPHRASE \
  --privkey /tmp/dc-phase1-freenet/operator-b/secrets/steward_ed25519_priv.pem \
  --operator-id operator-b \
  --candidate freenet

python3 -B phases/phase1-reference-deployment/reference_deployment.py restore-store \
  --snapshot /tmp/operator-b-cold.dcbak \
  --target-dir /tmp/replacement-host-b/state \
  --passphrase-env DC_BACKUP_PASSPHRASE \
  --trusted-key "$(cat /tmp/dc-phase1-freenet/operator-b/public/steward_ed25519_pub.hex)"
```

### Secret hygiene audit and founder-decommissioning preflight

```sh
python3 -B phases/phase1-reference-deployment/reference_deployment.py audit-operator-dir \
  --operator-dir /tmp/dc-phase1-freenet/operator-b

python3 -B phases/phase1-reference-deployment/reference_deployment.py preflight-decommission \
  --deployment-dir /tmp/dc-phase1-freenet
```

## 4. Verification

Run the automated test suite and relative Markdown link check from the repository root:

```sh
python3 -B -m unittest discover -s phases/phase1-reference-deployment -p 'test_*.py'
python3 -B tests/tools/check_markdown_links.py phases/phase1-reference-deployment/README.md
```

**Surviving operators must be able to deploy, back up, restore and onboard members after the founder disappears.**
