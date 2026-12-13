/**
 * Clean Editorial Version History Modal for VZ Photo Boards
 * Lets users inspect curation changes, pin named snapshots, see storage savings
 * in plain human language, and restore any prior board revision in 1 click.
 */
import React, { useState } from 'react';
import { BookmarkPlus, History, Loader2, RotateCcw, X } from 'lucide-react';
import type { Language } from '../../types/converter';
import type { CowStorageStats, StudioAutosaveRevisionSummary } from '../../types/studio';

interface PhotoVersionHistoryModalProps {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  lang: Language;
  revisions: StudioAutosaveRevisionSummary[];
  storageStats: CowStorageStats | null;
  loading: boolean;
  onCreateSnapshot: (note: string) => Promise<void>;
  onRestoreRevision: (rev: number) => Promise<void>;
}

function formatDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString([], {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatBytesShort(bytes: number): string {
  if (!bytes || bytes < 1024) return `${Math.max(0, bytes)} B`;
  return `${(bytes / 1024).toFixed(1)} KB`;
}

export const PhotoVersionHistoryModal: React.FC<PhotoVersionHistoryModalProps> = ({
  isOpen,
  onClose,
  title,
  lang,
  revisions,
  storageStats,
  loading,
  onCreateSnapshot,
  onRestoreRevision,
}) => {
  const isId = lang === 'id';
  const [note, setNote] = useState('');
  const [busyAction, setBusyAction] = useState<string | null>(null);

  if (!isOpen) return null;

  const latestRevision = revisions[0]?.revision ?? 1;

  const handleSaveSnapshot = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyAction('snapshot');
    await onCreateSnapshot(note.trim() || (isId ? 'Snapshot Kurasi' : 'Curation Snapshot'));
    setNote('');
    setBusyAction(null);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={isId ? 'Riwayat Versi Papan Foto' : 'Photo Board Version History'}
      className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-4"
    >
      <div className="w-full max-w-lg rounded-2xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#13161C] shadow-2xl overflow-hidden flex flex-col max-h-[85vh]">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-[#232732] flex items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <History className="w-4 h-4 text-[#E11D48]" />
              <span>{isId ? 'Riwayat Versi Papan' : 'Board Version History'}</span>
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
              {title}
              {storageStats && storageStats.savedPercent > 0 && (
                <>
                  {' '}
                  ·{' '}
                  <span className="text-emerald-700 dark:text-emerald-400 font-medium">
                    {isId
                      ? `Hemat ${storageStats.savedPercent}% ruang`
                      : `${storageStats.savedPercent}% space saved`}
                  </span>
                </>
              )}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={isId ? 'Tutup riwayat versi' : 'Close version history'}
            className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-[#1E232E] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 overflow-y-auto">
          <form onSubmit={handleSaveSnapshot} className="flex items-center gap-2">
            <input
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              maxLength={64}
              placeholder={
                isId
                  ? 'Catatan snapshot baru (mis. Kurasi Utama)...'
                  : 'Snapshot note (e.g. Main Selection)...'
              }
              className="flex-1 h-9 px-3 rounded-lg border border-slate-200 dark:border-[#2A303E] bg-slate-50 dark:bg-[#0E1117] text-xs text-slate-900 dark:text-white focus:outline-none focus:border-[#E11D48]"
            />
            <button
              type="submit"
              disabled={busyAction !== null}
              className="h-9 px-3 rounded-lg bg-[#E11D48] hover:bg-[#BE123C] disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              {busyAction === 'snapshot' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <BookmarkPlus className="w-3.5 h-3.5" />
              )}
              <span>{isId ? 'Tandai Versi' : 'Pin Version'}</span>
            </button>
          </form>

          {loading ? (
            <div className="py-8 flex items-center justify-center text-xs text-slate-500 gap-2">
              <Loader2 className="w-4 h-4 animate-spin text-[#E11D48]" />
              <span>{isId ? 'Memuat riwayat versi...' : 'Loading version history...'}</span>
            </div>
          ) : revisions.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400 py-6 text-center">
              {isId
                ? 'Belum ada riwayat perubahan untuk papan ini. Tambahkan atau hapus pin untuk merekam versi.'
                : 'No edit history yet. Add or remove pins to record versions.'}
            </p>
          ) : (
            <ul className="space-y-2">
              {revisions.map((rev) => {
                const isCurrent = rev.revision === latestRevision;
                return (
                  <li
                    key={`${rev.revision}-${rev.payloadHash}`}
                    className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 dark:border-[#232732] bg-slate-50/70 dark:bg-[#0E1117] px-3.5 py-2.5"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono text-xs font-semibold text-slate-900 dark:text-white tabular-nums">
                          v{rev.revision}
                        </span>
                        <span className="text-xs font-medium text-slate-700 dark:text-slate-200 truncate">
                          {rev.summaryNote || (isId ? 'Pembaruan papan' : 'Board update')}
                        </span>
                        {rev.storageTier === 'r2_cold' && (
                          <span className="text-[10px] font-medium text-slate-500 dark:text-slate-400 shrink-0">
                            · {isId ? 'Arsip' : 'Archived'}
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums mt-0.5 truncate">
                        {formatDateTime(rev.savedAt)} ·{' '}
                        {rev.strategy === 'cow_delta' && typeof rev.deltaBytes === 'number' && rev.deltaBytes > 0
                          ? `${isId ? 'Ubah' : 'Diff'} ${formatBytesShort(rev.deltaBytes)}`
                          : formatBytesShort(rev.sizeBytes)}{' '}
                        · {rev.actorName}
                      </p>
                    </div>

                    {isCurrent ? (
                      <span className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 shrink-0">
                        {isId ? 'Aktif' : 'Current'}
                      </span>
                    ) : (
                      <button
                        type="button"
                        disabled={busyAction !== null}
                        onClick={async () => {
                          setBusyAction(`restore-${rev.revision}`);
                          await onRestoreRevision(rev.revision);
                          setBusyAction(null);
                        }}
                        className="h-8 px-2.5 rounded-lg border border-slate-200 dark:border-[#2A303E] hover:border-[#E11D48] hover:text-[#E11D48] text-xs font-medium text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
                      >
                        {busyAction === `restore-${rev.revision}` ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <RotateCcw className="w-3.5 h-3.5" />
                        )}
                        <span>{isId ? 'Pulihkan' : 'Restore'}</span>
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
};
