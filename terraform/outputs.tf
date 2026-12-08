output "repository_name" {
  description = "GitHub repository name managed by this configuration."
  value       = github_repository.monorepo.name
}

output "main_ruleset_name" {
  description = "Active GitHub branch ruleset protecting the main branch."
  value       = github_repository_ruleset.main.name
}
