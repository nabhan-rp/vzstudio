/**
 * VZ Media Studio & VZ Photo — 2-D1 Subdomain-Isolated Router, Expansion Shard Resolver & Auto-DDL
 *
 * Modeled after `nabhan-rp/vzbuilder/lib/d1Router.ts`:
 * - Hard subdomain isolation:
 *   - `studio.vz.gay` & `media.vz.gay` -> `STUDIO_DB` (with optional expansion shards:
 *     `DB_MULTIMEDIA`, `DB_DESIGN`, `DB_MIXER`, `DB_AUTOSAVE`, `DB_MEDIA`)
 *   - `photo.vz.gay` & `photos.vz.gay` -> `PHOTOS_DB` (with optional expansion shards:
 *     `DB_PHOTOS_PUBLIC`, `DB_PHOTOS_BOARDS`, `DB_PHOTOS_AUTOSAVE`)
 * - Zero manual CLI migrations required: idempotent Auto-DDL runs at most once per D1 instance
 *   per Worker isolate (tracked via WeakSet) and safely handles schema column upgrades.
 */

export interface D1PreparedStatementLike {
  bind(...args: unknown[]): {
    all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
    first<T = Record<string, unknown>>(): Promise<T | null>;
    run(): Promise<{ success: boolean }>;
  };
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  run(): Promise<{ success: boolean }>;
}

export interface D1DatabaseLike {
  prepare(sql: string): D1PreparedStatementLike;
}

export interface R2ObjectLike {
  body: ReadableStream<Uint8Array>;
  arrayBuffer(): Promise<ArrayBuffer>;
  text(): Promise<string>;
  httpMetadata?: { contentType?: string };
}

export interface R2BucketLike {
  get(key: string): Promise<R2ObjectLike | null>;
  put(
    key: string,
    value: ArrayBuffer | Uint8Array | ReadableStream | string,
    options?: Record<string, unknown>
  ): Promise<void>;
  delete(key: string): Promise<void>;
}

export interface D1ShardBindingsEnv {
  // Primary Domain Databases (2-D1 Split)
  STUDIO_DB?: D1DatabaseLike;
  PHOTOS_DB?: D1DatabaseLike;

  // Optional Future Studio Expansion Shards (auto-bootstrapped on first hit)
  DB_MULTIMEDIA?: D1DatabaseLike;
  DB_DESIGN?: D1DatabaseLike;
  DB_MIXER?: D1DatabaseLike;
  DB_AUTOSAVE?: D1DatabaseLike;
  DB_MEDIA?: D1DatabaseLike;
  DB_VOICE?: D1DatabaseLike;

  // Optional Future Photo Expansion Shards (auto-bootstrapped on first hit)
  DB_PHOTOS_PUBLIC?: D1DatabaseLike;
  DB_PHOTOS_BOARDS?: D1DatabaseLike;
  DB_PHOTOS_AUTOSAVE?: D1DatabaseLike;
}

export type StudioDbScope = 'multimedia' | 'design' | 'mixer' | 'voice' | 'autosave' | 'media' | 'collab';
export type PhotoDbScope = 'public' | 'boards' | 'autosave' | 'collab';

export interface D1ShardPair {
  primary: D1DatabaseLike | null;
  fallback: D1DatabaseLike | null;
  isDedicatedShard: boolean;
  domain: 'studio' | 'photo';
  shardName: string;
}

function asD1(val: unknown): D1DatabaseLike | null {
  if (val && typeof (val as D1DatabaseLike).prepare === 'function') {
    return val as D1DatabaseLike;
  }
  return null;
}

