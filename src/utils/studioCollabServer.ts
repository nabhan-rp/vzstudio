/**
 * VZ Media Studio & VZ Photo — Real-Time Collaborative WebSocket Hub + RBAC/Link REST API (Express)
 *
 * Mirrors Cloudflare Workers + D1 + `StudioCollabRoomDO` with 100% protocol parity on port 3000:
 * - Surface-isolated Akun VZ auth (`vz_studio_session` for studio rooms vs `vz_photo_session` for photo boards)
 * - Hybrid VZ Desk × NurDB User Roles (`owner`, `superadmin`, `admin`, `editor`, `commenter`, `viewer`)
 *   + Granular Permission Matrix per member
 * - Secret Role Links (`viewer`, `commenter`, `editor`) with guest display names, optional expiry & rotation
 * - Short-lived HMAC-SHA256 signed WebSocket tickets (60s TTL)
 * - Real-time multi-user cursors, soft object locking (30s TTL + force-unlock),
 *   synchronized playhead & mixer controls, anchored comments, and activity audit log.
 */
import crypto from 'node:crypto';
import type { Server as HttpServer } from 'node:http';
import type { Express, Request, Response } from 'express';
import { WebSocketServer, type WebSocket } from 'ws';
import type { AuthSessionUser } from '../types/converter';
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
  type CollabSurface,
  type CollabTransportSync,
  type CollabUserRole,
  type CollabVisibility,
  type CollabWsTicketPayload,
} from './collabAccessPolicy';
import {
  DEFAULT_VZ_ACCOUNTS_ISSUER,
  resolveEffectiveAuthHeader,
  resolveSurfaceCookieName,
  verifyVzAccountsBearerToken,
} from './vzAuthVerify';

export interface CollabServerAuthOptions {
  getSessionSecret: () => string;
  isProd?: boolean;
}

interface StoredCollabRoom {
  policy: CollabRoomPolicyRecord;
  payload: Record<string, unknown> | null;
  members: CollabMemberRecord[];
  links: CollabShareLinkRecord[];
  comments: CollabCommentRecord[];
  activity: CollabActivityRecord[];
  locks: Map<string, CollabObjectLock>;
  transport: CollabTransportSync | null;
  clients: Map<WebSocket, { presence: CollabPresenceUser; ticket: CollabWsTicketPayload }>;
}

const LOCK_TTL_MS = 30_000;
const TICKET_TTL_MS = 60_000;
const MAX_ACTIVITY_ENTRIES = 120;

const ASSIGNABLE_ROLE_SET = new Set<AssignableUserRole>([
  'superadmin',
  'admin',
  'editor',
  'commenter',
  'viewer',
]);
const LINK_ROLE_SET = new Set<CollabLinkRole>(['viewer', 'commenter', 'editor']);
const VISIBILITY_SET = new Set<CollabVisibility>(['private', 'restricted', 'unlisted', 'published']);

function defaultTitleForRoom(kind: CollabRoomKind, slug: string): string {
  const clean = slug.replace(/[-_]+/g, ' ').trim();
  const titled = clean ? clean.charAt(0).toUpperCase() + clean.slice(1) : 'Tanpa Judul';
  if (kind === 'board') return `Papan ${titled}`;
  if (kind === 'multimedia') return `Timeline ${titled}`;
  if (kind === 'mixer') return `Sesi Mixer ${titled}`;
  return `Desain ${titled}`;
}

function checkExpressCsrf(req: Request): boolean {
  const origin = req.headers.origin;
  const host = req.get('host');
  if (origin && host) {
    try {
      const originHost = new URL(origin).host.toLowerCase();
      if (originHost !== host.toLowerCase()) return false;
    } catch {
      return false;
    }
  }
  return true;
}

