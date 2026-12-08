resource "github_repository" "monorepo" {
  name        = var.github_repository_name
  description = "Invitation-only, noncommercial peer-to-peer community and builder network with end-to-end encryption, built so no single country, government, company, host or founder can capture or shut it down"
  # Keep GitHub Pages disabled so README.md is the repository front page.
  homepage_url = null
  visibility   = "public"

  has_issues      = true
  has_discussions = false
  has_projects    = false
  has_wiki        = false

  allow_auto_merge       = true
  allow_squash_merge     = true
  allow_merge_commit     = true
  allow_rebase_merge     = true
  allow_update_branch    = true
  delete_branch_on_merge = true

  topics = [
    "decentralized",
    "ed25519",
    "end-to-end-encryption",
    "federated",
    "hypercore",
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

resource "github_repository_ruleset" "main" {
  name        = "main: pull requests only, Commonwealth CI Gate green"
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
    }
  }
}