export function resolveStudioDbPair(env: D1ShardBindingsEnv, scope: StudioDbScope): D1ShardPair {
  const master = asD1(env.STUDIO_DB);
  let specialist: D1DatabaseLike | null = null;
  let shardName = 'STUDIO_DB';

  if (scope === 'multimedia' && asD1(env.DB_MULTIMEDIA)) {
    specialist = asD1(env.DB_MULTIMEDIA);
    shardName = 'DB_MULTIMEDIA';
  } else if (scope === 'design' && asD1(env.DB_DESIGN)) {
    specialist = asD1(env.DB_DESIGN);
    shardName = 'DB_DESIGN';
  } else if (scope === 'mixer' && asD1(env.DB_MIXER)) {
    specialist = asD1(env.DB_MIXER);
    shardName = 'DB_MIXER';
  } else if (scope === 'voice' && asD1(env.DB_VOICE)) {
    specialist = asD1(env.DB_VOICE);
    shardName = 'DB_VOICE';
  } else if (scope === 'autosave' && asD1(env.DB_AUTOSAVE)) {
    specialist = asD1(env.DB_AUTOSAVE);
    shardName = 'DB_AUTOSAVE';
  } else if (scope === 'media' && asD1(env.DB_MEDIA)) {
    specialist = asD1(env.DB_MEDIA);
    shardName = 'DB_MEDIA';
  }

  if (specialist) {
    return {
      primary: specialist,
      fallback: master && master !== specialist ? master : null,
      isDedicatedShard: specialist !== master,
      domain: 'studio',
      shardName,
    };
  }

  return {
    primary: master,
    fallback: null,
    isDedicatedShard: false,
    domain: 'studio',
    shardName: 'STUDIO_DB',
  };
}

export function resolvePhotoDbPair(env: D1ShardBindingsEnv, scope: PhotoDbScope): D1ShardPair {
  const master = asD1(env.PHOTOS_DB);
  let specialist: D1DatabaseLike | null = null;
  let shardName = 'PHOTOS_DB';

  if (scope === 'public' && asD1(env.DB_PHOTOS_PUBLIC)) {
    specialist = asD1(env.DB_PHOTOS_PUBLIC);
    shardName = 'DB_PHOTOS_PUBLIC';
  } else if ((scope === 'boards' || scope === 'collab') && asD1(env.DB_PHOTOS_BOARDS)) {
    specialist = asD1(env.DB_PHOTOS_BOARDS);
    shardName = 'DB_PHOTOS_BOARDS';
  } else if (scope === 'autosave' && asD1(env.DB_PHOTOS_AUTOSAVE)) {
    specialist = asD1(env.DB_PHOTOS_AUTOSAVE);
    shardName = 'DB_PHOTOS_AUTOSAVE';
  }

  if (specialist) {
    return {
      primary: specialist,
      fallback: master && master !== specialist ? master : null,
      isDedicatedShard: specialist !== master,
      domain: 'photo',
      shardName,
    };
  }

  return {
    primary: master,
    fallback: null,
    isDedicatedShard: false,
    domain: 'photo',
    shardName: 'PHOTOS_DB',
  };
}

export function resolveCollabDbPair(
  env: D1ShardBindingsEnv,
  kind: 'design' | 'multimedia' | 'mixer' | 'board'
): D1ShardPair {
  if (kind === 'board') {
    return resolvePhotoDbPair(env, 'collab');
  }
  return resolveStudioDbPair(env, kind);
}

// ---------------------------------------------------------------------------
// Zero-Friction Idempotent Auto-DDL Bootstrap (WeakSet per Worker Isolate)
// ---------------------------------------------------------------------------
const initializedStudioDbs = new WeakSet<object>();
const initializedPhotoDbs = new WeakSet<object>();
const pendingInitPromises = new WeakMap<object, Promise<boolean>>();

