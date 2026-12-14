/**
 * Cloudflare Edge Worker Runtime for VZ Photo (`photo.vz.gay` · `photos.vz.gay`)
 * Strictly isolated on `PHOTOS_DB` (plus optional `DB_PHOTOS_PUBLIC`, `DB_PHOTOS_BOARDS`,
 * `DB_PHOTOS_AUTOSAVE` shards) with Auto-DDL & VZ Desk-style CoW + R2 Gzip Cold Archival.
 */
import { INITIAL_PHOTO_BOARDS, INITIAL_VZ_PHOTOS, STUDIO_MEDIA_ASSETS } from '../../src/data/studioCatalog';
import type { PhotoBoard, PhotoItem, PhotoSearchSource } from '../../src/types/studio';
import {
  DEFAULT_VZ_ACCOUNTS_ISSUER,
  resolveEffectiveAuthHeader,
  resolveSurfaceCookieName,
  verifyMutationCsrfGuard,
  verifyVzAccountsBearerToken,
} from '../../src/utils/vzAuthVerify';
import {
  commitCowRevisionToStore,
  getCowRevisionsAndStats,
  reconstructCowRevisionFromStore,
} from './cowD1R2Store';
import {
  ensurePhotoShardSchema,
  resolvePhotoDbPair,
  type D1DatabaseLike,
  type D1ShardPair,
} from './d1ShardRouter';
import {
  enforceProductionApiGuard,
  extractClientIpFromHeaders,
  extractTurnstileTokenFromRequest,
} from '../../src/utils/turnstileServerGuard';
import type { StudioWorkerEnv } from './studioWorkerRuntime';

const CURATED_PINTEREST_INDEX: PhotoItem[] = [
  {
    id: 'pin-arch-minimal-1',
    slug: 'pinterest-minimalist-tropical-courtyard',
    title: 'Minimalist Concrete Courtyard & Sunlight Study',
    description: 'Architectural light-and-shadow composition curated from Pinterest Architecture Boards.',
    imageUrl: STUDIO_MEDIA_ASSETS.archBrutalist,
    thumbnailUrl: STUDIO_MEDIA_ASSETS.archBrutalist,
    width: 1200,
    height: 1600,
    format: 'JPG',
    sizeBytes: 518_440,
    category: 'Arsitektur',
    tags: ['architecture', 'arsitektur', 'concrete', 'beton', 'minimalist', 'pinterest', 'interior', 'design'],
    authorName: 'Studio Arch Pin',
    authorHandle: 'pinterest.com/archminimal',
    source: 'pinterest',
    sourcePageUrl: 'https://www.pinterest.com/search/pins/?q=minimalist%20tropical%20concrete%20architecture',
    exifSummary: 'Curated Pin · 3:4 Portrait',
    dominantColor: '#9EA89D',
    likes: 1840,
    saves: 920,
    createdAt: '2026-12-09T10:00:00Z',
  },
  {
    id: 'pin-coffee-aesthetic-2',
    slug: 'pinterest-morning-pourover-editorial',
    title: 'Specialty Pour-Over Coffee Table Aesthetic',
    description: 'Warm morning light café styling and ceramic dripper composition from Pinterest Food & Styling.',
    imageUrl: STUDIO_MEDIA_ASSETS.culinaryCoffee,
    thumbnailUrl: STUDIO_MEDIA_ASSETS.culinaryCoffee,
    width: 1600,
    height: 1200,
    format: 'JPG',
    sizeBytes: 472_900,
    category: 'Kuliner',
    tags: ['coffee', 'kopi', 'cafe', 'aesthetic', 'pinterest', 'food', 'kuliner', 'morning'],
    authorName: 'Brew Editorial Pins',
    authorHandle: 'pinterest.com/breweditorial',
    source: 'pinterest',
    sourcePageUrl: 'https://www.pinterest.com/search/pins/?q=pour%20over%20coffee%20aesthetic',
    exifSummary: 'Curated Pin · 4:3 Editorial',
    dominantColor: '#3B4248',
    likes: 2310,
    saves: 1450,
    createdAt: '2026-12-09T12:30:00Z',
  },
  {
    id: 'pin-rain-alley-3',
    slug: 'pinterest-rainy-night-street-cinematography',
    title: 'Rainy Night Urban Street Color Palette',
    description: 'Amber-and-cobalt wet street reflections pinned for film color grading & poster moodboards.',
    imageUrl: STUDIO_MEDIA_ASSETS.streetRain,
    thumbnailUrl: STUDIO_MEDIA_ASSETS.streetRain,
    width: 1200,
    height: 1600,
    format: 'JPG',
    sizeBytes: 589_310,
    category: 'Jalanan',
    tags: ['street', 'jalanan', 'night', 'malam', 'rain', 'hujan', 'cinema', 'pinterest', 'moodboard'],
    authorName: 'Cinema Moodboards',
    authorHandle: 'pinterest.com/cinemamood',
    source: 'pinterest',
    sourcePageUrl: 'https://www.pinterest.com/search/pins/?q=rainy%20night%20street%20photography',
    exifSummary: 'Curated Pin · 3:4 Moodboard',
    dominantColor: '#2B3A55',
    likes: 3120,
    saves: 2180,
    createdAt: '2026-12-10T16:15:00Z',
  },
  {
    id: 'pin-ceramic-4',
    slug: 'pinterest-wabi-sabi-ceramic-decor',
    title: 'Wabi-Sabi Ceramic & Travertine Plinth',
    description: 'Neutral plaster textures and handcrafted stoneware styling from Pinterest Interior Boards.',
    imageUrl: STUDIO_MEDIA_ASSETS.ceramicStilllife,
    thumbnailUrl: STUDIO_MEDIA_ASSETS.ceramicStilllife,
    width: 1400,
    height: 1400,
    format: 'JPG',
    sizeBytes: 394_800,
    category: 'Interior',
    tags: ['ceramic', 'keramik', 'minimalist', 'interior', 'botanical', 'pinterest', 'studio', 'stilllife'],
    authorName: 'Neutral Home Curations',
    authorHandle: 'pinterest.com/neutralhome',
    source: 'pinterest',
    sourcePageUrl: 'https://www.pinterest.com/search/pins/?q=minimalist%20ceramic%20vase%20travertine',
    exifSummary: 'Curated Pin · 1:1 Square',
    dominantColor: '#D6CFC4',
    likes: 1590,
    saves: 1120,
    createdAt: '2026-12-10T18:00:00Z',
  },
];

