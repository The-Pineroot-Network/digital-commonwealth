# Replaceable bootstrap infrastructure

This directory defines declarative Terraform infrastructure for the Digital Commonwealth on GitHub and Cloudflare (`D1`, `R2` and `Workers`). Hosting providers are replaceable utilities on the free or `$5` tier, never allegiances or single points of capture.

## Tool boundary between Terraform and Wrangler

Terraform and Wrangler manage separate layers so the two tools never overwrite each other's state.

| Layer | Owner | Resources managed |
|---|---|---|
| Stateful buckets and repository rules | Terraform (`terraform/`) | R2 buckets, disabled `r2.dev` managed domains, D1 database existence record, GitHub repository settings and `main` ruleset |
| Stateless compute and SQL schema | Wrangler (`edge/discovery-worker/`) | Worker script, D1 and R2 bindings and SQLite migrations in [migrations](../edge/discovery-worker/migrations/0001_public_index.sql) |

## Security and state invariants

1. **Zero secrets in git:** Operators supply `CLOUDFLARE_API_TOKEN`, `GITHUB_TOKEN`, `TF_VAR_account_id` and `backend.hcl` from local environment files at apply time. Pull request checks run `terraform fmt -check` and offline `terraform validate` with zero cloud credentials.
2. **R2 state backend credentials:** Create the state bucket out-of-band before running `terraform init -backend-config=backend.hcl`. Set `AWS_ACCESS_KEY_ID` to the Cloudflare R2 API token ID and set `AWS_SECRET_ACCESS_KEY` to the lowercase SHA-256 hex digest of that token's secret value.
3. **Destruction guard:** `r2.tf`, `d1.tf` and `github.tf` set `prevent_destroy = true` on durable buckets, the D1 database record and the repository.
4. **Client-side encryption only:** Cloudflare holds zero member private keys and zero plaintext correspondence. Operators encrypt `ColdBackup` snapshots with `scrypt` and `ChaCha20-Poly1305` before upload, and members encrypt `BlindMirrorStore` envelopes with `X25519` and `ChaCha20-Poly1305`.

## Provider exit path

Leaving Cloudflare requires no protocol change and no rewrite of member software. Dump the standard SQLite schema from [0001_public_index.sql](../edge/discovery-worker/migrations/0001_public_index.sql) onto any `$5` Linux VPS running `sqlite3`, then copy the encrypted R2 object prefixes to local disk or MinIO.

**Replaceable commodity hosting with zero provider lock-in and zero plaintext secrets on third-party servers.**
