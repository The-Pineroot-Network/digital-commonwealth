# GitHub guardrails and Cloudflare edge

This directory holds declarative Terraform configuration for **The Pineroot Network** (`pineroot.net`) across [github.tf](github.tf), [zone.tf](zone.tf), [dns.tf](dns.tf) and [imports.tf](imports.tf). Operator nodes still deploy onto raw-UDP Linux hosts through NixOS ([flake.nix](../flake.nix)) or [deploy/](../deploy/README.md).

## Managed GitHub settings

1. **Branch protection on `main`:** Enforces pull requests, blocks deletion and non-fast-forward pushes and requires both `Commonwealth CI Gate` and `plan` status checks.
2. **Organization and repository Actions:** Requires commit-SHA pinning across organization and repository workflows and restricts runs to GitHub-owned, verified and Nix installer actions.
3. **Secrets and Dependabot:** Enables secret scanning, push protection, Dependabot vulnerability alerts and automated security updates, stores libsodium sealed-box Actions secrets (`RESEND_API_KEY`, `RESEND_SEND_API_KEY`, `INBOUND_MAIL_BRIDGE_IPV4` and `INBOUND_MAIL_BRIDGE_IPV6`) and keeps `prevent_destroy = true` on the repository.
4. **Deployment gate (`terraform-production`):** Requires explicit reviewer approval before applying merged `terraform/` changes from `main` and blocks destructive plans without manual dispatch.
5. **GitHub Pages, profile links and private operator runbooks:** Enables workflow-built GitHub Pages (`github_repository_pages.docs`) on `pineroot.net`, sets `https://pineroot.net` on the organization profile (`blog`) and repository About sidebar (`homepage_url`), restricts `github-pages` deployments to `main` and manages the private `ops-notes` documentation repository (`prevent_destroy = true`, zero secrets stored).

## Managed Cloudflare edge for `pineroot.net`

1. **Zone and transport (`zone.tf`):** Enables DNSSEC, `full` SSL, Always Use HTTPS, automatic HTTPS rewrites, TLS 1.2 minimum, TLS 1.3, HTTP/3, Brotli and IPv6 on `pineroot.net`.
2. **Bot and origin hygiene (`zone.tf`):** Disables browser edge caching (`browser_cache_ttl = 0`) and enables Cloudflare Bot Fight Mode without managed `robots.txt` overrides.
3. **Mail and anti-spoofing DNS (`dns.tf`):** Publishes Resend inbound receiving MX (`priority = 0`, `receive.forge.rmta.net`), DNS-only webhook records on `inbound.pineroot.net`, Resend outbound DKIM (`resend._domainkey`) and return-path SPF CNAMEs (`rsend` and `send`), alongside strict apex `v=spf1 -all`, `v=DMARC1; p=reject` (`adkim=s; aspf=r`) and wildcard DKIM revocation for unconfigured selectors.

## Remote state and CI gating

Pull requests run `terraform fmt -check` and offline `terraform validate` with zero remote credentials exposed. Pushes to `main` touching `terraform/` read remote R2 state (`pineroot-tfstate`, unmanaged in HCL), post a sanitized summary ([tf_plan_summary.py](../scripts/tf_plan_summary.py)) and pause at `terraform-production` approval ([ci_approve.sh](../scripts/ci_approve.sh)).

**Declarative GitHub guardrails and Cloudflare DNS hardening paired with self-hosted operator nodes.**
