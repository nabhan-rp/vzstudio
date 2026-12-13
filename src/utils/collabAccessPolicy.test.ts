import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCanonicalRoomKey,
  buildCollabShareUrl,
  generateSecureLinkToken,
  GUEST_FORBIDDEN_PERMISSIONS,
  resolveEffectiveCollabAccess,
  ROLE_DEFAULT_PERMISSIONS,
  sanitizeCommentBody,
  sanitizeGuestDisplayName,
  sanitizePermissionsForRole,
  signCollabWsTicket,
  verifyCollabWsTicket,
  type CollabMemberRecord,
  type CollabRoomPolicyRecord,
  type CollabShareLinkRecord,
} from './collabAccessPolicy';
import type { AuthSessionUser } from '../types/converter';

const BASE_ROOM: CollabRoomPolicyRecord = {
  roomKey: 'studio:design:kampanye-nusantara',
  surface: 'studio',
  kind: 'design',
  slug: 'kampanye-nusantara',
  title: 'Kampanye Nusantara',
  visibility: 'private',
  ownerSub: 'sub-owner-1',
  ownerEmail: 'owner@vz.gay',
  ownerName: 'Pemilik Studio',
  revision: 3,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

const OWNER_USER: AuthSessionUser = {
  isAuthenticated: true,
  isAdmin: false,
  role: 'member',
  sub: 'sub-owner-1',
  email: 'owner@vz.gay',
  name: 'Pemilik Studio',
  provider: 'vzaccounts',
  authMethod: 'jwt-jwks',
};

const MEMBER_USER: AuthSessionUser = {
  isAuthenticated: true,
  isAdmin: false,
  role: 'member',
  sub: 'sub-editor-2',
  email: 'desainer@vz.gay',
  name: 'Raka Desainer',
  provider: 'vzaccounts',
  authMethod: 'jwt-jwks',
};

const STRANGER_USER: AuthSessionUser = {
  isAuthenticated: true,
  isAdmin: false,
  role: 'member',
  sub: 'sub-stranger-9',
  email: 'asing@vz.gay',
  name: 'Pengguna Lain',
  provider: 'vzaccounts',
  authMethod: 'jwt-jwks',
};

test('Hybrid User Roles + Granular Permissions sanitize and clamp privileges safely', () => {
  // Viewer cannot be granted edit/admin/delete even if requested
  const viewerPerms = sanitizePermissionsForRole('viewer', [
    'room.read',
    'room.edit',
    'iam.manage',
    'room.delete',
  ]);
  assert.deepEqual(viewerPerms, ['room.read']);

  // Commenter can read & comment & optionally export, never edit or manage IAM
  const commenterPerms = sanitizePermissionsForRole('commenter', [
    'room.read',
    'room.comment',
    'room.export',
    'room.edit',
    'iam.manage',
  ]);
  assert.ok(commenterPerms.includes('room.read'));
  assert.ok(commenterPerms.includes('room.comment'));
  assert.ok(commenterPerms.includes('room.export'));
  assert.ok(!commenterPerms.includes('room.edit'));
  assert.ok(!commenterPerms.includes('iam.manage'));

  // Admin cannot hold room.delete
  const adminPerms = sanitizePermissionsForRole('admin', [
    ...ROLE_DEFAULT_PERMISSIONS.owner,
  ]);
  assert.ok(adminPerms.includes('iam.manage'));
  assert.ok(adminPerms.includes('links.manage'));
  assert.ok(adminPerms.includes('room.lock_override'));
  assert.ok(!adminPerms.includes('room.delete'));

  // Guests are strictly stripped of governance & lock override even with editor role
  const guestEditorPerms = sanitizePermissionsForRole(
    'editor',
    [...ROLE_DEFAULT_PERMISSIONS.owner],
    true
  );
  for (const forbidden of GUEST_FORBIDDEN_PERMISSIONS) {
    assert.ok(!guestEditorPerms.includes(forbidden), `Guest must not receive ${forbidden}`);
  }
  assert.ok(guestEditorPerms.includes('room.edit'));
  assert.ok(guestEditorPerms.includes('room.comment'));
});

test('Private & Restricted rooms enforce Owner & NurDB Member ACL while rejecting outsiders', () => {
  const members: CollabMemberRecord[] = [
    {
      id: 'mem-1',
      roomKey: BASE_ROOM.roomKey,
      email: 'desainer@vz.gay',
      sub: 'sub-editor-2',
      displayName: 'Raka Desainer',
      role: 'editor',
      permissions: ['room.read', 'room.edit', 'room.comment', 'room.playback_sync'],
      invitedBySub: 'sub-owner-1',
      invitedByEmail: 'owner@vz.gay',
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    },
  ];

  // Owner gets full access
  const ownerAccess = resolveEffectiveCollabAccess({
    room: BASE_ROOM,
    members,
    links: [],
    authUser: OWNER_USER,
  });
  assert.equal(ownerAccess.allowed, true);
  assert.equal(ownerAccess.role, 'owner');
  assert.equal(ownerAccess.via, 'owner');
  assert.ok(ownerAccess.permissions.includes('room.delete'));

  // Invited member gets granular permissions (e.g. without room.export if toggled off)
  const memberAccess = resolveEffectiveCollabAccess({
    room: BASE_ROOM,
    members,
    links: [],
    authUser: MEMBER_USER,
  });
  assert.equal(memberAccess.allowed, true);
  assert.equal(memberAccess.role, 'editor');
  assert.ok(memberAccess.permissions.includes('room.edit'));
  assert.ok(!memberAccess.permissions.includes('room.export'));

  // Unauthenticated visitor denied on private room
  const anonAccess = resolveEffectiveCollabAccess({
    room: BASE_ROOM,
    members,
    links: [],
    authUser: null,
  });
  assert.equal(anonAccess.allowed, false);
  assert.equal(anonAccess.reason, 'private_requires_login');

  // Uninvited logged-in user denied on restricted room
  const strangerAccess = resolveEffectiveCollabAccess({
    room: { ...BASE_ROOM, visibility: 'restricted' },
    members,
    links: [],
    authUser: STRANGER_USER,
  });
  assert.equal(strangerAccess.allowed, false);
  assert.equal(strangerAccess.reason, 'restricted_not_invited');
});

test('Unlisted Role Links support Guest Viewer/Commenter/Editor with Display Name & expiry/revocation checks', () => {
  const secretToken = generateSecureLinkToken(24);
  const activeEditorLink: CollabShareLinkRecord = {
    id: 'lnk-editor',
    roomKey: BASE_ROOM.roomKey,
    token: secretToken,
    label: 'Tautan Klien Editor',
    linkRole: 'editor',
    allowGuest: true,
    expiresAt: '2030-01-01T00:00:00.000Z',
    revokedAt: null,
    createdBySub: 'sub-owner-1',
    createdAt: '2026-01-01T00:00:00.000Z',
  };

  const unlistedRoom: CollabRoomPolicyRecord = {
    ...BASE_ROOM,
    visibility: 'unlisted',
  };

  // Guest with valid Editor link but no display name yet -> requiresGuestName = true
  const guestNeedsName = resolveEffectiveCollabAccess({
    room: unlistedRoom,
    members: [],
    links: [activeEditorLink],
    authUser: null,
    shareToken: secretToken,
    guestName: '',
    nowMs: Date.parse('2026-06-01T00:00:00.000Z'),
  });
  assert.equal(guestNeedsName.allowed, true);
  assert.equal(guestNeedsName.role, 'editor');
  assert.equal(guestNeedsName.isGuest, true);
  assert.equal(guestNeedsName.requiresGuestName, true);
  assert.ok(!guestNeedsName.permissions.includes('iam.manage'));
  assert.ok(!guestNeedsName.permissions.includes('room.lock_override'));

  // Guest with display name -> allowed directly without prompt
  const guestNamed = resolveEffectiveCollabAccess({
    room: unlistedRoom,
    members: [],
    links: [activeEditorLink],
    authUser: null,
    shareToken: secretToken,
    guestName: 'Nadia (Tamu)',
    nowMs: Date.parse('2026-06-01T00:00:00.000Z'),
  });
  assert.equal(guestNamed.allowed, true);
  assert.equal(guestNamed.requiresGuestName, false);
  assert.ok(guestNamed.permissions.includes('room.edit'));

  // Expired link -> rejected
  const expired = resolveEffectiveCollabAccess({
    room: unlistedRoom,
    members: [],
    links: [{ ...activeEditorLink, expiresAt: '2025-01-01T00:00:00.000Z' }],
    authUser: null,
    shareToken: secretToken,
    guestName: 'Nadia',
    nowMs: Date.parse('2026-06-01T00:00:00.000Z'),
  });
  assert.equal(expired.allowed, false);
  assert.equal(expired.reason, 'invalid_or_expired_link');

  // Revoked link -> rejected
  const revoked = resolveEffectiveCollabAccess({
    room: unlistedRoom,
    members: [],
    links: [{ ...activeEditorLink, revokedAt: '2026-02-01T00:00:00.000Z' }],
    authUser: null,
    shareToken: secretToken,
    guestName: 'Nadia',
    nowMs: Date.parse('2026-06-01T00:00:00.000Z'),
  });
  assert.equal(revoked.allowed, false);
  assert.equal(revoked.reason, 'invalid_or_expired_link');
});

test('HMAC-SHA256 WebSocket tickets verify valid payload and reject tampered, expired, or cross-surface tickets', async () => {
  const secret = 'test-hmac-secret-32-chars-minimum-vzstudio';
  const nowMs = Date.now();
  const payload = {
    roomKey: buildCanonicalRoomKey('studio', 'design', 'kampanye-nusantara'),
    surface: 'studio' as const,
    kind: 'design' as const,
    slug: 'kampanye-nusantara',
    clientId: 'cli-test-1',
    actorSub: 'sub-editor-2',
    actorEmail: 'desainer@vz.gay',
    actorName: 'Raka Desainer',
    role: 'editor' as const,
    permissions: ROLE_DEFAULT_PERMISSIONS.editor,
    isGuest: false,
    color: '#2563EB',
    exp: nowMs + 60_000,
  };

  const token = await signCollabWsTicket(payload, secret);
  assert.ok(token.includes('.'));

  // Valid verification
  const verified = await verifyCollabWsTicket(
    token,
    secret,
    'studio:design:kampanye-nusantara',
    nowMs
  );
  assert.ok(verified);
  assert.equal(verified?.actorName, 'Raka Desainer');
  assert.equal(verified?.role, 'editor');

  // Cross-surface / cross-room rejection (studio ticket cannot open photo board!)
  const crossRoom = await verifyCollabWsTicket(
    token,
    secret,
    buildCanonicalRoomKey('photo', 'board', 'kampanye-nusantara'),
    nowMs
  );
  assert.equal(crossRoom, null);

  // Tampered signature rejection
  const tampered = `${token.slice(0, -4)}AAAA`;
  const tamperedRes = await verifyCollabWsTicket(
    tampered,
    secret,
    'studio:design:kampanye-nusantara',
    nowMs
  );
  assert.equal(tamperedRes, null);

  // Expired ticket rejection
  const expiredRes = await verifyCollabWsTicket(
    token,
    secret,
    'studio:design:kampanye-nusantara',
    nowMs + 120_000
  );
  assert.equal(expiredRes, null);
});

test('Sanitizers and Role Link URL builders work across Studio and VZ Photo hosts', () => {
  assert.equal(sanitizeGuestDisplayName('  <b>Raka</b>\n  Studio  '), 'bRaka/b Studio');
  assert.equal(sanitizeCommentBody('  Perbaiki kontras di judul  '), 'Perbaiki kontras di judul');

  const studioUrl = buildCollabShareUrl({
    origin: 'https://studio.vz.gay',
    surface: 'studio',
    kind: 'design',
    slug: 'poster-arch',
    token: 'tok123',
  });
  assert.equal(studioUrl, 'https://studio.vz.gay/design/poster-arch?share=tok123');

  const nativePhotoUrl = buildCollabShareUrl({
    origin: 'https://photo.vz.gay',
    surface: 'photo',
    kind: 'board',
    slug: 'arsitektur-tropis',
    token: 'tok456',
    isNativePhotoHost: true,
  });
  assert.equal(nativePhotoUrl, 'https://photo.vz.gay/board/arsitektur-tropis?share=tok456');

  const localPhotoUrl = buildCollabShareUrl({
    origin: 'http://localhost:3000',
    surface: 'photo',
    kind: 'board',
    slug: 'arsitektur-tropis',
    token: 'tok456',
    isNativePhotoHost: false,
  });
  assert.equal(localPhotoUrl, 'http://localhost:3000/photo/board/arsitektur-tropis?share=tok456');
});
