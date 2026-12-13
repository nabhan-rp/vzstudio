/**
 * VZ Media Studio & VZ Photo — Unified Real-Time Collaboration, User Role (NurDB-style),
 * Granular Permission Matrix, Role Link (VZ Desk-style), and HMAC WebSocket Ticket Engine.
 *
 * Runtime-agnostic: uses strictly Web Standard APIs (`crypto.subtle`, `TextEncoder`, `URL`)
 * so the exact same authorization & ticket verification logic runs in:
 * - Browser SPA (`studio.vz.gay` & `photo.vz.gay`)
 * - Node/Express local dev server (`server.ts` on port 3000)
 * - Cloudflare Workers & `StudioCollabRoomDO` Durable Objects
 */
import type { AuthSessionUser } from '../types/converter';

export type CollabSurface = 'studio' | 'photo';
export type CollabRoomKind = 'design' | 'multimedia' | 'mixer' | 'board';
export type CollabVisibility = 'private' | 'restricted' | 'unlisted' | 'published';

export type CollabUserRole =
  | 'owner'
  | 'superadmin'
  | 'admin'
  | 'editor'
  | 'commenter'
  | 'viewer';

export type AssignableUserRole = Exclude<CollabUserRole, 'owner'>;
export type CollabLinkRole = 'viewer' | 'commenter' | 'editor';

export type CollabPermission =
  | 'room.read'
  | 'room.edit'
  | 'room.comment'
  | 'room.export'
  | 'room.playback_sync'
  | 'room.lock_override'
  | 'iam.manage'
  | 'links.manage'
  | 'room.delete';

export interface CollabPermissionDefinition {
  id: CollabPermission;
  group: 'content' | 'realtime' | 'governance';
  labelId: string;
  labelEn: string;
  descriptionId: string;
  descriptionEn: string;
}

export const COLLAB_PERMISSION_CATALOG: CollabPermissionDefinition[] = [
  {
    id: 'room.read',
    group: 'content',
    labelId: 'Lihat Ruang',
    labelEn: 'View Room',
    descriptionId: 'Membuka kanvas, timeline, mixer, atau papan foto beserta kursor aktif.',
    descriptionEn: 'Open canvas, timeline, mixer, or photo board along with live cursors.',
  },
  {
    id: 'room.edit',
    group: 'content',
    labelId: 'Sunting Konten',
    labelEn: 'Edit Content',
    descriptionId: 'Mengubah layer desain, klip video, kontrol mixer, atau pin papan foto.',
    descriptionEn: 'Modify design layers, video clips, mixer controls, or board pins.',
  },
  {
    id: 'room.comment',
    group: 'content',
    labelId: 'Komentar Berjangkar',
    labelEn: 'Anchored Comments',
    descriptionId: 'Menambahkan, membalas, dan menandai selesai komentar pada titik tertentu.',
    descriptionEn: 'Add, reply to, and resolve anchored comments on specific targets.',
  },
  {
    id: 'room.export',
    group: 'content',
    labelId: 'Ekspor & Unduh',
    labelEn: 'Export & Download',
    descriptionId: 'Mengekspor PNG/SVG/PDF/WebM/WAV atau paket proyek portabel.',
    descriptionEn: 'Export PNG/SVG/PDF/WebM/WAV or portable project bundles.',
  },
  {
    id: 'room.playback_sync',
    group: 'realtime',
    labelId: 'Sinkronisasi Playback',
    labelEn: 'Playback Sync Control',
    descriptionId: 'Memimpin sinkronisasi playhead timeline dan tempo/crossfader mixer bersama.',
    descriptionEn: 'Lead shared timeline playhead and mixer BPM/crossfader synchronization.',
  },
  {
    id: 'room.lock_override',
    group: 'realtime',
    labelId: 'Lepas Kunci Paksa',
    labelEn: 'Force Unlock Objects',
    descriptionId: 'Melepas kunci layer/klip/deck rekan lain yang sedang aktif menyunting.',
    descriptionEn: 'Force-release another collaborator lock on layers, clips, or decks.',
  },
  {
    id: 'iam.manage',
    group: 'governance',
    labelId: 'Kelola Anggota & Peran',
    labelEn: 'Manage Members & Roles',
    descriptionId: 'Mengundang email Akun VZ, mengubah peran, dan menyesuaikan izin granular.',
    descriptionEn: 'Invite VZ Account emails, change roles, and toggle granular permissions.',
  },
  {
    id: 'links.manage',
    group: 'governance',
    labelId: 'Kelola Tautan Berbagi',
    labelEn: 'Manage Share Links',
    descriptionId: 'Mengatur visibilitas ruang, peran tautan rahasia, dan rotasi token.',
    descriptionEn: 'Configure room visibility, secret link roles, and token rotation.',
  },
  {
    id: 'room.delete',
    group: 'governance',
    labelId: 'Hapus / Transfer Ruang',
    labelEn: 'Delete / Transfer Room',
    descriptionId: 'Mentransfer kepemilikan proyek atau menghapus ruang kolaborasi.',
    descriptionEn: 'Transfer project ownership or delete the collaborative room.',
  },
];

