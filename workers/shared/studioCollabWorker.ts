/**
 * Cloudflare Workers Edge Runtime for VZ Media Studio & VZ Photo Collaboration:
 * - Parameterized Cloudflare D1 REST endpoints (`/api/v1/collab/rooms/:kind/:slug/*`)
 * - Surface-isolated Akun VZ ES256 JWKS auth over `VZACCOUNTS` Service Binding
 * - Short-lived HMAC-SHA256 WebSocket room ticket issuer & verifier
 * - Durable Object `StudioCollabRoomDO` with WebSocket Hibernation, presence, live cursors,
 *   soft object locks (30s TTL + force-unlock), playback/mixer sync, and real-time comment push.
 */
import type { AuthSessionUser } from '../../src/types/converter';
import {
  buildCanonicalRoomKey,
  COLLAB_CURSOR_PALETTE,
  COLLAB_PERMISSION_CATALOG,
  generateSecureLinkToken,
  hasCollabPermission,
  isValidEmailAddress,
  normalizeCollabKind,
  normalizeCollabSlug,
  resolveEffectiveCollabAccess,
  resolveSurfaceForKind,
  ROLE_DEFAULT_PERMISSIONS,
  sanitizeCommentBody,
  sanitizeGuestDisplayName,
  sanitizePermissionsForRole,
  signCollabWsTicket,
  verifyCollabWsTicket,
  type AssignableUserRole,
  type CollabActivityRecord,
  type CollabCommentAnchor,
  type CollabCommentRecord,
  type CollabLinkRole,
  type CollabMemberRecord,
  type CollabObjectLock,
  type CollabPresenceUser,
  type CollabRoomKind,
  type CollabRoomPolicyRecord,
  type CollabShareLinkRecord,
  type CollabTransportSync,
  type CollabUserRole,
  type CollabVisibility,
  type CollabWsTicketPayload,
} from '../../src/utils/collabAccessPolicy';
import {
  DEFAULT_VZ_ACCOUNTS_ISSUER,
  resolveEffectiveAuthHeader,
  resolveSurfaceCookieName,
  verifyMutationCsrfGuard,
  verifyVzAccountsBearerToken,
} from '../../src/utils/vzAuthVerify';
import {
  ensureDomainShardSchema,
  resolveCollabDbPair,
  type D1DatabaseLike,
} from './d1ShardRouter';
import {
  enforceProductionApiGuard,
  extractClientIpFromHeaders,
  extractTurnstileTokenFromRequest,
} from '../../src/utils/turnstileServerGuard';
import type { StudioWorkerEnv } from './studioWorkerRuntime';

const LOCK_TTL_MS = 30_000;
const TICKET_TTL_MS = 60_000;
const ASSIGNABLE_ROLE_SET = new Set<AssignableUserRole>(['superadmin', 'admin', 'editor', 'commenter', 'viewer']);
const LINK_ROLE_SET = new Set<CollabLinkRole>(['viewer', 'commenter', 'editor']);
const VISIBILITY_SET = new Set<CollabVisibility>(['private', 'restricted', 'unlisted', 'published']);

function getEdgeCollabSecret(env: StudioWorkerEnv): string | null {
  const s = (env.SESSION_SECRET || env.INTERNAL_RPC_SECRET || '').trim();
  return s.length >= 16 ? s : null;
}

function defaultTitleForRoom(kind: CollabRoomKind, slug: string): string {
  const clean = slug.replace(/[-_]+/g, ' ').trim();
  const titled = clean ? clean.charAt(0).toUpperCase() + clean.slice(1) : 'Tanpa Judul';
  if (kind === 'board') return `Papan ${titled}`;
  if (kind === 'multimedia') return `Timeline ${titled}`;
  if (kind === 'mixer') return `Sesi Mixer ${titled}`;
  return `Desain ${titled}`;
}

async function resolveWorkerCaller(
  request: Request,
  env: StudioWorkerEnv,
  kind: CollabRoomKind
): Promise<AuthSessionUser> {
  const surface = resolveSurfaceForKind(kind);
  const cookieName = resolveSurfaceCookieName(surface);
  const effective = await resolveEffectiveAuthHeader(
    request.headers.get('Authorization'),
    request.headers.get('Cookie'),
    getEdgeCollabSecret(env) || '',
    cookieName
  );
  return verifyVzAccountsBearerToken(effective.authHeader, {
    accountsIssuer: (env.VZ_ACCOUNTS_ISSUER || DEFAULT_VZ_ACCOUNTS_ISSUER).trim().replace(/\/+$/, ''),
    expectedAudience: (env.VZ_OIDC_CLIENT_ID || 'vzstudio').trim(),
    adminEmails: env.ADMIN_EMAILS,
    allowLocalDevFallback: false,
    vzAccountsBinding: env.VZACCOUNTS,
  });
}

