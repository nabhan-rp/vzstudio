-- =============================================================================
-- VZ Media Studio (studio.vz.gay · media.vz.gay) — Studio D1 Schema (`STUDIO_DB`)
-- Domain-isolated from photo.vz.gay (`PHOTOS_DB`).
-- Also auto-bootstrapped idempotently at runtime via Auto-DDL on primary & shard DBs.
-- =============================================================================

-- Legacy single-table collab compatibility (retained cleanly for fallback reads)
CREATE TABLE IF NOT EXISTS studio_collab_rooms (
  room_slug TEXT PRIMARY KEY,
  studio_kind TEXT NOT NULL CHECK (studio_kind IN ('design', 'multimedia', 'mixer', 'board')),
  title TEXT NOT NULL,
  owner_sub TEXT,
  state_json TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);

-- Real-Time Collaborative Rooms for Studio (Desain · Multimedia · Mixer)
CREATE TABLE IF NOT EXISTS collab_rooms (
  room_key TEXT PRIMARY KEY,
  surface TEXT NOT NULL DEFAULT 'studio' CHECK (surface IN ('studio', 'photo')),
  room_kind TEXT NOT NULL CHECK (room_kind IN ('design', 'multimedia', 'mixer', 'board')),
  room_slug TEXT NOT NULL,
  title TEXT NOT NULL,
  visibility TEXT NOT NULL DEFAULT 'unlisted' CHECK (
    visibility IN ('private', 'restricted', 'unlisted', 'published')
  ),
  owner_sub TEXT,
  owner_email TEXT,
  owner_name TEXT,
  revision INTEGER NOT NULL DEFAULT 1,
  state_json TEXT NOT NULL DEFAULT '{}',
  updated_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_collab_rooms_owner ON collab_rooms(owner_sub, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_collab_rooms_surface_slug ON collab_rooms(surface, room_kind, room_slug);

CREATE TABLE IF NOT EXISTS collab_room_members (
  id TEXT PRIMARY KEY,
  room_key TEXT NOT NULL,
  member_email TEXT NOT NULL,
  member_sub TEXT,
  display_name TEXT NOT NULL DEFAULT '',
  role TEXT NOT NULL CHECK (role IN ('superadmin', 'admin', 'editor', 'commenter', 'viewer')),
  permissions_json TEXT NOT NULL DEFAULT '[]',
  invited_by_sub TEXT,
  invited_by_email TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (room_key, member_email),
  FOREIGN KEY (room_key) REFERENCES collab_rooms(room_key) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_collab_members_email ON collab_room_members(member_email, room_key);

CREATE TABLE IF NOT EXISTS collab_room_links (
  id TEXT PRIMARY KEY,
  room_key TEXT NOT NULL,
  token TEXT UNIQUE NOT NULL,
  label TEXT NOT NULL DEFAULT 'Tautan Berbagi',
  link_role TEXT NOT NULL CHECK (link_role IN ('viewer', 'commenter', 'editor')),
  allow_guest INTEGER NOT NULL DEFAULT 1,
  expires_at TEXT,
  revoked_at TEXT,
  created_by_sub TEXT,
  created_at TEXT NOT NULL,
  FOREIGN KEY (room_key) REFERENCES collab_rooms(room_key) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_collab_links_room ON collab_room_links(room_key, revoked_at);
CREATE INDEX IF NOT EXISTS idx_collab_links_token ON collab_room_links(token);

CREATE TABLE IF NOT EXISTS collab_room_comments (
  id TEXT PRIMARY KEY,
  room_key TEXT NOT NULL,
  anchor_json TEXT NOT NULL,
  body TEXT NOT NULL,
  author_sub TEXT,
  author_name TEXT NOT NULL,
  author_role TEXT NOT NULL DEFAULT 'commenter',
  author_color TEXT NOT NULL DEFAULT '#2563EB',
  resolved INTEGER NOT NULL DEFAULT 0,
  resolved_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (room_key) REFERENCES collab_rooms(room_key) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_collab_comments_room ON collab_room_comments(room_key, created_at DESC);

CREATE TABLE IF NOT EXISTS collab_room_activity (
  id TEXT PRIMARY KEY,
  room_key TEXT NOT NULL,
  actor_name TEXT NOT NULL,
  actor_role TEXT NOT NULL DEFAULT 'system',
  action TEXT NOT NULL,
  summary TEXT NOT NULL,
  created_at TEXT NOT NULL,
  FOREIGN KEY (room_key) REFERENCES collab_rooms(room_key) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_collab_activity_room ON collab_room_activity(room_key, created_at DESC);

-- Headless `media.vz.gay` Ephemeral Media & `video.vz.gay` Handoff Registry
CREATE TABLE IF NOT EXISTS media_temp_objects (
  token TEXT PRIMARY KEY,
  r2_key TEXT NOT NULL,
  file_name TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  source_service TEXT NOT NULL DEFAULT 'vzstudio',
  owner_sub TEXT,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_media_temp_expires ON media_temp_objects(expires_at);

CREATE TABLE IF NOT EXISTS video_handoff_jobs (
  handoff_id TEXT PRIMARY KEY,
  source_project_slug TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  storage_backend TEXT NOT NULL,
  storage_target_uri TEXT,
  media_preview_url TEXT,
  nip71_event_json TEXT NOT NULL,
  owner_sub TEXT,
  status TEXT NOT NULL DEFAULT 'prepared',
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);

-- Studio `.vzstudio` Cloud Autosave Head Pointers
CREATE TABLE IF NOT EXISTS studio_project_autosaves (
  project_key TEXT PRIMARY KEY,
  studio_kind TEXT NOT NULL CHECK (studio_kind IN ('multimedia', 'design', 'mixer')),
  project_slug TEXT NOT NULL,
  title TEXT NOT NULL,
  format_version TEXT NOT NULL DEFAULT 'vzstudio/v1',
  revision INTEGER NOT NULL DEFAULT 1,
  master_id TEXT NOT NULL DEFAULT '',
  latest_rev_id TEXT NOT NULL DEFAULT '',
  payload_hash TEXT NOT NULL,
  size_bytes INTEGER NOT NULL DEFAULT 0,
  payload_json TEXT NOT NULL,
  actor_sub TEXT,
  actor_name TEXT NOT NULL DEFAULT 'Kreator VZ',
  updated_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_studio_autosaves_kind_slug
  ON studio_project_autosaves(studio_kind, project_slug, updated_at DESC);

-- Content-Addressed CoW Master Blobs (SHA-256 Deduplicated + R2 Cold Gzip Archive)
CREATE TABLE IF NOT EXISTS cow_master_blobs (
  blob_hash TEXT PRIMARY KEY,
  entity_domain TEXT NOT NULL DEFAULT 'studio',
  owner_sub TEXT,
  encoding TEXT NOT NULL DEFAULT 'json',
  payload_text TEXT,
  byte_size INTEGER NOT NULL DEFAULT 0,
  ref_count INTEGER NOT NULL DEFAULT 1,
  storage_tier TEXT NOT NULL DEFAULT 'd1_hot' CHECK (storage_tier IN ('d1_hot', 'r2_cold')),
  archive_r2_key TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_cow_blobs_tier ON cow_master_blobs(storage_tier, created_at DESC);

-- Incremental Btrfs-Style Copy-on-Write Delta Chain (Hot D1 + Cold R2 Gzip Beyond Window 15)
CREATE TABLE IF NOT EXISTS cow_revision_deltas (
  rev_id TEXT PRIMARY KEY,
  master_id TEXT NOT NULL,
  entity_key TEXT NOT NULL,
  entity_kind TEXT NOT NULL,
  revision INTEGER NOT NULL,
  base_blob_hash TEXT NOT NULL,
  parent_rev_id TEXT,
  chain_depth INTEGER NOT NULL DEFAULT 0,
  strategy TEXT NOT NULL CHECK (strategy IN ('cow_keyframe', 'cow_delta', 'cow_symlink')),
  delta_json TEXT NOT NULL DEFAULT '[]',
  changed_keys_json TEXT NOT NULL DEFAULT '[]',
  delta_bytes INTEGER NOT NULL DEFAULT 0,
  logical_full_bytes INTEGER NOT NULL DEFAULT 0,
  summary_note TEXT NOT NULL DEFAULT '',
  is_named_snapshot INTEGER NOT NULL DEFAULT 0,
  is_restore INTEGER NOT NULL DEFAULT 0,
  actor_sub TEXT,
  actor_name TEXT NOT NULL DEFAULT 'Kreator VZ',
  session_started_at TEXT NOT NULL,
  storage_tier TEXT NOT NULL DEFAULT 'd1_hot' CHECK (storage_tier IN ('d1_hot', 'r2_cold')),
  archive_r2_key TEXT,
  created_at TEXT NOT NULL,
  UNIQUE (entity_key, revision)
);
CREATE INDEX IF NOT EXISTS idx_cow_deltas_entity_rev
  ON cow_revision_deltas(entity_key, revision DESC);
CREATE INDEX IF NOT EXISTS idx_cow_deltas_tier_rev
  ON cow_revision_deltas(entity_key, storage_tier, revision DESC);
CREATE INDEX IF NOT EXISTS idx_cow_deltas_base_blob
  ON cow_revision_deltas(base_blob_hash);