function dbsFromPair(pair: D1ShardPair): D1DatabaseLike[] {
  return [pair.primary, pair.fallback].filter((d): d is D1DatabaseLike => Boolean(d));
}

function getSecret(env: StudioWorkerEnv): string {
  return (env.SESSION_SECRET || env.INTERNAL_RPC_SECRET || '').trim();
}

async function resolvePhotoCaller(
  request: Request,
  env: StudioWorkerEnv
): Promise<{ sub: string | null; name: string }> {
  const secret = getSecret(env);
  if (!secret) return { sub: null, name: 'Kreator VZ' };
  const cookieName = resolveSurfaceCookieName('photo', env.AUTH_COOKIE_NAME);
  const eff = await resolveEffectiveAuthHeader(
    request.headers.get('Authorization'),
    request.headers.get('Cookie'),
    secret,
    cookieName
  );
  if (!eff.authHeader) return { sub: null, name: 'Kreator VZ' };
  const user = await verifyVzAccountsBearerToken(eff.authHeader, {
    accountsIssuer: (env.VZ_ACCOUNTS_ISSUER || DEFAULT_VZ_ACCOUNTS_ISSUER).trim().replace(/\/+$/, ''),
    expectedAudience: (env.VZ_OIDC_CLIENT_ID || 'vzstudio').trim(),
    adminEmails: env.ADMIN_EMAILS,
    allowLocalDevFallback: false,
    vzAccountsBinding: env.VZACCOUNTS,
  });
  return {
    sub: user.isAuthenticated ? (user.sub ?? null) : null,
    name: user.isAuthenticated ? (user.name || user.email || 'Kreator VZ').slice(0, 64) : 'Kreator VZ',
  };
}

function mapPhotoRow(r: Record<string, unknown>): PhotoItem {
  let tags: string[] = [];
  try {
    const p = JSON.parse(String(r.tags_json || '[]'));
    if (Array.isArray(p)) tags = p.map(String);
  } catch {
    tags = [];
  }
  return {
    id: String(r.id),
    slug: String(r.slug),
    title: String(r.title || 'Foto VZ'),
    description: String(r.description || ''),
    imageUrl: String(r.image_url || ''),
    thumbnailUrl: String(r.thumbnail_url || r.image_url || ''),
    width: Number(r.width || 1200),
    height: Number(r.height || 900),
    format: (String(r.format || 'WEBP') as PhotoItem['format']),
    sizeBytes: Number(r.size_bytes || 0),
    category: String(r.category || 'Umum'),
    tags,
    authorName: String(r.author_name || 'Kreator VZ'),
    authorHandle: String(r.author_handle || '@kreator'),
    source: (String(r.source || 'community') as PhotoItem['source']),
    sourcePageUrl: r.source_page_url ? String(r.source_page_url) : undefined,
    exifSummary: r.exif_summary ? String(r.exif_summary) : undefined,
    dominantColor: String(r.dominant_color || '#1E293B'),
    likes: Number(r.likes || 0),
    saves: Number(r.saves || 0),
    createdAt: String(r.created_at || new Date().toISOString()),
    isTemporaryHost: Number(r.is_temporary_host || 0) === 1,
    expiresAt: r.expires_at ? String(r.expires_at) : undefined,
  };
}

async function seedPhotoDefaultsIfEmpty(
  db: D1DatabaseLike,
  env: StudioWorkerEnv
): Promise<void> {
  await ensurePhotoShardSchema(db);
  const existingPhoto = await db
    .prepare(`SELECT id FROM photo_items LIMIT 1`)
    .first<{ id?: string }>();

  if (!existingPhoto?.id) {
    for (const p of INITIAL_VZ_PHOTOS) {
      await db
        .prepare(
          `INSERT OR IGNORE INTO photo_items
            (id, slug, title, description, image_url, thumbnail_url, width, height, format, size_bytes,
             category, tags_json, author_name, author_handle, source, exif_summary, dominant_color,
             likes, saves, is_temporary_host, updated_at, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`
        )
        .bind(
          p.id,
          p.slug,
          p.title,
          p.description,
          p.imageUrl,
          p.thumbnailUrl,
          p.width,
          p.height,
          p.format,
          p.sizeBytes,
          p.category,
          JSON.stringify(p.tags),
          p.authorName,
          p.authorHandle,
          p.source,
          p.exifSummary || null,
          p.dominantColor,
          p.likes,
          p.saves,
          p.createdAt,
          p.createdAt
        )
        .run();
    }
  }

  const existingBoard = await db
    .prepare(`SELECT id FROM photo_boards LIMIT 1`)
    .first<{ id?: string }>();

  if (!existingBoard?.id) {
    const boardShard = resolvePhotoDbPair(env, 'boards');
    const cowShard = resolvePhotoDbPair(env, 'autosave');
    for (const b of INITIAL_PHOTO_BOARDS) {
      await db
        .prepare(
          `INSERT OR IGNORE INTO photo_boards
            (id, slug, title, description, is_public, revision, updated_at, created_at)
           VALUES (?, ?, ?, ?, ?, 1, ?, ?)`
        )
        .bind(b.id, b.slug, b.title, b.description, b.isPublic ? 1 : 0, b.updatedAt, b.updatedAt)
        .run();

      for (let i = 0; i < b.pinIds.length; i += 1) {
        await db
          .prepare(
            `INSERT OR IGNORE INTO photo_board_pins (board_id, photo_id, position, pinned_at)
             VALUES (?, ?, ?, ?)`
          )
          .bind(b.id, b.pinIds[i], i, b.updatedAt)
          .run();
      }

      if (boardShard.primary || cowShard.primary) {
        await commitCowRevisionToStore({
          shard: cowShard.primary ? cowShard : boardShard,
          domain: 'photo',
          r2: env.MEDIA_TEMP_R2,
          entityKey: `board:${b.id}`,
          entityKind: 'board',
          payload: {
            id: b.id,
            slug: b.slug,
            title: b.title,
            description: b.description,
            pinIds: b.pinIds,
            isPublic: b.isPublic,
          },
          actorSub: null,
          actorName: 'Kurator VZ',
          summaryNote: 'Versi awal papan',
          nowIso: b.updatedAt,
        });
      }
    }
  }
}

