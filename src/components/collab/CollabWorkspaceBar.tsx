/**
 * Collaborative Workspace Bar, Live Multi-User Cursors Overlay, and Guest/Access Gate.
 * Strictly follows single-elevation surface discipline, zero-pill metadata text,
 * and WCAG AA dual-theme contrast across VZ Studio (blue accent) and VZ Photo (rose/crimson accent).
 */
import React, { useState } from 'react';
import {
  Lock,
  MessageSquare,
  Radio,
  Share2,
  ShieldAlert,
  UserCheck,
  Users,
} from 'lucide-react';
import type { Language } from '../../types/converter';
import {
  ROLE_LABELS,
  type CollabCommentRecord,
  type CollabPresenceUser,
  type CollabRoomKind,
} from '../../utils/collabAccessPolicy';
import type { StudioCollabController } from '../../utils/useStudioCollab';

interface CollabWorkspaceBarProps {
  collab: StudioCollabController<Record<string, unknown>>;
  kind: CollabRoomKind;
  lang: Language;
  accent?: 'studio' | 'photo';
  onOpenShareModal: () => void;
  onOpenCommentsDrawer: () => void;
}

export const CollabWorkspaceBar: React.FC<CollabWorkspaceBarProps> = ({
  collab,
  kind,
  lang,
  accent = 'studio',
  onOpenShareModal,
  onOpenCommentsDrawer,
}) => {
  const isId = lang === 'id';
  const openCommentsCount = collab.comments.filter((c) => !c.resolved).length;
  const roleLabel = ROLE_LABELS[collab.myRole]?.[lang] || collab.myRole;
  const supportsPlaybackSync = kind === 'multimedia' || kind === 'mixer';
  const peerLocksCount = collab.locks.filter((l) => !collab.clientId || l.clientId !== collab.clientId).length;

  const primaryBtnClass =
    accent === 'photo'
      ? 'bg-rose-600 hover:bg-rose-700 text-white'
      : 'bg-blue-600 hover:bg-blue-700 text-white';

  return (
    <div className="flex flex-wrap items-center gap-3">
      {/* Stacked live collaborator avatars */}
      <div className="flex items-center gap-2">
        <div className="flex -space-x-1.5" aria-label={isId ? 'Pengguna aktif' : 'Active users'}>
          {collab.participants.slice(0, 4).map((p) => (
            <span
              key={p.clientId}
              title={`${p.name} · ${ROLE_LABELS[p.role]?.[lang] || p.role}${p.isGuest ? (isId ? ' (Tamu)' : ' (Guest)') : ''}`}
              style={{ backgroundColor: p.color }}
              className="inline-flex h-7 w-7 items-center justify-center rounded-full border-2 border-white dark:border-slate-900 text-[11px] font-semibold text-white select-none"
            >
              {p.name.slice(0, 1).toUpperCase()}
            </span>
          ))}
          {collab.participants.length > 4 && (
            <span className="inline-flex h-7 w-7 items-center justify-center rounded-full border-2 border-white dark:border-slate-900 bg-slate-200 dark:bg-slate-700 text-[11px] font-mono tabular-nums font-semibold text-slate-800 dark:text-slate-100">
              +{collab.participants.length - 4}
            </span>
          )}
        </div>

        {/* Clean unboxed metadata (zero pills) */}
        <div className="hidden xl:flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300 whitespace-nowrap">
          <span className="font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100">
            {Math.max(1, collab.participants.length)}
          </span>
          <span>{isId ? 'aktif' : 'online'}</span>
          <span aria-hidden="true" className="text-slate-400">
            ·
          </span>
          <span className="font-medium text-slate-800 dark:text-slate-200">{roleLabel}</span>
          {collab.connectionState === 'reconnecting' && (
            <>
              <span aria-hidden="true" className="text-slate-400">
                ·
              </span>
              <span className="text-amber-600 dark:text-amber-400">
                {isId ? 'Menyambung ulang...' : 'Reconnecting...'}
              </span>
            </>
          )}
          {peerLocksCount > 0 && (
            <>
              <span aria-hidden="true" className="text-slate-400">
                ·
              </span>
              <span className="text-amber-700 dark:text-amber-400 font-mono tabular-nums">
                {peerLocksCount} {isId ? 'terkunci' : 'locked'}
              </span>
            </>
          )}
        </div>
      </div>

      {/* Shared playback / mixer sync toggle (Multimedia & Mixer only) */}
      {supportsPlaybackSync && (
        <button
          type="button"
          onClick={() => collab.toggleFollowSync()}
          title={
            isId
              ? 'Ikuti posisi playhead dan kontrol transport kolaborator secara real-time'
              : 'Follow collaborator playhead and transport controls in real time'
          }
          className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
            collab.followingSync
              ? 'border-emerald-600 bg-emerald-600 text-white'
              : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700'
          }`}
        >
          <Radio className="h-3.5 w-3.5" />
          <span>
            {collab.followingSync
              ? isId
                ? 'Sinkronisasi Aktif'
                : 'Sync Active'
              : isId
                ? 'Sinkron Playback'
                : 'Sync Playback'}
          </span>
        </button>
      )}

      {/* Anchored Comments & Activity Drawer trigger */}
      <button
        type="button"
        onClick={onOpenCommentsDrawer}
        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors whitespace-nowrap shrink-0"
      >
        <MessageSquare className="h-3.5 w-3.5" />
        <span>{isId ? 'Komentar' : 'Comments'}</span>
        {openCommentsCount > 0 && (
          <span className="font-mono tabular-nums text-[11px] font-semibold text-blue-600 dark:text-blue-400">
            ({openCommentsCount})
          </span>
        )}
      </button>

      {/* Share & Role Access Modal trigger */}
      <button
        type="button"
        onClick={onOpenShareModal}
        className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${primaryBtnClass}`}
      >
        <Share2 className="h-3.5 w-3.5" />
        <span>{isId ? 'Bagikan & Akses' : 'Share & Access'}</span>
      </button>
    </div>
  );
};

