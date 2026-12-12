import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Globe,
  Link2,
  ListPlus,
  Loader2,
  Play,
  RefreshCw,
  ShieldCheck,
  X,
} from 'lucide-react';
import {
  ALL_FORMATS,
  FORMAT_CATEGORIES,
  getGroupedSupportedTargets,
  getSupportedTargets,
} from '../data/formats';
import type { FormatCategory, Language } from '../types/converter';
import { formatBytes } from '../utils/browserMediaEngine';
import { resolveQuotaPolicy } from '../utils/quotaConfig';
import {
  parseAndValidateUrlBatch,
  pickSmartDefaultTarget,
  type ParsedBatchUrlEntry,
  type RemoteUrlProbeResult,
} from '../utils/remoteUrlIngestion';

export interface QueuedRemoteUrlDraft {
  url: string;
  fileName: string;
  sourceExt: string;
  targetExt: string;
  provider: string;
  providerLabel: string;
  sizeBytes: number | null;
}

export interface UrlIngestPanelProps {
  lang: Language;
  mode: 'converter_batch' | 'pdf_studio' | 'vz_package';
  isAuthenticated: boolean;
  authBearerToken?: string | null;
  existingQueueCount?: number;
  targetFormat?: string;
  onOpenAuthModal?: () => void;
  onQueueBatchUrls?: (items: QueuedRemoteUrlDraft[]) => void;
  onConvertBatchUrlsNow?: (items: QueuedRemoteUrlDraft[]) => Promise<void>;
  onSubmitBatchUrls?: (urls: string[]) => Promise<void>;
  onSubmitSingleUrl?: (url: string) => Promise<void>;
  onClose?: () => void;
}

const UNIVERSAL_FALLBACK_TARGETS = [
  'pdf',
  'docx',
  'txt',
  'md',
  'webp',
  'png',
  'jpg',
  'svg',
  'xlsx',
  'csv',
  'json',
  'pptx',
  'epub',
  'mp4',
  'webm',
  'mp3',
  'wav',
  'zip',
  '7z',
];

const SUPPORTED_INPUTS_BY_CATEGORY: Array<{ category: FormatCategory; extensions: string[] }> =
  FORMAT_CATEGORIES.map((cat) => ({
    category: cat.id,
    extensions: ALL_FORMATS.filter((f) => f.supportsInput && f.category === cat.id).map(
      (f) => f.ext
    ),
  })).filter((g) => g.extensions.length > 0);

