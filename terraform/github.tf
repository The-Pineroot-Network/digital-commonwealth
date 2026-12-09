resource "github_organization_settings" "org" {
  billing_email                                                = var.github_org_billing_email
  name                                                         = "The Pineroot Network"
  description                                                  = "Invite-only, noncommercial P2P digital commonwealth with end-to-end encryption that no government, cloud host or founder can shut down."
  blog                                                         = var.pages_site_url
  default_repository_permission                                = "read"
  has_organization_projects                                    = false
  has_repository_projects                                      = false
  members_can_create_repositories                              = true
  members_can_create_public_repositories                       = true
  members_can_create_private_repositories                      = true
  members_can_create_pages                                     = true
  members_can_create_public_pages                              = true
  members_can_fork_private_repositories                        = false
  web_commit_signoff_required                                  = false
  dependabot_alerts_enabled_for_new_repositories               = true
  dependabot_security_updates_enabled_for_new_repositories     = true
  dependency_graph_enabled_for_new_repositories                = true
  secret_scanning_enabled_for_new_repositories                 = false
  secret_scanning_push_protection_enabled_for_new_repositories = false
}

resource "github_repository" "monorepo" {
  name         = var.github_repository_name
  description  = "The Pineroot Network: Invite-only, noncommercial P2P digital commonwealth with end-to-end encryption that no government, cloud host or founder can shut down."
  homepage_url = var.pages_site_url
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

resource "github_repository" "ops_notes" {
  name        = "ops-notes"
  description = "Private infrastructure topology, live operator inventory and operational runbooks for The Pineroot Network (no secrets stored)."
  visibility  = "private"

  has_issues      = true
  has_discussions = false
  has_projects    = false
  has_wiki        = false
  is_template     = false

  allow_auto_merge            = true
  allow_squash_merge          = true
  allow_merge_commit          = true
  allow_rebase_merge          = true
  allow_update_branch         = true
  archived                    = false
  auto_init                   = true
  delete_branch_on_merge      = true
  merge_commit_message        = "PR_TITLE"
  merge_commit_title          = "MERGE_MESSAGE"
  squash_merge_commit_message = "COMMIT_MESSAGES"
  squash_merge_commit_title   = "COMMIT_OR_PR_TITLE"
  web_commit_signoff_required = false

  lifecycle {
    prevent_destroy = true
  }
}

resource "github_repository_vulnerability_alerts" "ops_notes" {
  repository = github_repository.ops_notes.name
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

# Asymmetrically sealed with libsodium crypto_box_seal against the repository
# Actions Curve25519 public key (key_id 3380204578043523366); only GitHub's
# Actions secret vault holds the matching private key.
resource "github_actions_secret" "resend_api_key" {
  repository      = github_repository.monorepo.name
  secret_name     = "RESEND_API_KEY"
  key_id          = "3380204578043523366"
  value_encrypted = "qSvDHtHJwyOe8nlgelPGPoTbrFBgyPqtTlGBhf+y8GoyDG0/AsVj7YIR+V4duap6j1zOT72Bl1TsIAMKFacHrtjJPV75j2XkDc7ScIM/WbI6umoW"
}

resource "github_actions_secret" "resend_send_api_key" {
  repository      = github_repository.monorepo.name
  secret_name     = "RESEND_SEND_API_KEY"
  key_id          = "3380204578043523366"
  value_encrypted = "H30pt7oIJNUeu8vwmpwuvek7fMaXF2POOcwMnXXiWUFnSa4MzCycBrqUbW1+MzmfiCY7NeglWGZpiz4Aes3dXxwcX+SKVmCE2iQyqKc6+9woD800"
}

resource "github_actions_secret" "inbound_mail_bridge_ipv4" {
  repository      = github_repository.monorepo.name
  secret_name     = "INBOUND_MAIL_BRIDGE_IPV4"
  key_id          = "3380204578043523366"
  value_encrypted = "kWovBapyItw7kXlP7yXG6zDrAy+H8Vb8q91XE/Tr6TwPEWXuTT0jPna/67EXDdbwAaaI6+xSMucwFDWeGQ=="
}

resource "github_actions_secret" "inbound_mail_bridge_ipv6" {
  repository      = github_repository.monorepo.name
  secret_name     = "INBOUND_MAIL_BRIDGE_IPV6"
  key_id          = "3380204578043523366"
  value_encrypted = "IkM3JYpAOKh5dPGveYYw2wYCJZRkIPnA/sI6OqjwGibpvNt1qVR8xu2OpcFvqw7WCLSU0ypISef4vtJgtIO+2NLNurV0FcLE5zrQbc5h+m1LeOjZ5VbW"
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
  cname      = "pineroot.net"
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