async function loadOrSeedD1Room(
  env: StudioWorkerEnv,
  kind: CollabRoomKind,
  slug: string,
  caller: AuthSessionUser
): Promise<{
  room: CollabRoomPolicyRecord;
  members: CollabMemberRecord[];
  links: CollabShareLinkRecord[];
  comments: CollabCommentRecord[];
  activity: CollabActivityRecord[];
}> {
  const surface = resolveSurfaceForKind(kind);
  const cleanSlug = normalizeCollabSlug(slug);
  const roomKey = buildCanonicalRoomKey(surface, kind, cleanSlug);
  const now = new Date().toISOString();

  const shard = resolveCollabDbPair(env, kind);
  const db = shard.primary || shard.fallback;
  if (!db) {
    return {
      room: {
        roomKey,
        surface,
        kind,
        slug: cleanSlug,
        title: defaultTitleForRoom(kind, cleanSlug),
        visibility: 'unlisted',
        ownerSub: caller.isAuthenticated ? (caller.sub ?? null) : null,
        ownerEmail: caller.isAuthenticated ? (caller.email ?? null) : null,
        ownerName: caller.isAuthenticated ? (caller.name || caller.email || null) : null,
        revision: 1,
        createdAt: now,
        updatedAt: now,
      },
      members: [],
      links: [],
      comments: [],
      activity: [],
    };
  }
  await ensureDomainShardSchema(db, surface);

  let row = await db.prepare(
    `SELECT room_key, surface, room_kind, room_slug, title, visibility, owner_sub, owner_email, owner_name, revision, created_at, updated_at
     FROM collab_rooms WHERE room_key = ?`
  )
    .bind(roomKey)
    .first<Record<string, unknown>>();

  if (!row) {
    const ownerSub = caller.isAuthenticated ? caller.sub : null;
    const ownerEmail = caller.isAuthenticated ? caller.email : null;
    const ownerName = caller.isAuthenticated ? caller.name || caller.email : null;
    const title = defaultTitleForRoom(kind, cleanSlug);
    await db.prepare(
      `INSERT OR IGNORE INTO collab_rooms
        (room_key, surface, room_kind, room_slug, title, visibility, owner_sub, owner_email, owner_name, revision, state_json, updated_at, created_at)
       VALUES (?, ?, ?, ?, ?, 'unlisted', ?, ?, ?, 1, '{}', ?, ?)`
    )
      .bind(roomKey, surface, kind, cleanSlug, title, ownerSub, ownerEmail, ownerName, now, now)
      .run();

    const defaultToken = generateSecureLinkToken(24);
    const linkId = `lnk_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
    await db.prepare(
      `INSERT OR IGNORE INTO collab_room_links
        (id, room_key, token, label, link_role, allow_guest, expires_at, revoked_at, created_by_sub, created_at)
       VALUES (?, ?, ?, 'Tautan Kolaborasi Utama', 'editor', 1, NULL, NULL, ?, ?)`
    )
      .bind(linkId, roomKey, defaultToken, ownerSub, now)
      .run();

    row = {
      room_key: roomKey,
      surface,
      room_kind: kind,
      room_slug: cleanSlug,
      title,
      visibility: 'unlisted',
      owner_sub: ownerSub,
      owner_email: ownerEmail,
      owner_name: ownerName,
      revision: 1,
      created_at: now,
      updated_at: now,
    };
  } else if (!row.owner_sub && !row.owner_email && caller.isAuthenticated) {
    await db.prepare(
      `UPDATE collab_rooms SET owner_sub = ?, owner_email = ?, owner_name = ?, updated_at = ? WHERE room_key = ?`
    )
      .bind(caller.sub, caller.email, caller.name || caller.email, now, roomKey)
      .run();
    row.owner_sub = caller.sub;
    row.owner_email = caller.email;
    row.owner_name = caller.name || caller.email;
  }

  const [membersRes, linksRes, commentsRes, activityRes] = await Promise.all([
    db.prepare(
      `SELECT id, room_key, member_email, member_sub, display_name, role, permissions_json, invited_by_sub, invited_by_email, created_at, updated_at
       FROM collab_room_members WHERE room_key = ? ORDER BY created_at ASC`
    )
      .bind(roomKey)
      .all<Record<string, unknown>>(),
    db.prepare(
      `SELECT id, room_key, token, label, link_role, allow_guest, expires_at, revoked_at, created_by_sub, created_at
       FROM collab_room_links WHERE room_key = ? ORDER BY created_at DESC`
    )
      .bind(roomKey)
      .all<Record<string, unknown>>(),
    db.prepare(
      `SELECT id, room_key, anchor_json, body, author_sub, author_name, author_role, author_color, resolved, resolved_by, created_at, updated_at
       FROM collab_room_comments WHERE room_key = ? ORDER BY created_at DESC LIMIT 100`
    )
      .bind(roomKey)
      .all<Record<string, unknown>>(),
    db.prepare(
      `SELECT id, room_key, actor_name, actor_role, action, summary, created_at
       FROM collab_room_activity WHERE room_key = ? ORDER BY created_at DESC LIMIT 50`
    )
      .bind(roomKey)
      .all<Record<string, unknown>>(),
  ]);

  const room: CollabRoomPolicyRecord = {
    roomKey,
    surface,
    kind,
    slug: cleanSlug,
    title: String(row.title || defaultTitleForRoom(kind, cleanSlug)),
    visibility: (VISIBILITY_SET.has(row.visibility as CollabVisibility)
      ? row.visibility
      : 'unlisted') as CollabVisibility,
    ownerSub: row.owner_sub ? String(row.owner_sub) : null,
    ownerEmail: row.owner_email ? String(row.owner_email) : null,
    ownerName: row.owner_name ? String(row.owner_name) : null,
    revision: Number(row.revision || 1),
    createdAt: String(row.created_at || now),
    updatedAt: String(row.updated_at || now),
  };

  const members: CollabMemberRecord[] = (membersRes.results || []).map((m) => {
    let parsedPerms: string[] = [];
    try {
      const p = JSON.parse(String(m.permissions_json || '[]'));
      if (Array.isArray(p)) parsedPerms = p.map(String);
    } catch {
      parsedPerms = [];
    }
    const role = (ASSIGNABLE_ROLE_SET.has(m.role as AssignableUserRole)
      ? m.role
      : 'viewer') as AssignableUserRole;
    return {
      id: String(m.id),
      roomKey,
      email: String(m.member_email),
      sub: m.member_sub ? String(m.member_sub) : null,
      displayName: String(m.display_name || ''),
      role,
      permissions: sanitizePermissionsForRole(role, parsedPerms, false),
      invitedBySub: m.invited_by_sub ? String(m.invited_by_sub) : null,
      invitedByEmail: m.invited_by_email ? String(m.invited_by_email) : null,
      createdAt: String(m.created_at || now),
      updatedAt: String(m.updated_at || now),
    };
  });

  const links: CollabShareLinkRecord[] = (linksRes.results || []).map((l) => ({
    id: String(l.id),
    roomKey,
    token: String(l.token),
    label: String(l.label || 'Tautan Berbagi'),
    linkRole: (LINK_ROLE_SET.has(l.link_role as CollabLinkRole) ? l.link_role : 'viewer') as CollabLinkRole,
    allowGuest: Number(l.allow_guest ?? 1) === 1,
    expiresAt: l.expires_at ? String(l.expires_at) : null,
    revokedAt: l.revoked_at ? String(l.revoked_at) : null,
    createdBySub: l.created_by_sub ? String(l.created_by_sub) : null,
    createdAt: String(l.created_at || now),
  }));

  const comments: CollabCommentRecord[] = (commentsRes.results || []).map((c) => {
    let anchor: CollabCommentAnchor = { kind: 'design', xPct: 50, yPct: 50 };
    try {
      anchor = JSON.parse(String(c.anchor_json || '{}')) as CollabCommentAnchor;
    } catch {
      // default anchor
    }
    return {
      id: String(c.id),
      roomKey,
      anchor,
      body: String(c.body || ''),
      authorSub: c.author_sub ? String(c.author_sub) : null,
      authorName: String(c.author_name || 'Pengguna'),
      authorRole: (String(c.author_role || 'commenter') as CollabUserRole),
      authorColor: String(c.author_color || '#2563EB'),
      resolved: Number(c.resolved || 0) === 1,
      resolvedBy: c.resolved_by ? String(c.resolved_by) : null,
      createdAt: String(c.created_at || now),
      updatedAt: String(c.updated_at || now),
    };
  });

  const activity: CollabActivityRecord[] = (activityRes.results || []).map((a) => ({
    id: String(a.id),
    roomKey,
    actorName: String(a.actor_name || 'Sistem'),
    actorRole: String(a.actor_role || 'system') as CollabUserRole | 'system',
    action: String(a.action || 'update'),
    summary: String(a.summary || ''),
    createdAt: String(a.created_at || now),
  }));

  return { room, members, links, comments, activity };
}

async function logD1Activity(
  env: StudioWorkerEnv,
  db: D1DatabaseLike | null,
  roomKey: string,
  actorName: string,
  actorRole: CollabUserRole | 'system',
  action: string,
  summary: string
): Promise<CollabActivityRecord> {
  const entry: CollabActivityRecord = {
    id: `act_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`,
    roomKey,
    actorName: actorName.slice(0, 64),
    actorRole,
    action,
    summary: summary.slice(0, 220),
    createdAt: new Date().toISOString(),
  };
  if (db) {
    await db.prepare(
      `INSERT INTO collab_room_activity (id, room_key, actor_name, actor_role, action, summary, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(entry.id, entry.roomKey, entry.actorName, entry.actorRole, entry.action, entry.summary, entry.createdAt)
      .run();
  }
  await notifyDoBroadcast(env, roomKey, { type: 'activity:append', entry });
  return entry;
}

async function notifyDoBroadcast(
  env: StudioWorkerEnv,
  roomKey: string,
  event: Record<string, unknown>
): Promise<void> {
  if (!env.STUDIO_COLLAB_DO) return;
  try {
    const stub = env.STUDIO_COLLAB_DO.get(env.STUDIO_COLLAB_DO.idFromName(roomKey));
    await stub.fetch(
      new Request('https://collab-do.internal/broadcast', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(event),
      })
    );
  } catch {
    // Non-blocking fan-out
  }
}

