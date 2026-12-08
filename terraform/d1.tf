# Declares the D1 database existence record only.
# SQL tables belong in edge/discovery-worker/migrations/ via Wrangler or standard sqlite3 on a Linux VPS.
resource "cloudflare_d1_database" "public_index" {
  account_id            = var.account_id
  name                  = "${var.resource_prefix}-public-index"
  jurisdiction          = null
  primary_location_hint = null
  read_replication = {
    mode = "disabled"
  }

  lifecycle {
    prevent_destroy = true
  }
}