export function mountCollabServerAndWebSockets(
  app: Express,
  httpServer: HttpServer,
  options?: CollabServerAuthOptions
): void {
  const fallbackSecret = crypto.randomBytes(32).toString('hex');
  const getSecret = () => options?.getSessionSecret?.() || fallbackSecret;
  const isProd = options?.isProd ?? process.env.NODE_ENV === 'production';

  const rooms = new Map<string, StoredCollabRoom>();

  const resolveCallerUser = async (
    req: Request,
    surface: CollabSurface
  ): Promise<AuthSessionUser> => {
    const cookieName = resolveSurfaceCookieName(surface);
    const effectiveAuth = await resolveEffectiveAuthHeader(
      req.headers.authorization,
      req.headers.cookie,
      getSecret(),
      cookieName
    );
    return verifyVzAccountsBearerToken(effectiveAuth.authHeader, {
      accountsIssuer: process.env.VZ_ACCOUNTS_ISSUER || DEFAULT_VZ_ACCOUNTS_ISSUER,
      adminEmails: process.env.ADMIN_EMAILS,
      allowLocalDevFallback: !isProd,
    });
  };

  const getOrCreateRoom = (
    kind: CollabRoomKind,
    slug: string,
    creator?: AuthSessionUser | null
  ): StoredCollabRoom => {
    const surface = resolveSurfaceForKind(kind);
    const cleanSlug = normalizeCollabSlug(slug);
    const roomKey = buildCanonicalRoomKey(surface, kind, cleanSlug);
    let room = rooms.get(roomKey);
    if (!room) {
      const now = new Date().toISOString();
      const hasAuthedCreator = Boolean(creator?.isAuthenticated);
      room = {
        policy: {
          roomKey,
          surface,
          kind,
          slug: cleanSlug,
          title: defaultTitleForRoom(kind, cleanSlug),
          visibility: 'unlisted',
          ownerSub: hasAuthedCreator ? creator?.sub || null : null,
          ownerEmail: hasAuthedCreator ? creator?.email || null : null,
          ownerName: hasAuthedCreator ? creator?.name || creator?.email || null : null,
          revision: 1,
          createdAt: now,
          updatedAt: now,
        },
        payload: null,
        members: [],
        links: [
          {
            id: `lnk_${crypto.randomBytes(6).toString('hex')}`,
            roomKey,
            token: generateSecureLinkToken(24),
            label: 'Tautan Kolaborasi Utama',
            linkRole: 'editor',
            allowGuest: true,
            expiresAt: null,
            revokedAt: null,
            createdBySub: hasAuthedCreator ? creator?.sub || null : null,
            createdAt: now,
          },
        ],
        comments: [],
        activity: [
          {
            id: `act_${crypto.randomBytes(6).toString('hex')}`,
            roomKey,
            actorName: hasAuthedCreator ? creator?.name || 'Pemilik Ruang' : 'Sistem Ruang',
            actorRole: hasAuthedCreator ? 'owner' : 'system',
            action: 'room.created',
            summary: `Ruang kolaborasi ${defaultTitleForRoom(kind, cleanSlug)} siap digunakan.`,
            createdAt: now,
          },
        ],
        locks: new Map(),
        transport: null,
        clients: new Map(),
      };
      rooms.set(roomKey, room);
    } else if (!room.policy.ownerSub && !room.policy.ownerEmail && creator?.isAuthenticated) {
      // First authenticated visitor claims ownership of an unowned fresh workspace
      room.policy.ownerSub = creator.sub || null;
      room.policy.ownerEmail = creator.email || null;
      room.policy.ownerName = creator.name || creator.email || null;
      room.policy.updatedAt = new Date().toISOString();
    }
    return room;
  };

  const purgeExpiredLocks = (room: StoredCollabRoom): boolean => {
    const now = Date.now();
    let changed = false;
    for (const [targetId, lock] of room.locks.entries()) {
      if (lock.expiresAt <= now) {
        room.locks.delete(targetId);
        changed = true;
      }
    }
    return changed;
  };

  const broadcastToRoom = (
    room: StoredCollabRoom,
    message: Record<string, unknown>,
    exclude?: WebSocket
  ) => {
    const encoded = JSON.stringify(message);
    for (const peer of room.clients.keys()) {
      if (peer !== exclude && peer.readyState === peer.OPEN) {
        peer.send(encoded);
      }
    }
  };

  const appendActivity = (
    room: StoredCollabRoom,
    actorName: string,
    actorRole: CollabUserRole | 'system',
    action: string,
    summary: string
  ): CollabActivityRecord => {
    const entry: CollabActivityRecord = {
      id: `act_${crypto.randomBytes(6).toString('hex')}`,
      roomKey: room.policy.roomKey,
      actorName: actorName.slice(0, 64),
      actorRole,
      action,
      summary: summary.slice(0, 220),
      createdAt: new Date().toISOString(),
    };
    room.activity.unshift(entry);
    if (room.activity.length > MAX_ACTIVITY_ENTRIES) {
      room.activity.length = MAX_ACTIVITY_ENTRIES;
    }
    broadcastToRoom(room, { type: 'activity:append', entry });
    return entry;
  };

  // Periodically expire idle locks & notify rooms
  const lockSweepTimer = setInterval(() => {
    for (const room of rooms.values()) {
      if (purgeExpiredLocks(room)) {
        broadcastToRoom(room, {
          type: 'locks:update',
          locks: Array.from(room.locks.values()),
        });
      }
    }
  }, 5_000);
  lockSweepTimer.unref?.();

  // ── 1. Real-Time WebSocket Server (`/ws/collab`, ticket-authenticated) ──────
  const wss = new WebSocketServer({ noServer: true });

  httpServer.on('upgrade', (request, socket, head) => {
    try {
      const url = new URL(request.url || '/', `http://${request.headers.host || 'localhost:3000'}`);
      if (url.pathname !== '/ws/collab') {
        return;
      }
      wss.handleUpgrade(request, socket, head, (ws) => {
        wss.emit('connection', ws, request, url);
      });
    } catch {
      socket.destroy();
    }
  });

  wss.on('connection', async (ws: WebSocket, _req: unknown, url?: URL) => {
    const parsedUrl = url || new URL('http://localhost:3000/ws/collab');
    const rawRoomKey = (parsedUrl.searchParams.get('room') || '').trim();
    const ticketStr = (parsedUrl.searchParams.get('ticket') || '').trim();

    const verified = await verifyCollabWsTicket(ticketStr, getSecret(), rawRoomKey || undefined);
    if (!verified) {
      ws.close(4401, 'Unauthorized or expired collaboration ticket');
      return;
    }

    const room = getOrCreateRoom(verified.kind, verified.slug, null);
    purgeExpiredLocks(room);

    const presence: CollabPresenceUser = {
      clientId: verified.clientId,
      name: verified.actorName,
      color: verified.color || COLLAB_CURSOR_PALETTE[room.clients.size % COLLAB_CURSOR_PALETTE.length],
      role: verified.role,
      isGuest: verified.isGuest,
      cursorX: 50,
      cursorY: 50,
      cursorVisible: false,
      activeTargetId: null,
      followingSync: false,
      joinedAt: new Date().toISOString(),
    };

    room.clients.set(ws, { presence, ticket: verified });

    const listPresence = () => Array.from(room.clients.values()).map((c) => c.presence);

    // Initial authoritative room snapshot
    ws.send(
      JSON.stringify({
        type: 'room:init',
        roomKey: room.policy.roomKey,
        clientId: verified.clientId,
        role: verified.role,
        permissions: verified.permissions,
        isGuest: verified.isGuest,
        revision: room.policy.revision,
        payload: room.payload,
        participants: listPresence(),
        locks: Array.from(room.locks.values()),
        transport: room.transport,
        comments: room.comments,
        activity: room.activity.slice(0, 50),
      })
    );

    broadcastToRoom(
      room,
      {
        type: 'presence:update',
        roomKey: room.policy.roomKey,
        participants: listPresence(),
      },
      ws
    );

    ws.on('message', (rawData) => {
      try {
        const msg = JSON.parse(String(rawData)) as Record<string, unknown>;
        const type = typeof msg.type === 'string' ? msg.type : '';

        if (type === 'cursor:move') {
          const x = typeof msg.x === 'number' ? Math.max(0, Math.min(100, msg.x)) : presence.cursorX;
          const y = typeof msg.y === 'number' ? Math.max(0, Math.min(100, msg.y)) : presence.cursorY;
          presence.cursorX = x;
          presence.cursorY = y;
          presence.cursorVisible = msg.visible !== false;
          if (typeof msg.activeTargetId === 'string' || msg.activeTargetId === null) {
            presence.activeTargetId = msg.activeTargetId as string | null;
          }
          broadcastToRoom(
            room,
            {
              type: 'cursor:move',
              clientId: presence.clientId,
              name: presence.name,
              color: presence.color,
              role: presence.role,
              x,
              y,
              visible: presence.cursorVisible,
              activeTargetId: presence.activeTargetId,
            },
            ws
          );
          return;
        }

        if (type === 'state:sync') {
          if (!hasCollabPermission(verified.permissions, 'room.edit')) {
            ws.send(
              JSON.stringify({
                type: 'state:rejected',
                reason: 'insufficient_permission',
                message: 'Peran Anda hanya dapat melihat atau berkomentar di ruang ini.',
                payload: room.payload,
                revision: room.policy.revision,
              })
            );
            return;
          }
          const payload =
            msg.payload && typeof msg.payload === 'object'
              ? (msg.payload as Record<string, unknown>)
              : null;
          if (!payload) return;

          const targetId = typeof msg.targetId === 'string' ? msg.targetId.slice(0, 80) : null;
          purgeExpiredLocks(room);
          if (targetId) {
            const existingLock = room.locks.get(targetId);
            if (existingLock && existingLock.clientId !== verified.clientId) {
              ws.send(
                JSON.stringify({
                  type: 'state:rejected',
                  reason: 'object_locked',
                  targetId,
                  lockedBy: existingLock.actorName,
                  payload: room.payload,
                  revision: room.policy.revision,
                })
              );
              return;
            }
          }

          room.policy.revision += 1;
          room.policy.updatedAt = new Date().toISOString();
          room.payload = payload;
          const opId = typeof msg.opId === 'string' ? msg.opId.slice(0, 64) : undefined;

          broadcastToRoom(
            room,
            {
              type: 'state:sync',
              roomKey: room.policy.roomKey,
              senderId: verified.clientId,
              senderName: verified.actorName,
              opId,
              revision: room.policy.revision,
              payload,
            },
            ws
          );
          ws.send(
            JSON.stringify({
              type: 'state:ack',
              opId,
              revision: room.policy.revision,
              updatedAt: room.policy.updatedAt,
            })
          );
          return;
        }

        if (type === 'lock:acquire') {
          if (!hasCollabPermission(verified.permissions, 'room.edit')) {
            return;
          }
          const targetId = typeof msg.targetId === 'string' ? msg.targetId.trim().slice(0, 80) : '';
          if (!targetId) return;
          const targetLabel =
            typeof msg.targetLabel === 'string' && msg.targetLabel.trim()
              ? msg.targetLabel.trim().slice(0, 64)
              : targetId;

          purgeExpiredLocks(room);
          const current = room.locks.get(targetId);
          if (current && current.clientId !== verified.clientId) {
            ws.send(
              JSON.stringify({
                type: 'lock:denied',
                targetId,
                lock: current,
              })
            );
            return;
          }

          // Release previous target lock held by same client if switching selection
          for (const [k, v] of room.locks.entries()) {
            if (v.clientId === verified.clientId && k !== targetId) {
              room.locks.delete(k);
            }
          }

          const now = Date.now();
          room.locks.set(targetId, {
            targetId,
            targetLabel,
            clientId: verified.clientId,
            actorName: verified.actorName,
            color: presence.color,
            acquiredAt: now,
            expiresAt: now + LOCK_TTL_MS,
          });
          presence.activeTargetId = targetId;

          broadcastToRoom(room, {
            type: 'locks:update',
            locks: Array.from(room.locks.values()),
          });
          return;
        }

        if (type === 'lock:release') {
          const targetId = typeof msg.targetId === 'string' ? msg.targetId.trim().slice(0, 80) : '';
          const force = msg.force === true;
          if (!targetId) {
            // Release all locks held by this client
            let removed = false;
            for (const [k, v] of room.locks.entries()) {
              if (v.clientId === verified.clientId) {
                room.locks.delete(k);
                removed = true;
              }
            }
            presence.activeTargetId = null;
            if (removed) {
              broadcastToRoom(room, {
                type: 'locks:update',
                locks: Array.from(room.locks.values()),
              });
            }
            return;
          }

          const existing = room.locks.get(targetId);
          if (!existing) return;
          const canRelease =
            existing.clientId === verified.clientId ||
            (force && hasCollabPermission(verified.permissions, 'room.lock_override'));
          if (!canRelease) return;

          room.locks.delete(targetId);
          if (presence.activeTargetId === targetId) {
            presence.activeTargetId = null;
          }
          if (force && existing.clientId !== verified.clientId) {
            appendActivity(
              room,
              verified.actorName,
              verified.role,
              'lock.override',
              `${verified.actorName} melepas paksa kunci "${existing.targetLabel}" milik ${existing.actorName}.`
            );
          }
          broadcastToRoom(room, {
            type: 'locks:update',
            locks: Array.from(room.locks.values()),
          });
          return;
        }

        if (type === 'transport:sync') {
          if (!hasCollabPermission(verified.permissions, 'room.playback_sync')) {
            return;
          }
          const kind = msg.kind === 'mixer' ? 'mixer' : 'multimedia';
          const transport: CollabTransportSync = {
            kind,
            isPlaying: Boolean(msg.isPlaying),
            playheadSec: typeof msg.playheadSec === 'number' ? Math.max(0, msg.playheadSec) : undefined,
            crossfader:
              typeof msg.crossfader === 'number' ? Math.max(-1, Math.min(1, msg.crossfader)) : undefined,
            masterVol:
              typeof msg.masterVol === 'number' ? Math.max(0, Math.min(1, msg.masterVol)) : undefined,
            deckABpm: typeof msg.deckABpm === 'number' ? Math.max(60, Math.min(200, msg.deckABpm)) : undefined,
            deckBBpm: typeof msg.deckBBpm === 'number' ? Math.max(60, Math.min(200, msg.deckBBpm)) : undefined,
            deckAPlaying: typeof msg.deckAPlaying === 'boolean' ? msg.deckAPlaying : undefined,
            deckBPlaying: typeof msg.deckBPlaying === 'boolean' ? msg.deckBPlaying : undefined,
            controllerClientId: verified.clientId,
            controllerName: verified.actorName,
            updatedAt: Date.now(),
          };
          room.transport = transport;
          broadcastToRoom(room, { type: 'transport:sync', transport }, ws);
          return;
        }

        if (type === 'follow:toggle') {
          presence.followingSync = Boolean(msg.following);
          broadcastToRoom(room, {
            type: 'presence:update',
            roomKey: room.policy.roomKey,
            participants: listPresence(),
          });
        }
      } catch {
        // Ignore malformed WS frame
      }
    });

    ws.on('close', () => {
      room.clients.delete(ws);
      let locksChanged = false;
      for (const [k, v] of room.locks.entries()) {
        if (v.clientId === verified.clientId) {
          room.locks.delete(k);
          locksChanged = true;
        }
      }
      broadcastToRoom(room, {
        type: 'presence:update',
        roomKey: room.policy.roomKey,
        participants: listPresence(),
      });
      if (locksChanged) {
        broadcastToRoom(room, {
          type: 'locks:update',
          locks: Array.from(room.locks.values()),
        });
      }
    });
  });

  // ── 2. REST API: Room Metadata, RBAC Members, Role Links, Tickets & Comments ──

  // GET room state, resolved role/permissions, members, links, comments & activity
  app.get('/api/v1/collab/rooms/:kind/:slug', async (req: Request, res: Response) => {
    const kind = normalizeCollabKind(req.params.kind);
    const slug = normalizeCollabSlug(req.params.slug);
    const surface = resolveSurfaceForKind(kind);
    const authUser = await resolveCallerUser(req, surface);
    const room = getOrCreateRoom(kind, slug, authUser);

    const shareToken = typeof req.query.share === 'string' ? req.query.share : null;
    const guestName = typeof req.query.guestName === 'string' ? req.query.guestName : null;

    const access = resolveEffectiveCollabAccess({
      room: room.policy,
      members: room.members,
      links: room.links,
      authUser,
      shareToken,
      guestName,
    });

    res.setHeader('Cache-Control', 'private, no-store');
    if (!access.allowed) {
      res.status(403).json({
        ok: false,
        access,
        roomSummary: {
          roomKey: room.policy.roomKey,
          surface: room.policy.surface,
          kind: room.policy.kind,
          slug: room.policy.slug,
          title: room.policy.title,
          visibility: room.policy.visibility,
          ownerName: room.policy.ownerName,
        },
      });
      return;
    }

    const canManageIam = hasCollabPermission(access.permissions, 'iam.manage');
    const canManageLinks = hasCollabPermission(access.permissions, 'links.manage');
    purgeExpiredLocks(room);

    res.json({
      ok: true,
      room: room.policy,
      access,
      members: canManageIam
        ? room.members
        : room.members.map((m) => ({
            id: m.id,
            roomKey: m.roomKey,
            email: '',
            sub: null,
            displayName: m.displayName || m.email.split('@')[0],
            role: m.role,
            permissions: [],
            invitedBySub: null,
            invitedByEmail: null,
            createdAt: m.createdAt,
            updatedAt: m.updatedAt,
          })),
      links: canManageLinks ? room.links.filter((l) => !l.revokedAt) : [],
      comments: room.comments,
      activity: room.activity.slice(0, 50),
      locks: Array.from(room.locks.values()),
      transport: room.transport,
      permissionCatalog: COLLAB_PERMISSION_CATALOG,
      roleDefaults: ROLE_DEFAULT_PERMISSIONS,
    });
  });

  // POST short-lived HMAC-signed WebSocket room ticket (60s TTL)
  app.post('/api/v1/collab/rooms/:kind/:slug/ticket', async (req: Request, res: Response) => {
    if (!checkExpressCsrf(req)) {
      res.status(403).json({ ok: false, error: 'Permintaan lintas origin ditolak.' });
      return;
    }
    const kind = normalizeCollabKind(req.params.kind);
    const slug = normalizeCollabSlug(req.params.slug);
    const surface = resolveSurfaceForKind(kind);
    const authUser = await resolveCallerUser(req, surface);
    const room = getOrCreateRoom(kind, slug, authUser);

    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const shareToken = typeof body.shareToken === 'string' ? body.shareToken : null;
    const guestName = sanitizeGuestDisplayName(body.guestName);

    const access = resolveEffectiveCollabAccess({
      room: room.policy,
      members: room.members,
      links: room.links,
      authUser,
      shareToken,
      guestName,
    });

    res.setHeader('Cache-Control', 'private, no-store');
    if (!access.allowed || !access.role) {
      res.status(403).json({ ok: false, error: 'Akses ke ruang kolaborasi ditolak.', access });
      return;
    }
    if (access.requiresGuestName) {
      res.status(400).json({
        ok: false,
        error: 'Masukkan nama tampilan terlebih dahulu sebelum bergabung sebagai tamu.',
        requiresGuestName: true,
        access,
      });
      return;
    }

    const clientId = `cli_${crypto.randomBytes(6).toString('hex')}`;
    const actorName = authUser.isAuthenticated
      ? authUser.name || authUser.email || 'Pengguna VZ'
      : guestName || (access.role === 'viewer' ? 'Tamu Viewer' : 'Tamu Kolaborator');

    const requestedColor =
      typeof body.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(body.color)
        ? body.color
        : COLLAB_CURSOR_PALETTE[room.clients.size % COLLAB_CURSOR_PALETTE.length];

    const ticketPayload: CollabWsTicketPayload = {
      roomKey: room.policy.roomKey,
      surface,
      kind,
      slug,
      clientId,
      actorSub: authUser.isAuthenticated ? (authUser.sub ?? null) : null,
      actorEmail: authUser.isAuthenticated ? (authUser.email ?? null) : null,
      actorName,
      role: access.role,
      permissions: access.permissions,
      isGuest: access.isGuest,
      color: requestedColor,
      exp: Date.now() + TICKET_TTL_MS,
    };

    const ticket = await signCollabWsTicket(ticketPayload, getSecret());
    res.json({
      ok: true,
      ticket,
      clientId,
      roomKey: room.policy.roomKey,
      role: access.role,
      permissions: access.permissions,
      isGuest: access.isGuest,
      actorName,
      wsPath: '/ws/collab',
    });
  });

  // PATCH visibility / room title policy
  app.patch('/api/v1/collab/rooms/:kind/:slug/policy', async (req: Request, res: Response) => {
    if (!checkExpressCsrf(req)) {
      res.status(403).json({ ok: false, error: 'Permintaan lintas origin ditolak.' });
      return;
    }
    const kind = normalizeCollabKind(req.params.kind);
    const slug = normalizeCollabSlug(req.params.slug);
    const surface = resolveSurfaceForKind(kind);
    const authUser = await resolveCallerUser(req, surface);
    const room = getOrCreateRoom(kind, slug, authUser);

    const access = resolveEffectiveCollabAccess({
      room: room.policy,
      members: room.members,
      links: room.links,
      authUser,
    });

    if (!access.allowed || !hasCollabPermission(access.permissions, 'links.manage')) {
      res.status(403).json({ ok: false, error: 'Hanya Pemilik atau Admin yang dapat mengubah kebijakan akses ruang.' });
      return;
    }

    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    if (typeof body.visibility === 'string' && VISIBILITY_SET.has(body.visibility as CollabVisibility)) {
      room.policy.visibility = body.visibility as CollabVisibility;
    }
    if (typeof body.title === 'string' && body.title.trim()) {
      room.policy.title = body.title.trim().slice(0, 120);
    }
    if (!room.policy.ownerSub && authUser.isAuthenticated) {
      room.policy.ownerSub = authUser.sub ?? null;
      room.policy.ownerEmail = authUser.email ?? null;
      room.policy.ownerName = authUser.name || authUser.email || null;
    }
    room.policy.updatedAt = new Date().toISOString();

    // Ensure at least one active link when switching to unlisted
    if (room.policy.visibility === 'unlisted' && !room.links.some((l) => !l.revokedAt)) {
      room.links.push({
        id: `lnk_${crypto.randomBytes(6).toString('hex')}`,
        roomKey: room.policy.roomKey,
        token: generateSecureLinkToken(24),
        label: 'Tautan Rahasia',
        linkRole: 'viewer',
        allowGuest: true,
        expiresAt: null,
        revokedAt: null,
        createdBySub: authUser.sub ?? null,
        createdAt: room.policy.updatedAt,
      });
    }

    appendActivity(
      room,
      authUser.name || authUser.email || 'Admin',
      access.role || 'admin',
      'policy.updated',
      `Visibilitas ruang diubah menjadi "${room.policy.visibility}".`
    );

    broadcastToRoom(room, { type: 'policy:updated', room: room.policy });
    res.json({ ok: true, room: room.policy, links: room.links.filter((l) => !l.revokedAt) });
  });

  // POST invite or upsert member with User Role + Granular Permissions
  app.post('/api/v1/collab/rooms/:kind/:slug/members', async (req: Request, res: Response) => {
    if (!checkExpressCsrf(req)) {
      res.status(403).json({ ok: false, error: 'Permintaan lintas origin ditolak.' });
      return;
    }
    const kind = normalizeCollabKind(req.params.kind);
    const slug = normalizeCollabSlug(req.params.slug);
    const surface = resolveSurfaceForKind(kind);
    const authUser = await resolveCallerUser(req, surface);
    const room = getOrCreateRoom(kind, slug, authUser);

    const access = resolveEffectiveCollabAccess({
      room: room.policy,
      members: room.members,
      links: room.links,
      authUser,
    });

    if (!access.allowed || !hasCollabPermission(access.permissions, 'iam.manage')) {
      res.status(403).json({ ok: false, error: 'Izin kelola anggota diperlukan untuk mengundang kolaborator.' });
      return;
    }

    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    if (!isValidEmailAddress(email)) {
      res.status(400).json({ ok: false, error: 'Alamat email Akun VZ tidak valid.' });
      return;
    }
    if (room.policy.ownerEmail && room.policy.ownerEmail.toLowerCase() === email) {
      res.status(400).json({ ok: false, error: 'Email tersebut sudah menjadi Pemilik ruang.' });
      return;
    }

    const requestedRole = (typeof body.role === 'string' ? body.role.trim().toLowerCase() : 'viewer') as AssignableUserRole;
    if (!ASSIGNABLE_ROLE_SET.has(requestedRole)) {
      res.status(400).json({ ok: false, error: 'Peran anggota tidak valid.' });
      return;
    }
    if (requestedRole === 'superadmin' && access.role !== 'owner' && access.role !== 'superadmin') {
      res.status(403).json({ ok: false, error: 'Hanya Pemilik atau Superadmin yang dapat menetapkan peran Superadmin.' });
      return;
    }

    const displayName = sanitizeGuestDisplayName(body.displayName) || email.split('@')[0];
    const requestedPerms = Array.isArray(body.permissions)
      ? body.permissions.filter((p): p is string => typeof p === 'string')
      : undefined;
    const permissions = sanitizePermissionsForRole(requestedRole, requestedPerms, false);
    const now = new Date().toISOString();

    const existing = room.members.find((m) => m.email.toLowerCase() === email);
    let member: CollabMemberRecord;
    if (existing) {
      existing.role = requestedRole;
      existing.displayName = displayName;
      existing.permissions = permissions;
      existing.updatedAt = now;
      member = existing;
    } else {
      member = {
        id: `mem_${crypto.randomBytes(6).toString('hex')}`,
        roomKey: room.policy.roomKey,
        email,
        sub: null,
        displayName,
        role: requestedRole,
        permissions,
        invitedBySub: authUser.sub ?? null,
        invitedByEmail: authUser.email ?? null,
        createdAt: now,
        updatedAt: now,
      };
      room.members.push(member);
    }

    appendActivity(
      room,
      authUser.name || authUser.email || 'Admin',
      access.role || 'admin',
      'member.upserted',
      `${email} ditetapkan sebagai ${requestedRole} (${permissions.length} izin aktif).`
    );

    res.status(201).json({ ok: true, member, members: room.members });
  });

  // PATCH update member role or granular permissions
  app.patch('/api/v1/collab/rooms/:kind/:slug/members/:memberId', async (req: Request, res: Response) => {
    if (!checkExpressCsrf(req)) {
      res.status(403).json({ ok: false, error: 'Permintaan lintas origin ditolak.' });
      return;
    }
    const kind = normalizeCollabKind(req.params.kind);
    const slug = normalizeCollabSlug(req.params.slug);
    const surface = resolveSurfaceForKind(kind);
    const authUser = await resolveCallerUser(req, surface);
    const room = getOrCreateRoom(kind, slug, authUser);

    const access = resolveEffectiveCollabAccess({
      room: room.policy,
      members: room.members,
      links: room.links,
      authUser,
    });
    if (!access.allowed || !hasCollabPermission(access.permissions, 'iam.manage')) {
      res.status(403).json({ ok: false, error: 'Izin kelola anggota diperlukan.' });
      return;
    }

    const member = room.members.find((m) => m.id === req.params.memberId);
    if (!member) {
      res.status(404).json({ ok: false, error: 'Anggota tidak ditemukan.' });
      return;
    }
    if (member.role === 'superadmin' && access.role !== 'owner' && access.role !== 'superadmin') {
      res.status(403).json({ ok: false, error: 'Admin tidak dapat mengubah peran Superadmin.' });
      return;
    }

    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const nextRole =
      typeof body.role === 'string' && ASSIGNABLE_ROLE_SET.has(body.role as AssignableUserRole)
        ? (body.role as AssignableUserRole)
        : member.role;

    if (nextRole === 'superadmin' && access.role !== 'owner' && access.role !== 'superadmin') {
      res.status(403).json({ ok: false, error: 'Hanya Pemilik atau Superadmin yang dapat menetapkan Superadmin.' });
      return;
    }

    const nextPerms = Array.isArray(body.permissions)
      ? sanitizePermissionsForRole(
          nextRole,
          body.permissions.filter((p): p is string => typeof p === 'string'),
          false
        )
      : nextRole !== member.role
        ? sanitizePermissionsForRole(nextRole, ROLE_DEFAULT_PERMISSIONS[nextRole], false)
        : member.permissions;

    member.role = nextRole;
    member.permissions = nextPerms;
    if (typeof body.displayName === 'string' && body.displayName.trim()) {
      member.displayName = sanitizeGuestDisplayName(body.displayName) || member.displayName;
    }
    member.updatedAt = new Date().toISOString();

    appendActivity(
      room,
      authUser.name || authUser.email || 'Admin',
      access.role || 'admin',
      'member.updated',
      `Peran ${member.email} diperbarui menjadi ${member.role} (${member.permissions.length} izin).`
    );

    res.json({ ok: true, member, members: room.members });
  });

  // DELETE revoke member
  app.delete('/api/v1/collab/rooms/:kind/:slug/members/:memberId', async (req: Request, res: Response) => {
    if (!checkExpressCsrf(req)) {
      res.status(403).json({ ok: false, error: 'Permintaan lintas origin ditolak.' });
      return;
    }
    const kind = normalizeCollabKind(req.params.kind);
    const slug = normalizeCollabSlug(req.params.slug);
    const surface = resolveSurfaceForKind(kind);
    const authUser = await resolveCallerUser(req, surface);
    const room = getOrCreateRoom(kind, slug, authUser);

    const access = resolveEffectiveCollabAccess({
      room: room.policy,
      members: room.members,
      links: room.links,
      authUser,
    });
    if (!access.allowed || !hasCollabPermission(access.permissions, 'iam.manage')) {
      res.status(403).json({ ok: false, error: 'Izin kelola anggota diperlukan.' });
      return;
    }

    const idx = room.members.findIndex((m) => m.id === req.params.memberId);
    if (idx === -1) {
      res.status(404).json({ ok: false, error: 'Anggota tidak ditemukan.' });
      return;
    }
    const [removed] = room.members.splice(idx, 1);

    appendActivity(
      room,
      authUser.name || authUser.email || 'Admin',
      access.role || 'admin',
      'member.removed',
      `Akses ${removed.email} dicabut dari ruang ini.`
    );

    res.json({ ok: true, removedId: removed.id, members: room.members });
  });

  // POST create new Role Link
  app.post('/api/v1/collab/rooms/:kind/:slug/links', async (req: Request, res: Response) => {
    if (!checkExpressCsrf(req)) {
      res.status(403).json({ ok: false, error: 'Permintaan lintas origin ditolak.' });
      return;
    }
    const kind = normalizeCollabKind(req.params.kind);
    const slug = normalizeCollabSlug(req.params.slug);
    const surface = resolveSurfaceForKind(kind);
    const authUser = await resolveCallerUser(req, surface);
    const room = getOrCreateRoom(kind, slug, authUser);

    const access = resolveEffectiveCollabAccess({
      room: room.policy,
      members: room.members,
      links: room.links,
      authUser,
    });
    if (!access.allowed || !hasCollabPermission(access.permissions, 'links.manage')) {
      res.status(403).json({ ok: false, error: 'Izin kelola tautan berbagi diperlukan.' });
      return;
    }

    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const linkRole = (typeof body.linkRole === 'string' ? body.linkRole.trim().toLowerCase() : 'viewer') as CollabLinkRole;
    if (!LINK_ROLE_SET.has(linkRole)) {
      res.status(400).json({ ok: false, error: 'Peran tautan tidak valid (viewer, commenter, editor).' });
      return;
    }
    const label = sanitizeGuestDisplayName(body.label) || `Tautan ${linkRole}`;
    const allowGuest = body.allowGuest !== false;
    const expiresInHours =
      typeof body.expiresInHours === 'number' && Number.isFinite(body.expiresInHours) && body.expiresInHours > 0
        ? Math.min(24 * 90, body.expiresInHours)
        : null;
    const now = new Date();
    const link: CollabShareLinkRecord = {
      id: `lnk_${crypto.randomBytes(6).toString('hex')}`,
      roomKey: room.policy.roomKey,
      token: generateSecureLinkToken(24),
      label,
      linkRole,
      allowGuest,
      expiresAt: expiresInHours ? new Date(now.getTime() + expiresInHours * 3600_000).toISOString() : null,
      revokedAt: null,
      createdBySub: authUser.sub ?? null,
      createdAt: now.toISOString(),
    };
    room.links.unshift(link);

    appendActivity(
      room,
      authUser.name || authUser.email || 'Admin',
      access.role || 'admin',
      'link.created',
      `Tautan berbagi baru "${link.label}" (${link.linkRole}${allowGuest ? ', tamu diizinkan' : ', khusus Akun VZ'}) dibuat.`
    );

    res.status(201).json({ ok: true, link, links: room.links.filter((l) => !l.revokedAt) });
  });

  // PATCH update or rotate a Role Link
  app.patch('/api/v1/collab/rooms/:kind/:slug/links/:linkId', async (req: Request, res: Response) => {
    if (!checkExpressCsrf(req)) {
      res.status(403).json({ ok: false, error: 'Permintaan lintas origin ditolak.' });
      return;
    }
    const kind = normalizeCollabKind(req.params.kind);
    const slug = normalizeCollabSlug(req.params.slug);
    const surface = resolveSurfaceForKind(kind);
    const authUser = await resolveCallerUser(req, surface);
    const room = getOrCreateRoom(kind, slug, authUser);

    const access = resolveEffectiveCollabAccess({
      room: room.policy,
      members: room.members,
      links: room.links,
      authUser,
    });
    if (!access.allowed || !hasCollabPermission(access.permissions, 'links.manage')) {
      res.status(403).json({ ok: false, error: 'Izin kelola tautan berbagi diperlukan.' });
      return;
    }

    const link = room.links.find((l) => l.id === req.params.linkId && !l.revokedAt);
    if (!link) {
      res.status(404).json({ ok: false, error: 'Tautan berbagi tidak ditemukan.' });
      return;
    }

    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    if (typeof body.linkRole === 'string' && LINK_ROLE_SET.has(body.linkRole as CollabLinkRole)) {
      link.linkRole = body.linkRole as CollabLinkRole;
    }
    if (typeof body.label === 'string' && body.label.trim()) {
      link.label = sanitizeGuestDisplayName(body.label) || link.label;
    }
    if (typeof body.allowGuest === 'boolean') {
      link.allowGuest = body.allowGuest;
    }
    if (body.rotate === true) {
      link.token = generateSecureLinkToken(24);
    }
    if (body.expiresInHours === null) {
      link.expiresAt = null;
    } else if (typeof body.expiresInHours === 'number' && body.expiresInHours > 0) {
      link.expiresAt = new Date(Date.now() + Math.min(24 * 90, body.expiresInHours) * 3600_000).toISOString();
    }

    appendActivity(
      room,
      authUser.name || authUser.email || 'Admin',
      access.role || 'admin',
      body.rotate === true ? 'link.rotated' : 'link.updated',
      body.rotate === true
        ? `Token tautan "${link.label}" diputar ulang (tautan lama dinonaktifkan).`
        : `Tautan "${link.label}" diperbarui menjadi peran ${link.linkRole}.`
    );

    res.json({ ok: true, link, links: room.links.filter((l) => !l.revokedAt) });
  });

  // DELETE revoke a Role Link
  app.delete('/api/v1/collab/rooms/:kind/:slug/links/:linkId', async (req: Request, res: Response) => {
    if (!checkExpressCsrf(req)) {
      res.status(403).json({ ok: false, error: 'Permintaan lintas origin ditolak.' });
      return;
    }
    const kind = normalizeCollabKind(req.params.kind);
    const slug = normalizeCollabSlug(req.params.slug);
    const surface = resolveSurfaceForKind(kind);
    const authUser = await resolveCallerUser(req, surface);
    const room = getOrCreateRoom(kind, slug, authUser);

    const access = resolveEffectiveCollabAccess({
      room: room.policy,
      members: room.members,
      links: room.links,
      authUser,
    });
    if (!access.allowed || !hasCollabPermission(access.permissions, 'links.manage')) {
      res.status(403).json({ ok: false, error: 'Izin kelola tautan berbagi diperlukan.' });
      return;
    }

    const link = room.links.find((l) => l.id === req.params.linkId && !l.revokedAt);
    if (!link) {
      res.status(404).json({ ok: false, error: 'Tautan berbagi tidak ditemukan.' });
      return;
    }
    link.revokedAt = new Date().toISOString();

    appendActivity(
      room,
      authUser.name || authUser.email || 'Admin',
      access.role || 'admin',
      'link.revoked',
      `Tautan berbagi "${link.label}" dicabut.`
    );

    res.json({ ok: true, revokedId: link.id, links: room.links.filter((l) => !l.revokedAt) });
  });

  // POST transfer ownership
  app.post('/api/v1/collab/rooms/:kind/:slug/transfer-ownership', async (req: Request, res: Response) => {
    if (!checkExpressCsrf(req)) {
      res.status(403).json({ ok: false, error: 'Permintaan lintas origin ditolak.' });
      return;
    }
    const kind = normalizeCollabKind(req.params.kind);
    const slug = normalizeCollabSlug(req.params.slug);
    const surface = resolveSurfaceForKind(kind);
    const authUser = await resolveCallerUser(req, surface);
    const room = getOrCreateRoom(kind, slug, authUser);

    const access = resolveEffectiveCollabAccess({
      room: room.policy,
      members: room.members,
      links: room.links,
      authUser,
    });
    if (!access.allowed || !hasCollabPermission(access.permissions, 'room.delete')) {
      res.status(403).json({ ok: false, error: 'Hanya Pemilik atau Superadmin yang dapat memindahkan kepemilikan.' });
      return;
    }

    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const targetEmail = typeof body.targetEmail === 'string' ? body.targetEmail.trim().toLowerCase() : '';
    if (!isValidEmailAddress(targetEmail)) {
      res.status(400).json({ ok: false, error: 'Email penerima kepemilikan tidak valid.' });
      return;
    }

    const prevOwnerEmail = room.policy.ownerEmail;
    const prevOwnerName = room.policy.ownerName;
    const now = new Date().toISOString();

    const targetMemberIdx = room.members.findIndex((m) => m.email.toLowerCase() === targetEmail);
    const targetMember = targetMemberIdx >= 0 ? room.members.splice(targetMemberIdx, 1)[0] : null;

    room.policy.ownerEmail = targetEmail;
    room.policy.ownerSub = targetMember?.sub || null;
    room.policy.ownerName = targetMember?.displayName || targetEmail.split('@')[0];
    room.policy.updatedAt = now;

    if (prevOwnerEmail && prevOwnerEmail.toLowerCase() !== targetEmail) {
      room.members.push({
        id: `mem_${crypto.randomBytes(6).toString('hex')}`,
        roomKey: room.policy.roomKey,
        email: prevOwnerEmail.toLowerCase(),
        sub: authUser.sub ?? null,
        displayName: prevOwnerName || prevOwnerEmail.split('@')[0],
        role: 'admin',
        permissions: [...ROLE_DEFAULT_PERMISSIONS.admin],
        invitedBySub: authUser.sub ?? null,
        invitedByEmail: authUser.email ?? null,
        createdAt: now,
        updatedAt: now,
      });
    }

    appendActivity(
      room,
      authUser.name || authUser.email || 'Pemilik',
      access.role || 'owner',
      'ownership.transferred',
      `Kepemilikan ruang dipindahkan ke ${targetEmail}.`
    );

    res.json({ ok: true, room: room.policy, members: room.members });
  });

  // POST add anchored comment
  app.post('/api/v1/collab/rooms/:kind/:slug/comments', async (req: Request, res: Response) => {
    if (!checkExpressCsrf(req)) {
      res.status(403).json({ ok: false, error: 'Permintaan lintas origin ditolak.' });
      return;
    }
    const kind = normalizeCollabKind(req.params.kind);
    const slug = normalizeCollabSlug(req.params.slug);
    const surface = resolveSurfaceForKind(kind);
    const authUser = await resolveCallerUser(req, surface);
    const room = getOrCreateRoom(kind, slug, authUser);

    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const shareToken = typeof body.shareToken === 'string' ? body.shareToken : null;
    const guestName = sanitizeGuestDisplayName(body.guestName);

    const access = resolveEffectiveCollabAccess({
      room: room.policy,
      members: room.members,
      links: room.links,
      authUser,
      shareToken,
      guestName,
    });
    if (!access.allowed || !hasCollabPermission(access.permissions, 'room.comment')) {
      res.status(403).json({ ok: false, error: 'Peran Anda tidak memiliki izin menambah komentar.' });
      return;
    }
    if (access.requiresGuestName) {
      res.status(400).json({ ok: false, error: 'Isi nama tampilan tamu sebelum mengirim komentar.' });
      return;
    }

    const commentText = sanitizeCommentBody(body.body);
    if (!commentText) {
      res.status(400).json({ ok: false, error: 'Isi komentar tidak boleh kosong.' });
      return;
    }

    const rawAnchor = (body.anchor && typeof body.anchor === 'object' ? body.anchor : {}) as Record<string, unknown>;
    let anchor: CollabCommentAnchor;
    if (kind === 'design') {
      anchor = {
        kind: 'design',
        xPct: typeof rawAnchor.xPct === 'number' ? Math.max(0, Math.min(100, rawAnchor.xPct)) : 50,
        yPct: typeof rawAnchor.yPct === 'number' ? Math.max(0, Math.min(100, rawAnchor.yPct)) : 50,
        layerId: typeof rawAnchor.layerId === 'string' ? rawAnchor.layerId.slice(0, 64) : undefined,
        layerName: typeof rawAnchor.layerName === 'string' ? rawAnchor.layerName.slice(0, 64) : undefined,
      };
    } else if (kind === 'multimedia') {
      anchor = {
        kind: 'multimedia',
        timeSec: typeof rawAnchor.timeSec === 'number' ? Math.max(0, rawAnchor.timeSec) : 0,
        clipId: typeof rawAnchor.clipId === 'string' ? rawAnchor.clipId.slice(0, 64) : undefined,
        clipName: typeof rawAnchor.clipName === 'string' ? rawAnchor.clipName.slice(0, 64) : undefined,
      };
    } else if (kind === 'mixer') {
      anchor = {
        kind: 'mixer',
        deck: rawAnchor.deck === 'A' || rawAnchor.deck === 'B' ? rawAnchor.deck : 'master',
        bpm: typeof rawAnchor.bpm === 'number' ? Math.round(rawAnchor.bpm) : undefined,
      };
    } else {
      anchor = {
        kind: 'board',
        photoId: typeof rawAnchor.photoId === 'string' ? rawAnchor.photoId.slice(0, 64) : undefined,
        photoTitle: typeof rawAnchor.photoTitle === 'string' ? rawAnchor.photoTitle.slice(0, 80) : undefined,
      };
    }

    const authorName = authUser.isAuthenticated
      ? authUser.name || authUser.email || 'Pengguna VZ'
      : guestName || 'Tamu';
    const now = new Date().toISOString();
    const comment: CollabCommentRecord = {
      id: `cmt_${crypto.randomBytes(6).toString('hex')}`,
      roomKey: room.policy.roomKey,
      anchor,
      body: commentText,
      authorSub: authUser.isAuthenticated ? (authUser.sub ?? null) : null,
      authorName,
      authorRole: access.role || 'commenter',
      authorColor:
        typeof body.authorColor === 'string' && /^#[0-9a-fA-F]{6}$/.test(body.authorColor)
          ? body.authorColor
          : COLLAB_CURSOR_PALETTE[room.comments.length % COLLAB_CURSOR_PALETTE.length],
      resolved: false,
      resolvedBy: null,
      createdAt: now,
      updatedAt: now,
    };

    room.comments.unshift(comment);
    broadcastToRoom(room, { type: 'comment:created', comment });
    appendActivity(
      room,
      authorName,
      access.role || 'commenter',
      'comment.created',
      `${authorName} menambahkan komentar: "${commentText.slice(0, 72)}"`
    );

    res.status(201).json({ ok: true, comment, comments: room.comments });
  });

  // PATCH resolve / reopen anchored comment
  app.patch('/api/v1/collab/rooms/:kind/:slug/comments/:commentId', async (req: Request, res: Response) => {
    if (!checkExpressCsrf(req)) {
      res.status(403).json({ ok: false, error: 'Permintaan lintas origin ditolak.' });
      return;
    }
    const kind = normalizeCollabKind(req.params.kind);
    const slug = normalizeCollabSlug(req.params.slug);
    const surface = resolveSurfaceForKind(kind);
    const authUser = await resolveCallerUser(req, surface);
    const room = getOrCreateRoom(kind, slug, authUser);

    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const access = resolveEffectiveCollabAccess({
      room: room.policy,
      members: room.members,
      links: room.links,
      authUser,
      shareToken: typeof body.shareToken === 'string' ? body.shareToken : null,
      guestName: sanitizeGuestDisplayName(body.guestName),
    });
    if (!access.allowed || !hasCollabPermission(access.permissions, 'room.comment')) {
      res.status(403).json({ ok: false, error: 'Izin komentar diperlukan.' });
      return;
    }

    const comment = room.comments.find((c) => c.id === req.params.commentId);
    if (!comment) {
      res.status(404).json({ ok: false, error: 'Komentar tidak ditemukan.' });
      return;
    }

    const actorName = authUser.isAuthenticated
      ? authUser.name || authUser.email || 'Pengguna VZ'
      : sanitizeGuestDisplayName(body.guestName) || 'Tamu';

    if (typeof body.resolved === 'boolean') {
      comment.resolved = body.resolved;
      comment.resolvedBy = body.resolved ? actorName : null;
      comment.updatedAt = new Date().toISOString();
    }

    broadcastToRoom(room, { type: 'comment:updated', comment });
    appendActivity(
      room,
      actorName,
      access.role || 'commenter',
      comment.resolved ? 'comment.resolved' : 'comment.reopened',
      `${actorName} ${comment.resolved ? 'menyelesaikan' : 'membuka kembali'} komentar.`
    );

    res.json({ ok: true, comment, comments: room.comments });
  });

  // DELETE comment
  app.delete('/api/v1/collab/rooms/:kind/:slug/comments/:commentId', async (req: Request, res: Response) => {
    if (!checkExpressCsrf(req)) {
      res.status(403).json({ ok: false, error: 'Permintaan lintas origin ditolak.' });
      return;
    }
    const kind = normalizeCollabKind(req.params.kind);
    const slug = normalizeCollabSlug(req.params.slug);
    const surface = resolveSurfaceForKind(kind);
    const authUser = await resolveCallerUser(req, surface);
    const room = getOrCreateRoom(kind, slug, authUser);

    const access = resolveEffectiveCollabAccess({
      room: room.policy,
      members: room.members,
      links: room.links,
      authUser,
      shareToken: typeof req.query.share === 'string' ? req.query.share : null,
      guestName: typeof req.query.guestName === 'string' ? req.query.guestName : null,
    });
    const idx = room.comments.findIndex((c) => c.id === req.params.commentId);
    if (idx === -1) {
      res.status(404).json({ ok: false, error: 'Komentar tidak ditemukan.' });
      return;
    }
    const target = room.comments[idx];
    const isAuthor = Boolean(authUser.isAuthenticated && target.authorSub && target.authorSub === authUser.sub);
    if (!isAuthor && !hasCollabPermission(access.permissions, 'iam.manage')) {
      res.status(403).json({ ok: false, error: 'Hanya penulis komentar atau Admin yang dapat menghapus komentar ini.' });
      return;
    }

    room.comments.splice(idx, 1);
    broadcastToRoom(room, { type: 'comment:deleted', commentId: target.id });
    res.json({ ok: true, deletedId: target.id, comments: room.comments });
  });
}
