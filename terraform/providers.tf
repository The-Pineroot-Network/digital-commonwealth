# Reads CLOUDFLARE_API_TOKEN from the runtime environment.
provider "cloudflare" {}

# Reads GITHUB_TOKEN from the runtime environment.
provider "github" {
  owner = var.github_owner
}
