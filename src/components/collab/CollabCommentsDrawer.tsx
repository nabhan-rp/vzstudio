/**
 * Anchored Comments & Chronological Activity Drawer for VZ Studio (Desain, Multimedia, Mixer) & VZ Photo Boards.
 * Supports pinning comments to canvas coordinates, timeline timecodes, mixer decks, or board photos.
 */
import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  MapPin,
  MessageSquare,
  RotateCcw,
  Send,
  Trash2,
  X,
} from 'lucide-react';
import type { Language } from '../../types/converter';
import {
  ROLE_LABELS,
  type CollabCommentAnchor,
  type CollabCommentRecord,
} from '../../utils/collabAccessPolicy';
import type { StudioCollabController } from '../../utils/useStudioCollab';

interface CollabCommentsDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  collab: StudioCollabController<Record<string, unknown>>;
  lang: Language;
  defaultAnchor: CollabCommentAnchor;
  anchorLabel: string;
  onJumpToAnchor?: (anchor: CollabCommentAnchor) => void;
}

function formatAnchorSummary(anchor: CollabCommentAnchor, isId: boolean): string {
  if (anchor.kind === 'design') {
    const pos = `${Math.round(anchor.xPct)}%, ${Math.round(anchor.yPct)}%`;
    return anchor.layerName ? `${anchor.layerName} · ${pos}` : `${isId ? 'Kanvas' : 'Canvas'} ${pos}`;
  }
  if (anchor.kind === 'multimedia') {
    const sec = Math.max(0, anchor.timeSec || 0);
    const m = Math.floor(sec / 60);
    const s = (sec % 60).toFixed(1).padStart(4, '0');
    return anchor.clipName ? `${m}:${s} · ${anchor.clipName}` : `Timeline ${m}:${s}`;
  }
  if (anchor.kind === 'mixer') {
    const deckTxt = anchor.deck === 'master' ? 'Master' : `Deck ${anchor.deck}`;
    return anchor.bpm ? `${deckTxt} · ${anchor.bpm} BPM` : deckTxt;
  }
  return anchor.photoTitle ? `${isId ? 'Foto' : 'Photo'}: ${anchor.photoTitle}` : isId ? 'Papan Kurasi' : 'Board';
}

