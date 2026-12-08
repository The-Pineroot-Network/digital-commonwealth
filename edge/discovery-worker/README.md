# Stateless discovery and blind mirror worker

This zero-dependency ES module handles public discovery indexes and ciphertext blind-mirror offload for the Digital Commonwealth on Cloudflare Free or `$5` Workers, D1 and R2. All responses send `X-Robots-Tag: noindex, noai, noimageai`, and the worker rejects private key material or unencrypted JSON envelopes with HTTP `400`.

## Endpoints

| Method and path | Binding | Purpose |
|---|---|---|
| `GET /health` | None | Reports substrate status and `plaintext_secrets_stored: false` |
| `GET /v0/contacts` | `DB` | Lists signed DNS-free `ContactBundle` records |
| `POST /v0/contacts` | `DB` | Validates hex keys and Ed25519 signature, then upserts a contact bundle |
| `GET /v0/manifests` | `DB` | Lists SHA-256 and Ed25519 signed `pear://` or `git bundle` manifests |
| `POST /v0/manifests` | `DB`, `BUNDLES` | Registers signed release digests and optional archive bytes |
| `PUT /v0/blind-mirrors/:envelopeId` | `DB`, `BLIND_MIRRORS` | Stores opaque `x25519-chacha20-poly1305` ciphertext bytes and routing pointer |
| `GET /v0/blind-mirrors?recipient=<hash>` | `DB` | Lists pending ciphertext pointers for a 64-hex recipient hash |
| `GET /v0/blind-mirrors/:envelopeId` | `DB`, `BLIND_MIRRORS` | Returns raw ciphertext bytes for a stored envelope |

## Cloudflare deployment

Apply the SQLite migration and publish the worker with Wrangler after Terraform creates `commonwealth-public-index`, `commonwealth-bundles` and `commonwealth-blind-mirrors`:

```bash
cd edge/discovery-worker
npx wrangler d1 migrations apply commonwealth-public-index --remote
npx wrangler deploy
```

## Running on a `$5` Linux VPS

This module uses standard Web `Request` and `Response` primitives plus standard SQLite DDL in [0001_public_index.sql](migrations/0001_public_index.sql). Operators leaving Cloudflare can run the same `worker.js` file inside Node.js `http.createServer` backed by `node:sqlite` (`DatabaseSync`) and a local directory or MinIO bucket.

**Portable edge discovery and encrypted store-and-forward with zero npm dependencies.**
