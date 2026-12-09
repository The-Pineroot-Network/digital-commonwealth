resource "github_repository" "monorepo" {
  name        = var.github_repository_name
  description = "The Pineroot Network (pineroot.net, Planted 2026): An invite-only P2P digital commonwealth for hackers, builders and self-hosters."
  # Keep homepage_url unset while GitHub Pages runs on the .github.io staging address.
  homepage_url = null
  visibility   = "public"

  has_issues      = true
  has_discussions = false
  has_projects    = false
  has_wiki        = false
  is_template     = false

  allow_auto_merge            = true
  allow_forking               = true
  allow_squash_merge          = true
  allow_merge_commit          = true
  allow_rebase_merge          = true
  allow_update_branch         = true
  archived                    = false
  auto_init                   = false
  delete_branch_on_merge      = true
  merge_commit_message        = "PR_TITLE"
  merge_commit_title          = "MERGE_MESSAGE"
  squash_merge_commit_message = "COMMIT_MESSAGES"
  squash_merge_commit_title   = "COMMIT_OR_PR_TITLE"
  web_commit_signoff_required = false

  topics = [
    "decentralized",
    "end-to-end-encryption",
    "holepunch",
    "hypercore",
    "nixos",
    "peer-to-peer",
  ]

  security_and_analysis {
    secret_scanning {
      status = "enabled"
    }
    secret_scanning_push_protection {
      status = "enabled"
    }
  }

  lifecycle {
    prevent_destroy = true
  }
}

resource "github_repository_dependabot_security_updates" "monorepo" {
  repository = github_repository.monorepo.name
  enabled    = true
}

resource "github_repository_vulnerability_alerts" "monorepo" {
  repository = github_repository.monorepo.name
}

resource "github_actions_organization_permissions" "org" {
  allowed_actions      = "selected"
  enabled_repositories = "all"
  sha_pinning_required = true

  allowed_actions_config {
    github_owned_allowed = true
    verified_allowed     = true
    patterns_allowed = [
      "DeterminateSystems/nix-installer-action@*",
    ]
  }
}

resource "github_actions_repository_permissions" "monorepo" {
  repository           = github_repository.monorepo.name
  enabled              = true
  allowed_actions      = "selected"
  sha_pinning_required = true

  allowed_actions_config {
    github_owned_allowed = true
    verified_allowed     = true
    patterns_allowed = [
      "DeterminateSystems/nix-installer-action@*",
    ]
  }
}

resource "github_actions_variable" "cloudflare_account_id" {
  repository    = github_repository.monorepo.name
  variable_name = "CLOUDFLARE_ACCOUNT_ID"
  value         = var.cloudflare_account_id
}

resource "github_actions_variable" "cloudflare_zone_id" {
  repository    = github_repository.monorepo.name
  variable_name = "CLOUDFLARE_ZONE_ID"
  value         = var.cloudflare_zone_id
}

resource "github_repository_environment" "terraform_production" {
  repository          = github_repository.monorepo.name
  environment         = "terraform-production"
  can_admins_bypass   = false
  prevent_self_review = false

  reviewers {
    users = [26800291] # a-schaefers
  }

  deployment_branch_policy {
    protected_branches     = false
    custom_branch_policies = true
  }
}

resource "github_repository_environment_deployment_policy" "terraform_production_main" {
  repository     = github_repository.monorepo.name
  environment    = github_repository_environment.terraform_production.environment
  branch_pattern = "main"
}

resource "github_repository_ruleset" "main" {
  name        = "main: pull requests only, Commonwealth CI Gate and Terraform plan green"
  repository  = github_repository.monorepo.name
  target      = "branch"
  enforcement = "active"

  conditions {
    ref_name {
      include = ["~DEFAULT_BRANCH"]
      exclude = []
    }
  }

  rules {
    deletion         = true
    non_fast_forward = true

    pull_request {
      required_approving_review_count   = 0
      dismiss_stale_reviews_on_push     = false
      require_code_owner_review         = false
      require_last_push_approval        = false
      required_review_thread_resolution = false
    }

    required_status_checks {
      strict_required_status_checks_policy = false

      required_check {
        context        = "Commonwealth CI Gate"
        integration_id = 15368
      }

      required_check {
        context        = "plan"
        integration_id = 15368
      }
    }
  }
}

resource "github_repository_pages" "docs" {
  repository = github_repository.monorepo.name
  build_type = "workflow"
}

resource "github_repository_environment" "github_pages" {
  repository          = github_repository.monorepo.name
  environment         = "github-pages"
  can_admins_bypass   = true
  prevent_self_review = false

  deployment_branch_policy {
    protected_branches     = false
    custom_branch_policies = true
  }
}

resource "github_repository_environment_deployment_policy" "github_pages_main" {
  repository     = github_repository.monorepo.name
  environment    = github_repository_environment.github_pages.environment
  branch_pattern = "main"
}
