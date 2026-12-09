# Declarative adoption of existing GitHub repository and Cloudflare zone objects.

import {
  to = github_organization_settings.org
  id = "366732745"
}

import {
  to = github_repository.monorepo
  id = "digital-commonwealth"
}

import {
  to = github_repository_dependabot_security_updates.monorepo
  id = "digital-commonwealth"
}

import {
  to = github_repository_vulnerability_alerts.monorepo
  id = "digital-commonwealth"
}

import {
  to = github_actions_organization_permissions.org
  id = "The-Pineroot-Network"
}

import {
  to = github_actions_repository_permissions.monorepo
  id = "digital-commonwealth"
}

import {
  to = github_repository_environment.terraform_production
  id = "digital-commonwealth:terraform-production"
}

import {
  to = github_repository_environment_deployment_policy.terraform_production_main
  id = "digital-commonwealth:terraform-production:70114478"
}

import {
  to = cloudflare_zone.main
  id = "7206fbf482264936df3b8f640b0d0bae"
}

import {
  to = cloudflare_zone_dnssec.main
  id = "7206fbf482264936df3b8f640b0d0bae"
}

import {
  to = cloudflare_bot_management.main
  id = "7206fbf482264936df3b8f640b0d0bae"
}

import {
  to = cloudflare_zone_setting.ssl
  id = "7206fbf482264936df3b8f640b0d0bae/ssl"
}

import {
  to = cloudflare_zone_setting.always_use_https
  id = "7206fbf482264936df3b8f640b0d0bae/always_use_https"
}

import {
  to = cloudflare_zone_setting.min_tls_version
  id = "7206fbf482264936df3b8f640b0d0bae/min_tls_version"
}

import {
  to = cloudflare_zone_setting.tls_1_3
  id = "7206fbf482264936df3b8f640b0d0bae/tls_1_3"
}

import {
  to = cloudflare_zone_setting.automatic_https_rewrites
  id = "7206fbf482264936df3b8f640b0d0bae/automatic_https_rewrites"
}

import {
  to = cloudflare_zone_setting.browser_cache_ttl
  id = "7206fbf482264936df3b8f640b0d0bae/browser_cache_ttl"
}

import {
  to = cloudflare_zone_setting.brotli
  id = "7206fbf482264936df3b8f640b0d0bae/brotli"
}

import {
  to = cloudflare_zone_setting.http3
  id = "7206fbf482264936df3b8f640b0d0bae/http3"
}

import {
  to = cloudflare_zone_setting.ipv6
  id = "7206fbf482264936df3b8f640b0d0bae/ipv6"
}