const ALL_PERMISSION_SET = new Set<CollabPermission>(
  COLLAB_PERMISSION_CATALOG.map((p) => p.id)
);

export const ROLE_DEFAULT_PERMISSIONS: Record<CollabUserRole, CollabPermission[]> = {
  owner: [
    'room.read',
    'room.edit',
    'room.comment',
    'room.export',
    'room.playback_sync',
    'room.lock_override',
    'iam.manage',
    'links.manage',
    'room.delete',
  ],
  superadmin: [
    'room.read',
    'room.edit',
    'room.comment',
    'room.export',
    'room.playback_sync',
    'room.lock_override',
    'iam.manage',
    'links.manage',
    'room.delete',
  ],
  admin: [
    'room.read',
    'room.edit',
    'room.comment',
    'room.export',
    'room.playback_sync',
    'room.lock_override',
    'iam.manage',
    'links.manage',
  ],
  editor: [
    'room.read',
    'room.edit',
    'room.comment',
    'room.export',
    'room.playback_sync',
  ],
  commenter: ['room.read', 'room.comment'],
  viewer: ['room.read'],
};

/** Permissions strictly forbidden for unauthenticated guest share links */
export const GUEST_FORBIDDEN_PERMISSIONS = new Set<CollabPermission>([
  'iam.manage',
  'links.manage',
  'room.delete',
  'room.lock_override',
]);

export const ROLE_LABELS: Record<CollabUserRole, { id: string; en: string }> = {
  owner: { id: 'Pemilik', en: 'Owner' },
  superadmin: { id: 'Superadmin', en: 'Superadmin' },
  admin: { id: 'Admin', en: 'Admin' },
  editor: { id: 'Editor', en: 'Editor' },
  commenter: { id: 'Commenter', en: 'Commenter' },
  viewer: { id: 'Viewer', en: 'Viewer' },
};

export const COLLAB_CURSOR_PALETTE = [
  '#2563EB', // VZ Blue
  '#059669', // Emerald
  '#D97706', // Amber
  '#DC2626', // Crimson
  '#7C3AED', // Violet
  '#0891B2', // Cyan
  '#DB2777', // Rose
  '#4F46E5', // Indigo
] as const;

