import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Clock,
  Download,
  Flame,
  History,
  Loader2,
  Lock,
  RefreshCw,
  Search,
  Share2,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { COPY } from '../data/i18n';
import type { Language, QueueStatusResponse, ServerConversionJob } from '../types/converter';
import { formatBytes } from '../utils/browserMediaEngine';
import { formatEtaLabel } from '../utils/containerPoolScheduler';
import {
  computeShareRetentionState,
  isShareExpired,
} from '../utils/shareLinkConfig';
import { inferJobRetentionPolicy } from '../utils/retentionPolicy';
import { CloudPoolCapacityPanel } from './CloudPoolCapacityPanel';

interface JobsHistoryViewProps {
  lang: Language;
  jobs: ServerConversionJob[];
  queueStatus: QueueStatusResponse | null;
  loading: boolean;
  isAuthenticated?: boolean;
  hasLegacyAccountLink?: boolean;
  recoveredLegacyCount?: number;
  sessionNotice?: string | null;
  onRefresh: () => Promise<void>;
  onDeleteJob: (id: string, mode?: 'full' | 'files_only') => Promise<void>;
  onShareJob: (jobId: string) => Promise<void>;
  onDownloadJob?: (job: ServerConversionJob) => Promise<void>;
}

export const JobsHistoryView: React.FC<JobsHistoryViewProps> = ({
  lang,
  jobs,
  queueStatus,
  loading,
  isAuthenticated = false,
  hasLegacyAccountLink = false,
  recoveredLegacyCount = 0,
  sessionNotice = null,
  onRefresh,
  onDeleteJob,
  onShareJob,
  onDownloadJob,
}) => {
  const t = COPY[lang];
  const [sourceFilter, setSourceFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [searchText, setSearchText] = useState('');
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [confirmPurgeId, setConfirmPurgeId] = useState<string | null>(null);
  const [purgingId, setPurgingId] = useState<string | null>(null);
  const [purgeBanner, setPurgeBanner] = useState<string | null>(null);

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 15_000);
    return () => window.clearInterval(timer);
  }, []);

  const filtered = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    return jobs.filter((job) => {
      if (sourceFilter !== 'all' && job.sourceApp !== sourceFilter) return false;
      if (statusFilter !== 'all' && job.status !== statusFilter) return false;
      if (!q) return true;
      return (
        job.inputFileName.toLowerCase().includes(q) ||
        job.sourceFormat.toLowerCase().includes(q) ||
        job.targetFormat.toLowerCase().includes(q) ||
        job.id.toLowerCase().includes(q) ||
        (job.notes || '').toLowerCase().includes(q)
      );
    });
  }, [jobs, sourceFilter, statusFilter, searchText]);

  const statusTone: Record<ServerConversionJob['status'], string> = {
    completed: 'text-emerald-700 dark:text-emerald-400',
    offloaded: 'text-amber-700 dark:text-amber-400',
    processing: 'text-[#2563EB] dark:text-blue-400',
    queued: 'text-slate-600 dark:text-slate-400',
    failed: 'text-red-600 dark:text-red-400',
  };

  const handleConfirmPurgeNow = async (job: ServerConversionJob) => {
    setPurgingId(job.id);
    setConfirmPurgeId(null);
    try {
      await onDeleteJob(job.id, 'full');
      setPurgeBanner(
        lang === 'id'
          ? `Berkas "${job.inputFileName}" & tautan berbaginya telah dihapus permanen dari server.`
          : `File "${job.inputFileName}" and its share links were permanently deleted from the server.`
      );
      window.setTimeout(() => setPurgeBanner(null), 5000);
    } finally {
      setPurgingId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div className="space-y-1">
          <p className="font-mono text-xs text-[#2563EB] dark:text-blue-400">
            {lang === 'id'
              ? 'Retensi Dinamis · 1 Jam (Berkas Ringan) · 3 Jam (Media/Arsip Besar) · Hapus Permanen Kapan Saja'
              : 'Tiered Retention · 1h (Lightweight Files) · 3h (Media/Large Archives) · Instant Permanent Delete'}
          </p>
          <h1 className="font-display font-bold text-2xl text-slate-900 dark:text-slate-100">
            {t.navItems.jobs}
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            {lang === 'id'
              ? 'Pantau riwayat konversi, sisa masa simpan berkas, dan hapus berkas permanen seketika setelah diunduh demi privasi maksimal.'
              : 'Track conversion history, remaining file retention timers, and permanently delete files immediately after download.'}
          </p>
          <p className="inline-flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400 pt-0.5">
            <Lock className="w-3.5 h-3.5 text-[#2563EB] dark:text-blue-400 shrink-0" />
            <span>
              {isAuthenticated
                ? lang === 'id'
                  ? 'Riwayat terisolasi khusus akun ini · Langsung dibersihkan saat keluar atau ganti akun.'
                  : 'History is strictly isolated to this account · Cleared immediately on sign-out or account switch.'
                : lang === 'id'
                  ? 'Sesi tamu terisolasi · Hanya terlihat di browser ini dan langsung hilang saat keluar atau ganti akun.'
                  : 'Isolated guest session · Visible only in this browser and cleared immediately on sign-out.'}
            </span>
          </p>
        </div>

        <button
          type="button"
          disabled={loading}
          onClick={onRefresh}
          className="inline-flex items-center gap-2 h-9 px-3.5 rounded-lg border border-slate-200 dark:border-[#2A303E] bg-white dark:bg-[#13161C] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#1C212B] self-start sm:self-auto cursor-pointer whitespace-nowrap"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>{lang === 'id' ? 'Muat Ulang' : 'Refresh'}</span>
        </button>
      </div>

      {isAuthenticated && (recoveredLegacyCount > 0 || hasLegacyAccountLink) ? (
        <div
          role="status"
          data-testid="legacy-account-recovered-banner"
          className="rounded-xl border border-emerald-200 dark:border-emerald-500/30 bg-emerald-50/70 dark:bg-emerald-500/10 px-4 py-3 flex items-center gap-2.5 text-xs text-emerald-800 dark:text-emerald-300"
        >
          <History className="w-4 h-4 shrink-0" />
          <span>
            {recoveredLegacyCount > 0
              ? lang === 'id'
                ? `${recoveredLegacyCount} riwayat dari Akun VZ Lama telah terhubung dan dipulihkan ke akun ini.`
                : `${recoveredLegacyCount} historical records from your Legacy VZ Account have been linked and recovered.`
              : lang === 'id'
                ? 'Akun VZ Lama terhubung · Riwayat konversi sebelumnya disinkronkan otomatis ke akun ini.'
                : 'Legacy VZ Account linked · Previous conversion history is automatically synchronized.'}
          </span>
        </div>
      ) : null}

      {sessionNotice ? (
        <div
          role="status"
          data-testid="jobs-session-notice"
          className="rounded-xl border border-blue-200 dark:border-blue-500/30 bg-blue-50/70 dark:bg-blue-500/10 px-4 py-3 flex items-center gap-2.5 text-xs text-blue-800 dark:text-blue-300"
        >
          <ShieldCheck className="w-4 h-4 shrink-0" />
          <span>{sessionNotice}</span>
        </div>
      ) : null}

      {purgeBanner ? (
        <div
          role="status"
          className="rounded-xl border border-emerald-200 dark:border-emerald-500/30 bg-emerald-50 dark:bg-emerald-500/10 px-4 py-3 flex items-center gap-2.5 text-xs text-emerald-800 dark:text-emerald-300"
        >
          <Check className="w-4 h-4 shrink-0" />
          <span>{purgeBanner}</span>
        </div>
      ) : null}

      {/* Live 4-Pool Container Capacity Panel */}
      <CloudPoolCapacityPanel lang={lang} queueStatus={queueStatus} />

      {/* Filters Toolbar */}
      <div className="rounded-xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#13161C] p-4 flex flex-col md:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={searchText}
            onChange={(e) => setSearchText(e.target.value)}
            placeholder={lang === 'id' ? 'Cari nama berkas, job ID, atau format...' : 'Search filename, job ID, or format...'}
            className="w-full h-9 pl-9 pr-3 rounded-lg border border-slate-200 dark:border-[#2A303E] bg-slate-50 dark:bg-[#0F1218] text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-[#2563EB]/40"
          />
        </div>

        <div className="flex flex-wrap gap-2">
          <select
            aria-label="Filter layanan sumber"
            value={sourceFilter}
            onChange={(e) => setSourceFilter(e.target.value)}
            className="h-9 px-3 rounded-lg border border-slate-200 dark:border-[#2A303E] bg-white dark:bg-[#181C24] text-xs text-slate-700 dark:text-slate-200"
          >
            <option value="all">{lang === 'id' ? 'Semua Sumber' : 'All Sources'}</option>
            <option value="portal">convert.vz.gay (Portal)</option>
            <option value="vz-desk">desk.vz.gay (VZ Desk)</option>
            <option value="vz-builder">builder.vz.gay (VZ Builder)</option>
            <option value="vz-work">work.vz.gay (VZ Work)</option>
            <option value="vz-files">files.vz.gay (VZ Files)</option>
          </select>

          <select
            aria-label="Filter status job"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="h-9 px-3 rounded-lg border border-slate-200 dark:border-[#2A303E] bg-white dark:bg-[#181C24] text-xs text-slate-700 dark:text-slate-200"
          >
            <option value="all">{lang === 'id' ? 'Semua Status' : 'All Statuses'}</option>
            <option value="processing">processing</option>
            <option value="queued">queued</option>
            <option value="completed">completed</option>
            <option value="offloaded">offloaded</option>
            <option value="failed">failed</option>
          </select>
        </div>
      </div>

      {/* Data Table */}
      <div className="rounded-xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#13161C] overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-[#232732] bg-slate-50 dark:bg-[#0F1218] text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                <th className="py-3 px-3">{lang === 'id' ? 'Berkas & Job ID' : 'File & Job ID'}</th>
                <th className="py-3 px-3">{lang === 'id' ? 'Konversi' : 'Conversion'}</th>
                <th className="py-3 px-3">{lang === 'id' ? 'Retensi' : 'Retention'}</th>
                <th className="py-3 px-3 text-right">{lang === 'id' ? 'Ukuran' : 'Size'}</th>
                <th className="py-3 px-3">Status</th>
                <th className="py-3 px-3 text-right">{lang === 'id' ? 'Aksi' : 'Actions'}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-[#232732]">
              {filtered.length === 0 ? (
                <tr>
                  <td
                    colSpan={6}
                    data-testid="jobs-empty-state"
                    className="py-10 px-4 text-center text-slate-500 dark:text-slate-400"
                  >
                    {jobs.length === 0 && !searchText && sourceFilter === 'all' && statusFilter === 'all'
                      ? isAuthenticated
                        ? lang === 'id'
                          ? 'Belum ada riwayat konversi pada akun ini.'
                          : 'No conversion history for this account yet.'
                        : lang === 'id'
                          ? 'Belum ada riwayat konversi pada sesi tamu ini. Setiap sesi tamu terisolasi penuh demi privasi.'
                          : 'No conversion history in this guest session yet. Every guest session is strictly isolated for privacy.'
                      : lang === 'id'
                        ? 'Belum ada catatan job yang sesuai dengan filter.'
                        : 'No job records match the active filter.'}
                  </td>
                </tr>
              ) : (
                filtered.map((job) => {
                  const retention = inferJobRetentionPolicy(job);
                  const isLocalOnly = job.executionTier === 'browser_edge' && !job.r2OutputKey && !job.r2InputKey;
                  const expired = job.expiresAt ? isShareExpired(job.expiresAt, nowMs) : false;
                  const hasActiveServerFile = !isLocalOnly && !expired && Boolean(job.r2OutputKey);
                  const retentionState = job.expiresAt
                    ? computeShareRetentionState({
                        expiresAt: job.expiresAt,
                        retentionSeconds: retention.retentionSeconds,
                        fileLandedAt: job.createdAt,
                        createdAt: job.createdAt,
                        timerOrigin: 'server_job',
                        lang,
                        nowMs,
                      })
                    : null;
                  const isConfirming = confirmPurgeId === job.id;
                  const isPurging = purgingId === job.id;

                  return (
                    <tr key={job.id} className="hover:bg-slate-50/70 dark:hover:bg-[#171B23] transition-colors">
                      <td className="py-3 px-3 max-w-[230px]">
                        <div className="font-medium text-slate-900 dark:text-slate-100 truncate">
                          {job.inputFileName}
                        </div>
                        <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400 truncate">
                          {job.id} · {job.sourceApp} {job.actorEmail ? `· ${job.actorEmail}` : '· publik'}
                        </div>
                        {job.notes ? (
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5" title={job.notes}>
                            {job.notes}
                          </div>
                        ) : null}
                      </td>
                      <td className="py-3 px-3 font-mono uppercase whitespace-nowrap text-slate-800 dark:text-slate-200 font-semibold">
                        <div>
                          .{job.sourceFormat} → .{job.targetFormat}
                        </div>
                        <div className="text-[10px] font-sans font-normal normal-case text-slate-500 dark:text-slate-400 mt-0.5">
                          {t.tiers[job.executionTier]}
                          {job.ocrEnabled ? ` · OCR (${job.ocrLanguage || 'ind+eng'})` : ''}
                        </div>
                      </td>
                      <td className="py-3 px-3 whitespace-nowrap">
                        {isLocalOnly ? (
                          <div className="space-y-0.5">
                            <span className="font-mono text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                              {lang === 'id' ? '0 B di server' : '0 B on server'}
                            </span>
                            <div className="text-[10px] text-slate-500 dark:text-slate-400">
                              {lang === 'id' ? 'Lokal browser' : 'Browser local'}
                            </div>
                          </div>
                        ) : expired || (!job.r2OutputKey && !job.r2InputKey && job.status === 'completed') ? (
                          <span className="font-mono text-[11px] text-slate-400 dark:text-slate-500">
                            {lang === 'id' ? 'Terhapus dari server' : 'Purged from server'}
                          </span>
                        ) : (
                          <div className="space-y-0.5" data-testid={`job-retention-${job.id}`}>
                            <div className="inline-flex items-center gap-1 font-mono text-[11px] font-semibold text-slate-700 dark:text-slate-200">
                              <Clock
                                className={`w-3 h-3 shrink-0 ${
                                  retentionState?.expiringSoon
                                    ? 'text-amber-600 dark:text-amber-400'
                                    : 'text-[#2563EB] dark:text-blue-400'
                                }`}
                              />
                              <span>
                                {lang === 'id'
                                  ? `Retensi ${retention.shortLabelId}`
                                  : `${retention.shortLabelEn} retention`}
                              </span>
                            </div>
                            {retentionState && !retentionState.expired ? (
                              <div
                                className={`font-mono tabular-nums text-[10px] ${
                                  retentionState.expiringSoon
                                    ? 'text-amber-700 dark:text-amber-400 font-semibold'
                                    : 'text-slate-500 dark:text-slate-400'
                                }`}
                              >
                                {lang === 'id' ? 'Sisa' : 'Left'} {retentionState.compactRemainingText} ·{' '}
                                {lang === 'id' ? 'Habis' : 'Until'} {retentionState.expiresClockLabel}
                              </div>
                            ) : null}
                            {retentionState?.expiringSoon ? (
                              <div className="text-[10px] font-medium text-amber-700 dark:text-amber-400">
                                {lang === 'id' ? 'Segera terhapus (< 15 mnt)' : 'Expiring soon (< 15 min)'}
                              </div>
                            ) : null}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums whitespace-nowrap text-slate-600 dark:text-slate-300">
                        <div>
                          {formatBytes(job.inputBytes)} → {job.outputBytes !== null ? formatBytes(job.outputBytes) : '—'}
                        </div>
                        <div className="text-[11px] text-slate-400">
                          {job.durationMs !== null ? `${job.durationMs} ms` : 'async'}
                        </div>
                      </td>
                      <td className="py-3 px-3 whitespace-nowrap">
                        {(() => {
                          const live = queueStatus?.jobs[job.id];
                          const isPriority =
                            live?.priorityTier === 'sso_priority' || job.priorityTier === 'sso_priority';
                          return (
                            <div className="space-y-0.5">
                              <div className="flex items-center gap-1.5">
                                <span className={`font-mono font-semibold uppercase text-[11px] ${statusTone[job.status]}`}>
                                  {job.status}
                                </span>
                                {isPriority && (job.status === 'queued' || job.status === 'processing') ? (
                                  <span
                                    className="inline-flex items-center gap-0.5 text-[10px] font-medium text-emerald-700 dark:text-emerald-400"
                                    title={lang === 'id' ? 'Jalur Prioritas Akun VZ' : 'VZ Account Priority Lane'}
                                  >
                                    <ShieldCheck className="w-3 h-3 shrink-0" />
                                    <span>VZ</span>
                                  </span>
                                ) : null}
                              </div>
                              {live && live.status === 'queued' && live.queuePosition !== null ? (
                                <div className="font-mono tabular-nums text-[10px] text-amber-700 dark:text-amber-400">
                                  #{live.queuePosition}/{Math.max(1, live.totalWaitingInPool)} · {formatEtaLabel(live.etaSeconds, lang)}
                                </div>
                              ) : live && live.status === 'processing' && live.assignedSlot !== null ? (
                                <div className="inline-flex items-center gap-1 font-mono tabular-nums text-[10px] text-[#2563EB] dark:text-blue-400">
                                  <span>Slot #{live.assignedSlot}/{live.maxSlots}</span>
                                  {live.usedWarmSlot ? (
                                    <span className="inline-flex items-center gap-0.5 text-emerald-700 dark:text-emerald-400">
                                      <Flame className="w-2.5 h-2.5 shrink-0" />
                                      <span>Warm</span>
                                    </span>
                                  ) : null}
                                </div>
                              ) : job.assignedSlot ? (
                                <div className="font-mono tabular-nums text-[10px] text-slate-400">
                                  Slot #{job.assignedSlot}
                                </div>
                              ) : null}
                            </div>
                          );
                        })()}
                      </td>
                      <td className="py-3 px-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          {job.status === 'completed' && hasActiveServerFile && onDownloadJob ? (
                            <button
                              type="button"
                              onClick={() => onDownloadJob(job)}
                              aria-label={`Unduh hasil ${job.id}`}
                              title={
                                lang === 'id'
                                  ? `Unduh hasil konversi (retensi ${retention.shortLabelId})`
                                  : `Download converted file (${retention.shortLabelEn} retention)`
                              }
                              className="inline-flex items-center gap-1 h-7 px-2.5 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-medium transition-colors cursor-pointer"
                            >
                              <Download className="w-3 h-3 shrink-0" />
                              <span>{lang === 'id' ? 'Unduh' : 'Download'}</span>
                            </button>
                          ) : null}

                          {job.status === 'completed' && hasActiveServerFile ? (
                            <button
                              type="button"
                              onClick={() => onShareJob(job.id)}
                              aria-label={`Bagikan tautan ${job.id}`}
                              title={
                                retentionState && !retentionState.expired
                                  ? lang === 'id'
                                    ? `Bagikan tautan · Sisa ${retentionState.compactRemainingText} · Habis ${retentionState.expiresClockLabel}`
                                    : `Share link · ${retentionState.compactRemainingText} left · Until ${retentionState.expiresClockLabel}`
                                  : lang === 'id'
                                    ? `Bagikan tautan sementara (${retention.shortLabelId})`
                                    : `Share temporary link (${retention.shortLabelEn})`
                              }
                              className="p-1.5 rounded-md border border-slate-200 dark:border-[#2A303E] text-slate-500 dark:text-slate-300 hover:text-[#2563EB] hover:border-blue-300 dark:hover:text-blue-400 cursor-pointer"
                            >
                              <Share2 className="w-3.5 h-3.5" />
                            </button>
                          ) : null}

                          {isConfirming ? (
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                disabled={isPurging}
                                onClick={() => handleConfirmPurgeNow(job)}
                                data-testid={`confirm-purge-job-${job.id}`}
                                className="inline-flex items-center gap-1 h-7 px-2.5 rounded-md bg-red-600 hover:bg-red-700 text-white text-[11px] font-semibold transition-colors cursor-pointer disabled:opacity-60"
                              >
                                {isPurging ? (
                                  <Loader2 className="w-3 h-3 animate-spin" />
                                ) : (
                                  <Trash2 className="w-3 h-3" />
                                )}
                                <span>{lang === 'id' ? 'Ya, Hapus Permanen' : 'Confirm Delete'}</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmPurgeId(null)}
                                className="h-7 px-2 rounded-md border border-slate-200 dark:border-[#2A303E] text-[11px] text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#1E2430] cursor-pointer"
                              >
                                {lang === 'id' ? 'Batal' : 'Cancel'}
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              disabled={isPurging}
                              onClick={() => setConfirmPurgeId(job.id)}
                              data-testid={`purge-job-${job.id}`}
                              aria-label={
                                lang === 'id'
                                  ? `Hapus permanen berkas ${job.id}`
                                  : `Permanently delete file ${job.id}`
                              }
                              title={
                                lang === 'id'
                                  ? 'Hapus permanen berkas dari server & cabut tautan berbagi sekarang juga'
                                  : 'Permanently delete file from server & revoke share links immediately'
                              }
                              className="inline-flex items-center gap-1 h-7 px-2.5 rounded-md border border-red-200 dark:border-red-500/30 bg-red-50/70 dark:bg-red-500/10 text-red-700 dark:text-red-300 hover:bg-red-100 dark:hover:bg-red-500/20 text-[11px] font-medium transition-colors cursor-pointer disabled:opacity-60"
                            >
                              {isPurging ? (
                                <Loader2 className="w-3 h-3 animate-spin shrink-0" />
                              ) : (
                                <Trash2 className="w-3 h-3 shrink-0" />
                              )}
                              <span>{lang === 'id' ? 'Hapus Permanen' : 'Delete Now'}</span>
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
