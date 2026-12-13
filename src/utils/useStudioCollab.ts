/**
 * Unified Real-Time Collaborative Room Hook (`/api/v1/collab/*` + `/ws/collab`)
 *
 * Powers Studio Desain, Studio Multimedia, Studio Mixer & DJ, and VZ Photo Boards with:
 * - Server-authoritative RBAC (User Roles + Granular Permissions) & Role Link access resolution
 * - Short-lived HMAC-signed WebSocket tickets (60s TTL) + auto-reconnect with state reconciliation
 * - Live presence, throttled multi-user cursors, soft object locking (30s TTL + Admin override)
 * - Synchronized timeline playhead & dual-deck mixer transport
 * - Anchored comments & live chronological activity feed
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  COLLAB_PERMISSION_CATALOG,
  hasCollabPermission,
  resolveSurfaceForKind,
  ROLE_DEFAULT_PERMISSIONS,
  type AssignableUserRole,
  type CollabActivityRecord,
  type CollabCommentAnchor,
  type CollabCommentRecord,
  type CollabLinkRole,
  type CollabMemberRecord,
  type CollabObjectLock,
  type CollabPermission,
  type CollabPresenceUser,
  type CollabRoomKind,
  type CollabRoomPolicyRecord,
  type CollabShareLinkRecord,
  type CollabTransportSync,
  type CollabUserRole,
  type CollabVisibility,
  type ResolvedCollabAccess,
} from './collabAccessPolicy';
import { getInMemoryAccessToken } from './vzAccountsClient';

export interface UseStudioCollabOptions<T> {
  roomSlug: string;
  studioKind: CollabRoomKind;
  displayName: string;
  onRemoteState?: (payload: T) => void;
  onRemoteTransport?: (transport: CollabTransportSync) => void;
  enabled?: boolean;
}

export interface CollabRoomDeniedSummary {
  roomKey: string;
  title: string;
  visibility: CollabVisibility;
  ownerName?: string | null;
}

function readShareTokenFromUrl(): string | null {
  if (typeof window === 'undefined') return null;
  const tok = new URLSearchParams(window.location.search).get('share');
  return tok && tok.trim() ? tok.trim() : null;
}

function readStoredGuestName(surface: 'studio' | 'photo'): string {
  if (typeof window === 'undefined') return '';
  try {
    return window.sessionStorage.getItem(`vz.${surface}.collab.guestName`) || '';
  } catch {
    return '';
  }
}

function saveStoredGuestName(surface: 'studio' | 'photo', name: string): void {
  if (typeof window === 'undefined') return;
  try {
    if (name.trim()) {
      window.sessionStorage.setItem(`vz.${surface}.collab.guestName`, name.trim());
    }
  } catch {
    // Ignore storage quota errors
  }
}

export function useStudioCollab<T extends Record<string, unknown>>({
  roomSlug,
  studioKind,
  displayName,
  onRemoteState,
  onRemoteTransport,
  enabled = true,
}: UseStudioCollabOptions<T>) {
  const surface = resolveSurfaceForKind(studioKind);
  const [connectionState, setConnectionState] = useState<'idle' | 'connecting' | 'connected' | 'reconnecting' | 'denied'>('idle');
  const [roomPolicy, setRoomPolicy] = useState<CollabRoomPolicyRecord | null>(null);
  const [deniedSummary, setDeniedSummary] = useState<CollabRoomDeniedSummary | null>(null);
  const [access, setAccess] = useState<ResolvedCollabAccess>({
    allowed: true,
    role: 'editor',
    permissions: ROLE_DEFAULT_PERMISSIONS.editor,
    via: 'open_workspace',
    isGuest: false,
    requiresGuestName: false,
  });
  const [members, setMembers] = useState<CollabMemberRecord[]>([]);
  const [links, setLinks] = useState<CollabShareLinkRecord[]>([]);
  const [comments, setComments] = useState<CollabCommentRecord[]>([]);
  const [activity, setActivity] = useState<CollabActivityRecord[]>([]);
  const [participants, setParticipants] = useState<CollabPresenceUser[]>([]);
  const [locks, setLocks] = useState<CollabObjectLock[]>([]);
  const [remoteTransport, setRemoteTransport] = useState<CollabTransportSync | null>(null);
  const [followingSync, setFollowingSync] = useState(false);
  const [clientId, setClientId] = useState<string | null>(null);
  const [collabNotice, setCollabNotice] = useState<string | null>(null);
  const [shareToken, setShareToken] = useState<string | null>(() => readShareTokenFromUrl());
  const [guestName, setGuestName] = useState<string>(() => readStoredGuestName(surface));
  const [reloadNonce, setReloadNonce] = useState(0);

  const wsRef = useRef<WebSocket | null>(null);
  const onRemoteStateRef = useRef(onRemoteState);
  const onRemoteTransportRef = useRef(onRemoteTransport);
  const followingSyncRef = useRef(followingSync);
  const lastStateSendRef = useRef(0);
  const lastCursorSendRef = useRef(0);
  const lastTransportSendRef = useRef(0);
  const seenOpIdsRef = useRef<Set<string>>(new Set());
  const isRemoteUpdateRef = useRef(false);

  onRemoteStateRef.current = onRemoteState;
  onRemoteTransportRef.current = onRemoteTransport;
  followingSyncRef.current = followingSync;

  // Keep share token synced if URL changes
  useEffect(() => {
    setShareToken(readShareTokenFromUrl());
  }, [roomSlug, studioKind]);

  const buildAuthHeaders = useCallback((): Record<string, string> => {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    const token = getInMemoryAccessToken(surface);
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
    return headers;
  }, [surface]);

  const apiBase = useMemo(
    () => `/api/v1/collab/rooms/${encodeURIComponent(studioKind)}/${encodeURIComponent(roomSlug || 'default')}`,
    [studioKind, roomSlug]
  );

  // Load room access, members, links, comments, activity & connect authenticated WebSocket
  useEffect(() => {
    if (typeof window === 'undefined' || !roomSlug || !enabled) return;

    let active = true;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let attempts = 0;

    const closeCurrentSocket = () => {
      try {
        wsRef.current?.close();
      } catch {
        // Ignore close errors
      }
      wsRef.current = null;
    };

    const bootstrapAndConnect = async (isReconnect = false) => {
      if (!active) return;
      setConnectionState(isReconnect ? 'reconnecting' : 'connecting');

      const qs = new URLSearchParams();
      if (shareToken) qs.set('share', shareToken);
      const effectiveGuest = guestName.trim();
      if (effectiveGuest) qs.set('guestName', effectiveGuest);

      try {
        const metaRes = await fetch(`${apiBase}${qs.toString() ? `?${qs.toString()}` : ''}`, {
          headers: buildAuthHeaders(),
          credentials: 'same-origin',
        });
        const metaJson = (await metaRes.json().catch(() => ({}))) as {
          ok?: boolean;
          room?: CollabRoomPolicyRecord;
          access?: ResolvedCollabAccess;
          roomSummary?: CollabRoomDeniedSummary;
          members?: CollabMemberRecord[];
          links?: CollabShareLinkRecord[];
          comments?: CollabCommentRecord[];
          activity?: CollabActivityRecord[];
          locks?: CollabObjectLock[];
          transport?: CollabTransportSync | null;
        };

        if (!active) return;
        if (!metaRes.ok || !metaJson.ok || !metaJson.access?.allowed) {
          setConnectionState('denied');
          if (metaJson.access) setAccess(metaJson.access);
          setDeniedSummary(metaJson.roomSummary || null);
          setParticipants([]);
          setLocks([]);
          return;
        }

        setDeniedSummary(null);
        if (metaJson.room) setRoomPolicy(metaJson.room);
        setAccess(metaJson.access);
        setMembers(Array.isArray(metaJson.members) ? metaJson.members : []);
        setLinks(Array.isArray(metaJson.links) ? metaJson.links : []);
        setComments(Array.isArray(metaJson.comments) ? metaJson.comments : []);
        setActivity(Array.isArray(metaJson.activity) ? metaJson.activity : []);
        if (Array.isArray(metaJson.locks)) setLocks(metaJson.locks);
        if (metaJson.transport) setRemoteTransport(metaJson.transport);

        // If guest must supply display name before opening live WS, wait cleanly for user input
        if (metaJson.access.requiresGuestName) {
          setConnectionState('idle');
          return;
        }

        // Request short-lived HMAC-signed WebSocket ticket (60s TTL)
        const ticketRes = await fetch(`${apiBase}/ticket`, {
          method: 'POST',
          headers: buildAuthHeaders(),
          credentials: 'same-origin',
          body: JSON.stringify({
            shareToken: shareToken || undefined,
            guestName: effectiveGuest || displayName || undefined,
          }),
        });
        const ticketJson = (await ticketRes.json().catch(() => ({}))) as {
          ok?: boolean;
          ticket?: string;
          clientId?: string;
          roomKey?: string;
        };

        if (!active) return;
        if (!ticketRes.ok || !ticketJson.ok || !ticketJson.ticket || !ticketJson.roomKey) {
          setConnectionState('idle');
          return;
        }

        const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
        const wsUrl = `${protocol}//${window.location.host}/ws/collab?room=${encodeURIComponent(
          ticketJson.roomKey
        )}&ticket=${encodeURIComponent(ticketJson.ticket)}`;

        closeCurrentSocket();
        const ws = new WebSocket(wsUrl);
        wsRef.current = ws;

        ws.onopen = () => {
          if (!active) return;
          attempts = 0;
          setConnectionState('connected');
        };

        ws.onmessage = (event) => {
          if (!active) return;
          try {
            const msg = JSON.parse(String(event.data)) as Record<string, unknown>;
            const type = typeof msg.type === 'string' ? msg.type : '';

            if (type === 'room:init') {
              if (typeof msg.clientId === 'string') setClientId(msg.clientId);
              if (Array.isArray(msg.participants)) {
                setParticipants(msg.participants as CollabPresenceUser[]);
              }
              if (Array.isArray(msg.locks)) {
                setLocks(msg.locks as CollabObjectLock[]);
              }
              if (Array.isArray(msg.comments)) {
                setComments(msg.comments as CollabCommentRecord[]);
              }
              if (Array.isArray(msg.activity)) {
                setActivity(msg.activity as CollabActivityRecord[]);
              }
              if (msg.transport && typeof msg.transport === 'object') {
                setRemoteTransport(msg.transport as CollabTransportSync);
              }
              if (msg.payload && typeof msg.payload === 'object' && onRemoteStateRef.current) {
                isRemoteUpdateRef.current = true;
                try {
                  onRemoteStateRef.current(msg.payload as T);
                } finally {
                  isRemoteUpdateRef.current = false;
                }
              }
              return;
            }

            if (type === 'presence:update' && Array.isArray(msg.participants)) {
              setParticipants(msg.participants as CollabPresenceUser[]);
              return;
            }

            if (type === 'cursor:move' && typeof msg.clientId === 'string') {
              setParticipants((prev) =>
                prev.map((p) =>
                  p.clientId === msg.clientId
                    ? {
                        ...p,
                        cursorX: typeof msg.x === 'number' ? msg.x : p.cursorX,
                        cursorY: typeof msg.y === 'number' ? msg.y : p.cursorY,
                        cursorVisible: msg.visible !== false,
                        activeTargetId:
                          typeof msg.activeTargetId === 'string' || msg.activeTargetId === null
                            ? (msg.activeTargetId as string | null)
                            : p.activeTargetId,
                      }
                    : p
                )
              );
              return;
            }

            if (type === 'state:sync' && msg.payload && typeof msg.payload === 'object') {
              const opId = typeof msg.opId === 'string' ? msg.opId : null;
              if (opId && seenOpIdsRef.current.has(opId)) return;
              if (opId) {
                seenOpIdsRef.current.add(opId);
                if (seenOpIdsRef.current.size > 200) seenOpIdsRef.current.clear();
              }
              if (onRemoteStateRef.current) {
                isRemoteUpdateRef.current = true;
                try {
                  onRemoteStateRef.current(msg.payload as T);
                } finally {
                  isRemoteUpdateRef.current = false;
                }
              }
              return;
            }

            if (type === 'state:rejected') {
              const reason = typeof msg.reason === 'string' ? msg.reason : 'rejected';
              if (reason === 'object_locked' && typeof msg.lockedBy === 'string') {
                setCollabNotice(`Elemen sedang dikunci oleh ${msg.lockedBy}.`);
              } else {
                setCollabNotice('Perubahan ditolak karena peran Anda hanya baca/komentar.');
              }
              if (msg.payload && typeof msg.payload === 'object' && onRemoteStateRef.current) {
                isRemoteUpdateRef.current = true;
                try {
                  onRemoteStateRef.current(msg.payload as T);
                } finally {
                  isRemoteUpdateRef.current = false;
                }
              }
              return;
            }

            if (type === 'locks:update' && Array.isArray(msg.locks)) {
              setLocks(msg.locks as CollabObjectLock[]);
              return;
            }

            if (type === 'lock:denied' && msg.lock && typeof msg.lock === 'object') {
              const locked = msg.lock as CollabObjectLock;
              setCollabNotice(`"${locked.targetLabel}" sedang disunting oleh ${locked.actorName}.`);
              return;
            }

            if (type === 'transport:sync' && msg.transport && typeof msg.transport === 'object') {
              const nextTransport = msg.transport as CollabTransportSync;
              setRemoteTransport(nextTransport);
              if (followingSyncRef.current && onRemoteTransportRef.current) {
                onRemoteTransportRef.current(nextTransport);
              }
              return;
            }

            if (type === 'comment:created' && msg.comment && typeof msg.comment === 'object') {
              const cmt = msg.comment as CollabCommentRecord;
              setComments((prev) => (prev.some((c) => c.id === cmt.id) ? prev : [cmt, ...prev]));
              return;
            }

            if (type === 'comment:updated' && msg.comment && typeof msg.comment === 'object') {
              const cmt = msg.comment as CollabCommentRecord;
              setComments((prev) => prev.map((c) => (c.id === cmt.id ? cmt : c)));
              return;
            }

            if (type === 'comment:deleted' && typeof msg.commentId === 'string') {
              setComments((prev) => prev.filter((c) => c.id !== msg.commentId));
              return;
            }

            if (type === 'activity:append' && msg.entry && typeof msg.entry === 'object') {
              const entry = msg.entry as CollabActivityRecord;
              setActivity((prev) => (prev.some((a) => a.id === entry.id) ? prev : [entry, ...prev].slice(0, 60)));
              return;
            }

            if (type === 'policy:updated' && msg.room && typeof msg.room === 'object') {
              setRoomPolicy(msg.room as CollabRoomPolicyRecord);
            }
          } catch {
            // Ignore malformed socket frames
          }
        };

        ws.onclose = (ev) => {
          if (!active) return;
          if (ev.code === 4401) {
            setConnectionState('denied');
            return;
          }
          setConnectionState('reconnecting');
          const delay = Math.min(10_000, 1500 * Math.pow(1.6, attempts));
          attempts += 1;
          reconnectTimer = setTimeout(() => {
            void bootstrapAndConnect(true);
          }, delay);
        };

        ws.onerror = () => {
          // Handled via onclose
        };
      } catch {
        if (!active) return;
        setConnectionState('reconnecting');
        reconnectTimer = setTimeout(() => {
          void bootstrapAndConnect(true);
        }, 4000);
      }
    };

    void bootstrapAndConnect(false);

    return () => {
      active = false;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      closeCurrentSocket();
    };
  }, [apiBase, buildAuthHeaders, displayName, enabled, guestName, reloadNonce, roomSlug, shareToken]);

  // Clear transient notices after 4s
  useEffect(() => {
    if (!collabNotice) return;
    const t = setTimeout(() => setCollabNotice(null), 4000);
    return () => clearTimeout(t);
  }, [collabNotice]);

  const canEdit = hasCollabPermission(access.permissions, 'room.edit');
  const canComment = hasCollabPermission(access.permissions, 'room.comment');
  const canExport = hasCollabPermission(access.permissions, 'room.export');
  const canSyncPlayback = hasCollabPermission(access.permissions, 'room.playback_sync');
  const canOverrideLocks = hasCollabPermission(access.permissions, 'room.lock_override');
  const canManageIam = hasCollabPermission(access.permissions, 'iam.manage');
  const canManageLinks = hasCollabPermission(access.permissions, 'links.manage');
  const canDeleteOrTransfer = hasCollabPermission(access.permissions, 'room.delete');

  const broadcastState = useCallback(
    (payload: T, targetId?: string | null) => {
      if (isRemoteUpdateRef.current || !canEdit) return;
      const ws = wsRef.current;
      if (!ws || ws.readyState !== WebSocket.OPEN) return;
      const now = Date.now();
      if (now - lastStateSendRef.current < 70) return;
      lastStateSendRef.current = now;
      const opId = `op_${now.toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
      try {
        ws.send(JSON.stringify({ type: 'state:sync', opId, targetId: targetId || null, payload }));
      } catch {
        // Ignore send failure
      }
    },
    [canEdit]
  );

  const sendCursorMove = useCallback((xPct: number, yPct: number, visible = true, activeTargetId?: string | null) => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    const now = Date.now();
    if (visible && now - lastCursorSendRef.current < 50) return;
    lastCursorSendRef.current = now;
    try {
      ws.send(
        JSON.stringify({
          type: 'cursor:move',
          x: Math.max(0, Math.min(100, xPct)),
          y: Math.max(0, Math.min(100, yPct)),
          visible,
          activeTargetId: activeTargetId ?? undefined,
        })
      );
    } catch {
      // Ignore
    }
  }, []);

  const acquireLock = useCallback(
    (targetId: string, targetLabel: string) => {
      if (!canEdit) return;
      const ws = wsRef.current;
      if (!ws || ws.readyState !== WebSocket.OPEN) return;
      try {
        ws.send(JSON.stringify({ type: 'lock:acquire', targetId, targetLabel }));
      } catch {
        // Ignore
      }
    },
    [canEdit]
  );

  const releaseLock = useCallback((targetId?: string | null, force = false) => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    try {
      ws.send(JSON.stringify({ type: 'lock:release', targetId: targetId || '', force }));
    } catch {
      // Ignore
    }
  }, []);

  const getLockForTarget = useCallback(
    (targetId: string): CollabObjectLock | null =>
      locks.find((l) => l.targetId === targetId && l.expiresAt > Date.now()) || null,
    [locks]
  );

  const isLockedByPeer = useCallback(
    (targetId: string): CollabObjectLock | null => {
      const lock = getLockForTarget(targetId);
      if (!lock) return null;
      if (clientId && lock.clientId === clientId) return null;
      return lock;
    },
    [clientId, getLockForTarget]
  );

  const broadcastTransport = useCallback(
    (transport: Omit<CollabTransportSync, 'controllerClientId' | 'controllerName' | 'updatedAt'>) => {
      if (!canSyncPlayback) return;
      const ws = wsRef.current;
      if (!ws || ws.readyState !== WebSocket.OPEN) return;
      const now = Date.now();
      if (now - lastTransportSendRef.current < 90) return;
      lastTransportSendRef.current = now;
      try {
        ws.send(JSON.stringify({ type: 'transport:sync', ...transport }));
      } catch {
        // Ignore
      }
    },
    [canSyncPlayback]
  );

  const toggleFollowSync = useCallback((next?: boolean) => {
    setFollowingSync((prev) => {
      const value = typeof next === 'boolean' ? next : !prev;
      const ws = wsRef.current;
      if (ws && ws.readyState === WebSocket.OPEN) {
        try {
          ws.send(JSON.stringify({ type: 'follow:toggle', following: value }));
        } catch {
          // Ignore
        }
      }
      return value;
    });
  }, []);

  const submitGuestName = useCallback(
    (name: string) => {
      const clean = name.trim().slice(0, 48);
      if (clean.length < 2) return;
      saveStoredGuestName(surface, clean);
      setGuestName(clean);
      setReloadNonce((n) => n + 1);
    },
    [surface]
  );

  const refreshRoom = useCallback(() => {
    setReloadNonce((n) => n + 1);
  }, []);

  // ── Governance & Comment REST Helpers ──
  const updatePolicy = useCallback(
    async (patch: { visibility?: CollabVisibility; title?: string }) => {
      const res = await fetch(`${apiBase}/policy`, {
        method: 'PATCH',
        headers: buildAuthHeaders(),
        credentials: 'same-origin',
        body: JSON.stringify(patch),
      });
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        room?: CollabRoomPolicyRecord;
        links?: CollabShareLinkRecord[];
      };
      if (!res.ok || !json.ok) throw new Error(json.error || 'Gagal menyimpan kebijakan ruang.');
      if (json.room) setRoomPolicy(json.room);
      if (Array.isArray(json.links)) setLinks(json.links);
      return json.room;
    },
    [apiBase, buildAuthHeaders]
  );

  const inviteMember = useCallback(
    async (payload: {
      email: string;
      displayName?: string;
      role: AssignableUserRole;
      permissions?: CollabPermission[];
    }) => {
      const res = await fetch(`${apiBase}/members`, {
        method: 'POST',
        headers: buildAuthHeaders(),
        credentials: 'same-origin',
        body: JSON.stringify(payload),
      });
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        members?: CollabMemberRecord[];
      };
      if (!res.ok || !json.ok) throw new Error(json.error || 'Gagal menambahkan anggota.');
      if (Array.isArray(json.members)) setMembers(json.members);
    },
    [apiBase, buildAuthHeaders]
  );

  const updateMember = useCallback(
    async (
      memberId: string,
      patch: { role?: AssignableUserRole; permissions?: CollabPermission[]; displayName?: string }
    ) => {
      const res = await fetch(`${apiBase}/members/${encodeURIComponent(memberId)}`, {
        method: 'PATCH',
        headers: buildAuthHeaders(),
        credentials: 'same-origin',
        body: JSON.stringify(patch),
      });
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        members?: CollabMemberRecord[];
      };
      if (!res.ok || !json.ok) throw new Error(json.error || 'Gagal memperbarui peran anggota.');
      if (Array.isArray(json.members)) setMembers(json.members);
    },
    [apiBase, buildAuthHeaders]
  );

  const removeMember = useCallback(
    async (memberId: string) => {
      const res = await fetch(`${apiBase}/members/${encodeURIComponent(memberId)}`, {
        method: 'DELETE',
        headers: buildAuthHeaders(),
        credentials: 'same-origin',
      });
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        members?: CollabMemberRecord[];
      };
      if (!res.ok || !json.ok) throw new Error(json.error || 'Gagal mencabut anggota.');
      if (Array.isArray(json.members)) setMembers(json.members);
    },
    [apiBase, buildAuthHeaders]
  );

  const createShareLink = useCallback(
    async (payload: {
      label?: string;
      linkRole: CollabLinkRole;
      allowGuest: boolean;
      expiresInHours?: number | null;
    }) => {
      const res = await fetch(`${apiBase}/links`, {
        method: 'POST',
        headers: buildAuthHeaders(),
        credentials: 'same-origin',
        body: JSON.stringify(payload),
      });
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        links?: CollabShareLinkRecord[];
      };
      if (!res.ok || !json.ok) throw new Error(json.error || 'Gagal membuat tautan berbagi.');
      if (Array.isArray(json.links)) setLinks(json.links);
    },
    [apiBase, buildAuthHeaders]
  );

  const updateShareLink = useCallback(
    async (
      linkId: string,
      patch: { linkRole?: CollabLinkRole; allowGuest?: boolean; rotate?: boolean; label?: string }
    ) => {
      const res = await fetch(`${apiBase}/links/${encodeURIComponent(linkId)}`, {
        method: 'PATCH',
        headers: buildAuthHeaders(),
        credentials: 'same-origin',
        body: JSON.stringify(patch),
      });
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        links?: CollabShareLinkRecord[];
      };
      if (!res.ok || !json.ok) throw new Error(json.error || 'Gagal memperbarui tautan.');
      if (Array.isArray(json.links)) setLinks(json.links);
    },
    [apiBase, buildAuthHeaders]
  );

  const revokeShareLink = useCallback(
    async (linkId: string) => {
      const res = await fetch(`${apiBase}/links/${encodeURIComponent(linkId)}`, {
        method: 'DELETE',
        headers: buildAuthHeaders(),
        credentials: 'same-origin',
      });
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        links?: CollabShareLinkRecord[];
      };
      if (!res.ok || !json.ok) throw new Error(json.error || 'Gagal mencabut tautan.');
      if (Array.isArray(json.links)) setLinks(json.links);
    },
    [apiBase, buildAuthHeaders]
  );

  const transferOwnership = useCallback(
    async (targetEmail: string) => {
      const res = await fetch(`${apiBase}/transfer-ownership`, {
        method: 'POST',
        headers: buildAuthHeaders(),
        credentials: 'same-origin',
        body: JSON.stringify({ targetEmail }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        room?: CollabRoomPolicyRecord;
        members?: CollabMemberRecord[];
      };
      if (!res.ok || !json.ok) throw new Error(json.error || 'Gagal memindahkan kepemilikan.');
      if (json.room) setRoomPolicy(json.room);
      if (Array.isArray(json.members)) setMembers(json.members);
      setReloadNonce((n) => n + 1);
    },
    [apiBase, buildAuthHeaders]
  );

  const addComment = useCallback(
    async (body: string, anchor: CollabCommentAnchor) => {
      const res = await fetch(`${apiBase}/comments`, {
        method: 'POST',
        headers: buildAuthHeaders(),
        credentials: 'same-origin',
        body: JSON.stringify({
          body,
          anchor,
          shareToken: shareToken || undefined,
          guestName: guestName.trim() || undefined,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        comments?: CollabCommentRecord[];
      };
      if (!res.ok || !json.ok) throw new Error(json.error || 'Gagal mengirim komentar.');
      if (Array.isArray(json.comments)) setComments(json.comments);
    },
    [apiBase, buildAuthHeaders, guestName, shareToken]
  );

  const toggleResolveComment = useCallback(
    async (commentId: string, resolved: boolean) => {
      const res = await fetch(`${apiBase}/comments/${encodeURIComponent(commentId)}`, {
        method: 'PATCH',
        headers: buildAuthHeaders(),
        credentials: 'same-origin',
        body: JSON.stringify({
          resolved,
          shareToken: shareToken || undefined,
          guestName: guestName.trim() || undefined,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        comments?: CollabCommentRecord[];
      };
      if (!res.ok || !json.ok) throw new Error(json.error || 'Gagal memperbarui status komentar.');
      if (Array.isArray(json.comments)) setComments(json.comments);
    },
    [apiBase, buildAuthHeaders, guestName, shareToken]
  );

  const deleteComment = useCallback(
    async (commentId: string) => {
      const qs = new URLSearchParams();
      if (shareToken) qs.set('share', shareToken);
      if (guestName.trim()) qs.set('guestName', guestName.trim());
      const res = await fetch(
        `${apiBase}/comments/${encodeURIComponent(commentId)}${qs.toString() ? `?${qs.toString()}` : ''}`,
        {
          method: 'DELETE',
          headers: buildAuthHeaders(),
          credentials: 'same-origin',
        }
      );
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        comments?: CollabCommentRecord[];
      };
      if (!res.ok || !json.ok) throw new Error(json.error || 'Gagal menghapus komentar.');
      if (Array.isArray(json.comments)) setComments(json.comments);
    },
    [apiBase, buildAuthHeaders, guestName, shareToken]
  );

  const remotePeers = useMemo(
    () => participants.filter((p) => !clientId || p.clientId !== clientId),
    [participants, clientId]
  );

  return {
    connected: connectionState === 'connected',
    connectionState,
    surface,
    roomPolicy,
    deniedSummary,
    access,
    myRole: (access.role || 'viewer') as CollabUserRole,
    permissions: access.permissions,
    canEdit,
    canComment,
    canExport,
    canSyncPlayback,
    canOverrideLocks,
    canManageIam,
    canManageLinks,
    canDeleteOrTransfer,
    members,
    links,
    comments,
    activity,
    participants,
    remotePeers,
    locks,
    remoteTransport,
    followingSync,
    clientId,
    collabNotice,
    guestName,
    permissionCatalog: COLLAB_PERMISSION_CATALOG,
    broadcastState,
    sendCursorMove,
    acquireLock,
    releaseLock,
    getLockForTarget,
    isLockedByPeer,
    broadcastTransport,
    toggleFollowSync,
    submitGuestName,
    refreshRoom,
    updatePolicy,
    inviteMember,
    updateMember,
    removeMember,
    createShareLink,
    updateShareLink,
    revokeShareLink,
    transferOwnership,
    addComment,
    toggleResolveComment,
    deleteComment,
  };
}

export type StudioCollabController<T extends Record<string, unknown> = Record<string, unknown>> =
  ReturnType<typeof useStudioCollab<T>>;