export const UrlIngestPanel: React.FC<UrlIngestPanelProps> = ({
  lang,
  mode,
  isAuthenticated,
  authBearerToken,
  existingQueueCount = 0,
  targetFormat,
  onOpenAuthModal,
  onQueueBatchUrls,
  onConvertBatchUrlsNow,
  onSubmitBatchUrls,
  onSubmitSingleUrl,
  onClose,
}) => {
  const isId = lang === 'id';
  const [rawText, setRawText] = useState('');
  const [submittingMode, setSubmittingMode] = useState<'queue' | 'convert' | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);
  const [localSuccess, setLocalSuccess] = useState<string | null>(null);

  // Server-side auto-probe cache keyed by normalized rawUrl
  const [probeMap, setProbeMap] = useState<Record<string, RemoteUrlProbeResult>>({});
  const [probingUrls, setProbingUrls] = useState<Record<string, boolean>>({});
  const [probeNonce, setProbeNonce] = useState(0);
  const probeAbortRef = useRef<AbortController | null>(null);

  // Per-URL user-selected source override & target format
  const [perUrlSourceOverride, setPerUrlSourceOverride] = useState<Record<string, string>>({});
  const [perUrlTargetExt, setPerUrlTargetExt] = useState<Record<string, string>>({});
  const [bulkTargetChoice, setBulkTargetChoice] = useState<string>('');

  const quotaPolicy = useMemo(() => resolveQuotaPolicy(), []);
  const batchCheck = useMemo(
    () =>
      parseAndValidateUrlBatch({
        rawMultilineText: rawText,
        existingQueueCount: mode === 'converter_batch' ? existingQueueCount : 0,
        isAuthenticated,
        quotaPolicy,
      }),
    [rawText, existingQueueCount, mode, isAuthenticated, quotaPolicy]
  );

  const getCategoryLabel = (catId: FormatCategory): string => {
    const found = FORMAT_CATEGORIES.find((c) => c.id === catId);
    return found ? found.label[lang] : catId.toUpperCase();
  };

  // URLs eligible for automatic server-side metadata probing
  const probeableUrlList = useMemo(() => {
    const seen = new Set<string>();
    const list: string[] = [];
    for (const entry of batchCheck.entries) {
      if (!entry.safety.valid) continue;
      if (entry.extensionCheck && !entry.extensionCheck.allowed) continue;
      if (!seen.has(entry.rawUrl)) {
        seen.add(entry.rawUrl);
        list.push(entry.rawUrl);
      }
    }
    return list;
  }, [batchCheck.entries]);

  const probeableKey = probeableUrlList.join('\n');

  // Debounced auto-probe whenever pasted URLs change (or user clicks Re-probe)
  useEffect(() => {
    if (probeableUrlList.length === 0) return;

    const urlsToProbe =
      probeNonce > 0
        ? probeableUrlList
        : probeableUrlList.filter((u) => !probeMap[u]);

    if (urlsToProbe.length === 0) return;

    const timer = setTimeout(async () => {
      if (probeAbortRef.current) {
        probeAbortRef.current.abort();
      }
      const controller = new AbortController();
      probeAbortRef.current = controller;

      setProbingUrls((prev) => {
        const next = { ...prev };
        for (const u of urlsToProbe) next[u] = true;
        return next;
      });

      try {
        const res = await fetch('/api/v1/url/probe', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Requested-With': 'XMLHttpRequest',
            ...(authBearerToken ? { Authorization: `Bearer ${authBearerToken}` } : {}),
          },
          body: JSON.stringify({ urls: urlsToProbe }),
          signal: controller.signal,
        });

        if (!res.ok) return;
        const data = (await res.json().catch(() => ({}))) as {
          results?: RemoteUrlProbeResult[];
        };
        if (!Array.isArray(data.results)) return;

        setProbeMap((prev) => {
          const next = { ...prev };
          for (const item of data.results || []) {
            if (item?.url) {
              next[item.url] = item;
            }
          }
          return next;
        });

        // Initialize smart per-link target formats for newly probed links (only if user hasn't picked one yet)
        setPerUrlTargetExt((prev) => {
          const next = { ...prev };
          for (const item of data.results || []) {
            if (!item?.url || !item.ok || !item.sourceExt) continue;
            const current = next[item.url];
            const validTargets =
              item.supportedTargets.length > 0
                ? item.supportedTargets
                : getSupportedTargets(item.sourceExt);
            if (!current || !validTargets.includes(current)) {
              next[item.url] =
                item.defaultTargetExt || pickSmartDefaultTarget(item.sourceExt, targetFormat);
            }
          }
          return next;
        });
      } catch {
        // Ignore abort / transient probe failures; user can still select formats manually
      } finally {
        setProbingUrls((prev) => {
          const next = { ...prev };
          for (const u of urlsToProbe) delete next[u];
          return next;
        });
      }
    }, 350);

    return () => {
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [probeableKey, probeNonce, authBearerToken]);

  // Resolve effective sourceExt, fileName, and targetExt for a given parsed entry
  const resolveEntryConfig = (entry: ParsedBatchUrlEntry) => {
    const probed = probeMap[entry.rawUrl];
    const isProbing = Boolean(probingUrls[entry.rawUrl]);
    const userSource = perUrlSourceOverride[entry.rawUrl];
    const detectedSource =
      userSource ||
      (probed?.ok && probed.sourceExt ? probed.sourceExt : null) ||
      entry.resolved?.inferredExtension ||
      null;

    const effectiveSourceExt = detectedSource || '';
    const groupedTargets = effectiveSourceExt
      ? getGroupedSupportedTargets(effectiveSourceExt)
      : [];
    const flatTargets = effectiveSourceExt
      ? getSupportedTargets(effectiveSourceExt)
      : UNIVERSAL_FALLBACK_TARGETS;

    const userTarget = perUrlTargetExt[entry.rawUrl];
    const defaultTarget = effectiveSourceExt
      ? pickSmartDefaultTarget(effectiveSourceExt, targetFormat)
      : targetFormat && UNIVERSAL_FALLBACK_TARGETS.includes(targetFormat)
        ? targetFormat
        : 'pdf';
    const effectiveTargetExt =
      userTarget && flatTargets.includes(userTarget) ? userTarget : defaultTarget;

    const inferredFallbackName = (() => {
      if (probed?.fileName) return probed.fileName;
      if (entry.resolved?.inferredFileName) return entry.resolved.inferredFileName;
      try {
        const u = new URL(entry.rawUrl);
        const hash = u.searchParams.get('f') || u.searchParams.get('id');
        const stem = hash
          ? `${entry.resolved?.provider || 'link'}-${hash}`
          : u.pathname.split('/').filter(Boolean).pop() || u.hostname;
        return effectiveSourceExt ? `${stem}.${effectiveSourceExt}` : stem;
      } catch {
        return effectiveSourceExt ? `remote-file.${effectiveSourceExt}` : 'remote-file';
      }
    })();

    const probeBlockedHard = Boolean(
      probed &&
        !probed.ok &&
        probed.probedVia !== 'error'
    );
    const probeWarningOnly = Boolean(
      probed && !probed.ok && probed.probedVia === 'error'
    );

    const isInvalid =
      !entry.safety.valid ||
      Boolean(entry.extensionCheck && !entry.extensionCheck.allowed) ||
      probeBlockedHard;

    return {
      probed,
      isProbing,
      effectiveSourceExt,
      groupedTargets,
      flatTargets,
      effectiveTargetExt,
      fileName: inferredFallbackName,
      sizeBytes: probed?.sizeBytes ?? null,
      provider: probed?.provider || entry.resolved?.provider || 'direct_http',
      providerLabel: probed?.providerLabel || entry.resolved?.providerLabel || 'URL',
      probeBlockedHard,
      probeWarningOnly,
      isInvalid,
    };
  };

  const resolvedRows = useMemo(
    () =>
      batchCheck.entries.map((entry) => ({
        entry,
        config: resolveEntryConfig(entry),
      })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [batchCheck.entries, probeMap, probingUrls, perUrlSourceOverride, perUrlTargetExt, targetFormat]
  );

  const validRows = useMemo(
    () => resolvedRows.filter((r) => !r.config.isInvalid),
    [resolvedRows]
  );
  const invalidRows = useMemo(
    () => resolvedRows.filter((r) => r.config.isInvalid),
    [resolvedRows]
  );
  const anyProbing = useMemo(
    () => Object.keys(probingUrls).length > 0,
    [probingUrls]
  );

  // Common target formats available across valid links for the optional "Setel Semua ke:" helper
  const bulkTargetOptions = useMemo(() => {
    const counts = new Map<string, number>();
    for (const row of validRows) {
      for (const ext of row.config.flatTargets) {
        counts.set(ext, (counts.get(ext) || 0) + 1);
      }
    }
    return UNIVERSAL_FALLBACK_TARGETS.filter((ext) => (counts.get(ext) || 0) > 0);
  }, [validRows]);

  const handleApplyBulkTarget = (nextTarget: string) => {
    setBulkTargetChoice(nextTarget);
    if (!nextTarget) return;
    setPerUrlTargetExt((prev) => {
      const next = { ...prev };
      for (const row of validRows) {
        if (row.config.flatTargets.includes(nextTarget)) {
          next[row.entry.rawUrl] = nextTarget;
        }
      }
      return next;
    });
  };

  const buildDraftItems = (): QueuedRemoteUrlDraft[] =>
    validRows.map(({ entry, config }) => ({
      url: entry.rawUrl,
      fileName: config.fileName,
      sourceExt: config.effectiveSourceExt || 'pdf',
      targetExt: config.effectiveTargetExt,
      provider: config.provider,
      providerLabel: config.providerLabel,
      sizeBytes: config.sizeBytes,
    }));

  const validateBeforeAction = (): boolean => {
    setLocalError(null);
    setLocalSuccess(null);

    if (batchCheck.entries.length === 0) {
      setLocalError(
        isId
          ? 'Tempelkan minimal 1 tautan URL berkas terlebih dahulu.'
          : 'Please paste at least 1 file URL first.'
      );
      return false;
    }

    if (!batchCheck.allowed) {
      setLocalError(
        (isId ? batchCheck.reasonId : batchCheck.reasonEn) ||
          (isId ? 'Melebihi batas kuota URL.' : 'URL quota limit exceeded.')
      );
      return false;
    }

    if (validRows.length === 0) {
      const firstErr = invalidRows[0];
      setLocalError(
        firstErr?.config.probed?.error ||
          firstErr?.entry.extensionCheck?.reasonId ||
          firstErr?.entry.safety.reasonId ||
          (isId
            ? 'Semua tautan yang dimasukkan tidak valid atau diblokir demi keamanan.'
            : 'All entered links are invalid or blocked for security.')
      );
      return false;
    }
    return true;
  };

  const handleAddToQueue = (e: React.FormEvent) => {
    e.preventDefault();
    if (!validateBeforeAction()) return;

    if (mode === 'converter_batch' && onQueueBatchUrls) {
      const drafts = buildDraftItems();
      onQueueBatchUrls(drafts);
      setRawText('');
      setPerUrlSourceOverride({});
      setPerUrlTargetExt({});
      setBulkTargetChoice('');
      setLocalSuccess(
        isId
          ? `${drafts.length} tautan ditambahkan ke Antrean Konversi Aktif (0 B kuota perangkat terpakai). Anda masih dapat mengatur target atau Opsi Lanjutan per tautan sebelum klik Konversi.`
          : `${drafts.length} link(s) added to Active Conversion Queue (0 B device bandwidth used). You can adjust target formats or Advanced Options per link before clicking Convert.`
      );
      return;
    }

    void handleDirectServerAction();
  };

  const handleDirectServerAction = async () => {
    if (!validateBeforeAction()) return;
    setSubmittingMode('convert');
    try {
      const drafts = buildDraftItems();
      if (mode === 'converter_batch' && onConvertBatchUrlsNow) {
        await onConvertBatchUrlsNow(drafts);
        setRawText('');
        setPerUrlSourceOverride({});
        setPerUrlTargetExt({});
        setBulkTargetChoice('');
        setLocalSuccess(
          isId
            ? `${drafts.length} tautan dikirim langsung ke server dengan format tujuan masing-masing (0 B kuota unduhan perangkat).`
            : `${drafts.length} link(s) dispatched directly to server with individual target formats (0 B client bandwidth).`
        );
      } else if (mode === 'converter_batch' && onSubmitBatchUrls) {
        await onSubmitBatchUrls(drafts.map((d) => d.url));
        setRawText('');
        setLocalSuccess(
          isId
            ? `${drafts.length} tautan dikirim ke server (0 B kuota unduhan perangkat terpakai).`
            : `${drafts.length} link(s) dispatched to server (0 B client download bandwidth used).`
        );
      } else if (onSubmitSingleUrl) {
        for (const item of drafts) {
          await onSubmitSingleUrl(item.url);
        }
        setRawText('');
        setLocalSuccess(
          isId
            ? 'Berkas dari tautan berhasil diverifikasi & dimuat oleh server.'
            : 'File from link verified and loaded by server.'
        );
      }
    } catch (err) {
      setLocalError(
        err instanceof Error
          ? err.message
          : isId
            ? 'Gagal memproses tautan di server.'
            : 'Failed to process link on server.'
      );
    } finally {
      setSubmittingMode(null);
    }
  };

  return (
    <div
      data-testid={`url-ingest-panel-${mode}`}
      className="mt-4 rounded-xl border border-slate-200 dark:border-[#262C39] bg-slate-50/90 dark:bg-[#0F1218] p-4 sm:p-5 text-left space-y-3.5"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-slate-900 dark:text-slate-100">
            <Globe className="w-4 h-4 text-[#2563EB] dark:text-blue-400 shrink-0" />
            <span>
              {mode === 'converter_batch'
                ? isId
                  ? 'Konversi dari Tautan URL (Penarikan Langsung di Server · 0 Byte Kuota Klien)'
                  : 'Convert from URL Links (Direct Server Pull · 0 Byte Client Quota)'
                : mode === 'pdf_studio'
                  ? isId
                    ? 'Muat PDF / Gambar dari Tautan URL via Server'
                    : 'Load PDF / Image from URL Link via Server'
                  : isId
                    ? 'Inspeksi Paket .vz* / Arsip dari Tautan URL (Mendukung 17 Subdomain VZ Desk)'
                    : 'Inspect .vz* Package / Archive from URL Link (Supports 17 VZ Desk Subdomains)'}
            </span>
          </div>
          <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed">
            {isId
              ? 'Mendukung seluruh 286 format input resmi (mengecualikan .exe, .php, .sh, .bat & kode berbahaya). Server otomatis memeriksa metadata (nama, ekstensi asli, ukuran & 4-matriks DLP VZ Desk) tanpa mengunduh isi berkas, sehingga Anda dapat memilih format tujuan berbeda untuk setiap tautan.'
              : 'Supports all 286 official input formats (strictly blocking .exe, .php, .sh, .bat & malicious payloads). The server automatically probes metadata (name, true extension, size & VZ Desk 4-matrix DLP) without downloading file bodies, letting you choose an individual target format for each link.'}
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <span className="font-mono text-[11px] tabular-nums text-slate-600 dark:text-slate-300">
            {batchCheck.requestedUrlCount} / {batchCheck.remainingSlots}{' '}
            {isId ? 'slot URL tersedia' : 'URL slots available'} (
            {isAuthenticated
              ? `SSO Maks ${batchCheck.maxBatchAllowed}`
              : isId
                ? `Publik Maks ${batchCheck.maxBatchAllowed}`
                : `Guest Max ${batchCheck.maxBatchAllowed}`}
            )
          </span>
          {onClose ? (
            <button
              type="button"
              onClick={onClose}
              aria-label={isId ? 'Tutup panel tautan URL' : 'Close URL link panel'}
              className="p-1 rounded-lg text-slate-500 hover:text-slate-800 hover:bg-slate-200/70 dark:text-slate-400 dark:hover:text-slate-200 dark:hover:bg-[#1C212B] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          ) : null}
        </div>
      </div>

      <form onSubmit={handleAddToQueue} className="space-y-3">
        <div>
          <label
            htmlFor={`url-ingest-textarea-${mode}`}
            className="block text-[11px] font-medium text-slate-700 dark:text-slate-300 mb-1.5"
          >
            {mode === 'converter_batch'
              ? isId
                ? 'Tempelkan satu atau beberapa URL (satu tautan per baris — setiap tautan dapat diatur ke format tujuan berbeda):'
                : 'Paste one or multiple URLs (one link per line — each link can be set to a different target format):'
              : isId
                ? 'Tempelkan tautan URL berkas:'
                : 'Paste file URL link:'}
          </label>
          <textarea
            id={`url-ingest-textarea-${mode}`}
            rows={mode === 'converter_batch' ? 3 : 2}
            value={rawText}
            onChange={(e) => {
              setRawText(e.target.value);
              setLocalError(null);
              setLocalSuccess(null);
            }}
            placeholder={
              mode === 'vz_package'
                ? 'https://docs.vz.gay/s/contoh-dokumen\nhttps://desk.vz.gay/s/laporan-keuangan\nhttps://files.vz.gay/?f=hash123'
                : mode === 'pdf_studio'
                  ? 'https://drive.google.com/file/d/.../view\nhttps://cloud.domain-anda.id/s/token123\nhttps://files.vz.gay/api/assets/dokumen.pdf'
                  : 'https://files.vz.gay/?f=03Py8PJGBM\nhttps://files.vz.gay/?f=t9I7VzxIbc\nhttps://docs.vz.gay/s/proposal-2026\nhttps://drive.google.com/file/d/.../view'
            }
            className="w-full rounded-lg border border-slate-300 dark:border-[#2A303E] bg-white dark:bg-[#141821] px-3 py-2 font-mono text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-[#2563EB]/40"
          />
        </div>

        {/* Live Per-URL Auto-Probe & Independent Target Format Matrix */}
        {resolvedRows.length > 0 ? (
          <div
            data-testid="url-per-link-preview"
            className="rounded-lg border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#141821] overflow-hidden"
          >
            {/* Preview Header + Optional Bulk Target Helper + Re-probe */}
            <div className="px-3 py-2 border-b border-slate-200 dark:border-[#232732] bg-slate-50/70 dark:bg-[#10141C] flex flex-wrap items-center justify-between gap-2 text-[11px]">
              <div className="flex items-center gap-2 font-semibold text-slate-700 dark:text-slate-200">
                <span>
                  {isId
                    ? `Pratinjau & Format Target Per-Tautan (${validRows.length} valid · ${invalidRows.length} ditolak)`
                    : `Per-Link Preview & Target Format (${validRows.length} valid · ${invalidRows.length} rejected)`}
                </span>
                {anyProbing ? (
                  <span className="inline-flex items-center gap-1 font-normal text-[#2563EB] dark:text-blue-400">
                    <Loader2 className="w-3 h-3 animate-spin" />
                    <span>{isId ? 'Memeriksa metadata server...' : 'Probing server metadata...'}</span>
                  </span>
                ) : null}
                {!batchCheck.allowed ? (
                  <span className="text-amber-600 dark:text-amber-400 font-mono tabular-nums">
                    · {isId ? 'Melebihi Kuota Antrean' : 'Exceeds Queue Quota'}
                  </span>
                ) : null}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {mode === 'converter_batch' && validRows.length >= 2 && bulkTargetOptions.length > 0 ? (
                  <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-600 dark:text-slate-300">
                    <span>{isId ? 'Setel semua ke:' : 'Set all to:'}</span>
                    <select
                      aria-label={isId ? 'Setel format tujuan semua tautan' : 'Set target format for all links'}
                      value={bulkTargetChoice}
                      onChange={(e) => handleApplyBulkTarget(e.target.value)}
                      className="h-6 px-1.5 rounded border border-slate-300 dark:border-[#2A303E] bg-white dark:bg-[#181C24] font-mono text-[11px] uppercase font-semibold text-slate-800 dark:text-slate-100"
                    >
                      <option value="">{isId ? '— Pilih massal —' : '— Bulk set —'}</option>
                      {bulkTargetOptions.map((ext) => (
                        <option key={ext} value={ext}>
                          .{ext.toUpperCase()}
                        </option>
                      ))}
                    </select>
                  </label>
                ) : null}

                {probeableUrlList.length > 0 ? (
                  <button
                    type="button"
                    disabled={anyProbing}
                    onClick={() => setProbeNonce((n) => n + 1)}
                    className="inline-flex items-center gap-1 h-6 px-2 rounded border border-slate-200 dark:border-[#2A303E] bg-white dark:bg-[#181C24] hover:bg-slate-100 dark:hover:bg-[#1E2430] text-[11px] text-slate-600 dark:text-slate-300 disabled:opacity-50 cursor-pointer"
                  >
                    <RefreshCw className={`w-3 h-3 ${anyProbing ? 'animate-spin' : ''}`} />
                    <span>{isId ? 'Cek Ulang' : 'Re-probe'}</span>
                  </button>
                ) : null}
              </div>
            </div>

            <ul className="divide-y divide-slate-100 dark:divide-[#1E232E] max-h-64 overflow-y-auto">
              {resolvedRows.map(({ entry, config }) => {
                const rowError = !entry.safety.valid
                  ? isId
                    ? entry.safety.reasonId
                    : entry.safety.reasonEn
                  : entry.extensionCheck && !entry.extensionCheck.allowed
                    ? isId
                      ? entry.extensionCheck.reasonId
                      : entry.extensionCheck.reasonEn
                    : config.probeBlockedHard
                      ? config.probed?.error
                      : null;

                return (
                  <li
                    key={`${entry.lineNumber}-${entry.rawUrl}`}
                    data-testid={`url-preview-row-${entry.lineNumber}`}
                    className="px-3 py-2 flex flex-col md:flex-row md:items-center justify-between gap-2 text-xs"
                  >
                    {/* Left: Row index, probed filename / URL, inline zero-pill metadata */}
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="font-mono text-[11px] tabular-nums text-slate-400 dark:text-slate-500 shrink-0">
                          #{entry.lineNumber}
                        </span>
                        <span
                          title={entry.rawUrl}
                          className="font-mono text-xs font-medium text-slate-900 dark:text-slate-100 truncate"
                        >
                          {config.probed?.fileName
                            ? config.probed.fileName
                            : entry.rawUrl}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                        {rowError ? (
                          <span className="text-red-600 dark:text-red-400 font-medium">
                            {config.sizeBytes !== null && !/\(\d+(?:\.\d+)?\s*(?:MB|KB|GB|B)\)/i.test(rowError)
                              ? `${formatBytes(config.sizeBytes)} · `
                              : ''}
                            {rowError}
                          </span>
                        ) : (
                          <>
                            <span>{config.providerLabel}</span>
                            {config.probed?.ok && config.probed.fileName ? (
                              <>
                                <span>·</span>
                                <span className="font-mono truncate max-w-[220px]" title={entry.rawUrl}>
                                  {entry.rawUrl}
                                </span>
                              </>
                            ) : null}
                            {config.sizeBytes !== null ? (
                              <>
                                <span>·</span>
                                <span className="font-mono tabular-nums text-slate-700 dark:text-slate-300">
                                  {formatBytes(config.sizeBytes)}
                                  {config.probed?.maxAllowedMb
                                    ? ` / ${config.probed.maxAllowedMb} MB`
                                    : ''}
                                </span>
                              </>
                            ) : null}
                            {config.isProbing ? (
                              <>
                                <span>·</span>
                                <span className="inline-flex items-center gap-1 text-[#2563EB] dark:text-blue-400">
                                  <Loader2 className="w-3 h-3 animate-spin" />
                                  {isId ? 'Mendeteksi ekstensi asli...' : 'Probing real extension...'}
                                </span>
                              </>
                            ) : config.probed?.ok ? (
                              <>
                                <span>·</span>
                                <span className="text-emerald-600 dark:text-emerald-400 font-medium">
                                  {config.probed.vzDeskDlpMatrix
                                    ? isId
                                      ? '4-Matriks DLP Lolos'
                                      : '4-Matrix DLP Passed'
                                    : isId
                                      ? 'Metadata Terverifikasi'
                                      : 'Metadata Verified'}
                                </span>
                              </>
                            ) : config.probeWarningOnly ? (
                              <>
                                <span>·</span>
                                <span className="text-amber-600 dark:text-amber-400">
                                  {isId
                                    ? 'Pilih format sumber/tujuan manual atau deteksi saat konversi'
                                    : 'Pick source/target manually or auto-detect on convert'}
                                </span>
                              </>
                            ) : entry.resolved?.requiresVzDeskDlpCheck ? (
                              <>
                                <span>·</span>
                                <span>
                                  {isId ? 'Cek 4-Matriks DLP VZ Desk' : 'VZ Desk 4-Matrix DLP Check'}
                                </span>
                              </>
                            ) : null}
                          </>
                        )}
                      </div>
                    </div>

                    {/* Right: Per-Link Source Format + Arrow + Independent Target Format Dropdown */}
                    {!rowError && mode === 'converter_batch' ? (
                      <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                        <select
                          aria-label={
                            isId
                              ? `Format sumber untuk tautan #${entry.lineNumber}`
                              : `Source format for link #${entry.lineNumber}`
                          }
                          value={config.effectiveSourceExt}
                          onChange={(e) => {
                            const nextSrc = e.target.value;
                            setPerUrlSourceOverride((prev) => ({
                              ...prev,
                              [entry.rawUrl]: nextSrc,
                            }));
                            if (nextSrc) {
                              const validNextTargets = getSupportedTargets(nextSrc);
                              const curTgt = perUrlTargetExt[entry.rawUrl];
                              if (!curTgt || !validNextTargets.includes(curTgt)) {
                                setPerUrlTargetExt((prev) => ({
                                  ...prev,
                                  [entry.rawUrl]: pickSmartDefaultTarget(nextSrc, targetFormat),
                                }));
                              }
                            }
                          }}
                          className="h-7 px-2 rounded-md border border-slate-200 dark:border-[#2A303E] bg-slate-50 dark:bg-[#181C24] font-mono text-[11px] font-semibold uppercase text-slate-700 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-[#2563EB]/40"
                        >
                          <option value="">
                            {isId ? 'AUTO (SERVER)' : 'AUTO (SERVER)'}
                          </option>
                          {SUPPORTED_INPUTS_BY_CATEGORY.map((grp) => (
                            <optgroup
                              key={grp.category}
                              label={`${getCategoryLabel(grp.category)} (${grp.extensions.length})`}
                            >
                              {grp.extensions.map((ext) => (
                                <option key={ext} value={ext}>
                                  .{ext.toUpperCase()}
                                </option>
                              ))}
                            </optgroup>
                          ))}
                        </select>

                        <ArrowRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />

                        <select
                          data-testid={`url-target-select-${entry.lineNumber}`}
                          aria-label={
                            isId
                              ? `Format tujuan untuk tautan #${entry.lineNumber}`
                              : `Target format for link #${entry.lineNumber}`
                          }
                          value={config.effectiveTargetExt}
                          onChange={(e) => {
                            setBulkTargetChoice('');
                            setPerUrlTargetExt((prev) => ({
                              ...prev,
                              [entry.rawUrl]: e.target.value,
                            }));
                          }}
                          className="h-7 px-2 rounded-md border border-[#2563EB]/50 dark:border-blue-500/40 bg-white dark:bg-[#181C24] font-mono text-[11px] font-semibold uppercase text-[#1D4ED8] dark:text-blue-300 focus:outline-none focus:ring-2 focus:ring-[#2563EB]/40"
                        >
                          {config.groupedTargets.length > 0
                            ? config.groupedTargets.map((grp) => (
                                <optgroup
                                  key={grp.category}
                                  label={`${getCategoryLabel(grp.category)} (${grp.extensions.length})`}
                                >
                                  {grp.extensions.map((ext) => (
                                    <option key={ext} value={ext}>
                                      → .{ext.toUpperCase()}
                                    </option>
                                  ))}
                                </optgroup>
                              ))
                            : UNIVERSAL_FALLBACK_TARGETS.map((ext) => (
                                <option key={ext} value={ext}>
                                  → .{ext.toUpperCase()}
                                </option>
                              ))}
                        </select>
                      </div>
                    ) : !rowError ? (
                      <span className="font-mono text-[11px] font-semibold text-slate-700 dark:text-slate-300 shrink-0">
                        {config.effectiveSourceExt
                          ? `.${config.effectiveSourceExt.toUpperCase()}`
                          : isId
                            ? 'Deteksi Server'
                            : 'Server Auto-Detect'}
                      </span>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </div>
        ) : null}

        {localError ? (
          <div
            role="alert"
            className="rounded-lg border border-red-300 dark:border-red-500/40 bg-red-50/90 dark:bg-red-500/10 px-3 py-2 text-xs text-red-800 dark:text-red-200 flex items-start gap-2"
          >
            <AlertCircle className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
            <span>{localError}</span>
          </div>
        ) : null}

        {localSuccess ? (
          <div
            role="status"
            className="rounded-lg border border-emerald-300 dark:border-emerald-500/40 bg-emerald-50/90 dark:bg-emerald-500/10 px-3 py-2 text-xs text-emerald-800 dark:text-emerald-200 flex items-start gap-2"
          >
            <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
            <span>{localSuccess}</span>
          </div>
        ) : null}

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
            {isId
              ? 'Penarikan Langsung Server (0 Byte Kuota Klien) · Auto-Probe Metadata & Proteksi SSRF/Magic-Byte Aktif'
              : 'Direct Server Stream (0 Byte Client Quota) · Auto-Probe Metadata & SSRF/Magic-Byte Guard Active'}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {!isAuthenticated && onOpenAuthModal ? (
              <button
                type="button"
                onClick={onOpenAuthModal}
                className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border border-slate-300 dark:border-[#2A303E] bg-white dark:bg-[#181C24] hover:bg-slate-100 dark:hover:bg-[#1E2430] text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer"
              >
                <ShieldCheck className="w-3.5 h-3.5 text-[#2563EB] dark:text-blue-400" />
                <span>{isId ? 'Akun VZ: 50 URL & 4× MB' : 'VZ Account: 50 URLs & 4× MB'}</span>
              </button>
            ) : null}

            {mode === 'converter_batch' && onConvertBatchUrlsNow ? (
              <button
                type="button"
                disabled={submittingMode !== null || validRows.length === 0}
                onClick={() => void handleDirectServerAction()}
                className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border border-slate-300 dark:border-[#2A303E] bg-white dark:bg-[#181C24] hover:bg-slate-100 dark:hover:bg-[#1E2430] disabled:opacity-50 text-xs font-medium text-slate-800 dark:text-slate-100 transition-colors cursor-pointer"
              >
                {submittingMode === 'convert' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Play className="w-3.5 h-3.5 text-[#2563EB] dark:text-blue-400" />
                )}
                <span>
                  {isId ? 'Konversi Langsung' : 'Convert Now'}
                </span>
              </button>
            ) : null}

            <button
              type="submit"
              data-testid="url-ingest-submit-btn"
              disabled={submittingMode !== null || validRows.length === 0}
              className="inline-flex items-center gap-1.5 h-8 px-4 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] disabled:opacity-50 text-white text-xs font-medium transition-colors cursor-pointer"
            >
              {submittingMode !== null ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : mode === 'converter_batch' && onQueueBatchUrls ? (
                <ListPlus className="w-3.5 h-3.5" />
              ) : (
                <Link2 className="w-3.5 h-3.5" />
              )}
              <span>
                {mode === 'converter_batch' && onQueueBatchUrls
                  ? isId
                    ? `Tambahkan ke Antrean (${validRows.length} Tautan)`
                    : `Add to Queue (${validRows.length} Link${validRows.length === 1 ? '' : 's'})`
                  : mode === 'converter_batch'
                    ? isId
                      ? `Proses ${validRows.length} Tautan di Server`
                      : `Process ${validRows.length} Links on Server`
                    : mode === 'pdf_studio'
                      ? isId
                        ? 'Ambil ke PDF Studio via Server'
                        : 'Pull into PDF Studio via Server'
                      : isId
                        ? 'Inspeksi Paket dari Tautan via Server'
                        : 'Inspect Package from Link via Server'}
              </span>
            </button>
          </div>
        </div>
      </form>
    </div>
  );
};
