# GitHub guardrails and Cloudflare edge

This directory holds the Terraform configuration for GitHub and the `pineroot.net` Cloudflare zone. [imports.tf](imports.tf) adopts the existing GitHub repository and Cloudflare zone into state.

## Managed GitHub settings

[github.tf](github.tf) manages these settings:

- **Branch protection on `main`:** Enforces pull requests, blocks deletion and non-fast-forward pushes and requires both `Commonwealth CI Gate` and `plan` status checks.
- **Organization and repository Actions:** Requires commit-SHA pinning in organization and repository workflows and restricts runs to GitHub-owned, verified and Nix installer actions.
- **Secrets and Dependabot:** Enables secret scanning, push protection, Dependabot vulnerability alerts and automated security updates. Stores `RESEND_API_KEY`, `RESEND_SEND_API_KEY`, `INBOUND_MAIL_BRIDGE_IPV4` and `INBOUND_MAIL_BRIDGE_IPV6` as libsodium sealed-box Actions secrets. Keeps `prevent_destroy = true` on the repository.
- **Deployment gate (`terraform-production`):** Requires reviewer approval before applying merged `terraform/` changes from `main` and blocks destructive plans without manual dispatch.
- **GitHub Pages and profile links:** Enables workflow-built GitHub Pages (`github_repository_pages.docs`) on `pineroot.net` and restricts `github-pages` deployments to `main`. Sets `https://pineroot.net` on the organization profile (`blog`) and the repository About sidebar (`homepage_url`).
- **Private operator runbooks:** Manages the private `ops-notes` repository with `prevent_destroy = true`. The repository stores no secrets.

## Managed Cloudflare edge for `pineroot.net`

- **Zone and transport ([zone.tf](zone.tf)):** Enables `full` SSL, TLS 1.2 minimum, TLS 1.3, Always Use HTTPS and automatic HTTPS rewrites. Enables DNSSEC, HTTP/3, Brotli and IPv6.
- **Bot and origin hygiene (`zone.tf`):** Disables browser edge caching (`browser_cache_ttl = 0`) and enables Cloudflare Bot Fight Mode without managed `robots.txt` overrides.
- **Mail and anti-spoofing DNS ([dns.tf](dns.tf)):** Publishes these records:
  - Resend inbound receiving MX (`priority = 0`, `receive.forge.rmta.net`)
  - DNS-only webhook records on `inbound.pineroot.net`
  - Resend outbound DKIM (`resend._domainkey`) and return-path SPF CNAMEs (`rsend` and `send`)
  - apex `v=spf1 -all` and `v=DMARC1; p=reject` (`adkim=s; aspf=r`)
  - wildcard DKIM revocation for unconfigured selectors

## Remote state and CI gating

Pull requests run `terraform fmt -check` and an offline `terraform validate` with no remote credentials. Pushes to `main` that touch `terraform/` read remote R2 state from `pineroot-tfstate`, a bucket the HCL does not manage. [tf_plan_summary.py](../scripts/tf_plan_summary.py) posts a sanitized plan summary. The apply then waits for `terraform-production` approval, which [ci_approve.sh](../scripts/ci_approve.sh) grants or rejects.

**Planted 2026.**