async function fetchBoardByIdOrSlug(
  dbs: D1DatabaseLike[],
  boardIdOrSlug: string
): Promise<PhotoBoard | null> {
  for (const db of dbs) {
    await ensurePhotoShardSchema(db);
    const row = await db
      .prepare(
        `SELECT id, slug, title, description, is_public, revision, updated_at
         FROM photo_boards WHERE id = ? OR slug = ? LIMIT 1`
      )
      .bind(boardIdOrSlug, boardIdOrSlug)
      .first<Record<string, unknown>>();
    if (!row) continue;

    const pinsRes = await db
      .prepare(
        `SELECT photo_id FROM photo_board_pins WHERE board_id = ? ORDER BY position ASC, pinned_at DESC`
      )
      .bind(String(row.id))
      .all<{ photo_id?: string }>();

    return {
      id: String(row.id),
      slug: String(row.slug),
      title: String(row.title),
      description: String(row.description || ''),
      pinIds: (pinsRes.results || []).map((p) => String(p.photo_id || '')).filter(Boolean),
      isPublic: Number(row.is_public ?? 1) === 1,
      updatedAt: String(row.updated_at || new Date().toISOString()),
    };
  }
  return null;
}

async function upsertPhotoBoardState(params: {
  boardDb: D1DatabaseLike;
  board: PhotoBoard;
  nextRevision: number;
  nowIso: string;
}): Promise<void> {
  await ensurePhotoShardSchema(params.boardDb);
  await params.boardDb
    .prepare(
      `UPDATE photo_boards
       SET title = ?, description = ?, is_public = ?, revision = ?, updated_at = ?
       WHERE id = ?`
    )
    .bind(
      params.board.title,
      params.board.description,
      params.board.isPublic ? 1 : 0,
      params.nextRevision,
      params.nowIso,
      params.board.id
    )
    .run();

  await params.boardDb
    .prepare(`DELETE FROM photo_board_pins WHERE board_id = ?`)
    .bind(params.board.id)
    .run();

  for (let i = 0; i < params.board.pinIds.length; i += 1) {
    await params.boardDb
      .prepare(
        `INSERT OR IGNORE INTO photo_board_pins (board_id, photo_id, position, pinned_at)
         VALUES (?, ?, ?, ?)`
      )
      .bind(params.board.id, params.board.pinIds[i], i, params.nowIso)
      .run();
  }
}