export interface CollabMemberRecord {
  id: string;
  roomKey: string;
  email: string;
  sub: string | null;
  displayName: string;
  role: AssignableUserRole;
  permissions: CollabPermission[];
  invitedBySub: string | null;
  invitedByEmail: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CollabShareLinkRecord {
  id: string;
  roomKey: string;
  token: string;
  label: string;
  linkRole: CollabLinkRole;
  allowGuest: boolean;
  expiresAt: string | null;
  revokedAt: string | null;
  createdBySub: string | null;
  createdAt: string;
}

export type CollabCommentAnchor =
  | { kind: 'design'; xPct: number; yPct: number; layerId?: string; layerName?: string }
  | { kind: 'multimedia'; timeSec: number; clipId?: string; clipName?: string }
  | { kind: 'mixer'; deck: 'A' | 'B' | 'master'; bpm?: number }
  | { kind: 'board'; photoId?: string; photoTitle?: string };

export interface CollabCommentRecord {
  id: string;
  roomKey: string;
  anchor: CollabCommentAnchor;
  body: string;
  authorSub: string | null;
  authorName: string;
  authorRole: CollabUserRole;
  authorColor: string;
  resolved: boolean;
  resolvedBy: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CollabActivityRecord {
  id: string;
  roomKey: string;
  actorName: string;
  actorRole: CollabUserRole | 'system';
  action: string;
  summary: string;
  createdAt: string;
}

export interface CollabObjectLock {
  targetId: string;
  targetLabel: string;
  clientId: string;
  actorName: string;
  color: string;
  acquiredAt: number;
  expiresAt: number;
}

export interface CollabTransportSync {
  kind: 'multimedia' | 'mixer';
  isPlaying: boolean;
  playheadSec?: number;
  crossfader?: number;
  masterVol?: number;
  deckABpm?: number;
  deckBBpm?: number;
  deckAPlaying?: boolean;
  deckBPlaying?: boolean;
  controllerClientId: string;
  controllerName: string;
  updatedAt: number;
}

export interface CollabPresenceUser {
  clientId: string;
  name: string;
  color: string;
  role: CollabUserRole;
  isGuest: boolean;
  cursorX: number; // 0..100 normalized viewport percentage
  cursorY: number; // 0..100 normalized viewport percentage
  cursorVisible?: boolean;
  activeTargetId?: string | null;
  followingSync?: boolean;
  joinedAt: string;
}

export interface CollabRoomPolicyRecord {
  roomKey: string;
  surface: CollabSurface;
  kind: CollabRoomKind;
  slug: string;
  title: string;
  visibility: CollabVisibility;
  ownerSub: string | null;
  ownerEmail: string | null;
  ownerName: string | null;
  revision: number;
  createdAt: string;
  updatedAt: string;
}

export interface ResolvedCollabAccess {
  allowed: boolean;
  reason?: 'private_requires_login' | 'restricted_not_invited' | 'invalid_or_expired_link' | 'guest_name_required';
  role: CollabUserRole | null;
  permissions: CollabPermission[];
  via: 'owner' | 'member' | 'share_link' | 'published' | 'open_workspace' | 'denied';
  isGuest: boolean;
  requiresGuestName: boolean;
  matchedLinkId?: string | null;
}

export interface CollabWsTicketPayload {
  roomKey: string;
  surface: CollabSurface;
  kind: CollabRoomKind;
  slug: string;
  clientId: string;
  actorSub: string | null;
  actorEmail: string | null;
  actorName: string;
  role: CollabUserRole;
  permissions: CollabPermission[];
  isGuest: boolean;
  color: string;
  exp: number; // unix epoch ms
}

export function normalizeCollabSlug(raw: string | null | undefined): string {
  const cleaned = String(raw || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 64);
  return cleaned || 'default';
}

export function normalizeCollabKind(raw: string | null | undefined): CollabRoomKind {
  const v = String(raw || '').trim().toLowerCase();
  if (v === 'multimedia' || v === 'mixer' || v === 'board') return v;
  return 'design';
}

export function resolveSurfaceForKind(kind: CollabRoomKind): CollabSurface {
  return kind === 'board' ? 'photo' : 'studio';
}

export function buildCanonicalRoomKey(
  surface: CollabSurface,
  kind: CollabRoomKind,
  slug: string
): string {
  return `${surface}:${kind}:${normalizeCollabSlug(slug)}`;
}

export function sanitizeGuestDisplayName(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/[\u0000-\u001f\u007f<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 48);
}

export function sanitizeCommentBody(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
    .trim()
    .slice(0, 1000);
}

export function isValidEmailAddress(raw: unknown): boolean {
  if (typeof raw !== 'string') return false;
  const trimmed = raw.trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(trimmed) && trimmed.length <= 160;
}

export function sanitizePermissionsForRole(
  role: CollabUserRole,
  requested?: readonly string[] | null,
  isGuest = false
): CollabPermission[] {
  const base =
    requested && requested.length > 0
      ? requested.filter((p): p is CollabPermission => ALL_PERMISSION_SET.has(p as CollabPermission))
      : ROLE_DEFAULT_PERMISSIONS[role];

  const set = new Set<CollabPermission>(base);
  // Everyone with any valid role can read the room
  set.add('room.read');

  if (role === 'owner') {
    for (const p of ROLE_DEFAULT_PERMISSIONS.owner) set.add(p);
  }
  if (role !== 'owner' && role !== 'superadmin') {
    set.delete('room.delete');
  }
  if (role === 'viewer') {
    set.delete('room.edit');
    set.delete('room.comment');
    set.delete('room.playback_sync');
    set.delete('room.lock_override');
    set.delete('iam.manage');
    set.delete('links.manage');
    set.delete('room.delete');
  }
  if (role === 'commenter') {
    set.delete('room.edit');
    set.delete('room.lock_override');
    set.delete('iam.manage');
    set.delete('links.manage');
    set.delete('room.delete');
  }
  if (isGuest) {
    for (const forbidden of GUEST_FORBIDDEN_PERMISSIONS) {
      set.delete(forbidden);
    }
  }
  return Array.from(set);
}

export function hasCollabPermission(
  permissions: readonly CollabPermission[] | null | undefined,
  perm: CollabPermission
): boolean {
  return Array.isArray(permissions) && permissions.includes(perm);
}

export function generateSecureLinkToken(byteLength = 24): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 1) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function constantTimeEqual(a: string, b: string): boolean {
  const maxLen = Math.max(a.length, b.length);
  let diff = a.length ^ b.length;
  for (let i = 0; i < maxLen; i += 1) {
    diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  }
  return diff === 0;
}

function collectUserEmails(user: AuthSessionUser | null | undefined): Set<string> {
  const out = new Set<string>();
  if (!user || !user.isAuthenticated) return out;
  if (user.email) out.add(user.email.trim().toLowerCase());
  if (user.vzMail) out.add(user.vzMail.trim().toLowerCase());
  for (const e of user.verifiedEmails || []) {
    if (e) out.add(e.trim().toLowerCase());
  }
  return out;
}

/**
 * Authoritative access resolver combining VZ Desk Visibility/Link Roles and NurDB User Roles + Granular Permissions.
 */
export function resolveEffectiveCollabAccess(input: {
  room: CollabRoomPolicyRecord;
  members: readonly CollabMemberRecord[];
  links: readonly CollabShareLinkRecord[];
  authUser: AuthSessionUser | null | undefined;
  shareToken?: string | null;
  guestName?: string | null;
  nowMs?: number;
}): ResolvedCollabAccess {
  const { room, members, links, authUser } = input;
  const nowMs = input.nowMs ?? Date.now();
  const isAuthed = Boolean(authUser?.isAuthenticated);
  const userEmails = collectUserEmails(authUser);
  const userSub = authUser?.sub?.trim() || null;

  // 1. Owner match (by sub or verified email)
  const isOwnerBySub = Boolean(isAuthed && room.ownerSub && userSub && room.ownerSub === userSub);
  const isOwnerByEmail = Boolean(
    isAuthed && room.ownerEmail && userEmails.has(room.ownerEmail.trim().toLowerCase())
  );
  if (isOwnerBySub || isOwnerByEmail) {
    return {
      allowed: true,
      role: 'owner',
      permissions: [...ROLE_DEFAULT_PERMISSIONS.owner],
      via: 'owner',
      isGuest: false,
      requiresGuestName: false,
    };
  }

  // 2. Explicit invited member match (NurDB × VZ Desk email/sub ACL with granular permissions)
  if (isAuthed) {
    const matchedMember = members.find((m) => {
      if (m.sub && userSub && m.sub === userSub) return true;
      return userEmails.has(m.email.trim().toLowerCase());
    });
    if (matchedMember) {
      const perms = sanitizePermissionsForRole(matchedMember.role, matchedMember.permissions, false);
      return {
        allowed: true,
        role: matchedMember.role,
        permissions: perms,
        via: 'member',
        isGuest: false,
        requiresGuestName: false,
      };
    }
  }

  // 3. Share Link (Role Link) token check — works for `unlisted` (and also lets active share links work on `published`)
  const rawToken = (input.shareToken || '').trim();
  if (rawToken) {
    const activeLink = links.find((l) => {
      if (l.revokedAt) return false;
      if (l.expiresAt && new Date(l.expiresAt).getTime() <= nowMs) return false;
      return constantTimeEqual(l.token, rawToken);
    });
    if (!activeLink) {
      return {
        allowed: false,
        reason: 'invalid_or_expired_link',
        role: null,
        permissions: [],
        via: 'denied',
        isGuest: !isAuthed,
        requiresGuestName: false,
      };
    }

    if (!isAuthed && !activeLink.allowGuest) {
      return {
        allowed: false,
        reason: 'private_requires_login',
        role: null,
        permissions: [],
        via: 'denied',
        isGuest: true,
        requiresGuestName: false,
      };
    }

    const cleanGuest = sanitizeGuestDisplayName(input.guestName);
    const needsGuestName = !isAuthed && activeLink.linkRole !== 'viewer' && cleanGuest.length < 2;
    const perms = sanitizePermissionsForRole(
      activeLink.linkRole,
      ROLE_DEFAULT_PERMISSIONS[activeLink.linkRole],
      !isAuthed
    );

    return {
      allowed: true,
      role: activeLink.linkRole,
      permissions: perms,
      via: 'share_link',
      isGuest: !isAuthed,
      requiresGuestName: needsGuestName,
      matchedLinkId: activeLink.id,
    };
  }

  // 4. Published public showcase (read-only)
  if (room.visibility === 'published') {
    return {
      allowed: true,
      role: 'viewer',
      permissions: ['room.read'],
      via: 'published',
      isGuest: !isAuthed,
      requiresGuestName: false,
    };
  }

  // 5. Unowned fresh workspace (before owner claims or locks it) -> open collaborative starter room
  if (!room.ownerSub && !room.ownerEmail && room.visibility === 'unlisted') {
    const fallbackRole: CollabUserRole = isAuthed ? 'owner' : 'editor';
    return {
      allowed: true,
      role: fallbackRole,
      permissions: sanitizePermissionsForRole(
        fallbackRole,
        ROLE_DEFAULT_PERMISSIONS[fallbackRole],
        !isAuthed
      ),
      via: 'open_workspace',
      isGuest: !isAuthed,
      requiresGuestName: false,
    };
  }

  // 6. Denied (private / restricted / unlisted without token)
  return {
    allowed: false,
    reason: isAuthed ? 'restricted_not_invited' : 'private_requires_login',
    role: null,
    permissions: [],
    via: 'denied',
    isGuest: !isAuthed,
    requiresGuestName: false,
  };
}

export function buildCollabShareUrl(params: {
  origin: string;
  surface: CollabSurface;
  kind: CollabRoomKind;
  slug: string;
  token?: string | null;
  isNativePhotoHost?: boolean;
}): string {
  const cleanOrigin = params.origin.replace(/\/+$/, '');
  const cleanSlug = normalizeCollabSlug(params.slug);
  let path = '/';
  if (params.surface === 'photo' || params.kind === 'board') {
    path = params.isNativePhotoHost ? `/board/${cleanSlug}` : `/photo/board/${cleanSlug}`;
  } else {
    path = `/${params.kind}/${cleanSlug}`;
  }
  const url = new URL(`${cleanOrigin}${path}`);
  if (params.token) {
    url.searchParams.set('share', params.token);
  }
  return url.toString();
}

// ── Short-Lived HMAC-SHA256 Signed WebSocket Room Tickets (60s TTL) ──────────

function bytesToBase64Url(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 1) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlToBytes(input: string): Uint8Array | null {
  try {
    const padded = input.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((input.length + 3) % 4);
    const bin = atob(padded);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) {
      out[i] = bin.charCodeAt(i);
    }
    return out;
  } catch {
    return null;
  }
}

