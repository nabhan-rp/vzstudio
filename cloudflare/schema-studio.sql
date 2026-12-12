-- =============================================================================
-- VZ Media Studio (studio.vz.gay · media.vz.gay · photo.vz.gay) — D1 Schema
-- Shared across the 6 monorepo Cloudflare Workers (vzstudio, vzstudio-multimedia,
-- vzstudio-design, vzstudio-mixer, vzmedia, vzphotos).
-- Temporary media objects stay in R2 (`vz-media-temp`) with 1h–3h TTL;
-- permanent project storage lives in user BYOS (Google Drive, Nextcloud, S3, etc.).
-- =============================================================================

CREATE TABLE IF NOT EXISTS studio_collab_rooms (
  room_slug TEXT PRIMARY KEY,
  studio_kind TEXT NOT NULL CHECK (studio_kind IN ('design', 'multimedia', 'mixer')),
  title TEXT NOT NULL,
  owner_sub TEXT,
  state_json TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);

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
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_photo_items_created ON photo_items(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_photo_items_category ON photo_items(category);

CREATE TABLE IF NOT EXISTS photo_boards (
  id TEXT PRIMARY KEY,
  slug TEXT UNIQUE NOT NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  owner_sub TEXT,
  is_public INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS photo_board_pins (
  board_id TEXT NOT NULL,
  photo_id TEXT NOT NULL,
  pinned_at TEXT NOT NULL,
  PRIMARY KEY (board_id, photo_id),
  FOREIGN KEY (board_id) REFERENCES photo_boards(id) ON DELETE CASCADE,
  FOREIGN KEY (photo_id) REFERENCES photo_items(id) ON DELETE CASCADE
);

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
