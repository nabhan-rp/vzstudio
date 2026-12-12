import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import {
  AlertCircle,
  AlertTriangle,
  Check,
  Clock,
  Copy,
  ExternalLink,
  Globe,
  Link2,
  Loader2,
  QrCode,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import type { Language, ShareLinkRecord } from '../types/converter';
import { formatBytes } from '../utils/browserMediaEngine';
import { computeShareRetentionState } from '../utils/shareLinkConfig';

interface ShareLinkModalProps {
  open: boolean;
  lang: Language;
  share: ShareLinkRecord | null;
  loading: boolean;
  error: string | null;
  revoking: boolean;
  onClose: () => void;
  onRevoke: (share: ShareLinkRecord) => Promise<void>;
  onOpenSharePage: (token: string) => void;
}

export const ShareLinkModal: React.FC<ShareLinkModalProps> = ({
  open,
  lang,
  share,
  loading,
  error,
  revoking,
  onClose,
  onRevoke,
  onOpenSharePage,
}) => {
  const [linkMode, setLinkMode] = useState<'page' | 'cdn'>('page');
  const [copiedField, setCopiedField] = useState<'url' | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const activeUrl = share ? (linkMode === 'cdn' ? share.cdnDirectUrl : share.shareUrl) : '';

  useEffect(() => {
    if (!open || !share) return;
    setNowMs(Date.now());
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [open, share]);

  useEffect(() => {
    if (!open || !activeUrl) {
      setQrDataUrl(null);
      return;
    }
    let active = true;
    QRCode.toDataURL(activeUrl, {
      width: 176,
      margin: 1,
      color: { dark: '#0F172A', light: '#FFFFFF' },
    })
      .then((url) => {
        if (active) setQrDataUrl(url);
      })
      .catch(() => {
        if (active) setQrDataUrl(null);
      });
    return () => {
      active = false;
    };
  }, [open, activeUrl]);

  useEffect(() => {
    if (!open) {
      setLinkMode('page');
      setCopiedField(null);
    }
  }, [open]);

  if (!open) return null;

  const retention = share
    ? computeShareRetentionState({
        expiresAt: share.expiresAt,
        retentionSeconds: share.retentionSeconds,
        fileLandedAt: share.fileLandedAt,
        createdAt: share.createdAt,
        timerOrigin: share.timerOrigin,
        lang,
        nowMs,
      })
    : null;

  const handleCopy = async () => {
    if (!activeUrl || retention?.expired) return;
    try {
      await navigator.clipboard.writeText(activeUrl);
      setCopiedField('url');
      window.setTimeout(() => setCopiedField(null), 1800);
    } catch {
      // Clipboard fallback ignored if blocked
    }
  };

  const toneTextClass =
    retention?.urgencyTone === 'expired'
      ? 'text-red-600 dark:text-red-400'
      : retention?.urgencyTone === 'warning'
        ? 'text-amber-700 dark:text-amber-400'
        : 'text-emerald-700 dark:text-emerald-400';

  const toneBarClass =
    retention?.urgencyTone === 'expired'
      ? 'bg-red-500'
      : retention?.urgencyTone === 'warning'
        ? 'bg-amber-500'
        : 'bg-emerald-500';

  const statusCardSurfaceClass =
    retention?.urgencyTone === 'expired'
      ? 'border-red-200 dark:border-red-500/30 bg-red-50/60 dark:bg-red-500/10'
      : retention?.urgencyTone === 'warning'
        ? 'border-amber-200 dark:border-amber-500/30 bg-amber-50/60 dark:bg-amber-500/10'
        : 'border-slate-200 dark:border-[#232732] bg-slate-50/80 dark:bg-[#0F1218]';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="share-modal-title"
    >
      <div className="w-full max-w-lg max-h-[92vh] overflow-y-auto rounded-xl border border-slate-200 dark:border-[#2A303E] bg-white dark:bg-[#13161C] shadow-2xl">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 dark:border-[#232732] flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h2
              id="share-modal-title"
              className="font-display font-semibold text-base text-slate-900 dark:text-slate-100 truncate"
            >
              {lang === 'id' ? 'Bagikan Tautan Unduhan Sementara' : 'Share Temporary Download Link'}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 font-mono tabular-nums">
              {retention
                ? retention.expired
                  ? lang === 'id'
                    ? 'Tautan sudah kedaluwarsa (HTTP 404)'
                    : 'Link has expired (HTTP 404)'
                  : lang === 'id'
                    ? `Berakhir pukul ${retention.expiresClockLabel} · Otomatis 404 setelahnya`
                    : `Expires at ${retention.expiresClockLabel} · Automatic 404 afterward`
                : lang === 'id'
                  ? 'Mengikuti sisa masa simpan berkas di server secara akurat'
                  : 'Accurately tracks remaining server file retention'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={lang === 'id' ? 'Tutup dialog berbagi' : 'Close share dialog'}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 dark:hover:text-slate-200 dark:hover:bg-[#1E2430] cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 space-y-5">
          {loading ? (
            <div className="py-10 flex flex-col items-center justify-center gap-3 text-center">
              <Loader2 className="w-6 h-6 animate-spin text-[#2563EB]" />
              <div className="space-y-1">
                <p className="text-sm font-medium text-slate-800 dark:text-slate-200">
                  {lang === 'id'
                    ? 'Menyiapkan tautan berbagi terenkripsi...'
                    : 'Preparing encrypted share link...'}
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {lang === 'id'
                    ? 'Menyelaraskan token acak 128-bit dengan sisa masa simpan berkas di server.'
                    : 'Syncing 128-bit random token with server file retention timer.'}
                </p>
              </div>
            </div>
          ) : error ? (
            <div className="rounded-lg border border-red-200 dark:border-red-500/30 bg-red-50 dark:bg-red-500/10 p-4 flex items-start gap-2.5 text-xs text-red-700 dark:text-red-300">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <p className="font-semibold">
                  {lang === 'id' ? 'Gagal membuat tautan berbagi' : 'Failed to create share link'}
                </p>
                <p>{error}</p>
              </div>
            </div>
          ) : share && retention ? (
            <>
              {/* File Identity */}
              <div className="space-y-1">
                <p className="font-mono text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                  {share.fileName}
                </p>
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                  <span>{formatBytes(share.sizeBytes)}</span>
                  <span aria-hidden="true">·</span>
                  <span>
                    {lang === 'id'
                      ? `Kebijakan ${retention.policyDurationLabel}`
                      : `${retention.policyDurationLabel} policy`}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>{share.cdnDomain}</span>
                </div>
              </div>

              {/* Unified Retention Status Card */}
              <div
                data-testid="share-modal-retention-card"
                className={`rounded-lg border p-3.5 space-y-2.5 ${statusCardSurfaceClass}`}
              >
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-0.5">
                    <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                      {lang === 'id' ? 'Sisa Masa Aktif' : 'Remaining Time'}
                    </p>
                    <p
                      data-testid="share-modal-countdown"
                      className={`font-mono tabular-nums text-base font-bold flex items-center gap-1.5 ${toneTextClass}`}
                    >
                      <Clock className="w-3.5 h-3.5 shrink-0" />
                      <span>{retention.countdownText}</span>
                    </p>
                  </div>
                  <div className="space-y-0.5 text-right">
                    <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                      {lang === 'id' ? 'Kedaluwarsa Pasti' : 'Exact Expiration'}
                    </p>
                    <p
                      data-testid="share-modal-expiry-clock"
                      className="font-mono tabular-nums text-sm font-semibold text-slate-900 dark:text-slate-100"
                    >
                      {retention.expiresClockLabel}
                    </p>
                  </div>
                </div>

                {/* Proportional Retention Bar */}
                <div className="w-full h-1.5 rounded-full bg-slate-200 dark:bg-[#232732] overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all duration-300 ${toneBarClass}`}
                    style={{ width: `${retention.remainingPct}%` }}
                  />
                </div>

                <p
                  data-testid="share-modal-timer-origin"
                  className="text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed"
                >
                  {retention.originSummary}
                </p>

                {retention.expiringSoon ? (
                  <p className="flex items-center gap-1.5 text-[11px] font-medium text-amber-800 dark:text-amber-300">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                    <span>
                      {lang === 'id'
                        ? `Waktu kurang dari 15 menit — pastikan penerima segera mengunduh sebelum pukul ${retention.expiresClockLabel}.`
                        : `Less than 15 minutes left — advise recipient to download before ${retention.expiresClockLabel}.`}
                    </span>
                  </p>
                ) : null}
              </div>

              {/* Segmented Link Mode Selector: Share Page vs Direct CDN */}
              <div className="space-y-2.5">
                <div
                  role="tablist"
                  aria-label={lang === 'id' ? 'Jenis tautan berbagi' : 'Share link type'}
                  className="grid grid-cols-2 gap-1 p-1 rounded-lg bg-slate-100 dark:bg-[#0F1218]"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={linkMode === 'page'}
                    onClick={() => setLinkMode('page')}
                    className={`inline-flex items-center justify-center gap-1.5 h-8 px-3 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                      linkMode === 'page'
                        ? 'bg-white dark:bg-[#1C212B] text-slate-900 dark:text-slate-100 shadow-xs'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                    }`}
                  >
                    <Link2 className="w-3.5 h-3.5 shrink-0" />
                    <span>{lang === 'id' ? 'Halaman Berbagi (/s)' : 'Share Page (/s)'}</span>
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={linkMode === 'cdn'}
                    onClick={() => setLinkMode('cdn')}
                    className={`inline-flex items-center justify-center gap-1.5 h-8 px-3 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                      linkMode === 'cdn'
                        ? 'bg-white dark:bg-[#1C212B] text-slate-900 dark:text-slate-100 shadow-xs'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                    }`}
                  >
                    <Globe className="w-3.5 h-3.5 shrink-0" />
                    <span>{lang === 'id' ? 'Tautan CDN Langsung' : 'Direct CDN Link'}</span>
                  </button>
                </div>

                <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                  {linkMode === 'page'
                    ? lang === 'id'
                      ? `Direkomendasikan untuk dikirim ke teman/HP: menampilkan detail file, hitung mundur live hingga pukul ${retention.expiresClockLabel}, tombol unduh, dan langsung menampilkan 404 saat kedaluwarsa atau dicabut.`
                      : `Recommended for friends & phones: shows file details, live countdown until ${retention.expiresClockLabel}, download button, and instant 404 page on expiry or revoke.`
                    : lang === 'id'
                      ? `Tautan unduh objek langsung melalui ${share.cdnDomain}; otomatis mengembalikan 404 saat berkas dihapus pada pukul ${retention.expiresClockLabel}.`
                      : `Direct object URL via ${share.cdnDomain}; automatically returns 404 once purged at ${retention.expiresClockLabel}.`}
                </p>

                {/* Copyable URL Field */}
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    readOnly
                    value={activeUrl}
                    aria-label={lang === 'id' ? 'URL tautan berbagi' : 'Share link URL'}
                    onFocus={(e) => e.currentTarget.select()}
                    className="flex-1 min-w-0 h-9 px-3 rounded-lg border border-slate-200 dark:border-[#2A303E] bg-slate-50 dark:bg-[#0F1218] font-mono text-xs text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-[#2563EB]/40"
                  />
                  <button
                    type="button"
                    disabled={retention.expired}
                    onClick={handleCopy}
                    className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] disabled:opacity-50 text-white text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0"
                  >
                    {copiedField === 'url' ? (
                      <>
                        <Check className="w-3.5 h-3.5" />
                        <span>{lang === 'id' ? 'Tersalin' : 'Copied'}</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        <span>{lang === 'id' ? 'Salin' : 'Copy'}</span>
                      </>
                    )}
                  </button>
                </div>
              </div>

              {/* QR Code + Quick Actions Row */}
              <div className="pt-4 border-t border-slate-200 dark:border-[#232732] flex flex-col sm:flex-row items-center gap-4">
                <div className="w-32 h-32 rounded-lg border border-slate-200 dark:border-[#2A303E] bg-white p-2 flex items-center justify-center shrink-0">
                  {qrDataUrl ? (
                    <img
                      src={qrDataUrl}
                      alt={lang === 'id' ? 'Kode QR tautan unduhan' : 'Download link QR code'}
                      className="w-full h-full object-contain"
                    />
                  ) : (
                    <QrCode className="w-10 h-10 text-slate-300" />
                  )}
                </div>

                <div className="flex-1 space-y-2.5 text-center sm:text-left">
                  <p className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                    {lang === 'id'
                      ? 'Pindai QR untuk unduh di HP / perangkat lain'
                      : 'Scan QR to download on phone / another device'}
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                    {lang === 'id'
                      ? `Tautan ini aktif hingga pukul ${retention.expiresClockLabel} (atau segera lenyap saat Anda klik Hapus & Cabut Link) lalu seluruh akses otomatis mengembalikan HTTP 404.`
                      : `This link stays active until ${retention.expiresClockLabel} (or vanishes immediately on Delete & Revoke), then returns HTTP 404.`}
                  </p>

                  <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2 pt-1">
                    <button
                      type="button"
                      disabled={retention.expired}
                      onClick={() => {
                        onClose();
                        onOpenSharePage(share.token);
                      }}
                      className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border border-slate-200 dark:border-[#2A303E] bg-white dark:bg-[#181C24] hover:bg-slate-50 dark:hover:bg-[#1E2430] disabled:opacity-50 text-xs font-medium text-slate-700 dark:text-slate-200 transition-colors cursor-pointer whitespace-nowrap"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      <span>{lang === 'id' ? 'Pratinjau Halaman /s' : 'Preview /s Page'}</span>
                    </button>

                    <button
                      type="button"
                      disabled={revoking}
                      onClick={() => onRevoke(share)}
                      className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border border-red-200 dark:border-red-500/30 text-xs font-medium text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-500/10 transition-colors cursor-pointer disabled:opacity-60 whitespace-nowrap"
                    >
                      {revoking ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Trash2 className="w-3.5 h-3.5" />
                      )}
                      <span>{lang === 'id' ? 'Hapus & Cabut Link' : 'Delete & Revoke'}</span>
                    </button>
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                <span>
                  {retention.timerOrigin === 'server_job'
                    ? lang === 'id'
                      ? 'Tautan berbagi memakai berkas hasil konversi di server secara langsung · Token acak 128-bit (noindex).'
                      : 'Reuses the existing server-stored converted file directly · 128-bit random token (noindex).'
                    : lang === 'id'
                      ? 'Baru diunggah sementara karena Anda mengaktifkan Bagikan · Token acak 128-bit (noindex).'
                      : 'Uploaded temporarily only upon sharing · 128-bit random token (noindex).'}
                </span>
              </div>
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
};