export async function handleWorkerPhotoRoutes(
  request: Request,
  env: StudioWorkerEnv
): Promise<Response | null> {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, '') || '/';
  if (!path.startsWith('/api/v1/photos')) return null;

  const publicShard = resolvePhotoDbPair(env, 'public');
  const boardsShard = resolvePhotoDbPair(env, 'boards');
  const cowShard = resolvePhotoDbPair(env, 'autosave');
  const effectiveCowShard = cowShard.primary ? cowShard : boardsShard.primary ? boardsShard : publicShard;

  const privateHeaders = { 'Cache-Control': 'private, no-store' };

  if (publicShard.primary) {
    await seedPhotoDefaultsIfEmpty(publicShard.primary, env);
  }

  // CSRF & Production Access-Level + Turnstile Guard for all mutating photo endpoints
  if (request.method !== 'GET') {
    const csrf = verifyMutationCsrfGuard({
      method: request.method,
      originHeader: request.headers.get('Origin'),
      requestedWithHeader: request.headers.get('X-Requested-With'),
      hostHeader: request.headers.get('Host'),
      allowLocalDev: false,
    });
    if (!csrf.allowed) {
      return Response.json({ ok: false, error: csrf.reason || 'CSRF check failed' }, { status: 403 });
    }

    const caller = await resolvePhotoCaller(request, env);
    const isPhotoUpload = path === '/api/v1/photos' && request.method === 'POST';
    const guard = await enforceProductionApiGuard({
      featureId: isPhotoUpload ? 'photo_upload' : 'photo_boards_write',
      requestHostname: url.hostname,
      clientIp: extractClientIpFromHeaders(request.headers),
      isAuthenticated: Boolean(caller.sub),
      userSub: caller.sub,
      turnstileToken: extractTurnstileTokenFromRequest(request.headers, null),
      internalSecretHeader: request.headers.get('X-VZ-Internal-Secret'),
      serviceCallerHeader: request.headers.get('X-VZ-Service-Caller'),
      env,
    });
    if (!guard.allowed) {
      return Response.json(
        {
          ok: false,
          error: guard.error,
          loginRequired: Boolean(guard.loginRequired),
          turnstileRequired: Boolean(guard.turnstileRequired),
          turnstileAction: guard.turnstileAction,
        },
        { status: guard.status, headers: privateHeaders }
      );
    }
  }

  // ── 1. Multi-source Search (`GET /api/v1/photos/search`) — Public with IP Anti-Spam & Smart Detection
  if (path === '/api/v1/photos/search' && request.method === 'GET') {
    const caller = await resolvePhotoCaller(request, env);
    const searchGuard = await enforceProductionApiGuard({
      featureId: 'photo_search',
      requestHostname: url.hostname,
      clientIp: extractClientIpFromHeaders(request.headers),
      isAuthenticated: Boolean(caller.sub),
      userSub: caller.sub,
      turnstileToken:
        extractTurnstileTokenFromRequest(request.headers, null) ||
        url.searchParams.get('turnstileToken'),
      internalSecretHeader: request.headers.get('X-VZ-Internal-Secret'),
      serviceCallerHeader: request.headers.get('X-VZ-Service-Caller'),
      env,
    });
    if (!searchGuard.allowed) {
      return Response.json(
        {
          ok: false,
          error: searchGuard.error,
          turnstileRequired: Boolean(searchGuard.turnstileRequired),
          turnstileAction: searchGuard.turnstileAction,
        },
        { status: searchGuard.status, headers: privateHeaders }
      );
    }
    const q = (url.searchParams.get('q') || '').trim().slice(0, 120);
    const rawSource = (url.searchParams.get('source') || 'all').toLowerCase();
    const source: PhotoSearchSource =
      rawSource === 'pinterest' ||
      rawSource === 'wikimedia' ||
      rawSource === 'openverse' ||
      rawSource === 'community'
        ? rawSource
        : 'all';

    const tokens = q.toLowerCase().split(/\s+/).filter((w) => w.length >= 2);
    const matches = (item: PhotoItem) => {
      if (!tokens.length) return true;
      const hay = `${item.title} ${item.description} ${item.category} ${item.tags.join(' ')} ${item.authorName}`.toLowerCase();
      return tokens.some((tok) => hay.includes(tok));
    };

    let communityItems: PhotoItem[] = [...INITIAL_VZ_PHOTOS];
    if (publicShard.primary) {
      await ensurePhotoShardSchema(publicShard.primary);
      const res = await publicShard.primary
        .prepare(`SELECT * FROM photo_items ORDER BY created_at DESC LIMIT 120`)
        .all<Record<string, unknown>>();
      if (res.results?.length) {
        communityItems = res.results.map(mapPhotoRow);
      }
    }

    const communityMatches =
      source === 'all' || source === 'community' ? communityItems.filter(matches) : [];
    const pinterestMatches =
      source === 'all' || source === 'pinterest'
        ? (() => {
            const m = CURATED_PINTEREST_INDEX.filter(matches);
            return m.length > 0 ? m : CURATED_PINTEREST_INDEX;
          })()
        : [];

    const combined = [...pinterestMatches, ...communityMatches];
    const deduped: PhotoItem[] = [];
    const seen = new Set<string>();
    for (const it of combined) {
      if (!seen.has(it.id)) {
        seen.add(it.id);
        deduped.push(it);
      }
    }

    return Response.json({
      ok: true,
      query: q,
      source,
      total: deduped.length,
      items: deduped,
      externalExploreUrl: q
        ? `https://www.pinterest.com/search/pins/?q=${encodeURIComponent(q)}`
        : 'https://www.pinterest.com/ideas/',
    });
  }

  // ── 2. Boards Collection (`GET/POST /api/v1/photos/boards`)
  if (path === '/api/v1/photos/boards') {
    if (request.method === 'GET') {
      const boards: PhotoBoard[] = [];
      for (const db of dbsFromPair(boardsShard)) {
        await ensurePhotoShardSchema(db);
        const res = await db
          .prepare(`SELECT id, slug, title, description, is_public, updated_at FROM photo_boards ORDER BY updated_at DESC LIMIT 80`)
          .all<Record<string, unknown>>();
        for (const r of res.results || []) {
          const id = String(r.id);
          if (boards.some((b) => b.id === id)) continue;
          const pinsRes = await db
            .prepare(`SELECT photo_id FROM photo_board_pins WHERE board_id = ? ORDER BY position ASC, pinned_at DESC`)
            .bind(id)
            .all<{ photo_id?: string }>();
          boards.push({
            id,
            slug: String(r.slug),
            title: String(r.title),
            description: String(r.description || ''),
            pinIds: (pinsRes.results || []).map((p) => String(p.photo_id || '')).filter(Boolean),
            isPublic: Number(r.is_public ?? 1) === 1,
            updatedAt: String(r.updated_at || new Date().toISOString()),
          });
        }
      }
      return Response.json({ ok: true, boards: boards.length ? boards : INITIAL_PHOTO_BOARDS });
    }

    if (request.method === 'POST') {
      const body = (await request.json().catch(() => null)) as { title?: string; description?: string } | null;
      const title = (body?.title || '').trim().slice(0, 80);
      if (!title) {
        return Response.json({ ok: false, error: 'Judul papan inspirasi wajib diisi.' }, { status: 400 });
      }
      const caller = await resolvePhotoCaller(request, env);
      const id = `board-${crypto.randomUUID().replace(/-/g, '').slice(0, 8)}`;
      const slug = `${title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'papan'}-${Date.now().toString(36).slice(-4)}`;
      const nowIso = new Date().toISOString();
      const board: PhotoBoard = {
        id,
        slug,
        title,
        description: (body?.description || 'Papan kurasi visual pribadi di VZ Photo.').trim().slice(0, 200),
        pinIds: [],
        isPublic: true,
        updatedAt: nowIso,
      };

      if (boardsShard.primary) {
        await ensurePhotoShardSchema(boardsShard.primary);
        await boardsShard.primary
          .prepare(
            `INSERT INTO photo_boards (id, slug, title, description, owner_sub, is_public, revision, updated_at, created_at)
             VALUES (?, ?, ?, ?, ?, 1, 1, ?, ?)`
          )
          .bind(board.id, board.slug, board.title, board.description, caller.sub, nowIso, nowIso)
          .run();

        await commitCowRevisionToStore({
          shard: effectiveCowShard,
          domain: 'photo',
          r2: env.MEDIA_TEMP_R2,
          entityKey: `board:${board.id}`,
          entityKind: 'board',
          payload: board as unknown as Record<string, unknown>,
          actorSub: caller.sub,
          actorName: caller.name,
          summaryNote: 'Papan dibuat',
          isNamedSnapshot: true,
          nowIso,
        });
      }
      return Response.json({ ok: true, board }, { status: 201 });
    }
  }

  // ── 3. Board Pin Add/Remove (`POST/DELETE /api/v1/photos/boards/:boardId/pins`)
  const boardPinMatch = path.match(/^\/api\/v1\/photos\/boards\/([^/]+)\/pins(?:\/([^/]+))?$/);
  if (boardPinMatch) {
    const boardIdOrSlug = decodeURIComponent(boardPinMatch[1]);
    const paramPhotoId = boardPinMatch[2] ? decodeURIComponent(boardPinMatch[2]) : null;
    const dbs = dbsFromPair(boardsShard);
    const board = await fetchBoardByIdOrSlug(dbs, boardIdOrSlug);
    if (!board) {
      return Response.json({ ok: false, error: 'Papan tidak ditemukan.' }, { status: 404 });
    }
    const caller = await resolvePhotoCaller(request, env);
    const nowIso = new Date().toISOString();

    if (request.method === 'POST' && !paramPhotoId) {
      const body = (await request.json().catch(() => null)) as { photoId?: string; item?: PhotoItem } | null;
      const photoId = String(body?.photoId || body?.item?.id || '').trim();
      if (!photoId) {
        return Response.json({ ok: false, error: 'photoId wajib diisi.' }, { status: 400 });
      }
      if (body?.item && publicShard.primary) {
        await ensurePhotoShardSchema(publicShard.primary);
        const it = body.item;
        await publicShard.primary
          .prepare(
            `INSERT OR IGNORE INTO photo_items
              (id, slug, title, description, image_url, thumbnail_url, width, height, format, size_bytes,
               category, tags_json, author_name, author_handle, source, source_page_url, exif_summary,
               dominant_color, likes, saves, is_temporary_host, updated_at, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`
          )
          .bind(
            it.id,
            it.slug,
            it.title,
            it.description || '',
            it.imageUrl,
            it.thumbnailUrl || it.imageUrl,
            it.width || 1200,
            it.height || 900,
            it.format || 'JPG',
            it.sizeBytes || 0,
            it.category || 'Umum',
            JSON.stringify(it.tags || []),
            it.authorName || 'Kreator VZ',
            it.authorHandle || '@kreator',
            it.source || 'pinterest',
            it.sourcePageUrl || null,
            it.exifSummary || null,
            it.dominantColor || '#1E293B',
            it.likes || 0,
            it.saves || 0,
            nowIso,
            it.createdAt || nowIso
          )
          .run();
      }

      if (!board.pinIds.includes(photoId)) {
        board.pinIds = [photoId, ...board.pinIds];
      }
      board.updatedAt = nowIso;
      const cowRes = await commitCowRevisionToStore({
        shard: effectiveCowShard,
        domain: 'photo',
        r2: env.MEDIA_TEMP_R2,
        entityKey: `board:${board.id}`,
        entityKind: 'board',
        payload: board as unknown as Record<string, unknown>,
        actorSub: caller.sub,
        actorName: caller.name,
        summaryNote: `Tambah pin (${board.pinIds.length} foto)`,
        nowIso,
      });

      if (boardsShard.primary) {
        await upsertPhotoBoardState({
          boardDb: boardsShard.primary,
          board,
          nextRevision: cowRes?.revisionRow.revision || 1,
          nowIso,
        });
      }
      return Response.json({
        ok: true,
        board,
        revisions: cowRes?.revisions || [],
        storageStats: cowRes?.storageStats,
      });
    }

    if (request.method === 'DELETE' && paramPhotoId) {
      board.pinIds = board.pinIds.filter((id) => id !== paramPhotoId);
      board.updatedAt = nowIso;
      const cowRes = await commitCowRevisionToStore({
        shard: effectiveCowShard,
        domain: 'photo',
        r2: env.MEDIA_TEMP_R2,
        entityKey: `board:${board.id}`,
        entityKind: 'board',
        payload: board as unknown as Record<string, unknown>,
        actorSub: caller.sub,
        actorName: caller.name,
        summaryNote: `Hapus pin (${board.pinIds.length} foto)`,
        nowIso,
      });

      if (boardsShard.primary) {
        await upsertPhotoBoardState({
          boardDb: boardsShard.primary,
          board,
          nextRevision: cowRes?.revisionRow.revision || 1,
          nowIso,
        });
      }
      return Response.json({
        ok: true,
        board,
        revisions: cowRes?.revisions || [],
        storageStats: cowRes?.storageStats,
      });
    }
  }

  // ── 4. Board Version History & Restore (`.../boards/:boardId/versions*`)
  const boardRestoreMatch = path.match(/^\/api\/v1\/photos\/boards\/([^/]+)\/versions\/(\d+)\/restore$/);
  if (boardRestoreMatch && request.method === 'POST') {
    const boardIdOrSlug = decodeURIComponent(boardRestoreMatch[1]);
    const targetRev = Number.parseInt(boardRestoreMatch[2], 10);
    const board = await fetchBoardByIdOrSlug(dbsFromPair(boardsShard), boardIdOrSlug);
    if (!board) return Response.json({ ok: false, error: 'Papan tidak ditemukan.' }, { status: 404 });

    const rec = await reconstructCowRevisionFromStore<Record<string, unknown>>({
      shard: effectiveCowShard,
      domain: 'photo',
      r2: env.MEDIA_TEMP_R2,
      entityKey: `board:${board.id}`,
      targetRevision: targetRev,
    });
    if (!rec) {
      return Response.json({ ok: false, error: 'Versi papan tidak ditemukan.' }, { status: 404 });
    }

    const caller = await resolvePhotoCaller(request, env);
    const nowIso = new Date().toISOString();
    const restoredBoard: PhotoBoard = {
      ...board,
      title: typeof rec.payload.title === 'string' ? rec.payload.title : board.title,
      description: typeof rec.payload.description === 'string' ? rec.payload.description : board.description,
      pinIds: Array.isArray(rec.payload.pinIds) ? rec.payload.pinIds.map(String) : board.pinIds,
      isPublic: typeof rec.payload.isPublic === 'boolean' ? rec.payload.isPublic : board.isPublic,
      updatedAt: nowIso,
    };

    const cowRes = await commitCowRevisionToStore({
      shard: effectiveCowShard,
      domain: 'photo',
      r2: env.MEDIA_TEMP_R2,
      entityKey: `board:${board.id}`,
      entityKind: 'board',
      payload: restoredBoard as unknown as Record<string, unknown>,
      actorSub: caller.sub,
      actorName: caller.name,
      summaryNote: `Pulihkan dari v${targetRev}`,
      isNamedSnapshot: true,
      isRestore: true,
      nowIso,
    });

    if (boardsShard.primary) {
      await upsertPhotoBoardState({
        boardDb: boardsShard.primary,
        board: restoredBoard,
        nextRevision: cowRes?.revisionRow.revision || 1,
        nowIso,
      });
    }

    return Response.json(
      {
        ok: true,
        board: restoredBoard,
        revisions: cowRes?.revisions || [],
        storageStats: cowRes?.storageStats,
      },
      { headers: privateHeaders }
    );
  }

  const boardVersionsMatch = path.match(/^\/api\/v1\/photos\/boards\/([^/]+)\/versions$/);
  if (boardVersionsMatch) {
    const boardIdOrSlug = decodeURIComponent(boardVersionsMatch[1]);
    const board = await fetchBoardByIdOrSlug(dbsFromPair(boardsShard), boardIdOrSlug);
    if (!board) return Response.json({ ok: false, error: 'Papan tidak ditemukan.' }, { status: 404 });

    if (request.method === 'GET') {
      const history = await getCowRevisionsAndStats({
        shard: effectiveCowShard,
        domain: 'photo',
        entityKey: `board:${board.id}`,
      });
      return Response.json(
        { ok: true, board, revisions: history.revisions, storageStats: history.storageStats },
        { headers: privateHeaders }
      );
    }

    if (request.method === 'POST') {
      const body = (await request.json().catch(() => null)) as { summaryNote?: string } | null;
      const caller = await resolvePhotoCaller(request, env);
      const nowIso = new Date().toISOString();
      const cowRes = await commitCowRevisionToStore({
        shard: effectiveCowShard,
        domain: 'photo',
        r2: env.MEDIA_TEMP_R2,
        entityKey: `board:${board.id}`,
        entityKind: 'board',
        payload: board as unknown as Record<string, unknown>,
        actorSub: caller.sub,
        actorName: caller.name,
        summaryNote: String(body?.summaryNote || '').trim().slice(0, 80) || 'Snapshot Manual Papan',
        isNamedSnapshot: true,
        nowIso,
      });
      return Response.json(
        { ok: true, board, revisions: cowRes?.revisions || [], storageStats: cowRes?.storageStats },
        { headers: privateHeaders }
      );
    }
  }

  // ── 5. Board Metadata Patch (`PATCH /api/v1/photos/boards/:boardId`)
  const boardSingleMatch = path.match(/^\/api\/v1\/photos\/boards\/([^/]+)$/);
  if (boardSingleMatch && request.method === 'PATCH') {
    const boardIdOrSlug = decodeURIComponent(boardSingleMatch[1]);
    const board = await fetchBoardByIdOrSlug(dbsFromPair(boardsShard), boardIdOrSlug);
    if (!board) return Response.json({ ok: false, error: 'Papan tidak ditemukan.' }, { status: 404 });

    const body = (await request.json().catch(() => null)) as {
      title?: string;
      description?: string;
      pinIds?: string[];
      summaryNote?: string;
    } | null;
    const caller = await resolvePhotoCaller(request, env);
    const nowIso = new Date().toISOString();
    const updatedBoard: PhotoBoard = {
      ...board,
      title: typeof body?.title === 'string' && body.title.trim() ? body.title.trim().slice(0, 80) : board.title,
      description: typeof body?.description === 'string' ? body.description.trim().slice(0, 200) : board.description,
      pinIds: Array.isArray(body?.pinIds) ? body.pinIds.map(String) : board.pinIds,
      updatedAt: nowIso,
    };

    const cowRes = await commitCowRevisionToStore({
      shard: effectiveCowShard,
      domain: 'photo',
      r2: env.MEDIA_TEMP_R2,
      entityKey: `board:${board.id}`,
      entityKind: 'board',
      payload: updatedBoard as unknown as Record<string, unknown>,
      actorSub: caller.sub,
      actorName: caller.name,
      summaryNote: String(body?.summaryNote || '').trim().slice(0, 80) || 'Perbarui papan',
      nowIso,
    });

    if (boardsShard.primary) {
      await upsertPhotoBoardState({
        boardDb: boardsShard.primary,
        board: updatedBoard,
        nextRevision: cowRes?.revisionRow.revision || 1,
        nowIso,
      });
    }

    return Response.json({
      ok: true,
      board: updatedBoard,
      revisions: cowRes?.revisions || [],
      storageStats: cowRes?.storageStats,
    });
  }

  // ── 6. Photo Metadata Versioning & Edit (`PATCH /api/v1/photos/:photoId`, `.../versions*`)
  const photoRestoreMatch = path.match(/^\/api\/v1\/photos\/([^/]+)\/versions\/(\d+)\/restore$/);
  if (photoRestoreMatch && request.method === 'POST' && publicShard.primary) {
    const photoId = decodeURIComponent(photoRestoreMatch[1]);
    const targetRev = Number.parseInt(photoRestoreMatch[2], 10);
    const rec = await reconstructCowRevisionFromStore<Record<string, unknown>>({
      shard: effectiveCowShard,
      domain: 'photo',
      r2: env.MEDIA_TEMP_R2,
      entityKey: `photo_meta:${photoId}`,
      targetRevision: targetRev,
    });
    if (!rec) return Response.json({ ok: false, error: 'Versi metadata foto tidak ditemukan.' }, { status: 404 });

    const caller = await resolvePhotoCaller(request, env);
    const nowIso = new Date().toISOString();
    const row = await publicShard.primary
      .prepare(`SELECT * FROM photo_items WHERE id = ? OR slug = ? LIMIT 1`)
      .bind(photoId, photoId)
      .first<Record<string, unknown>>();
    if (!row) return Response.json({ ok: false, error: 'Foto tidak ditemukan.' }, { status: 404 });
    const baseItem = mapPhotoRow(row);
    const restoredItem: PhotoItem = {
      ...baseItem,
      title: typeof rec.payload.title === 'string' ? rec.payload.title : baseItem.title,
      description: typeof rec.payload.description === 'string' ? rec.payload.description : baseItem.description,
      category: typeof rec.payload.category === 'string' ? rec.payload.category : baseItem.category,
      tags: Array.isArray(rec.payload.tags) ? rec.payload.tags.map(String) : baseItem.tags,
    };

    await publicShard.primary
      .prepare(`UPDATE photo_items SET title = ?, description = ?, category = ?, tags_json = ?, updated_at = ? WHERE id = ?`)
      .bind(
        restoredItem.title,
        restoredItem.description,
        restoredItem.category,
        JSON.stringify(restoredItem.tags),
        nowIso,
        restoredItem.id
      )
      .run();

    const cowRes = await commitCowRevisionToStore({
      shard: effectiveCowShard,
      domain: 'photo',
      r2: env.MEDIA_TEMP_R2,
      entityKey: `photo_meta:${restoredItem.id}`,
      entityKind: 'photo_meta',
      payload: {
        id: restoredItem.id,
        title: restoredItem.title,
        description: restoredItem.description,
        category: restoredItem.category,
        tags: restoredItem.tags,
      },
      actorSub: caller.sub,
      actorName: caller.name,
      summaryNote: `Pulihkan info dari v${targetRev}`,
      isNamedSnapshot: true,
      isRestore: true,
      nowIso,
    });

    return Response.json(
      { ok: true, item: restoredItem, revisions: cowRes?.revisions || [], storageStats: cowRes?.storageStats },
      { headers: privateHeaders }
    );
  }

  const photoVersionsMatch = path.match(/^\/api\/v1\/photos\/([^/]+)\/versions$/);
  if (photoVersionsMatch && request.method === 'GET') {
    const photoId = decodeURIComponent(photoVersionsMatch[1]);
    const history = await getCowRevisionsAndStats({
      shard: effectiveCowShard,
      domain: 'photo',
      entityKey: `photo_meta:${photoId}`,
    });
    return Response.json(
      { ok: true, revisions: history.revisions, storageStats: history.storageStats },
      { headers: privateHeaders }
    );
  }

  const photoSingleMatch = path.match(/^\/api\/v1\/photos\/([^/]+)$/);
  if (photoSingleMatch && request.method === 'PATCH' && publicShard.primary) {
    const photoId = decodeURIComponent(photoSingleMatch[1]);
    const row = await publicShard.primary
      .prepare(`SELECT * FROM photo_items WHERE id = ? OR slug = ? LIMIT 1`)
      .bind(photoId, photoId)
      .first<Record<string, unknown>>();
    if (!row) return Response.json({ ok: false, error: 'Foto tidak ditemukan.' }, { status: 404 });

    const existing = mapPhotoRow(row);
    const body = (await request.json().catch(() => null)) as {
      title?: string;
      description?: string;
      category?: string;
      tags?: string[];
      summaryNote?: string;
    } | null;

    const caller = await resolvePhotoCaller(request, env);
    const nowIso = new Date().toISOString();
    const updated: PhotoItem = {
      ...existing,
      title: typeof body?.title === 'string' && body.title.trim() ? body.title.trim().slice(0, 100) : existing.title,
      description: typeof body?.description === 'string' ? body.description.trim().slice(0, 300) : existing.description,
      category: typeof body?.category === 'string' && body.category.trim() ? body.category.trim().slice(0, 40) : existing.category,
      tags: Array.isArray(body?.tags) ? body.tags.map((t) => String(t).trim()).filter(Boolean).slice(0, 12) : existing.tags,
    };

    // Ensure v1 baseline exists before patching if this photo has no CoW revisions yet
    const prior = await getCowRevisionsAndStats({
      shard: effectiveCowShard,
      domain: 'photo',
      entityKey: `photo_meta:${existing.id}`,
      limit: 1,
    });
    if (prior.revisions.length === 0) {
      await commitCowRevisionToStore({
        shard: effectiveCowShard,
        domain: 'photo',
        r2: env.MEDIA_TEMP_R2,
        entityKey: `photo_meta:${existing.id}`,
        entityKind: 'photo_meta',
        payload: {
          id: existing.id,
          title: existing.title,
          description: existing.description,
          category: existing.category,
          tags: existing.tags,
        },
        actorSub: caller.sub,
        actorName: caller.name,
        summaryNote: 'Metadata awal',
        nowIso: existing.createdAt || nowIso,
      });
    }

    await publicShard.primary
      .prepare(`UPDATE photo_items SET title = ?, description = ?, category = ?, tags_json = ?, updated_at = ? WHERE id = ?`)
      .bind(updated.title, updated.description, updated.category, JSON.stringify(updated.tags), nowIso, updated.id)
      .run();

    const cowRes = await commitCowRevisionToStore({
      shard: effectiveCowShard,
      domain: 'photo',
      r2: env.MEDIA_TEMP_R2,
      entityKey: `photo_meta:${updated.id}`,
      entityKind: 'photo_meta',
      payload: {
        id: updated.id,
        title: updated.title,
        description: updated.description,
        category: updated.category,
        tags: updated.tags,
      },
      actorSub: caller.sub,
      actorName: caller.name,
      summaryNote: String(body?.summaryNote || '').trim().slice(0, 80) || 'Sunting info foto',
      nowIso,
    });

    return Response.json({
      ok: true,
      item: updated,
      revisions: cowRes?.revisions || [],
      storageStats: cowRes?.storageStats,
    });
  }

  // ── 7. Community Gallery List & Public Upload (`GET/POST /api/v1/photos`)
  if (path === '/api/v1/photos') {
    if (request.method === 'GET') {
      const cat = (url.searchParams.get('category') || '').trim().toLowerCase();
      let items: PhotoItem[] = [...INITIAL_VZ_PHOTOS];
      if (publicShard.primary) {
        await ensurePhotoShardSchema(publicShard.primary);
        const res = await publicShard.primary
          .prepare(`SELECT * FROM photo_items ORDER BY created_at DESC LIMIT 120`)
          .all<Record<string, unknown>>();
        if (res.results?.length) {
          items = res.results.map(mapPhotoRow);
        }
      }
      const filtered = cat && cat !== 'semua' && cat !== 'all'
        ? items.filter((p) => p.category.toLowerCase() === cat)
        : items;
      return Response.json({ ok: true, items: filtered, total: filtered.length });
    }

    if (request.method === 'POST') {
      const body = (await request.json().catch(() => null)) as {
        title?: string;
        description?: string;
        category?: string;
        tags?: string[];
        dataUrl?: string;
        width?: number;
        height?: number;
        format?: 'JPG' | 'PNG' | 'WEBP' | 'AVIF';
        authorName?: string;
      } | null;

      if (!body?.dataUrl || typeof body.dataUrl !== 'string') {
        return Response.json({ ok: false, error: 'Berkas gambar wajib disertakan.' }, { status: 400 });
      }
      const match = body.dataUrl.match(/^data:(image\/(?:png|jpeg|webp|avif|gif));base64,([A-Za-z0-9+/=]+)$/i);
      if (!match) {
        return Response.json({ ok: false, error: 'Format gambar harus PNG, JPG, WebP, AVIF, atau GIF.' }, { status: 400 });
      }
      const mimeType = match[1].toLowerCase();
      const MAX_PHOTO_UPLOAD_BYTES = 15 * 1024 * 1024;
      const estimatedBytes = Math.floor((match[2].length * 3) / 4);
      if (estimatedBytes <= 0 || estimatedBytes > MAX_PHOTO_UPLOAD_BYTES) {
        return Response.json({ ok: false, error: 'Ukuran gambar maksimal 15 MB.' }, { status: 413 });
      }
      const binStr = atob(match[2]);
      const bytes = new Uint8Array(binStr.length);
      for (let i = 0; i < binStr.length; i += 1) bytes[i] = binStr.charCodeAt(i);
      if (bytes.byteLength === 0 || bytes.byteLength > MAX_PHOTO_UPLOAD_BYTES) {
        return Response.json({ ok: false, error: 'Ukuran gambar maksimal 15 MB.' }, { status: 413 });
      }

      const token = crypto.randomUUID().replace(/-/g, '').slice(0, 14);
      if (env.MEDIA_TEMP_R2) {
        await env.MEDIA_TEMP_R2.put(`temp/${token}`, bytes, {
          httpMetadata: { contentType: mimeType },
        });
      }
      const caller = await resolvePhotoCaller(request, env);
      const nowIso = new Date().toISOString();
      const ttlMs = 3 * 3600 * 1000;
      const expiresAt = new Date(Date.now() + ttlMs).toISOString();
      const slugBase = (body.title || 'foto-baru')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '')
        .slice(0, 36);
      const slug = `${slugBase || 'foto'}-${token.slice(0, 6)}`;
      const mediaUrl = `https://media.vz.gay/p/${token}`;

      const item: PhotoItem = {
        id: `vzph-${token}`,
        slug,
        title: (body.title || 'Unggahan Gambar Baru').trim().slice(0, 100),
        description: (body.description || 'Diunggah melalui VZ Photo Public Image Host.').trim().slice(0, 300),
        imageUrl: mediaUrl,
        thumbnailUrl: mediaUrl,
        width: Math.max(64, Math.min(8192, Number(body.width) || 1200)),
        height: Math.max(64, Math.min(8192, Number(body.height) || 900)),
        format: body.format || (mimeType.includes('webp') ? 'WEBP' : mimeType.includes('png') ? 'PNG' : 'JPG'),
        sizeBytes: bytes.byteLength,
        category: (body.category || 'Unggahan').trim().slice(0, 40),
        tags: Array.isArray(body.tags) ? body.tags.map((t) => String(t).trim()).filter(Boolean).slice(0, 10) : ['unggah'],
        authorName: (body.authorName || caller.name || 'Kreator VZ').trim().slice(0, 48),
        authorHandle: '@kreator',
        source: 'community',
        dominantColor: '#1E293B',
        likes: 1,
        saves: 0,
        createdAt: nowIso,
        isTemporaryHost: true,
        expiresAt,
      };

      if (publicShard.primary) {
        await ensurePhotoShardSchema(publicShard.primary);
        await publicShard.primary
          .prepare(
            `INSERT INTO photo_items
              (id, slug, title, description, r2_key, image_url, thumbnail_url, width, height, format, size_bytes,
               category, tags_json, author_name, author_handle, owner_sub, source, dominant_color, likes, saves,
               is_temporary_host, expires_at, updated_at, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'community', '#1E293B', 1, 0, 1, ?, ?, ?)`
          )
          .bind(
            item.id,
            item.slug,
            item.title,
            item.description,
            `temp/${token}`,
            item.imageUrl,
            item.thumbnailUrl,
            item.width,
            item.height,
            item.format,
            item.sizeBytes,
            item.category,
            JSON.stringify(item.tags),
            item.authorName,
            item.authorHandle,
            caller.sub,
            expiresAt,
            nowIso,
            nowIso
          )
          .run();

        await commitCowRevisionToStore({
          shard: effectiveCowShard,
          domain: 'photo',
          r2: env.MEDIA_TEMP_R2,
          entityKey: `photo_meta:${item.id}`,
          entityKind: 'photo_meta',
          payload: {
            id: item.id,
            title: item.title,
            description: item.description,
            category: item.category,
            tags: item.tags,
          },
          actorSub: caller.sub,
          actorName: item.authorName,
          summaryNote: 'Unggahan perdana',
          isNamedSnapshot: true,
          nowIso,
        });
      }

      return Response.json(
        {
          ok: true,
          item,
          directMediaUrl: mediaUrl,
          canonicalMediaUrl: mediaUrl,
          canonicalPhotoUrl: `https://photo.vz.gay/p/${slug}`,
        },
        { status: 201 }
      );
    }
  }

  return null;
}
