# Client-side scrypt and ChaCha20-Poly1305 encrypted operator ColdBackup snapshots only.
resource "cloudflare_r2_bucket" "encrypted_backups" {
  account_id    = var.account_id
  name          = "${var.resource_prefix}-encrypted-backups"
  jurisdiction  = "default"
  location      = var.r2_location
  storage_class = "Standard"

  lifecycle {
    prevent_destroy = true
  }
}

# SHA-256 and Ed25519 signed git bundle and pear:// release archives plus signed DNS-free ContactBundle mirrors.
resource "cloudflare_r2_bucket" "bundles" {
  account_id    = var.account_id
  name          = "${var.resource_prefix}-bundles"
  jurisdiction  = "default"
  location      = var.r2_location
  storage_class = "Standard"

  lifecycle {
    prevent_destroy = true
  }
}

# Opaque X25519 and ChaCha20-Poly1305 encrypted store-and-forward envelopes for BlindMirrorStore offload.
resource "cloudflare_r2_bucket" "blind_mirrors" {
  account_id    = var.account_id
  name          = "${var.resource_prefix}-blind-mirrors"
  jurisdiction  = "default"
  location      = var.r2_location
  storage_class = "Standard"

  lifecycle {
    prevent_destroy = true
  }
}

locals {
  r2_dev_url_off = {
    encrypted_backups = cloudflare_r2_bucket.encrypted_backups.name
    bundles           = cloudflare_r2_bucket.bundles.name
    blind_mirrors     = cloudflare_r2_bucket.blind_mirrors.name
  }
}

# Keeps every bucket's public r2.dev subdomain disabled so manual dashboard toggles appear as drift.
resource "cloudflare_r2_managed_domain" "dev_url" {
  for_each    = local.r2_dev_url_off
  account_id  = var.account_id
  bucket_name = each.value
  enabled     = false
}
