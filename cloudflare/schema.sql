-- VZ Convert (convert.vz.gay) — Cloudflare D1 SQLite Schema
-- Auto-migrated safely via CREATE TABLE IF NOT EXISTS + PRAGMA table_info diff inside worker-convert.ts
-- Note: Tidak perlu dijalankan manual pada DB yang sudah aktif; Worker akan menyinkronkan kolom yang belum ada secara otomatis.

CREATE TABLE IF NOT EXISTS conversion_jobs (
  id TEXT PRIMARY KEY,
  source_app TEXT NOT NULL DEFAULT 'portal',
  actor_sub TEXT,
  actor_legacy_sub TEXT,
  actor_email TEXT,
  input_file_name TEXT NOT NULL,
  source_format TEXT NOT NULL,
  target_format TEXT NOT NULL,
  input_bytes INTEGER NOT NULL DEFAULT 0,
  output_bytes INTEGER,
  execution_tier TEXT NOT NULL DEFAULT 'browser_edge',
  status TEXT NOT NULL DEFAULT 'queued',
  priority_tier TEXT NOT NULL DEFAULT 'standard',
  pool_key TEXT,
  assigned_slot INTEGER,
  ocr_enabled INTEGER NOT NULL DEFAULT 0,
  ocr_language TEXT,
  r2_input_key TEXT,
  r2_output_key TEXT,
  source_sha256 TEXT,
  duration_ms INTEGER,
  notes TEXT,
  expires_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_conversion_jobs_created
  ON conversion_jobs (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_conversion_jobs_source_status
  ON conversion_jobs (source_app, status);

CREATE INDEX IF NOT EXISTS idx_conversion_jobs_actor_sub
  ON conversion_jobs (actor_sub, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_conversion_jobs_actor_email
  ON conversion_jobs (actor_email, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_conversion_jobs_r2_input_key
  ON conversion_jobs (r2_input_key);

CREATE TABLE IF NOT EXISTS abuse_reports (
  id TEXT PRIMARY KEY,
  category TEXT NOT NULL,
  reporter_email TEXT NOT NULL,
  reference_url TEXT,
  details TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS shared_files (
  token TEXT PRIMARY KEY,
  job_id TEXT,
  actor_email TEXT,
  file_name TEXT NOT NULL,
  source_format TEXT,
  target_format TEXT,
  mime_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL DEFAULT 0,
  sha256 TEXT,
  r2_key TEXT NOT NULL,
  revoke_hash TEXT NOT NULL,
  downloads_count INTEGER NOT NULL DEFAULT 0,
  retention_seconds INTEGER NOT NULL DEFAULT 10800,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_shared_files_expires
  ON shared_files (expires_at);
