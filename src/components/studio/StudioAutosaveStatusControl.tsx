/**
 * VZ Desk-style Cloud Autosave Status & Snapshot History Control for `.vzstudio` projects.
 * Zero decorative pulsing dots, clean single-line status indicator, and 1-click revision restore.
 */
import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  BookmarkPlus,
  CheckCircle2,
  Cloud,
  CloudOff,
  Download,
  History,
  Loader2,
  RotateCcw,
  Save,
} from 'lucide-react';
import type { Language } from '../../types/converter';
import type { UseStudioCloudAutosaveHandle } from '../../utils/useStudioCloudAutosave';

interface StudioAutosaveStatusControlProps {
  autosave: UseStudioCloudAutosaveHandle;
  lang: Language;
  canEdit: boolean;
  onDownloadVzStudio?: () => void;
}

function formatShortTime(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function formatKb(bytes: number): string {
  if (!bytes || bytes < 1024) return `${Math.max(0, bytes)} B`;
  return `${(bytes / 1024).toFixed(1)} KB`;
}

export const StudioAutosaveStatusControl: React.FC<StudioAutosaveStatusControlProps> = ({
  autosave,
  lang,
  canEdit,
  onDownloadVzStudio,
}) => {
  const isId = lang === 'id';
  const [open, setOpen] = useState(false);
  const [popoverAlign, setPopoverAlign] = useState<'left' | 'right'>('right');
  const [snapshotLabel, setSnapshotLabel] = useState('');
  const [restoringRev, setRestoringRev] = useState<number | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

  const togglePopover = () => {
    const next = !open;
    if (next && containerRef.current && typeof window !== 'undefined') {
      const rect = containerRef.current.getBoundingClientRect();
      // If right-aligning a 384px popover would extend past the left edge of the viewport, align left
      setPopoverAlign(rect.right < 400 ? 'left' : 'right');
    }
    setOpen(next);
  };

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, [open]);

  const statusMeta = (() => {
    switch (autosave.status) {
      case 'hydrating':
        return {
          icon: <Loader2 className="w-3.5 h-3.5 animate-spin text-slate-400" />,
          label: isId ? 'Memuat Cloud...' : 'Loading Cloud...',
          cls: 'text-slate-600 dark:text-slate-300 border-slate-200 dark:border-[#2A303E]',
        };
      case 'saving':
        return {
          icon: <Loader2 className="w-3.5 h-3.5 animate-spin text-[#2563EB]" />,
          label: isId ? 'Menyimpan...' : 'Saving...',
          cls: 'text-[#2563EB] dark:text-blue-400 border-blue-200 dark:border-blue-500/40 bg-blue-50/60 dark:bg-blue-500/10',
        };
      case 'dirty':
        return {
          icon: <Cloud className="w-3.5 h-3.5 text-amber-500" />,
          label: isId ? 'Menunggu Simpan' : 'Unsaved',
          cls: 'text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-500/40',
        };
      case 'local-only':
        return {
          icon: <CloudOff className="w-3.5 h-3.5 text-amber-500" />,
          label: isId ? 'Draf Lokal' : 'Local Draft',
          cls: 'text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-500/40',
        };
      case 'error':
        return {
          icon: <AlertTriangle className="w-3.5 h-3.5 text-red-500" />,
          label: isId ? 'Gagal Simpan' : 'Save Error',
          cls: 'text-red-700 dark:text-red-300 border-red-200 dark:border-red-500/40',
        };
      default:
        return {
          icon: <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />,
          label:
            autosave.revision > 0
              ? isId
                ? `Tersimpan · v${autosave.revision}`
                : `Saved · v${autosave.revision}`
              : isId
                ? 'Tersimpan Cloud'
                : 'Cloud Ready',
          cls: 'text-slate-700 dark:text-slate-200 border-slate-200 dark:border-[#2A303E]',
        };
    }
  })();

  const handleSaveNamed = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit) return;
    const note = snapshotLabel.trim() || (isId ? 'Snapshot Manual' : 'Manual Snapshot');
    await autosave.saveNow({ summaryNote: note, isNamedSnapshot: true });
    setSnapshotLabel('');
  };

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        data-testid="studio-autosave-trigger"
        onClick={togglePopover}
        className={`h-8 px-2.5 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap transition-colors hover:bg-slate-50 dark:hover:bg-[#1C212C] cursor-pointer ${statusMeta.cls}`}
        title={isId ? 'Status Autosave Cloud .vzstudio & Riwayat Versi' : 'Cloud .vzstudio Autosave Status & Version History'}
      >
        {statusMeta.icon}
        <span className="tabular-nums">{statusMeta.label}</span>
      </button>

      {open && (
        <div
          role="dialog"
          aria-label={isId ? 'Autosave Cloud .vzstudio' : '.vzstudio Cloud Autosave'}
          className={`absolute ${popoverAlign === 'left' ? 'left-0' : 'right-0'} mt-2 w-80 sm:w-96 max-w-[calc(100vw-2rem)] rounded-xl border border-slate-200 dark:border-[#2A303E] bg-white dark:bg-[#13161C] shadow-2xl z-50 p-4 space-y-3.5`}
        >
          <div className="flex items-start justify-between gap-2">
            <div>
              <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
                <History className="w-4 h-4 text-[#2563EB]" />
                <span>{isId ? 'Autosave Cloud (.vzstudio)' : 'Cloud Autosave (.vzstudio)'}</span>
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                {autosave.lastSavedAt
                  ? isId
                    ? `Terakhir tersimpan ${formatShortTime(autosave.lastSavedAt)} · ${formatKb(autosave.lastSizeBytes)}`
                    : `Last saved ${formatShortTime(autosave.lastSavedAt)} · ${formatKb(autosave.lastSizeBytes)}`
                  : isId
                    ? 'Perubahan proyek otomatis tersimpan ke cloud.'
                    : 'Project changes are automatically saved to cloud.'}
              </p>
            </div>
            {autosave.revision > 0 && (
              <span className="text-[11px] font-mono text-[#2563EB] dark:text-blue-400 tabular-nums">
                v{autosave.revision}
              </span>
            )}
          </div>

          {autosave.errorMessage && (
            <p className="text-[11px] text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 rounded-lg px-2.5 py-1.5">
              {autosave.errorMessage}
            </p>
          )}

          {/* Quick Actions */}
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={!canEdit || autosave.status === 'saving'}
              onClick={() => void autosave.saveNow({ summaryNote: isId ? 'Simpan manual' : 'Manual save' })}
              data-testid="studio-autosave-save-now"
              className="flex-1 h-8 px-3 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" />
              <span>{isId ? 'Simpan Sekarang' : 'Save Now'}</span>
            </button>
            {onDownloadVzStudio && (
              <button
                type="button"
                onClick={onDownloadVzStudio}
                className="h-8 px-3 rounded-lg border border-slate-200 dark:border-[#2A303E] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#1C212C] inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>.vzstudio</span>
              </button>
            )}
          </div>

          {/* Named Snapshot Form */}
          {canEdit && (
            <form onSubmit={handleSaveNamed} className="flex items-center gap-1.5">
              <input
                type="text"
                value={snapshotLabel}
                onChange={(e) => setSnapshotLabel(e.target.value)}
                placeholder={isId ? 'Catatan snapshot (mis. Cut Final)...' : 'Snapshot note (e.g. Final Cut)...'}
                maxLength={64}
                className="flex-1 h-8 px-2.5 rounded-lg border border-slate-200 dark:border-[#2A303E] bg-slate-50 dark:bg-[#0E1117] text-xs text-slate-900 dark:text-white focus:outline-none focus:border-[#2563EB]"
              />
              <button
                type="submit"
                disabled={autosave.status === 'saving'}
                className="h-8 px-2.5 rounded-lg border border-slate-200 dark:border-[#2A303E] text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-[#2563EB] inline-flex items-center gap-1 cursor-pointer"
                title={isId ? 'Simpan Snapshot Bernama' : 'Save Named Snapshot'}
              >
                <BookmarkPlus className="w-3.5 h-3.5 text-[#2563EB]" />
                <span>{isId ? 'Tandai' : 'Pin'}</span>
              </button>
            </form>
          )}

          {/* Revision History */}
          <div className="border-t border-slate-100 dark:border-[#1E232E] pt-3 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <p className="text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                {isId ? 'Riwayat Versi Cloud' : 'Cloud Version History'} ({autosave.revisions.length})
              </p>
              {autosave.storageStats && autosave.storageStats.savedPercent > 0 && (
                <span className="text-[10px] font-medium text-emerald-700 dark:text-emerald-400 tabular-nums">
                  {isId
                    ? `Hemat ${autosave.storageStats.savedPercent}% ruang`
                    : `${autosave.storageStats.savedPercent}% space saved`}
                </span>
              )}
            </div>
            {autosave.revisions.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {isId
                  ? 'Belum ada versi tersimpan. Sunting proyek atau klik Simpan Sekarang.'
                  : 'No saved versions yet. Edit the project or click Save Now.'}
              </p>
            ) : (
              <ul className="max-h-52 overflow-y-auto space-y-1.5 pr-1">
                {autosave.revisions.map((rev) => {
                  const isCurrent = rev.revision === autosave.revision;
                  return (
                    <li
                      key={`${rev.revision}-${rev.payloadHash}`}
                      className="flex items-center justify-between gap-2 rounded-lg border border-slate-100 dark:border-[#1E232E] bg-slate-50/70 dark:bg-[#0E1117] px-2.5 py-2"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="text-[11px] font-mono font-semibold text-slate-800 dark:text-slate-100 tabular-nums">
                            v{rev.revision}
                          </span>
                          <span className="text-[11px] text-slate-700 dark:text-slate-200 truncate">
                            {rev.summaryNote || (rev.isNamedSnapshot ? 'Snapshot' : 'Autosave')}
                          </span>
                          {rev.storageTier === 'r2_cold' && (
                            <span className="text-[10px] font-medium text-slate-500 dark:text-slate-400 shrink-0">
                              · {isId ? 'Arsip' : 'Archived'}
                            </span>
                          )}
                        </div>
                        <p className="text-[10px] text-slate-500 dark:text-slate-400 tabular-nums truncate">
                          {formatShortTime(rev.savedAt)} ·{' '}
                          {rev.strategy === 'cow_delta' && typeof rev.deltaBytes === 'number' && rev.deltaBytes > 0
                            ? `${isId ? 'Ubah' : 'Diff'} ${formatKb(rev.deltaBytes)}`
                            : formatKb(rev.sizeBytes)}{' '}
                          · {rev.actorName}
                        </p>
                      </div>
                      {!isCurrent && canEdit ? (
                        <button
                          type="button"
                          disabled={restoringRev !== null}
                          onClick={async () => {
                            setRestoringRev(rev.revision);
                            await autosave.restoreRevision(rev.revision);
                            setRestoringRev(null);
                          }}
                          className="h-7 px-2 rounded-md border border-slate-200 dark:border-[#2A303E] text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:border-[#2563EB] hover:text-[#2563EB] inline-flex items-center gap-1 shrink-0 cursor-pointer"
                        >
                          <RotateCcw className="w-3 h-3" />
                          <span>{restoringRev === rev.revision ? '...' : isId ? 'Pulihkan' : 'Restore'}</span>
                        </button>
                      ) : (
                        <span className="text-[10px] font-medium text-emerald-600 dark:text-emerald-400 shrink-0">
                          {isId ? 'Aktif' : 'Current'}
                        </span>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