export async function handleWorkerCollabRoutes(
  request: Request,
  env: StudioWorkerEnv
): Promise<Response | null> {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, '') || '/';

  // 1. Authenticated WebSocket upgrade -> forward to StudioCollabRoomDO keyed by canonical roomKey
  if (path === '/ws/collab' && env.STUDIO_COLLAB_DO) {
    const roomKey = (url.searchParams.get('room') || '').trim();
    const ticket = (url.searchParams.get('ticket') || '').trim();
    const secret = getEdgeCollabSecret(env);
    if (!secret || !roomKey || !ticket) {
      return Response.json({ ok: false, error: 'Unauthorized WebSocket ticket' }, { status: 401 });
    }
    const verified = await verifyCollabWsTicket(ticket, secret, roomKey);
    if (!verified) {
      return Response.json({ ok: false, error: 'Invalid or expired WebSocket ticket' }, { status: 401 });
    }
    const stub = env.STUDIO_COLLAB_DO.get(env.STUDIO_COLLAB_DO.idFromName(verified.roomKey));
    const forwardHeaders = new Headers(request.headers);
    forwardHeaders.set('X-VZ-Collab-Ticket', JSON.stringify(verified));
    return stub.fetch(new Request(request.url, { method: request.method, headers: forwardHeaders }));
  }

  // 2. REST API: `/api/v1/collab/rooms/:kind/:slug/*`
  const match = path.match(/^\/api\/v1\/collab\/rooms\/([^/]+)\/([^/]+)(?:\/(.+))?$/);
  if (!match) return null;

  const kind = normalizeCollabKind(decodeURIComponent(match[1]));
  const slug = normalizeCollabSlug(decodeURIComponent(match[2]));
  const subPath = match[3] || '';
  const caller = await resolveWorkerCaller(request, env, kind);
  const shard = resolveCollabDbPair(env, kind);
  const db = shard.primary || shard.fallback;
  if (db) {
    await ensureDomainShardSchema(db, resolveSurfaceForKind(kind));
  }
  const state = await loadOrSeedD1Room(env, kind, slug, caller);

  // GET room state + access
  if (subPath === '' && request.method === 'GET') {
    const access = resolveEffectiveCollabAccess({
      room: state.room,
      members: state.members,
      links: state.links,
      authUser: caller,
      shareToken: url.searchParams.get('share'),
      guestName: url.searchParams.get('guestName'),
    });
    if (!access.allowed) {
      return Response.json(
        {
          ok: false,
          access,
          roomSummary: {
            roomKey: state.room.roomKey,
            surface: state.room.surface,
            kind: state.room.kind,
            slug: state.room.slug,
            title: state.room.title,
            visibility: state.room.visibility,
            ownerName: state.room.ownerName,
          },
        },
        { status: 403, headers: { 'Cache-Control': 'private, no-store' } }
      );
    }
    const canManageIam = hasCollabPermission(access.permissions, 'iam.manage');
    const canManageLinks = hasCollabPermission(access.permissions, 'links.manage');
    return Response.json(
      {
        ok: true,
        room: state.room,
        access,
        members: canManageIam ? state.members : [],
        links: canManageLinks ? state.links.filter((l) => !l.revokedAt) : [],
        comments: state.comments,
        activity: state.activity,
        locks: [],
        transport: null,
        permissionCatalog: COLLAB_PERMISSION_CATALOG,
        roleDefaults: ROLE_DEFAULT_PERMISSIONS,
      },
      { headers: { 'Cache-Control': 'private, no-store' } }
    );
  }

  // All mutating routes require CSRF guard + Production Akun VZ Access Level & Anti-Spam
  if (request.method !== 'GET') {
    if (!verifyMutationCsrfGuard(request).allowed) {
      return Response.json({ ok: false, error: 'Permintaan lintas origin ditolak.' }, { status: 403 });
    }
    const collabGuard = await enforceProductionApiGuard({
      featureId: 'collab_realtime',
      requestHostname: url.hostname,
      clientIp: extractClientIpFromHeaders(request.headers),
      isAuthenticated: caller.isAuthenticated,
      isAdmin: caller.isAdmin,
      userSub: caller.sub || null,
      turnstileToken: extractTurnstileTokenFromRequest(request.headers, null),
      internalSecretHeader: request.headers.get('X-VZ-Internal-Secret'),
      serviceCallerHeader: request.headers.get('X-VZ-Service-Caller'),
      env,
    });
    if (!collabGuard.allowed) {
      return Response.json(
        {
          ok: false,
          error: collabGuard.error,
          loginRequired: Boolean(collabGuard.loginRequired),
          turnstileRequired: Boolean(collabGuard.turnstileRequired),
          turnstileAction: collabGuard.turnstileAction,
        },
        { status: collabGuard.status, headers: { 'Cache-Control': 'private, no-store' } }
      );
    }
  }

  // POST ticket
  if (subPath === 'ticket' && request.method === 'POST') {
    const secret = getEdgeCollabSecret(env);
    if (!secret) {
      return Response.json({ ok: false, error: 'SESSION_SECRET belum dikonfigurasi.' }, { status: 503 });
    }
    const body = ((await request.json().catch(() => null)) || {}) as Record<string, unknown>;
    const shareToken = typeof body.shareToken === 'string' ? body.shareToken : null;
    const guestName = sanitizeGuestDisplayName(body.guestName);
    const access = resolveEffectiveCollabAccess({
      room: state.room,
      members: state.members,
      links: state.links,
      authUser: caller,
      shareToken,
      guestName,
    });
    if (!access.allowed || !access.role) {
      return Response.json({ ok: false, error: 'Akses ke ruang kolaborasi ditolak.', access }, { status: 403 });
    }
    if (access.requiresGuestName) {
      return Response.json(
        { ok: false, error: 'Isi nama tampilan tamu sebelum bergabung.', requiresGuestName: true, access },
        { status: 400 }
      );
    }
    const clientId = `cli_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
    const actorName = caller.isAuthenticated
      ? caller.name || caller.email || 'Pengguna VZ'
      : guestName || (access.role === 'viewer' ? 'Tamu Viewer' : 'Tamu Kolaborator');
    const color =
      typeof body.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(body.color)
        ? body.color
        : COLLAB_CURSOR_PALETTE[Math.floor(Math.random() * COLLAB_CURSOR_PALETTE.length)];

    const payload: CollabWsTicketPayload = {
      roomKey: state.room.roomKey,
      surface: state.room.surface,
      kind,
      slug,
      clientId,
      actorSub: caller.isAuthenticated ? (caller.sub ?? null) : null,
      actorEmail: caller.isAuthenticated ? (caller.email ?? null) : null,
      actorName,
      role: access.role,
      permissions: access.permissions,
      isGuest: access.isGuest,
      color,
      exp: Date.now() + TICKET_TTL_MS,
    };
    const ticket = await signCollabWsTicket(payload, secret);
    return Response.json(
      {
        ok: true,
        ticket,
        clientId,
        roomKey: state.room.roomKey,
        role: access.role,
        permissions: access.permissions,
        isGuest: access.isGuest,
        actorName,
        wsPath: '/ws/collab',
      },
      { headers: { 'Cache-Control': 'private, no-store' } }
    );
  }

  // PATCH policy
  if (subPath === 'policy' && request.method === 'PATCH') {
    const access = resolveEffectiveCollabAccess({
      room: state.room,
      members: state.members,
      links: state.links,
      authUser: caller,
    });
    if (!access.allowed || !hasCollabPermission(access.permissions, 'links.manage')) {
      return Response.json({ ok: false, error: 'Izin kelola kebijakan ruang diperlukan.' }, { status: 403 });
    }
    const body = ((await request.json().catch(() => null)) || {}) as Record<string, unknown>;
    const nextVis =
      typeof body.visibility === 'string' && VISIBILITY_SET.has(body.visibility as CollabVisibility)
        ? (body.visibility as CollabVisibility)
        : state.room.visibility;
    const nextTitle =
      typeof body.title === 'string' && body.title.trim() ? body.title.trim().slice(0, 120) : state.room.title;
    const now = new Date().toISOString();
    if (db) {
      await db.prepare(
        `UPDATE collab_rooms SET visibility = ?, title = ?, updated_at = ? WHERE room_key = ?`
      )
        .bind(nextVis, nextTitle, now, state.room.roomKey)
        .run();
    }
    state.room.visibility = nextVis;
    state.room.title = nextTitle;
    state.room.updatedAt = now;
    await logD1Activity(
      env,
      db,
      state.room.roomKey,
      caller.name || caller.email || 'Admin',
      access.role || 'admin',
      'policy.updated',
      `Visibilitas ruang diubah menjadi "${nextVis}".`
    );
    await notifyDoBroadcast(env, state.room.roomKey, { type: 'policy:updated', room: state.room });
    return Response.json({ ok: true, room: state.room, links: state.links.filter((l) => !l.revokedAt) });
  }

  // POST members
  if (subPath === 'members' && request.method === 'POST') {
    const access = resolveEffectiveCollabAccess({
      room: state.room,
      members: state.members,
      links: state.links,
      authUser: caller,
    });
    if (!access.allowed || !hasCollabPermission(access.permissions, 'iam.manage')) {
      return Response.json({ ok: false, error: 'Izin kelola anggota diperlukan.' }, { status: 403 });
    }
    const body = ((await request.json().catch(() => null)) || {}) as Record<string, unknown>;
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    if (!isValidEmailAddress(email)) {
      return Response.json({ ok: false, error: 'Alamat email tidak valid.' }, { status: 400 });
    }
    const role = (typeof body.role === 'string' ? body.role.trim().toLowerCase() : 'viewer') as AssignableUserRole;
    if (!ASSIGNABLE_ROLE_SET.has(role)) {
      return Response.json({ ok: false, error: 'Peran tidak valid.' }, { status: 400 });
    }
    if (role === 'superadmin' && access.role !== 'owner' && access.role !== 'superadmin') {
      return Response.json({ ok: false, error: 'Hanya Pemilik atau Superadmin yang dapat menetapkan Superadmin.' }, { status: 403 });
    }
    const displayName = sanitizeGuestDisplayName(body.displayName) || email.split('@')[0];
    const requestedPerms = Array.isArray(body.permissions)
      ? body.permissions.filter((p): p is string => typeof p === 'string')
      : undefined;
    const permissions = sanitizePermissionsForRole(role, requestedPerms, false);
    const now = new Date().toISOString();
    const id = `mem_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
    if (db) {
      await db.prepare(
        `INSERT INTO collab_room_members
          (id, room_key, member_email, member_sub, display_name, role, permissions_json, invited_by_sub, invited_by_email, created_at, updated_at)
         VALUES (?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(room_key, member_email) DO UPDATE SET
           display_name = excluded.display_name,
           role = excluded.role,
           permissions_json = excluded.permissions_json,
           updated_at = excluded.updated_at`
      )
        .bind(id, state.room.roomKey, email, displayName, role, JSON.stringify(permissions), caller.sub, caller.email, now, now)
        .run();
    }
    await logD1Activity(
      env,
      db,
      state.room.roomKey,
      caller.name || caller.email || 'Admin',
      access.role || 'admin',
      'member.upserted',
      `${email} ditetapkan sebagai ${role} (${permissions.length} izin).`
    );
    const refreshed = await loadOrSeedD1Room(env, kind, slug, caller);
    return Response.json({ ok: true, members: refreshed.members }, { status: 201 });
  }

  // PATCH/DELETE members/:id
  const memberMatch = subPath.match(/^members\/([^/]+)$/);
  if (memberMatch) {
    const memberId = decodeURIComponent(memberMatch[1]);
    const access = resolveEffectiveCollabAccess({
      room: state.room,
      members: state.members,
      links: state.links,
      authUser: caller,
    });
    if (!access.allowed || !hasCollabPermission(access.permissions, 'iam.manage')) {
      return Response.json({ ok: false, error: 'Izin kelola anggota diperlukan.' }, { status: 403 });
    }
    const existing = state.members.find((m) => m.id === memberId);
    if (!existing) return Response.json({ ok: false, error: 'Anggota tidak ditemukan.' }, { status: 404 });

    if (request.method === 'PATCH') {
      const body = ((await request.json().catch(() => null)) || {}) as Record<string, unknown>;
      const nextRole =
        typeof body.role === 'string' && ASSIGNABLE_ROLE_SET.has(body.role as AssignableUserRole)
          ? (body.role as AssignableUserRole)
          : existing.role;
      if (nextRole === 'superadmin' && access.role !== 'owner' && access.role !== 'superadmin') {
        return Response.json({ ok: false, error: 'Tidak diizinkan menetapkan Superadmin.' }, { status: 403 });
      }
      const nextPerms = Array.isArray(body.permissions)
        ? sanitizePermissionsForRole(nextRole, body.permissions.filter((p): p is string => typeof p === 'string'), false)
        : sanitizePermissionsForRole(nextRole, ROLE_DEFAULT_PERMISSIONS[nextRole], false);
      const now = new Date().toISOString();
      if (db) {
        await db.prepare(
          `UPDATE collab_room_members SET role = ?, permissions_json = ?, updated_at = ? WHERE id = ? AND room_key = ?`
        )
          .bind(nextRole, JSON.stringify(nextPerms), now, memberId, state.room.roomKey)
          .run();
      }
      await logD1Activity(
        env,
        db,
        state.room.roomKey,
        caller.name || caller.email || 'Admin',
        access.role || 'admin',
        'member.updated',
        `Peran ${existing.email} diperbarui menjadi ${nextRole}.`
      );
      const refreshed = await loadOrSeedD1Room(env, kind, slug, caller);
      return Response.json({ ok: true, members: refreshed.members });
    }

    if (request.method === 'DELETE') {
      if (db) {
        await db.prepare(`DELETE FROM collab_room_members WHERE id = ? AND room_key = ?`)
          .bind(memberId, state.room.roomKey)
          .run();
      }
      await logD1Activity(
        env,
        db,
        state.room.roomKey,
        caller.name || caller.email || 'Admin',
        access.role || 'admin',
        'member.removed',
        `Akses ${existing.email} dicabut.`
      );
      const refreshed = await loadOrSeedD1Room(env, kind, slug, caller);
      return Response.json({ ok: true, members: refreshed.members });
    }
  }

  // POST links
  if (subPath === 'links' && request.method === 'POST') {
    const access = resolveEffectiveCollabAccess({
      room: state.room,
      members: state.members,
      links: state.links,
      authUser: caller,
    });
    if (!access.allowed || !hasCollabPermission(access.permissions, 'links.manage')) {
      return Response.json({ ok: false, error: 'Izin kelola tautan diperlukan.' }, { status: 403 });
    }
    const body = ((await request.json().catch(() => null)) || {}) as Record<string, unknown>;
    const linkRole = (typeof body.linkRole === 'string' ? body.linkRole.trim().toLowerCase() : 'viewer') as CollabLinkRole;
    if (!LINK_ROLE_SET.has(linkRole)) {
      return Response.json({ ok: false, error: 'Peran tautan tidak valid.' }, { status: 400 });
    }
    const label = sanitizeGuestDisplayName(body.label) || `Tautan ${linkRole}`;
    const allowGuest = body.allowGuest !== false;
    const expiresInHours =
      typeof body.expiresInHours === 'number' && body.expiresInHours > 0
        ? Math.min(24 * 90, body.expiresInHours)
        : null;
    const now = new Date();
    const id = `lnk_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
    const token = generateSecureLinkToken(24);
    const expiresAt = expiresInHours ? new Date(now.getTime() + expiresInHours * 3600_000).toISOString() : null;
    if (db) {
      await db.prepare(
        `INSERT INTO collab_room_links
          (id, room_key, token, label, link_role, allow_guest, expires_at, revoked_at, created_by_sub, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)`
      )
        .bind(id, state.room.roomKey, token, label, linkRole, allowGuest ? 1 : 0, expiresAt, caller.sub, now.toISOString())
        .run();
    }
    await logD1Activity(
      env,
      db,
      state.room.roomKey,
      caller.name || caller.email || 'Admin',
      access.role || 'admin',
      'link.created',
      `Tautan "${label}" (${linkRole}) dibuat.`
    );
    const refreshed = await loadOrSeedD1Room(env, kind, slug, caller);
    return Response.json({ ok: true, links: refreshed.links.filter((l) => !l.revokedAt) }, { status: 201 });
  }

  // PATCH/DELETE links/:id
  const linkMatch = subPath.match(/^links\/([^/]+)$/);
  if (linkMatch) {
    const linkId = decodeURIComponent(linkMatch[1]);
    const access = resolveEffectiveCollabAccess({
      room: state.room,
      members: state.members,
      links: state.links,
      authUser: caller,
    });
    if (!access.allowed || !hasCollabPermission(access.permissions, 'links.manage')) {
      return Response.json({ ok: false, error: 'Izin kelola tautan diperlukan.' }, { status: 403 });
    }
    const existing = state.links.find((l) => l.id === linkId && !l.revokedAt);
    if (!existing) return Response.json({ ok: false, error: 'Tautan tidak ditemukan.' }, { status: 404 });

    if (request.method === 'PATCH') {
      const body = ((await request.json().catch(() => null)) || {}) as Record<string, unknown>;
      const nextRole =
        typeof body.linkRole === 'string' && LINK_ROLE_SET.has(body.linkRole as CollabLinkRole)
          ? (body.linkRole as CollabLinkRole)
          : existing.linkRole;
      const nextToken = body.rotate === true ? generateSecureLinkToken(24) : existing.token;
      const nextAllowGuest = typeof body.allowGuest === 'boolean' ? body.allowGuest : existing.allowGuest;
      if (db) {
        await db.prepare(
          `UPDATE collab_room_links SET link_role = ?, token = ?, allow_guest = ? WHERE id = ? AND room_key = ?`
        )
          .bind(nextRole, nextToken, nextAllowGuest ? 1 : 0, linkId, state.room.roomKey)
          .run();
      }
      await logD1Activity(
        env,
        db,
        state.room.roomKey,
        caller.name || caller.email || 'Admin',
        access.role || 'admin',
        body.rotate === true ? 'link.rotated' : 'link.updated',
        body.rotate === true ? `Token tautan "${existing.label}" diputar ulang.` : `Tautan "${existing.label}" diperbarui.`
      );
      const refreshed = await loadOrSeedD1Room(env, kind, slug, caller);
      return Response.json({ ok: true, links: refreshed.links.filter((l) => !l.revokedAt) });
    }

    if (request.method === 'DELETE') {
      if (db) {
        await db.prepare(`UPDATE collab_room_links SET revoked_at = ? WHERE id = ? AND room_key = ?`)
          .bind(new Date().toISOString(), linkId, state.room.roomKey)
          .run();
      }
      await logD1Activity(
        env,
        db,
        state.room.roomKey,
        caller.name || caller.email || 'Admin',
        access.role || 'admin',
        'link.revoked',
        `Tautan "${existing.label}" dicabut.`
      );
      const refreshed = await loadOrSeedD1Room(env, kind, slug, caller);
      return Response.json({ ok: true, links: refreshed.links.filter((l) => !l.revokedAt) });
    }
  }

  // POST comments
  if (subPath === 'comments' && request.method === 'POST') {
    const body = ((await request.json().catch(() => null)) || {}) as Record<string, unknown>;
    const shareToken = typeof body.shareToken === 'string' ? body.shareToken : null;
    const guestName = sanitizeGuestDisplayName(body.guestName);
    const access = resolveEffectiveCollabAccess({
      room: state.room,
      members: state.members,
      links: state.links,
      authUser: caller,
      shareToken,
      guestName,
    });
    if (!access.allowed || !hasCollabPermission(access.permissions, 'room.comment')) {
      return Response.json({ ok: false, error: 'Izin komentar diperlukan.' }, { status: 403 });
    }
    const text = sanitizeCommentBody(body.body);
    if (!text) return Response.json({ ok: false, error: 'Isi komentar wajib diisi.' }, { status: 400 });
    const now = new Date().toISOString();
    const authorName = caller.isAuthenticated ? caller.name || caller.email || 'Pengguna VZ' : guestName || 'Tamu';
    const anchor = (body.anchor && typeof body.anchor === 'object' ? body.anchor : { kind }) as CollabCommentAnchor;
    const comment: CollabCommentRecord = {
      id: `cmt_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`,
      roomKey: state.room.roomKey,
      anchor,
      body: text,
      authorSub: caller.isAuthenticated ? (caller.sub ?? null) : null,
      authorName,
      authorRole: access.role || 'commenter',
      authorColor:
        typeof body.authorColor === 'string' && /^#[0-9a-fA-F]{6}$/.test(body.authorColor)
          ? body.authorColor
          : '#2563EB',
      resolved: false,
      resolvedBy: null,
      createdAt: now,
      updatedAt: now,
    };
    if (db) {
      await db.prepare(
        `INSERT INTO collab_room_comments
          (id, room_key, anchor_json, body, author_sub, author_name, author_role, author_color, resolved, resolved_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, NULL, ?, ?)`
      )
        .bind(
          comment.id,
          comment.roomKey,
          JSON.stringify(comment.anchor),
          comment.body,
          comment.authorSub,
          comment.authorName,
          comment.authorRole,
          comment.authorColor,
          now,
          now
        )
        .run();
    }
    await notifyDoBroadcast(env, state.room.roomKey, { type: 'comment:created', comment });
    await logD1Activity(
      env,
      db,
      state.room.roomKey,
      authorName,
      access.role || 'commenter',
      'comment.created',
      `${authorName} menambahkan komentar: "${text.slice(0, 72)}"`
    );
    const refreshed = await loadOrSeedD1Room(env, kind, slug, caller);
    return Response.json({ ok: true, comment, comments: refreshed.comments }, { status: 201 });
  }

  // PATCH/DELETE comments/:id
  const commentMatch = subPath.match(/^comments\/([^/]+)$/);
  if (commentMatch) {
    const commentId = decodeURIComponent(commentMatch[1]);
    const body =
      request.method === 'PATCH' ? (((await request.json().catch(() => null)) || {}) as Record<string, unknown>) : {};
    const access = resolveEffectiveCollabAccess({
      room: state.room,
      members: state.members,
      links: state.links,
      authUser: caller,
      shareToken: typeof body.shareToken === 'string' ? body.shareToken : url.searchParams.get('share'),
      guestName: sanitizeGuestDisplayName(body.guestName || url.searchParams.get('guestName')),
    });
    if (request.method === 'PATCH') {
      if (!access.allowed || !hasCollabPermission(access.permissions, 'room.comment')) {
        return Response.json({ ok: false, error: 'Izin komentar diperlukan.' }, { status: 403 });
      }
      const resolved = Boolean(body.resolved);
      const actorName = caller.isAuthenticated
        ? caller.name || caller.email || 'Pengguna VZ'
        : sanitizeGuestDisplayName(body.guestName) || 'Tamu';
      const now = new Date().toISOString();
      if (db) {
        await db.prepare(
          `UPDATE collab_room_comments SET resolved = ?, resolved_by = ?, updated_at = ? WHERE id = ? AND room_key = ?`
        )
          .bind(resolved ? 1 : 0, resolved ? actorName : null, now, commentId, state.room.roomKey)
          .run();
      }
      const refreshed = await loadOrSeedD1Room(env, kind, slug, caller);
      const updated = refreshed.comments.find((c) => c.id === commentId);
      if (updated) await notifyDoBroadcast(env, state.room.roomKey, { type: 'comment:updated', comment: updated });
      return Response.json({ ok: true, comment: updated, comments: refreshed.comments });
    }
    if (request.method === 'DELETE') {
      const target = state.comments.find((c) => c.id === commentId);
      if (!target) return Response.json({ ok: false, error: 'Komentar tidak ditemukan.' }, { status: 404 });
      const isAuthor = Boolean(caller.isAuthenticated && target.authorSub && target.authorSub === caller.sub);
      if (!isAuthor && !hasCollabPermission(access.permissions, 'iam.manage')) {
        return Response.json({ ok: false, error: 'Tidak berwenang menghapus komentar.' }, { status: 403 });
      }
      if (db) {
        await db.prepare(`DELETE FROM collab_room_comments WHERE id = ? AND room_key = ?`)
          .bind(commentId, state.room.roomKey)
          .run();
      }
      await notifyDoBroadcast(env, state.room.roomKey, { type: 'comment:deleted', commentId });
      const refreshed = await loadOrSeedD1Room(env, kind, slug, caller);
      return Response.json({ ok: true, comments: refreshed.comments });
    }
  }

  return null;
}

/**
 * Enhanced Durable Object (`StudioCollabRoomDO`) supporting:
 * - Ticket-verified roles & granular permissions (via WebSocket Hibernation `serializeAttachment`)
 * - Live presence & normalized multi-user cursors
 * - Authoritative soft object locks (30s TTL + force-unlock for Admins/Owners)
 * - Synchronized Multimedia playhead & Mixer dual-deck transport
 * - Real-time comment & activity broadcasts
 */
export class EnhancedStudioCollabRoomDO {
  private state: {
    storage: {
      get<T>(key: string): Promise<T | undefined>;
      put(key: string, value: unknown): Promise<void>;
    };
    acceptWebSocket?(ws: WebSocket): void;
    getWebSockets?(): WebSocket[];
  };

  private locks = new Map<string, CollabObjectLock>();
  private transport: CollabTransportSync | null = null;
  private presenceBySocket = new WeakMap<WebSocket, { presence: CollabPresenceUser; ticket: CollabWsTicketPayload }>();

  constructor(state: EnhancedStudioCollabRoomDO['state']) {
    this.state = state;
  }

  private purgeLocks(): void {
    const now = Date.now();
    for (const [k, v] of this.locks.entries()) {
      if (v.expiresAt <= now) this.locks.delete(k);
    }
  }

  private readAttachment(ws: WebSocket): { presence: CollabPresenceUser; ticket: CollabWsTicketPayload } | null {
    const mem = this.presenceBySocket.get(ws);
    if (mem) return mem;
    const rawWs = ws as unknown as { deserializeAttachment?: () => unknown };
    if (typeof rawWs.deserializeAttachment === 'function') {
      const att = rawWs.deserializeAttachment() as { presence: CollabPresenceUser; ticket: CollabWsTicketPayload } | null;
      if (att && att.ticket) {
        this.presenceBySocket.set(ws, att);
        return att;
      }
    }
    return null;
  }

  private writeAttachment(ws: WebSocket, data: { presence: CollabPresenceUser; ticket: CollabWsTicketPayload }): void {
    this.presenceBySocket.set(ws, data);
    const rawWs = ws as unknown as { serializeAttachment?: (v: unknown) => void };
    if (typeof rawWs.serializeAttachment === 'function') {
      rawWs.serializeAttachment(data);
    }
  }

  private listPresence(): CollabPresenceUser[] {
    const sockets = this.state.getWebSockets ? this.state.getWebSockets() : [];
    const list: CollabPresenceUser[] = [];
    for (const s of sockets) {
      const att = this.readAttachment(s);
      if (att?.presence) list.push(att.presence);
    }
    return list;
  }

  private broadcast(payload: Record<string, unknown>, exclude?: WebSocket): void {
    const encoded = JSON.stringify(payload);
    const sockets = this.state.getWebSockets ? this.state.getWebSockets() : [];
    for (const peer of sockets) {
      if (peer !== exclude) {
        try {
          peer.send(encoded);
        } catch {
          // Ignore closed peer
        }
      }
    }
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);

    // Internal broadcast hook from Worker REST API (comments, policy, activity)
    if (request.method === 'POST' && url.pathname.endsWith('/broadcast')) {
      const event = (await request.json().catch(() => null)) as Record<string, unknown> | null;
      if (event) this.broadcast(event);
      return Response.json({ ok: true });
    }

    if (request.headers.get('Upgrade') === 'websocket') {
      const ticketHeader = request.headers.get('X-VZ-Collab-Ticket');
      if (!ticketHeader) {
        return Response.json({ ok: false, error: 'Missing verified collaboration ticket' }, { status: 401 });
      }
      const ticket = JSON.parse(ticketHeader) as CollabWsTicketPayload;
      const WebSocketPairCtor = (globalThis as unknown as { WebSocketPair: new () => { 0: WebSocket; 1: WebSocket } })
        .WebSocketPair;
      const pair = new WebSocketPairCtor();
      const client = pair[0];
      const server = pair[1];
      if (this.state.acceptWebSocket) {
        this.state.acceptWebSocket(server);
      } else {
        (server as unknown as { accept(): void }).accept();
      }

      const presence: CollabPresenceUser = {
        clientId: ticket.clientId,
        name: ticket.actorName,
        color: ticket.color || '#2563EB',
        role: ticket.role,
        isGuest: ticket.isGuest,
        cursorX: 50,
        cursorY: 50,
        cursorVisible: false,
        activeTargetId: null,
        followingSync: false,
        joinedAt: new Date().toISOString(),
      };
      this.writeAttachment(server, { presence, ticket });
      this.purgeLocks();

      const existing = await this.state.storage.get<Record<string, unknown>>('room_snapshot');
      const revision = (await this.state.storage.get<number>('room_revision')) || 1;
      server.send(
        JSON.stringify({
          type: 'room:init',
          roomKey: ticket.roomKey,
          clientId: ticket.clientId,
          role: ticket.role,
          permissions: ticket.permissions,
          isGuest: ticket.isGuest,
          revision,
          payload: existing || null,
          participants: this.listPresence(),
          locks: Array.from(this.locks.values()),
          transport: this.transport,
        })
      );
      this.broadcast({ type: 'presence:update', participants: this.listPresence() }, server);
      return new Response(null, { status: 101, webSocket: client } as ResponseInit);
    }

    const snapshot = await this.state.storage.get<Record<string, unknown>>('room_snapshot');
    return Response.json({ ok: true, payload: snapshot || null });
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    const att = this.readAttachment(ws);
    if (!att) return;
    const raw = typeof message === 'string' ? message : new TextDecoder().decode(message);
    try {
      const msg = JSON.parse(raw) as Record<string, unknown>;
      const type = typeof msg.type === 'string' ? msg.type : '';

      if (type === 'cursor:move') {
        const x = typeof msg.x === 'number' ? Math.max(0, Math.min(100, msg.x)) : att.presence.cursorX;
        const y = typeof msg.y === 'number' ? Math.max(0, Math.min(100, msg.y)) : att.presence.cursorY;
        att.presence.cursorX = x;
        att.presence.cursorY = y;
        att.presence.cursorVisible = msg.visible !== false;
        this.writeAttachment(ws, att);
        this.broadcast(
          {
            type: 'cursor:move',
            clientId: att.presence.clientId,
            name: att.presence.name,
            color: att.presence.color,
            role: att.presence.role,
            x,
            y,
            visible: att.presence.cursorVisible,
          },
          ws
        );
        return;
      }

      if (type === 'state:sync') {
        if (!hasCollabPermission(att.ticket.permissions, 'room.edit')) {
          const existing = await this.state.storage.get<Record<string, unknown>>('room_snapshot');
          ws.send(JSON.stringify({ type: 'state:rejected', reason: 'insufficient_permission', payload: existing || null }));
          return;
        }
        const payload = msg.payload && typeof msg.payload === 'object' ? (msg.payload as Record<string, unknown>) : null;
        if (!payload) return;
        this.purgeLocks();
        const targetId = typeof msg.targetId === 'string' ? msg.targetId.slice(0, 80) : null;
        if (targetId) {
          const existingLock = this.locks.get(targetId);
          if (existingLock && existingLock.clientId !== att.ticket.clientId) {
            const existing = await this.state.storage.get<Record<string, unknown>>('room_snapshot');
            ws.send(
              JSON.stringify({
                type: 'state:rejected',
                reason: 'object_locked',
                targetId,
                lockedBy: existingLock.actorName,
                payload: existing || null,
              })
            );
            return;
          }
        }
        const revision = ((await this.state.storage.get<number>('room_revision')) || 1) + 1;
        await this.state.storage.put('room_revision', revision);
        await this.state.storage.put('room_snapshot', payload);
        this.broadcast(
          {
            type: 'state:sync',
            senderId: att.ticket.clientId,
            senderName: att.ticket.actorName,
            opId: typeof msg.opId === 'string' ? msg.opId : undefined,
            revision,
            payload,
          },
          ws
        );
        return;
      }

      if (type === 'lock:acquire' && hasCollabPermission(att.ticket.permissions, 'room.edit')) {
        const targetId = typeof msg.targetId === 'string' ? msg.targetId.trim().slice(0, 80) : '';
        if (!targetId) return;
        this.purgeLocks();
        const current = this.locks.get(targetId);
        if (current && current.clientId !== att.ticket.clientId) {
          ws.send(JSON.stringify({ type: 'lock:denied', targetId, lock: current }));
          return;
        }
        for (const [k, v] of this.locks.entries()) {
          if (v.clientId === att.ticket.clientId && k !== targetId) this.locks.delete(k);
        }
        const now = Date.now();
        this.locks.set(targetId, {
          targetId,
          targetLabel: typeof msg.targetLabel === 'string' ? msg.targetLabel.slice(0, 64) : targetId,
          clientId: att.ticket.clientId,
          actorName: att.ticket.actorName,
          color: att.presence.color,
          acquiredAt: now,
          expiresAt: now + LOCK_TTL_MS,
        });
        this.broadcast({ type: 'locks:update', locks: Array.from(this.locks.values()) });
        return;
      }

      if (type === 'lock:release') {
        const targetId = typeof msg.targetId === 'string' ? msg.targetId.trim().slice(0, 80) : '';
        const force = msg.force === true;
        if (!targetId) {
          for (const [k, v] of this.locks.entries()) {
            if (v.clientId === att.ticket.clientId) this.locks.delete(k);
          }
          this.broadcast({ type: 'locks:update', locks: Array.from(this.locks.values()) });
          return;
        }
        const existing = this.locks.get(targetId);
        if (
          existing &&
          (existing.clientId === att.ticket.clientId ||
            (force && hasCollabPermission(att.ticket.permissions, 'room.lock_override')))
        ) {
          this.locks.delete(targetId);
          this.broadcast({ type: 'locks:update', locks: Array.from(this.locks.values()) });
        }
        return;
      }

      if (type === 'transport:sync' && hasCollabPermission(att.ticket.permissions, 'room.playback_sync')) {
        this.transport = {
          kind: msg.kind === 'mixer' ? 'mixer' : 'multimedia',
          isPlaying: Boolean(msg.isPlaying),
          playheadSec: typeof msg.playheadSec === 'number' ? Math.max(0, msg.playheadSec) : undefined,
          crossfader: typeof msg.crossfader === 'number' ? Math.max(-1, Math.min(1, msg.crossfader)) : undefined,
          masterVol: typeof msg.masterVol === 'number' ? Math.max(0, Math.min(1, msg.masterVol)) : undefined,
          deckABpm: typeof msg.deckABpm === 'number' ? Math.max(60, Math.min(200, msg.deckABpm)) : undefined,
          deckBBpm: typeof msg.deckBBpm === 'number' ? Math.max(60, Math.min(200, msg.deckBBpm)) : undefined,
          deckAPlaying: typeof msg.deckAPlaying === 'boolean' ? msg.deckAPlaying : undefined,
          deckBPlaying: typeof msg.deckBPlaying === 'boolean' ? msg.deckBPlaying : undefined,
          controllerClientId: att.ticket.clientId,
          controllerName: att.ticket.actorName,
          updatedAt: Date.now(),
        };
        this.broadcast({ type: 'transport:sync', transport: this.transport }, ws);
      }
    } catch {
      // Ignore malformed frame
    }
  }

  async webSocketClose(ws: WebSocket): Promise<void> {
    const att = this.readAttachment(ws);
    if (att) {
      let changed = false;
      for (const [k, v] of this.locks.entries()) {
        if (v.clientId === att.ticket.clientId) {
          this.locks.delete(k);
          changed = true;
        }
      }
      if (changed) {
        this.broadcast({ type: 'locks:update', locks: Array.from(this.locks.values()) }, ws);
      }
    }
    this.broadcast({ type: 'presence:update', participants: this.listPresence() }, ws);
  }
}
