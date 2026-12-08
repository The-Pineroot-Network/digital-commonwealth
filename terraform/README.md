# GitHub repository guardrails

This directory defines declarative Terraform configuration for **The Pineroot Network** (`pineroot.net`) repository in [github.tf](github.tf) and [imports.tf](imports.tf). Operator nodes still deploy directly onto raw-UDP Linux hosts through declarative NixOS ([flake.nix](../flake.nix)) or the plain `systemd` fallback in [deploy/](../deploy/README.md) with zero cloud-provider lock-in.

## Managed GitHub settings

1. **Branch protection on `main`:** Enforces pull requests, blocks deletion and non-fast-forward pushes and requires both `Commonwealth CI Gate` and `plan` checks pinned to GitHub Actions.
2. **Secret and Actions hardening:** Enables secret scanning, push protection, Dependabot security updates and commit-SHA pinning on third-party GitHub Actions.
3. **Environment approval gate (`terraform-production`):** Requires explicit reviewer approval before applying merged `terraform/` changes from `main`, refusing destructive plans unless manually dispatched.
4. **Destruction guard:** Sets `prevent_destroy = true` on `github_repository.monorepo` and keeps GitHub Pages disabled so `README.md` stays the front page.

## CI validation and gated apply

Pull requests run `terraform fmt -check` and offline `terraform validate` with zero credentials exposed. Pushes to `main` touching `terraform/` generate a sanitized plan summary ([tf_plan_summary.py](../scripts/tf_plan_summary.py)) against remote state and wait on `terraform-production` approval ([ci_approve.sh](../scripts/ci_approve.sh)) before applying.

**Declarative GitHub repository guardrails paired with self-hosted raw-UDP operator nodes.**