async function importTicketHmacKey(secret: string): Promise<CryptoKey> {
  const raw = new TextEncoder().encode(`${secret}:vz_collab_ws_ticket:v1`);
  return crypto.subtle.importKey('raw', raw, { name: 'HMAC', hash: 'SHA-256' }, false, [
    'sign',
    'verify',
  ]);
}

export async function signCollabWsTicket(
  payload: CollabWsTicketPayload,
  secret: string
): Promise<string> {
  const body = bytesToBase64Url(new TextEncoder().encode(JSON.stringify(payload)));
  const key = await importTicketHmacKey(secret);
  const sigBuf = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(body));
  const sig = bytesToBase64Url(new Uint8Array(sigBuf));
  return `wt1.${body}.${sig}`;
}

export async function verifyCollabWsTicket(
  ticket: string | null | undefined,
  secret: string,
  expectedRoomKey?: string,
  nowMs = Date.now()
): Promise<CollabWsTicketPayload | null> {
  if (!ticket || !secret) return null;
  const parts = ticket.split('.');
  if (parts.length !== 3 || parts[0] !== 'wt1') return null;
  const [, body, sigB64] = parts;
  const sigBytes = base64UrlToBytes(sigB64);
  const bodyBytes = base64UrlToBytes(body);
  if (!sigBytes || !bodyBytes) return null;

  try {
    const key = await importTicketHmacKey(secret);
    const ok = await crypto.subtle.verify(
      'HMAC',
      key,
      sigBytes.buffer as ArrayBuffer,
      new TextEncoder().encode(body)
    );
    if (!ok) return null;

    const parsed = JSON.parse(new TextDecoder().decode(bodyBytes)) as CollabWsTicketPayload;
    if (!parsed || typeof parsed.exp !== 'number' || parsed.exp <= nowMs) return null;
    if (expectedRoomKey && parsed.roomKey !== expectedRoomKey) return null;
    if (!parsed.roomKey || !parsed.role || !Array.isArray(parsed.permissions)) return null;
    return parsed;
  } catch {
    return null;
  }
}
