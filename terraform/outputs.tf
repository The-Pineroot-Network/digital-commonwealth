output "d1_ids" {
  description = "Non-sensitive Cloudflare D1 database identifiers."
  value = {
    public_index = cloudflare_d1_database.public_index.id
  }
}

output "r2_buckets" {
  description = "Cloudflare R2 bucket names declared by this configuration."
  value = {
    encrypted_backups = cloudflare_r2_bucket.encrypted_backups.name
    bundles           = cloudflare_r2_bucket.bundles.name
    blind_mirrors     = cloudflare_r2_bucket.blind_mirrors.name
  }
}