const STUDIO_AUTO_DDL_STATEMENTS: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS collab_rooms (
    room_key TEXT PRIMARY KEY,
    surface TEXT NOT NULL DEFAULT 'studio',
    room_kind TEXT NOT NULL,
    room_slug TEXT NOT NULL,
    title TEXT NOT NULL,
    visibility TEXT NOT NULL DEFAULT 'unlisted',
    owner_sub TEXT,
    owner_email TEXT,
    owner_name TEXT,
    revision INTEGER NOT NULL DEFAULT 1,
    state_json TEXT NOT NULL DEFAULT '{}',
    updated_at TEXT NOT NULL,
    created_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_collab_rooms_owner ON collab_rooms(owner_sub, updated_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_collab_rooms_surface_slug ON collab_rooms(surface, room_kind, room_slug)`,
  `CREATE TABLE IF NOT EXISTS collab_room_members (
    id TEXT PRIMARY KEY,
    room_key TEXT NOT NULL,
    member_email TEXT NOT NULL,
    member_sub TEXT,
    display_name TEXT NOT NULL DEFAULT '',
    role TEXT NOT NULL,
    permissions_json TEXT NOT NULL DEFAULT '[]',
    invited_by_sub TEXT,
    invited_by_email TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE (room_key, member_email)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_collab_members_email ON collab_room_members(member_email, room_key)`,
  `CREATE TABLE IF NOT EXISTS collab_room_links (
    id TEXT PRIMARY KEY,
    room_key TEXT NOT NULL,
    token TEXT UNIQUE NOT NULL,
    label TEXT NOT NULL DEFAULT 'Tautan Berbagi',
    link_role TEXT NOT NULL,
    allow_guest INTEGER NOT NULL DEFAULT 1,
    expires_at TEXT,
    revoked_at TEXT,
    created_by_sub TEXT,
    created_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_collab_links_room ON collab_room_links(room_key, revoked_at)`,
  `CREATE INDEX IF NOT EXISTS idx_collab_links_token ON collab_room_links(token)`,
  `CREATE TABLE IF NOT EXISTS collab_room_comments (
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
    updated_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_collab_comments_room ON collab_room_comments(room_key, created_at DESC)`,
  `CREATE TABLE IF NOT EXISTS collab_room_activity (
    id TEXT PRIMARY KEY,
    room_key TEXT NOT NULL,
    actor_name TEXT NOT NULL,
    actor_role TEXT NOT NULL DEFAULT 'system',
    action TEXT NOT NULL,
    summary TEXT NOT NULL,
    created_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_collab_activity_room ON collab_room_activity(room_key, created_at DESC)`,
  `CREATE TABLE IF NOT EXISTS media_temp_objects (
    token TEXT PRIMARY KEY,
    r2_key TEXT NOT NULL,
    file_name TEXT NOT NULL,
    mime_type TEXT NOT NULL,
    size_bytes INTEGER NOT NULL,
    source_service TEXT NOT NULL DEFAULT 'vzstudio',
    owner_sub TEXT,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_media_temp_expires ON media_temp_objects(expires_at)`,
  `CREATE TABLE IF NOT EXISTS video_handoff_jobs (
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
  )`,
  `CREATE TABLE IF NOT EXISTS studio_project_autosaves (
    project_key TEXT PRIMARY KEY,
    studio_kind TEXT NOT NULL,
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
  )`,
  `CREATE INDEX IF NOT EXISTS idx_studio_autosaves_kind_slug ON studio_project_autosaves(studio_kind, project_slug, updated_at DESC)`,
  `CREATE TABLE IF NOT EXISTS cow_master_blobs (
    blob_hash TEXT PRIMARY KEY,
    entity_domain TEXT NOT NULL DEFAULT 'studio',
    owner_sub TEXT,
    encoding TEXT NOT NULL DEFAULT 'json',
    payload_text TEXT,
    byte_size INTEGER NOT NULL DEFAULT 0,
    ref_count INTEGER NOT NULL DEFAULT 1,
    storage_tier TEXT NOT NULL DEFAULT 'd1_hot',
    archive_r2_key TEXT,
    created_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_cow_blobs_tier ON cow_master_blobs(storage_tier, created_at DESC)`,
  `CREATE TABLE IF NOT EXISTS cow_revision_deltas (
    rev_id TEXT PRIMARY KEY,
    master_id TEXT NOT NULL,
    entity_key TEXT NOT NULL,
    entity_kind TEXT NOT NULL,
    revision INTEGER NOT NULL,
    base_blob_hash TEXT NOT NULL,
    parent_rev_id TEXT,
    chain_depth INTEGER NOT NULL DEFAULT 0,
    strategy TEXT NOT NULL,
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
    storage_tier TEXT NOT NULL DEFAULT 'd1_hot',
    archive_r2_key TEXT,
    created_at TEXT NOT NULL,
    UNIQUE (entity_key, revision)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_cow_deltas_entity_rev ON cow_revision_deltas(entity_key, revision DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_cow_deltas_tier_rev ON cow_revision_deltas(entity_key, storage_tier, revision DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_cow_deltas_base_blob ON cow_revision_deltas(base_blob_hash)`,
];

const PHOTO_AUTO_DDL_STATEMENTS: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS photo_items (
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
  )`,
  `CREATE INDEX IF NOT EXISTS idx_photo_items_created ON photo_items(created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_photo_items_category ON photo_items(category, created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_photo_items_owner ON photo_items(owner_sub, created_at DESC)`,
  `CREATE TABLE IF NOT EXISTS photo_boards (
    id TEXT PRIMARY KEY,
    slug TEXT UNIQUE NOT NULL,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    owner_sub TEXT,
    is_public INTEGER NOT NULL DEFAULT 1,
    revision INTEGER NOT NULL DEFAULT 1,
    updated_at TEXT NOT NULL,
    created_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_photo_boards_owner ON photo_boards(owner_sub, updated_at DESC)`,
  `CREATE TABLE IF NOT EXISTS photo_board_pins (
    board_id TEXT NOT NULL,
    photo_id TEXT NOT NULL,
    position INTEGER NOT NULL DEFAULT 0,
    pinned_at TEXT NOT NULL,
    PRIMARY KEY (board_id, photo_id)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_photo_board_pins_board ON photo_board_pins(board_id, position ASC, pinned_at DESC)`,
  `CREATE TABLE IF NOT EXISTS collab_rooms (
    room_key TEXT PRIMARY KEY,
    surface TEXT NOT NULL DEFAULT 'photo',
    room_kind TEXT NOT NULL DEFAULT 'board',
    room_slug TEXT NOT NULL,
    title TEXT NOT NULL,
    visibility TEXT NOT NULL DEFAULT 'unlisted',
    owner_sub TEXT,
    owner_email TEXT,
    owner_name TEXT,
    revision INTEGER NOT NULL DEFAULT 1,
    state_json TEXT NOT NULL DEFAULT '{}',
    updated_at TEXT NOT NULL,
    created_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_photo_collab_rooms_owner ON collab_rooms(owner_sub, updated_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_photo_collab_rooms_slug ON collab_rooms(surface, room_kind, room_slug)`,
  `CREATE TABLE IF NOT EXISTS collab_room_members (
    id TEXT PRIMARY KEY,
    room_key TEXT NOT NULL,
    member_email TEXT NOT NULL,
    member_sub TEXT,
    display_name TEXT NOT NULL DEFAULT '',
    role TEXT NOT NULL,
    permissions_json TEXT NOT NULL DEFAULT '[]',
    invited_by_sub TEXT,
    invited_by_email TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE (room_key, member_email)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_photo_collab_members_email ON collab_room_members(member_email, room_key)`,
  `CREATE TABLE IF NOT EXISTS collab_room_links (
    id TEXT PRIMARY KEY,
    room_key TEXT NOT NULL,
    token TEXT UNIQUE NOT NULL,
    label TEXT NOT NULL DEFAULT 'Tautan Berbagi',
    link_role TEXT NOT NULL,
    allow_guest INTEGER NOT NULL DEFAULT 1,
    expires_at TEXT,
    revoked_at TEXT,
    created_by_sub TEXT,
    created_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_photo_collab_links_room ON collab_room_links(room_key, revoked_at)`,
  `CREATE INDEX IF NOT EXISTS idx_photo_collab_links_token ON collab_room_links(token)`,
  `CREATE TABLE IF NOT EXISTS collab_room_comments (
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
    updated_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_photo_collab_comments_room ON collab_room_comments(room_key, created_at DESC)`,
  `CREATE TABLE IF NOT EXISTS collab_room_activity (
    id TEXT PRIMARY KEY,
    room_key TEXT NOT NULL,
    actor_name TEXT NOT NULL,
    actor_role TEXT NOT NULL DEFAULT 'system',
    action TEXT NOT NULL,
    summary TEXT NOT NULL,
    created_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_photo_collab_activity_room ON collab_room_activity(room_key, created_at DESC)`,
  `CREATE TABLE IF NOT EXISTS photo_entity_heads (
    entity_key TEXT PRIMARY KEY,
    entity_kind TEXT NOT NULL,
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
  )`,
  `CREATE INDEX IF NOT EXISTS idx_photo_entity_heads_kind ON photo_entity_heads(entity_kind, updated_at DESC)`,
  `CREATE TABLE IF NOT EXISTS cow_master_blobs (
    blob_hash TEXT PRIMARY KEY,
    entity_domain TEXT NOT NULL DEFAULT 'photo',
    owner_sub TEXT,
    encoding TEXT NOT NULL DEFAULT 'json',
    payload_text TEXT,
    byte_size INTEGER NOT NULL DEFAULT 0,
    ref_count INTEGER NOT NULL DEFAULT 1,
    storage_tier TEXT NOT NULL DEFAULT 'd1_hot',
    archive_r2_key TEXT,
    created_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_photo_cow_blobs_tier ON cow_master_blobs(storage_tier, created_at DESC)`,
  `CREATE TABLE IF NOT EXISTS cow_revision_deltas (
    rev_id TEXT PRIMARY KEY,
    master_id TEXT NOT NULL,
    entity_key TEXT NOT NULL,
    entity_kind TEXT NOT NULL,
    revision INTEGER NOT NULL,
    base_blob_hash TEXT NOT NULL,
    parent_rev_id TEXT,
    chain_depth INTEGER NOT NULL DEFAULT 0,
    strategy TEXT NOT NULL,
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
    storage_tier TEXT NOT NULL DEFAULT 'd1_hot',
    archive_r2_key TEXT,
    created_at TEXT NOT NULL,
    UNIQUE (entity_key, revision)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_photo_cow_deltas_entity_rev ON cow_revision_deltas(entity_key, revision DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_photo_cow_deltas_tier_rev ON cow_revision_deltas(entity_key, storage_tier, revision DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_photo_cow_deltas_base_blob ON cow_revision_deltas(base_blob_hash)`,
];

async function runDdlList(
  db: D1DatabaseLike,
  statements: readonly string[],
  columnUpgrades: ReadonlyArray<{ table: string; column: string; alterSql: string }>
): Promise<boolean> {
  try {
    for (const sql of statements) {
      await db.prepare(sql).run();
    }
    for (const upg of columnUpgrades) {
      try {
        const cols = await db.prepare(`PRAGMA table_info(${upg.table})`).all<{ name?: string }>();
        const hasCol = (cols.results || []).some((c) => String(c.name || '') === upg.column);
        if (!hasCol) {
          await db.prepare(upg.alterSql).run();
        }
      } catch {
        // Non-fatal column upgrade check
      }
    }
    return true;
  } catch {
    return false;
  }
}

export async function ensureStudioShardSchema(db: D1DatabaseLike | null | undefined): Promise<boolean> {
  if (!db) return false;
  if (initializedStudioDbs.has(db)) return true;
  const inflight = pendingInitPromises.get(db);
  if (inflight) return inflight;

  const task = runDdlList(db, STUDIO_AUTO_DDL_STATEMENTS, [
    {
      table: 'studio_project_autosaves',
      column: 'master_id',
      alterSql: `ALTER TABLE studio_project_autosaves ADD COLUMN master_id TEXT NOT NULL DEFAULT ''`,
    },
    {
      table: 'studio_project_autosaves',
      column: 'latest_rev_id',
      alterSql: `ALTER TABLE studio_project_autosaves ADD COLUMN latest_rev_id TEXT NOT NULL DEFAULT ''`,
    },
  ]).then((ok) => {
    pendingInitPromises.delete(db);
    if (ok) initializedStudioDbs.add(db);
    return ok;
  });

  pendingInitPromises.set(db, task);
  return task;
}

export async function ensurePhotoShardSchema(db: D1DatabaseLike | null | undefined): Promise<boolean> {
  if (!db) return false;
  if (initializedPhotoDbs.has(db)) return true;
  const inflight = pendingInitPromises.get(db);
  if (inflight) return inflight;

  const task = runDdlList(db, PHOTO_AUTO_DDL_STATEMENTS, [
    {
      table: 'photo_items',
      column: 'updated_at',
      alterSql: `ALTER TABLE photo_items ADD COLUMN updated_at TEXT`,
    },
    {
      table: 'photo_boards',
      column: 'revision',
      alterSql: `ALTER TABLE photo_boards ADD COLUMN revision INTEGER NOT NULL DEFAULT 1`,
    },
    {
      table: 'photo_board_pins',
      column: 'position',
      alterSql: `ALTER TABLE photo_board_pins ADD COLUMN position INTEGER NOT NULL DEFAULT 0`,
    },
  ]).then((ok) => {
    pendingInitPromises.delete(db);
    if (ok) initializedPhotoDbs.add(db);
    return ok;
  });

  pendingInitPromises.set(db, task);
  return task;
}

export async function ensureDomainShardSchema(
  db: D1DatabaseLike | null | undefined,
  domain: 'studio' | 'photo'
): Promise<boolean> {
  return domain === 'photo' ? ensurePhotoShardSchema(db) : ensureStudioShardSchema(db);
}
