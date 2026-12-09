output "repository_name" {
  description = "GitHub repository name managed by this configuration."
  value       = github_repository.monorepo.name
}

output "main_ruleset_name" {
  description = "Active GitHub branch ruleset protecting the main branch."
  value       = github_repository_ruleset.main.name
}

output "cloudflare_zone_id" {
  description = "Cloudflare zone ID for pineroot.net."
  value       = cloudflare_zone.main.id
}

output "cloudflare_name_servers" {
  description = "Authoritative Cloudflare name servers for pineroot.net."
  value       = cloudflare_zone.main.name_servers
}

output "pages_html_url" {
  description = "Published GitHub Pages URL for the repository documentation."
  value       = github_repository_pages.docs.html_url
}