interface CollabCursorsOverlayProps {
  peers: CollabPresenceUser[];
  designComments?: CollabCommentRecord[];
  onSelectComment?: (comment: CollabCommentRecord) => void;
}

export const CollabCursorsOverlay: React.FC<CollabCursorsOverlayProps> = ({
  peers,
  designComments = [],
  onSelectComment,
}) => {
  const visiblePeers = peers.filter((p) => p.cursorVisible);

  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden z-20">
      {/* Remote live cursors */}
      {visiblePeers.map((peer) => (
        <div
          key={peer.clientId}
          style={{
            transform: `translate3d(${peer.cursorX}%, ${peer.cursorY}%, 0)`,
            left: 0,
            top: 0,
          }}
          className="absolute w-full h-full transition-transform duration-75 ease-out"
        >
          <div className="inline-flex flex-col items-start">
            <svg
              width="16"
              height="16"
              viewBox="0 0 16 16"
              fill="none"
              className="drop-shadow-sm"
            >
              <path
                d="M1 1L6.2 14.2L8.5 8.8L14 6.5L1 1Z"
                fill={peer.color}
                stroke="#FFFFFF"
                strokeWidth="1.2"
              />
            </svg>
            <span
              style={{ backgroundColor: peer.color }}
              className="ml-3 -mt-0.5 rounded px-1.5 py-0.5 text-[10px] font-semibold text-white shadow-sm whitespace-nowrap"
            >
              {peer.name}
            </span>
          </div>
        </div>
      ))}

      {/* Design Canvas Anchored Comment Pins */}
      {designComments
        .filter((c) => !c.resolved && c.anchor.kind === 'design')
        .map((cmt, idx) => {
          if (cmt.anchor.kind !== 'design') return null;
          return (
            <button
              key={cmt.id}
              type="button"
              onClick={() => onSelectComment?.(cmt)}
              title={`${cmt.authorName}: ${cmt.body}`}
              style={{
                left: `${cmt.anchor.xPct}%`,
                top: `${cmt.anchor.yPct}%`,
                backgroundColor: cmt.authorColor || '#2563EB',
              }}
              className="pointer-events-auto absolute -translate-x-1/2 -translate-y-1/2 flex h-6 w-6 items-center justify-center rounded-full border-2 border-white text-[11px] font-mono font-bold text-white shadow-md hover:scale-110 transition-transform"
            >
              {idx + 1}
            </button>
          );
        })}
    </div>
  );
};

interface CollabAccessGateOverlayProps {
  collab: StudioCollabController<Record<string, unknown>>;
  lang: Language;
  onOpenAuth?: () => void;
}