function formatShortTime(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

export const CollabCommentsDrawer: React.FC<CollabCommentsDrawerProps> = ({
  isOpen,
  onClose,
  collab,
  lang,
  defaultAnchor,
  anchorLabel,
  onJumpToAnchor,
}) => {
  const isId = lang === 'id';
  const [tab, setTab] = useState<'comments' | 'activity'>('comments');
  const [filter, setFilter] = useState<'open' | 'resolved' | 'all'>('open');
  const [draft, setDraft] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const filteredComments = useMemo(() => {
    if (filter === 'open') return collab.comments.filter((c) => !c.resolved);
    if (filter === 'resolved') return collab.comments.filter((c) => c.resolved);
    return collab.comments;
  }, [collab.comments, filter]);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft.trim() || !collab.canComment) return;
    setSubmitting(true);
    setErrorMsg(null);
    try {
      await collab.addComment(draft.trim(), defaultAnchor);
      setDraft('');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal mengirim komentar.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-950/40 backdrop-blur-[1px]">
      <aside
        aria-label={isId ? 'Panel Komentar dan Aktivitas' : 'Comments and Activity Panel'}
        className="flex h-full w-full max-w-md flex-col border-l border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl"
      >
        {/* Drawer Header */}
        <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 px-5 py-4">
          <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800">
            <button
              type="button"
              onClick={() => setTab('comments')}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 text-xs font-medium transition-colors ${
                tab === 'comments'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              <MessageSquare className="h-3.5 w-3.5" />
              <span>{isId ? 'Komentar' : 'Comments'}</span>
              <span className="font-mono tabular-nums text-[11px]">({collab.comments.length})</span>
            </button>
            <button
              type="button"
              onClick={() => setTab('activity')}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 text-xs font-medium transition-colors ${
                tab === 'activity'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              <Clock className="h-3.5 w-3.5" />
              <span>{isId ? 'Aktivitas' : 'Activity'}</span>
            </button>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label={isId ? 'Tutup panel' : 'Close drawer'}
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Tab 1: Anchored Comments */}
        {tab === 'comments' && (
          <>
            {/* Filter Controls */}
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 px-5 py-2.5">
              <div className="flex items-center gap-1">
                {(['open', 'resolved', 'all'] as const).map((f) => (
                  <button
                    key={f}
                    type="button"
                    onClick={() => setFilter(f)}
                    className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                      filter === f
                        ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900'
                        : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    {f === 'open'
                      ? isId
                        ? 'Terbuka'
                        : 'Open'
                      : f === 'resolved'
                        ? isId
                          ? 'Selesai'
                          : 'Resolved'
                        : isId
                          ? 'Semua'
                          : 'All'}
                  </button>
                ))}
              </div>
              <span className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                {filteredComments.length} {isId ? 'item' : 'items'}
              </span>
            </div>

            {/* Comment List */}
            <div className="flex-1 overflow-y-auto divide-y divide-slate-200 dark:divide-slate-800 px-5">
              {filteredComments.length === 0 ? (
                <div className="py-12 text-center">
                  <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
                    {isId ? 'Belum ada komentar di filter ini.' : 'No comments in this view yet.'}
                  </p>
                  <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                    {isId
                      ? 'Tambahkan komentar berjangkar pada posisi aktif menggunakan formulir di bawah.'
                      : 'Pin a comment to the current workspace target using the form below.'}
                  </p>
                </div>
              ) : (
                filteredComments.map((cmt: CollabCommentRecord) => (
                  <div key={cmt.id} className="py-4 space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          style={{ backgroundColor: cmt.authorColor || '#2563EB' }}
                          className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold text-white"
                        >
                          {cmt.authorName.slice(0, 1).toUpperCase()}
                        </span>
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                            {cmt.authorName}
                          </p>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400">
                            {ROLE_LABELS[cmt.authorRole]?.[lang] || cmt.authorRole} ·{' '}
                            <span className="font-mono tabular-nums">{formatShortTime(cmt.createdAt)}</span>
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        {collab.canComment && (
                          <button
                            type="button"
                            title={cmt.resolved ? (isId ? 'Buka kembali' : 'Reopen') : (isId ? 'Tandai selesai' : 'Resolve')}
                            onClick={() => void collab.toggleResolveComment(cmt.id, !cmt.resolved)}
                            className={`rounded-md p-1 transition-colors ${
                              cmt.resolved
                                ? 'text-emerald-600 hover:bg-emerald-50 dark:hover:bg-emerald-950/40'
                                : 'text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-emerald-600'
                            }`}
                          >
                            {cmt.resolved ? <RotateCcw className="h-3.5 w-3.5" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
                          </button>
                        )}
                        {collab.canManageIam && (
                          <button
                            type="button"
                            title={isId ? 'Hapus komentar' : 'Delete comment'}
                            onClick={() => void collab.deleteComment(cmt.id)}
                            className="rounded-md p-1 text-slate-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 hover:text-rose-600"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Anchor Jump Button */}
                    <button
                      type="button"
                      onClick={() => onJumpToAnchor?.(cmt.anchor)}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:underline"
                    >
                      <MapPin className="h-3 w-3 shrink-0" />
                      <span className="font-mono tabular-nums">{formatAnchorSummary(cmt.anchor, isId)}</span>
                    </button>

                    <p
                      className={`text-sm leading-relaxed ${
                        cmt.resolved
                          ? 'text-slate-500 dark:text-slate-400 line-through'
                          : 'text-slate-800 dark:text-slate-200'
                      }`}
                    >
                      {cmt.body}
                    </p>
                  </div>
                ))
              )}
            </div>

            {/* Composer */}
            <div className="border-t border-slate-200 dark:border-slate-800 p-4 bg-slate-50/70 dark:bg-slate-950/60">
              {collab.canComment ? (
                <form onSubmit={handleSubmit} className="space-y-2.5">
                  <div className="flex items-center gap-1.5 text-[11px] text-slate-600 dark:text-slate-400">
                    <MapPin className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
                    <span className="truncate">
                      {isId ? 'Jangkar aktif:' : 'Active anchor:'}{' '}
                      <span className="font-mono tabular-nums font-medium text-slate-800 dark:text-slate-200">
                        {anchorLabel}
                      </span>
                    </span>
                  </div>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={draft}
                      onChange={(e) => setDraft(e.target.value)}
                      maxLength={1000}
                      placeholder={isId ? 'Tulis catatan atau masukan...' : 'Write a note or review comment...'}
                      className="flex-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:border-blue-500 focus:outline-none"
                    />
                    <button
                      type="submit"
                      disabled={submitting || !draft.trim()}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 px-3.5 py-2 text-xs font-semibold text-white whitespace-nowrap"
                    >
                      <Send className="h-3.5 w-3.5" />
                      <span>{isId ? 'Kirim' : 'Send'}</span>
                    </button>
                  </div>
                  {errorMsg && <p className="text-xs text-rose-600 dark:text-rose-400">{errorMsg}</p>}
                </form>
              ) : (
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {isId
                    ? 'Anda masuk dengan peran Viewer (hanya baca). Minta peran Commenter atau Editor untuk menambahkan komentar.'
                    : 'You have Viewer (read-only) access. Request Commenter or Editor role to post comments.'}
                </p>
              )}
            </div>
          </>
        )}

        {/* Tab 2: Chronological Activity Log */}
        {tab === 'activity' && (
          <div className="flex-1 overflow-y-auto divide-y divide-slate-200 dark:divide-slate-800 px-5">
            {collab.activity.length === 0 ? (
              <p className="py-12 text-center text-xs text-slate-500 dark:text-slate-400">
                {isId ? 'Belum ada catatan aktivitas di ruang ini.' : 'No activity logged in this room yet.'}
              </p>
            ) : (
              collab.activity.map((entry) => (
                <div key={entry.id} className="py-3.5 space-y-1">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {entry.actorName}
                    </span>
                    <span className="font-mono tabular-nums text-[11px] text-slate-500 dark:text-slate-400 shrink-0">
                      {formatShortTime(entry.createdAt)}
                    </span>
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">{entry.summary}</p>
                </div>
              ))
            )}
          </div>
        )}
      </aside>
    </div>
  );
};
