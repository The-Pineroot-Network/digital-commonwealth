# GitHub repository guardrails

This directory defines optional Terraform guardrails for **The Pineroot Network** (`pineroot.net`) GitHub mirror in [github.tf](github.tf). Operators deploy raw-UDP Linux nodes directly through declarative NixOS ([flake.nix](../flake.nix)) or the zero-Docker `systemd` fallback in [deploy/](../deploy/README.md) with zero cloud-provider lock-in.

## Managed GitHub settings

Running Terraform here applies only repository hygiene and branch protection rules on GitHub:

1. **Branch protection on `main`:** Enforces pull requests, blocks deletion and non-fast-forward pushes and requires the `Commonwealth CI Gate` check.
2. **Secret protection:** Enables secret scanning, push protection and Dependabot security updates.
3. **Canonical front page:** Keeps GitHub Pages disabled so `README.md` stays the Pineroot front page.
4. **Destruction guard:** Sets `prevent_destroy = true` on `github_repository.monorepo`.

## Credentials and validation

Supply `GITHUB_TOKEN` from your shell environment only when applying changes. Pull request checks run `terraform fmt -check` and offline `terraform validate` with zero credentials or remote state backends.

**Optional GitHub repository guardrails paired with self-hosted raw-UDP operator nodes.**
