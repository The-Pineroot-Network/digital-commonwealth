CREATE TABLE IF NOT EXISTS contact_bundles (
  bundle_id TEXT PRIMARY KEY,
  operator_pubkey TEXT NOT NULL,
  charter_pubkey TEXT NOT NULL,
  endpoints_json TEXT NOT NULL,
  signature_hex TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  published_at INTEGER NOT NULL
) STRICT;

CREATE TABLE IF NOT EXISTS app_manifests (
  manifest_sha256 TEXT PRIMARY KEY,
  app_id TEXT NOT NULL,
  version TEXT NOT NULL,
  author_pubkey TEXT NOT NULL,
  bundle_key TEXT NOT NULL,
  signature_hex TEXT NOT NULL,
  published_at INTEGER NOT NULL
) STRICT;

CREATE TABLE IF NOT EXISTS public_archive_entries (
  entry_id TEXT PRIMARY KEY,
  channel_id TEXT NOT NULL,
  author_pubkey TEXT NOT NULL,
  content_sha256 TEXT NOT NULL,
  non_indexable INTEGER NOT NULL DEFAULT 1,
  prohibit_ai_training INTEGER NOT NULL DEFAULT 1,
  payload_json TEXT NOT NULL,
  published_at INTEGER NOT NULL
) STRICT;

CREATE TABLE IF NOT EXISTS blind_mirror_pointers (
  envelope_id TEXT PRIMARY KEY,
  recipient_routing_hash TEXT NOT NULL,
  r2_object_key TEXT NOT NULL,
  cipher_suite TEXT NOT NULL,
  byte_length INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
) STRICT;

CREATE INDEX IF NOT EXISTS idx_blind_mirror_recipient_created
  ON blind_mirror_pointers (recipient_routing_hash, created_at DESC);
