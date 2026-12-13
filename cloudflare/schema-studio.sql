-- =============================================================================
-- VZ Media Studio (studio.vz.gay · media.vz.gay · photo.vz.gay) — D1 Schema
-- Shared across the 6 monorepo Cloudflare Workers (vzstudio, vzstudio-multimedia,
-- vzstudio-design, vzstudio-mixer, vzmedia, vzphotos).
-- Temporary media objects stay in R2 (`vz-media-temp`) with 1h–3h TTL;
-- permanent project storage lives in user BYOS (Google Drive, Nextcloud, S3, etc.).
-- =============================================================================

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

-- Unified Real-Time Collaborative Rooms across Studio (Desain/Multimedia/Mixer) & VZ Photo Boards
CREATE TABLE IF NOT EXISTS collab_rooms (
  room_key TEXT PRIMARY KEY,
  surface TEXT NOT NULL CHECK (surface IN ('studio', 'photo')),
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

-- Hybrid VZ Desk × NurDB User Roles + Granular Permissions per Room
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

-- Role Links (Secret Unlisted Share Links with Viewer/Commenter/Editor Role, Expiry & Rotation)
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

-- Anchored Comments (Canvas XY / Timeline Timecode / Mixer Deck / Photo Board Pin)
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

-- Chronological Room Activity Log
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

-- Cloud Autosave Snapshots (`.vzstudio` format v1) modeled after VZ Desk hot revisions
CREATE TABLE IF NOT EXISTS studio_project_autosaves (
  project_key TEXT PRIMARY KEY,
  studio_kind TEXT NOT NULL CHECK (studio_kind IN ('multimedia', 'design', 'mixer')),
  project_slug TEXT NOT NULL,
  title TEXT NOT NULL,
  format_version TEXT NOT NULL DEFAULT 'vzstudio/v1',
  revision INTEGER NOT NULL DEFAULT 1,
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

CREATE TABLE IF NOT EXISTS studio_project_autosave_revisions (
  id TEXT PRIMARY KEY,
  project_key TEXT NOT NULL,
  revision INTEGER NOT NULL,
  payload_hash TEXT NOT NULL,
  size_bytes INTEGER NOT NULL DEFAULT 0,
  summary_note TEXT NOT NULL DEFAULT '',
  is_named_snapshot INTEGER NOT NULL DEFAULT 0,
  payload_json TEXT NOT NULL,
  actor_sub TEXT,
  actor_name TEXT NOT NULL DEFAULT 'Kreator VZ',
  saved_at TEXT NOT NULL,
  UNIQUE (project_key, revision),
  FOREIGN KEY (project_key) REFERENCES studio_project_autosaves(project_key) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_studio_autosave_revs_project
  ON studio_project_autosave_revisions(project_key, revision DESC);

