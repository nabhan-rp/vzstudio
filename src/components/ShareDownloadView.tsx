import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  Clock,
  Copy,
  Download,
  FileWarning,
  Globe,
  Loader2,
  ShieldCheck,
} from 'lucide-react';
import type { Language, ShareLinkRecord } from '../types/converter';
import { formatBytes } from '../utils/browserMediaEngine';
import { computeShareRetentionState } from '../utils/shareLinkConfig';

interface ShareDownloadViewProps {
  token: string;
  lang: Language;
  onGoHome: () => void;
}

export const ShareDownloadView: React.FC<ShareDownloadViewProps> = ({
  token,
  lang,
  onGoHome,
}) => {
  const [loading, setLoading] = useState(true);
  const [share, setShare] = useState<ShareLinkRecord | null>(null);
  const [notFoundError, setNotFoundError] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [copiedCdn, setCopiedCdn] = useState(false);
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setShare(null);
    setNotFoundError(null);

    fetch(`/api/v1/shares/${encodeURIComponent(token)}`, { cache: 'no-store' })
      .then(async (res) => {
        const data = (await res.json().catch(() => ({}))) as {
          share?: ShareLinkRecord;
          error?: string;
        };
        if (!active) return;
        if (!res.ok || !data.share) {
          setNotFoundError(
            data.error ||
              (lang === 'id'
                ? 'Tautan berbagi telah kedaluwarsa (melewati batas retensi 1–3 jam) atau sudah dihapus permanen oleh pengirim.'
                : 'This share link has expired (1–3 hour retention limit) or was permanently deleted by the sender.')
          );
          return;
        }
        setShare(data.share);
      })
      .catch(() => {
        if (!active) return;
        setNotFoundError(
          lang === 'id'
            ? 'Gagal memuat tautan berbagi. Periksa koneksi jaringan Anda.'
            : 'Failed to load share link. Please check your connection.'
        );
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [token, lang]);

  useEffect(() => {
    if (!share) return;
    setNowMs(Date.now());
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [share]);

  useEffect(() => {
    if (!share?.shareUrl) return;
    let active = true;
    QRCode.toDataURL(share.shareUrl, {
      width: 144,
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
  }, [share?.shareUrl]);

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
  const isExpiredOrMissing = Boolean(notFoundError || (share && retention?.expired));

  const isLocalDevHost =
    typeof window !== 'undefined' &&
    (window.location.hostname === 'localhost' ||
      window.location.hostname === '127.0.0.1' ||
      window.location.hostname.endsWith('.run.app'));

  const handleCopyCdn = async () => {
    if (!share?.cdnDirectUrl) return;
    try {
      await navigator.clipboard.writeText(share.cdnDirectUrl);
      setCopiedCdn(true);
      window.setTimeout(() => setCopiedCdn(false), 1800);
    } catch {
      // Ignore clipboard failure
    }
  };

  if (loading) {
    return (
      <div className="max-w-2xl mx-auto py-12">
        <div className="rounded-xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#13161C] p-8 flex flex-col items-center text-center gap-3">
          <Loader2 className="w-6 h-6 animate-spin text-[#2563EB]" />
          <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
            {lang === 'id' ? 'Memeriksa ketersediaan berkas sementara...' : 'Checking temporary file availability...'}
          </p>
        </div>
      </div>
    );
  }

  // Dedicated HTTP 404 Expired / Deleted State
  if (isExpiredOrMissing || !share || !retention) {
    return (
      <div className="max-w-xl mx-auto py-10 space-y-6">
        <div
          data-testid="share-download-expired-state"
          className="rounded-xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#13161C] p-8 space-y-5 text-center"
        >
          <div className="w-12 h-12 rounded-xl bg-red-50 dark:bg-red-500/15 text-red-600 dark:text-red-400 flex items-center justify-center mx-auto">
            <FileWarning className="w-6 h-6" />
          </div>

          <div className="space-y-2">
            <p className="font-mono text-xs font-semibold text-red-600 dark:text-red-400 tabular-nums">
              HTTP 404 · {lang === 'id' ? 'BERKAS TIDAK DITEMUKAN' : 'FILE NOT FOUND'}
            </p>
            <h1 className="font-display font-bold text-2xl text-slate-900 dark:text-slate-100 text-balance">
              {lang === 'id'
                ? 'Tautan berbagi sudah kedaluwarsa atau berkas telah dihapus'
                : 'This share link has expired or the file has been deleted'}
            </h1>
            <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed max-w-md mx-auto">
              {notFoundError ||
                (lang === 'id'
                  ? 'Demi menjaga privasi, berkas sementara di VZ Convert otomatis dihapus permanen dari penyimpanan server setelah 1 jam (berkas ringan) atau 3 jam (media/arsip besar) dihitung sejak berkas masuk ke server, atau lebih cepat saat dihapus pengirim.'
                  : 'For your privacy, temporary files on VZ Convert are permanently deleted after 1 hour (lightweight files) or 3 hours (large media/archives) from when the file landed on the server, or immediately when deleted by the sender.')}
            </p>
          </div>

          <div className="pt-2 flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={onGoHome}
              className="inline-flex items-center gap-2 h-10 px-5 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-sm font-medium transition-colors cursor-pointer whitespace-nowrap"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>{lang === 'id' ? 'Kembali ke VZ Convert' : 'Back to VZ Convert'}</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  const toneTextClass =
    retention.urgencyTone === 'warning'
      ? 'text-amber-700 dark:text-amber-400'
      : 'text-emerald-700 dark:text-emerald-400';

  const toneBarClass =
    retention.urgencyTone === 'warning' ? 'bg-amber-500' : 'bg-emerald-500';

  const statusCardSurfaceClass =
    retention.urgencyTone === 'warning'
      ? 'border-amber-200 dark:border-amber-500/30 bg-amber-50/60 dark:bg-amber-500/10'
      : 'border-slate-200 dark:border-[#232732] bg-slate-50/80 dark:bg-[#0F1218]';

  return (
    <div className="max-w-2xl mx-auto py-6 space-y-6">
      <button
        type="button"
        onClick={onGoHome}
        className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
      >
        <ArrowLeft className="w-3.5 h-3.5" />
        <span>{lang === 'id' ? 'Konversi berkas lain di convert.vz.gay' : 'Convert another file on convert.vz.gay'}</span>
      </button>

      <section className="rounded-xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#13161C] overflow-hidden">
        <div className="p-6 sm:p-7 space-y-5">
          {/* Header & Unboxed Metadata */}
          <div className="space-y-2">
            <p className="font-mono text-xs text-[#2563EB] dark:text-blue-400 tabular-nums">
              {lang === 'id'
                ? `Tautan Unduhan Sementara · Tersedia hingga ${retention.expiresClockLabel}`
                : `Temporary Download Link · Available until ${retention.expiresClockLabel}`}
            </p>
            <h1 className="font-display font-bold text-xl sm:text-2xl text-slate-900 dark:text-slate-100 break-all">
              {share.fileName}
            </h1>
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
              <span>{formatBytes(share.sizeBytes)}</span>
              {share.sourceFormat && share.targetFormat ? (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="uppercase">
                    .{share.sourceFormat} → .{share.targetFormat}
                  </span>
                </>
              ) : null}
              <span aria-hidden="true">·</span>
              <span>
                {lang === 'id'
                  ? `Kebijakan ${retention.policyDurationLabel}`
                  : `${retention.policyDurationLabel} policy`}
              </span>
              <span aria-hidden="true">·</span>
              <span>
                {share.downloadsCount} {lang === 'id' ? 'unduhan' : 'downloads'}
              </span>
            </div>
          </div>

          {/* Recipient Retention Status Card */}
          <div
            data-testid="share-download-retention-card"
            className={`rounded-lg border p-4 space-y-2.5 ${statusCardSurfaceClass}`}
          >
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-0.5">
                <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  {lang === 'id' ? 'Sisa Waktu Unduh' : 'Time Remaining'}
                </p>
                <p
                  data-testid="share-download-countdown"
                  className={`font-mono tabular-nums text-base font-bold flex items-center gap-1.5 ${toneTextClass}`}
                >
                  <Clock className="w-4 h-4 shrink-0" />
                  <span>{retention.countdownText}</span>
                </p>
              </div>
              <div className="space-y-0.5 text-right">
                <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  {lang === 'id' ? 'Terhapus Otomatis Pada' : 'Auto-Deletes At'}
                </p>
                <p
                  data-testid="share-download-expiry-clock"
                  className="font-mono tabular-nums text-sm font-semibold text-slate-900 dark:text-slate-100"
                >
                  {retention.expiresClockLabel}
                </p>
              </div>
            </div>

            <div className="w-full h-1.5 rounded-full bg-slate-200 dark:bg-[#232732] overflow-hidden">
              <div
                className={`h-full rounded-full transition-all duration-300 ${toneBarClass}`}
                style={{ width: `${retention.remainingPct}%` }}
              />
            </div>

            <p
              data-testid="share-download-timer-origin"
              className="text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed"
            >
              {retention.originSummary}
            </p>

            {retention.expiringSoon ? (
              <p className="flex items-center gap-1.5 text-[11px] font-medium text-amber-800 dark:text-amber-300">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                <span>
                  {lang === 'id'
                    ? `Berkas akan segera terhapus (< 15 menit). Unduh sekarang sebelum pukul ${retention.expiresClockLabel}.`
                    : `File expires in under 15 minutes. Download now before ${retention.expiresClockLabel}.`}
                </span>
              </p>
            ) : null}
          </div>

          {/* Primary & CDN Actions */}
          <div className="flex flex-wrap items-center gap-3 pt-1">
            <a
              href={share.downloadUrl}
              download={share.fileName}
              className="inline-flex items-center gap-2 h-10 px-5 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-sm font-medium transition-colors whitespace-nowrap"
            >
              <Download className="w-4 h-4" />
              <span>{lang === 'id' ? 'Unduh Berkas Sekarang' : 'Download File Now'}</span>
            </a>

            {!isLocalDevHost ? (
              <a
                href={share.cdnDirectUrl}
                download={share.fileName}
                rel="noopener noreferrer"
                className="inline-flex items-center gap-2 h-10 px-4 rounded-lg border border-slate-200 dark:border-[#2A303E] bg-white dark:bg-[#181C24] hover:bg-slate-50 dark:hover:bg-[#1E2430] text-xs font-medium text-slate-700 dark:text-slate-200 transition-colors whitespace-nowrap"
              >
                <Globe className="w-4 h-4 text-[#2563EB] dark:text-blue-400" />
                <span>{lang === 'id' ? 'Unduh Langsung via CDN' : 'Direct CDN Download'}</span>
              </a>
            ) : null}
          </div>

          {/* Direct CDN Reference + QR Code */}
          <div className="pt-5 border-t border-slate-200 dark:border-[#232732] flex flex-col sm:flex-row sm:items-center justify-between gap-5">
            <div className="flex-1 min-w-0 space-y-2.5">
              <div className="space-y-1">
                <p className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                  {lang === 'id' ? 'Tautan Unduhan Langsung CDN' : 'Direct Edge CDN URL'}
                </p>
                <div className="flex items-center gap-2">
                  <code className="flex-1 min-w-0 block truncate px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-[#2A303E] bg-slate-50 dark:bg-[#0F1218] font-mono text-[11px] text-slate-700 dark:text-slate-300">
                    {share.cdnDirectUrl}
                  </code>
                  <button
                    type="button"
                    onClick={handleCopyCdn}
                    className="inline-flex items-center gap-1 h-8 px-2.5 rounded-md border border-slate-200 dark:border-[#2A303E] text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-[#1E2430] cursor-pointer shrink-0 whitespace-nowrap"
                  >
                    {copiedCdn ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                    <span>{copiedCdn ? (lang === 'id' ? 'Tersalin' : 'Copied') : (lang === 'id' ? 'Salin CDN' : 'Copy CDN')}</span>
                  </button>
                </div>
                {isLocalDevHost ? (
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    {lang === 'id'
                      ? `Mode pratinjau lokal memakai tombol "Unduh Berkas Sekarang". Tautan ${share.cdnDomain} aktif otomatis di server produksi.`
                      : `Local preview uses the "Download File Now" button. ${share.cdnDomain} resolves automatically in production.`}
                  </p>
                ) : null}
              </div>

              {share.sha256 ? (
                <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate">
                  SHA-256: {share.sha256}
                </div>
              ) : null}

              <div className="flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                <span>
                  {lang === 'id'
                    ? `Otomatis lenyap dari server & menampilkan HTTP 404 pada pukul ${retention.expiresClockLabel} (kebijakan retensi ${retention.policyDurationLabel}, atau lebih cepat jika dihapus pengirim).`
                    : `Automatically wiped & returns HTTP 404 at ${retention.expiresClockLabel} (${retention.policyDurationLabel} retention policy, or immediately if deleted by sender).`}
                </span>
              </div>
            </div>

            {qrDataUrl ? (
              <div className="w-28 h-28 rounded-lg border border-slate-200 dark:border-[#2A303E] bg-white p-1.5 flex items-center justify-center shrink-0 self-center sm:self-auto">
                <img
                  src={qrDataUrl}
                  alt={lang === 'id' ? 'QR Code halaman unduhan' : 'Download page QR code'}
                  className="w-full h-full object-contain"
                />
              </div>
            ) : null}
          </div>
        </div>
      </section>
    </div>
  );
};
