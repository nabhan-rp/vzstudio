-- =============================================================================
-- VZ Photo (photo.vz.gay · photos.vz.gay) — Photo D1 Schema (`PHOTOS_DB`)
-- Domain-isolated from studio.vz.gay (`STUDIO_DB`).
-- Also auto-bootstrapped idempotently at runtime via Auto-DDL on primary & shard DBs.
-- =============================================================================

-- Public Photo Gallery & Image Hosting Registry
CREATE TABLE IF NOT EXISTS photo_items (
  id TEXT PRIMARY KEY,
  slug TEXT UNIQUE NOT NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  r2_key TEXT,
  image_url TEXT NOT NULL,
  thumbnail_url TEXT NOT NULL,
  width INTEGER NOT NULL DEFAULT 1200,
  height INTEGER NOT NULL DEFAULT 900,
  format TEXT NOT NULL DEFAULT 'WEBP',
  size_bytes INTEGER NOT NULL DEFAULT 0,
  category TEXT NOT NULL DEFAULT 'Umum',
  tags_json TEXT NOT NULL DEFAULT '[]',
  author_name TEXT NOT NULL DEFAULT 'Kreator VZ',
  author_handle TEXT NOT NULL DEFAULT '@kreator',
  owner_sub TEXT,
  source TEXT NOT NULL DEFAULT 'community',
  source_page_url TEXT,
  exif_summary TEXT,
  dominant_color TEXT NOT NULL DEFAULT '#1E293B',
  likes INTEGER NOT NULL DEFAULT 0,
  saves INTEGER NOT NULL DEFAULT 0,
  is_temporary_host INTEGER NOT NULL DEFAULT 0,
  expires_at TEXT,
  updated_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_photo_items_created ON photo_items(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_photo_items_category ON photo_items(category, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_photo_items_owner ON photo_items(owner_sub, created_at DESC);

-- Curated Moodboards & Pin Collections
CREATE TABLE IF NOT EXISTS photo_boards (
  id TEXT PRIMARY KEY,
  slug TEXT UNIQUE NOT NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  owner_sub TEXT,
  is_public INTEGER NOT NULL DEFAULT 1,
  revision INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_photo_boards_owner ON photo_boards(owner_sub, updated_at DESC);

CREATE TABLE IF NOT EXISTS photo_board_pins (
  board_id TEXT NOT NULL,
  photo_id TEXT NOT NULL,
  position INTEGER NOT NULL DEFAULT 0,
  pinned_at TEXT NOT NULL,
  PRIMARY KEY (board_id, photo_id),
  FOREIGN KEY (board_id) REFERENCES photo_boards(id) ON DELETE CASCADE,
  FOREIGN KEY (photo_id) REFERENCES photo_items(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_photo_board_pins_board ON photo_board_pins(board_id, position ASC, pinned_at DESC);

-- Real-Time Collaborative Board Rooms (`surface = 'photo'`, `room_kind = 'board'`)
CREATE TABLE IF NOT EXISTS collab_rooms (
  room_key TEXT PRIMARY KEY,
  surface TEXT NOT NULL DEFAULT 'photo' CHECK (surface IN ('studio', 'photo')),
  room_kind TEXT NOT NULL DEFAULT 'board' CHECK (room_kind IN ('design', 'multimedia', 'mixer', 'board')),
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
CREATE INDEX IF NOT EXISTS idx_photo_collab_rooms_owner ON collab_rooms(owner_sub, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_photo_collab_rooms_slug ON collab_rooms(surface, room_kind, room_slug);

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
CREATE INDEX IF NOT EXISTS idx_photo_collab_members_email ON collab_room_members(member_email, room_key);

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
CREATE INDEX IF NOT EXISTS idx_photo_collab_links_room ON collab_room_links(room_key, revoked_at);
CREATE INDEX IF NOT EXISTS idx_photo_collab_links_token ON collab_room_links(token);

CREATE TABLE IF NOT EXISTS collab_room_comments (
  id TEXT PRIMARY KEY,
  room_key TEXT NOT NULL,
  anchor_json TEXT NOT NULL,
  body TEXT NOT NULL,
  author_sub TEXT,
  author_name TEXT NOT NULL,
  author_role TEXT NOT NULL DEFAULT 'commenter',
  author_color TEXT NOT NULL DEFAULT '#E11D48',
  resolved INTEGER NOT NULL DEFAULT 0,
  resolved_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (room_key) REFERENCES collab_rooms(room_key) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_photo_collab_comments_room ON collab_room_comments(room_key, created_at DESC);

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
CREATE INDEX IF NOT EXISTS idx_photo_collab_activity_room ON collab_room_activity(room_key, created_at DESC);

-- Head Pointers for Versioned Photo Boards & Public Photo Metadata
CREATE TABLE IF NOT EXISTS photo_entity_heads (
  entity_key TEXT PRIMARY KEY,
  entity_kind TEXT NOT NULL CHECK (entity_kind IN ('board', 'photo_meta')),
  entity_id TEXT NOT NULL,
  title TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1,
  master_id TEXT NOT NULL DEFAULT '',
  latest_rev_id TEXT NOT NULL DEFAULT '',
  payload_hash TEXT NOT NULL,
  size_bytes INTEGER NOT NULL DEFAULT 0,
  payload_json TEXT NOT NULL DEFAULT '{}',
  actor_sub TEXT,
  actor_name TEXT NOT NULL DEFAULT 'Kreator VZ',
  updated_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_photo_entity_heads_kind ON photo_entity_heads(entity_kind, updated_at DESC);

-- Content-Addressed CoW Master Blobs for Photo Boards & Metadata
CREATE TABLE IF NOT EXISTS cow_master_blobs (
  blob_hash TEXT PRIMARY KEY,
  entity_domain TEXT NOT NULL DEFAULT 'photo',
  owner_sub TEXT,
  encoding TEXT NOT NULL DEFAULT 'json',
  payload_text TEXT,
  byte_size INTEGER NOT NULL DEFAULT 0,
  ref_count INTEGER NOT NULL DEFAULT 1,
  storage_tier TEXT NOT NULL DEFAULT 'd1_hot' CHECK (storage_tier IN ('d1_hot', 'r2_cold')),
  archive_r2_key TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_photo_cow_blobs_tier ON cow_master_blobs(storage_tier, created_at DESC);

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
CREATE INDEX IF NOT EXISTS idx_photo_cow_deltas_entity_rev
  ON cow_revision_deltas(entity_key, revision DESC);
CREATE INDEX IF NOT EXISTS idx_photo_cow_deltas_tier_rev
  ON cow_revision_deltas(entity_key, storage_tier, revision DESC);
CREATE INDEX IF NOT EXISTS idx_photo_cow_deltas_base_blob
  ON cow_revision_deltas(base_blob_hash);