export const CollabAccessGateOverlay: React.FC<CollabAccessGateOverlayProps> = ({
  collab,
  lang,
  onOpenAuth,
}) => {
  const isId = lang === 'id';
  const [nameInput, setNameInput] = useState(collab.guestName || '');
  const [nameError, setNameError] = useState<string | null>(null);

  // 1. Access Denied Gate (private / restricted / invalid link)
  if (collab.connectionState === 'denied' && !collab.access.allowed) {
    const reason = collab.access.reason;
    const heading =
      reason === 'invalid_or_expired_link'
        ? isId
          ? 'Tautan Berbagi Tidak Valid atau Kedaluwarsa'
          : 'Share Link Invalid or Expired'
        : reason === 'restricted_not_invited'
          ? isId
            ? 'Akses Ruang Terbatas'
            : 'Restricted Room Access'
          : isId
            ? 'Ruang Privat — Masuk untuk Melanjutkan'
            : 'Private Room — Sign In Required';

    const desc =
      reason === 'invalid_or_expired_link'
        ? isId
          ? 'Tautan ini mungkin sudah diputar ulang, dicabut, atau melewati masa berlaku oleh Pemilik ruang.'
          : 'This link may have been rotated, revoked, or expired by the room owner.'
        : isId
          ? 'Hanya Pemilik, anggota Akun VZ yang diundang, atau pemegang tautan rahasia aktif yang dapat membuka ruang ini.'
          : 'Only the Owner, invited VZ Account members, or holders of an active share link can access this room.';

    return (
      <div className="mx-auto my-12 max-w-lg rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 text-center">
        <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-xl bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-400">
          <ShieldAlert className="h-6 w-6" />
        </div>
        <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">{heading}</h2>
        <p className="mt-2 text-sm text-slate-600 dark:text-slate-400 leading-relaxed">{desc}</p>
        {collab.deniedSummary?.title && (
          <p className="mt-3 text-xs text-slate-500 dark:text-slate-400">
            {collab.deniedSummary.title} · {collab.deniedSummary.visibility}
          </p>
        )}
        <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
          {onOpenAuth && (
            <button
              type="button"
              onClick={onOpenAuth}
              className="inline-flex items-center gap-2 rounded-lg bg-blue-600 hover:bg-blue-700 px-4 py-2 text-sm font-semibold text-white transition-colors"
            >
              <UserCheck className="h-4 w-4" />
              <span>{isId ? 'Masuk dengan Akun VZ' : 'Sign In with VZ Account'}</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => collab.refreshRoom()}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-200 dark:border-slate-700 px-4 py-2 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
          >
            <span>{isId ? 'Coba Muat Ulang' : 'Retry'}</span>
          </button>
        </div>
      </div>
    );
  }

  // 2. Guest Display Name Prompt (Unlisted Commenter/Editor Link without login)
  if (collab.access.allowed && collab.access.requiresGuestName) {
    const roleText = ROLE_LABELS[collab.myRole]?.[lang] || collab.myRole;
    const handleSubmit = (e: React.FormEvent) => {
      e.preventDefault();
      if (nameInput.trim().length < 2) {
        setNameError(isId ? 'Masukkan minimal 2 karakter nama tampilan.' : 'Enter at least 2 characters.');
        return;
      }
      setNameError(null);
      collab.submitGuestName(nameInput);
    };

    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-xs">
        <div className="w-full max-w-md rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 shadow-xl">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400">
              <Users className="h-5 w-5" />
            </div>
            <div>
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                {isId ? 'Gabung sebagai Tamu Kolaborator' : 'Join as Guest Collaborator'}
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {isId ? `Peran tautan: ${roleText}` : `Link role: ${roleText}`}
              </p>
            </div>
          </div>

          <p className="mt-4 text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
            {isId
              ? 'Masukkan nama tampilan agar rekan di ruang ini dapat mengenali kursor, kunci suntingan, dan komentar Anda.'
              : 'Enter a display name so teammates in this room can recognize your cursor, locks, and comments.'}
          </p>

          <form onSubmit={handleSubmit} className="mt-4 space-y-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                {isId ? 'Nama Tampilan Tamu' : 'Guest Display Name'}
              </label>
              <input
                type="text"
                value={nameInput}
                onChange={(e) => setNameInput(e.target.value)}
                placeholder={isId ? 'Contoh: Raka (Desainer)' : 'Example: Alex (Designer)'}
                maxLength={48}
                autoFocus
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:border-blue-500 focus:outline-none"
              />
              {nameError && <p className="mt-1 text-xs text-rose-600 dark:text-rose-400">{nameError}</p>}
            </div>

            <div className="flex items-center justify-between gap-2 pt-2">
              {onOpenAuth ? (
                <button
                  type="button"
                  onClick={onOpenAuth}
                  className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline"
                >
                  {isId ? 'Atau masuk Akun VZ' : 'Or sign in with VZ Account'}
                </button>
              ) : (
                <span />
              )}
              <button
                type="submit"
                className="rounded-lg bg-blue-600 hover:bg-blue-700 px-4 py-2 text-sm font-semibold text-white transition-colors"
              >
                {isId ? 'Masuk ke Ruang' : 'Enter Room'}
              </button>
            </div>
          </form>
        </div>
      </div>
    );
  }

  // 3. Transient rejection / lock notice banner (non-blocking)
  if (collab.collabNotice) {
    return (
      <div className="fixed bottom-5 right-5 z-40 flex items-center gap-2 rounded-lg border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-slate-900 px-4 py-2.5 text-xs font-medium text-amber-900 dark:text-amber-300 shadow-lg">
        <Lock className="h-3.5 w-3.5 shrink-0" />
        <span>{collab.collabNotice}</span>
      </div>
    );
  }

  return null;
};
