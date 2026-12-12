import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Clock,
  CloudUpload,
  Crop,
  Download,
  Eye,
  FileArchive,
  FileCode2,
  FileSpreadsheet,
  FileText,
  Image as ImageIcon,
  Layers,
  Link2,
  Loader2,
  Package,
  Play,
  Presentation,
  RefreshCw,
  ScanText,
  Share2,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  ALL_FORMATS,
  FORMAT_CATEGORIES,
  getFormatSpec,
  getGroupedSupportedTargets,
  getSupportedTargets,
  resolveExecutionTier,
  supportsOcrForFormat,
} from '../data/formats';
import { COPY } from '../data/i18n';
import type {
  AuthSessionUser,
  ConversionOptions,
  ConversionQueueItem,
  FormatCategory,
  Language,
  OcrLanguageCode,
  OcrMode,
  QueueStatusResponse,
} from '../types/converter';
import { LiveQueueStatusCard } from './LiveQueueStatusCard';
import { FileAdvancedOptionsPanel } from './FileAdvancedOptionsPanel';
import { UrlIngestPanel, type QueuedRemoteUrlDraft } from './UrlIngestPanel';
import { VisualMediaStudio, type VisualStudioMediaKind } from './VisualMediaStudio';
import { getAdvancedOptionsCapabilities } from '../utils/advancedOptionsMatrix';
import { resolvePoolKeyForJob } from '../utils/containerPoolScheduler';
import { resolveQueueItemPublicLifecycle } from '../utils/r2MultipartAndStream';
import {
  formatBytes,
  triggerBlobDownload,
  type SampleFileKind,
} from '../utils/browserMediaEngine';
import {
  getMaxBatchFiles,
  getMaxFileMbForExtension,
  resolveQuotaPolicy,
} from '../utils/quotaConfig';
import { classifyBatchMergeSelection } from '../utils/mediaSplitMergeEngine';
import {
  formatRetentionDurationLabel,
  resolveDynamicRetentionPolicy,
} from '../utils/retentionPolicy';
import {
  computeShareRetentionState,
  isShareExpired,
} from '../utils/shareLinkConfig';

interface ConverterWorkspaceProps {
  lang: Language;
  queue: ConversionQueueItem[];
  fileInputRef: React.RefObject<HTMLInputElement | null>;
  onAddFiles: (files: FileList | File[]) => void;
  onQueueRemoteUrls?: (items: QueuedRemoteUrlDraft[]) => void;
  onConvertUrlsNow?: (items: QueuedRemoteUrlDraft[]) => Promise<void>;
  authBearerToken?: string | null;
  onLoadSample: (kind: SampleFileKind) => Promise<void>;
  onUpdateTarget: (id: string, targetExt: string) => void;
  onUpdateOptions: (id: string, patch: Partial<ConversionOptions>) => void;
  onRemoveItem: (id: string) => void;
  onCancelItem: (id: string) => void;
  onConvertOne: (id: string) => Promise<void>;
  onReconvertItem?: (id: string) => Promise<void>;
  onConvertAll: () => Promise<void>;
  onClearCompleted: () => void;
  onDownloadAllZip: (nestedZip?: boolean) => Promise<void>;
  onMergeSelected?: (params: {
    ids: string[];
    targetExt: string;
    archiveMergeMode: 'extract_repack' | 'nested_zip';
  }) => Promise<void>;
  mergeRunning?: boolean;
  onShareItem: (id: string) => Promise<void>;
  onPurgeItemNow?: (id: string) => Promise<void>;
  zipBundling: boolean;
  authUser: AuthSessionUser;
  onOpenAuthModal: () => void;
  preferredSourceExt: string;
  preferredTargetExt: string;
  onChangePreferredSourceExt: (ext: string) => void;
  onChangePreferredTargetExt: (ext: string) => void;
  onApplyTargetToAll: (targetExt: string) => void;
  quotaNotices: string[];
  onDismissQuotaNotices: () => void;
  seoPairBanner?: { sourceExt: string; targetExt: string } | null;
  queueStatus?: QueueStatusResponse | null;
}

const UNIVERSAL_DEFAULT_TARGETS = [
  'pdf',
  'docx',
  'odt',
  'txt',
  'md',
  'html',
  'webp',
  'png',
  'jpg',
  'jpeg',
  'avif',
  'svg',
  'xlsx',
  'csv',
  'json',
  'yaml',
  'pptx',
  'epub',
  'mp4',
  'webm',
  'mp3',
  'wav',
  'flac',
  'zip',
  '7z',
  'tar.zst',
  'zst',
  'tar.gz',
  'woff2',
  'dxf',
  'vzdoc',
  'vzsheet',
  'vzform',
];

export const ConverterWorkspace: React.FC<ConverterWorkspaceProps> = ({
  lang,
  queue,
  fileInputRef,
  onAddFiles,
  onQueueRemoteUrls,
  onConvertUrlsNow,
  authBearerToken,
  onLoadSample,
  onUpdateTarget,
  onUpdateOptions,
  onRemoveItem,
  onCancelItem,
  onConvertOne,
  onReconvertItem,
  onConvertAll,
  onClearCompleted,
  onDownloadAllZip,
  onMergeSelected,
  mergeRunning = false,
  onShareItem,
  onPurgeItemNow,
  zipBundling,
  authUser,
  onOpenAuthModal,
  preferredSourceExt,
  preferredTargetExt,
  onChangePreferredSourceExt,
  onChangePreferredTargetExt,
  onApplyTargetToAll,
  quotaNotices,
  onDismissQuotaNotices,
  seoPairBanner,
  queueStatus,
}) => {
  const t = COPY[lang];
  const [isDragging, setIsDragging] = useState(false);
  const [showUrlPanel, setShowUrlPanel] = useState(false);
  const [loadingSample, setLoadingSample] = useState<SampleFileKind | null>(null);
  const [openOptionsId, setOpenOptionsId] = useState<string | null>(null);
  const [visualStudioItemId, setVisualStudioItemId] = useState<string | null>(null);
  const [previewItem, setPreviewItem] = useState<ConversionQueueItem | null>(null);
  const [activeCategory, setActiveCategory] = useState<FormatCategory>('document');
  const [selectedCatalogExt, setSelectedCatalogExt] = useState<string>('pdf');
  const [formatQuery, setFormatQuery] = useState('');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [mergeTargetExt, setMergeTargetExt] = useState<string>('');
  const [archiveMergeMode, setArchiveMergeMode] = useState<'extract_repack' | 'nested_zip'>('extract_repack');
  const [nestedBatchZip, setNestedBatchZip] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const dragDepth = useRef(0);

  const hasTimedQueueItems = useMemo(
    () => queue.some((q) => Boolean(q.shareLink?.expiresAt || q.serverExpiresAt)),
    [queue]
  );

  useEffect(() => {
    if (!hasTimedQueueItems) return;
    setNowMs(Date.now());
    const timer = window.setInterval(() => setNowMs(Date.now()), 15_000);
    return () => window.clearInterval(timer);
  }, [hasTimedQueueItems]);

  const activeVisualStudioItem = useMemo(
    () => (visualStudioItemId ? queue.find((q) => q.id === visualStudioItemId) || null : null),
    [queue, visualStudioItemId]
  );

  const inferVisualMediaKind = (item: ConversionQueueItem): VisualStudioMediaKind => {
    const ext = item.sourceExt.toLowerCase();
    if (
      item.file.type.startsWith('audio/') ||
      ['mp3', 'wav', 'ogg', 'oga', 'm4a', 'm4r', 'aac', 'flac', 'opus', 'wma', 'aiff', 'ac3', 'amr', 'mka', 'weba'].includes(ext)
    ) {
      return 'audio';
    }
    if (
      item.file.type.startsWith('video/') ||
      ['mp4', 'webm', 'mov', 'mkv', 'avi', 'm4v', 'flv', 'wmv', '3gp', 'ogv', 'ts', 'mpeg', 'mpg'].includes(ext)
    ) {
      return 'video';
    }
    return 'image';
  };

  const activeSelectedIds = useMemo(
    () => selectedIds.filter((id) => queue.some((q) => q.id === id)),
    [selectedIds, queue]
  );

  const selectedItems = useMemo(
    () => queue.filter((q) => activeSelectedIds.includes(q.id)),
    [queue, activeSelectedIds]
  );

  const mergePlan = useMemo(
    () => classifyBatchMergeSelection(selectedItems.map((i) => ({ id: i.id, sourceExt: i.sourceExt }))),
    [selectedItems]
  );

  const effectiveMergeTarget = useMemo(() => {
    if (mergePlan.allowedTargets.includes(mergeTargetExt)) return mergeTargetExt;
    return mergePlan.defaultTarget;
  }, [mergePlan, mergeTargetExt]);

  const toggleSelectItem = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const toggleSelectAll = () => {
    if (activeSelectedIds.length === queue.length && queue.length > 0) {
      setSelectedIds([]);
    } else {
      setSelectedIds(queue.map((q) => q.id));
    }
  };

  const quotaPolicy = useMemo(() => resolveQuotaPolicy(), []);
  const maxBatchFiles = useMemo(
    () => getMaxBatchFiles(authUser.isAuthenticated, quotaPolicy),
    [authUser.isAuthenticated, quotaPolicy]
  );

  const pendingCount = useMemo(
    () => queue.filter((q) => q.status === 'ready' || q.status === 'error').length,
    [queue]
  );
  const completedCount = useMemo(
    () => queue.filter((q) => q.status === 'completed' || q.status === 'offloaded').length,
    [queue]
  );
  const completedLocalCount = useMemo(
    () => queue.filter((q) => q.status === 'completed' && q.result?.blob).length,
    [queue]
  );

  const categoryCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const f of ALL_FORMATS) {
      counts[f.category] = (counts[f.category] || 0) + 1;
    }
    return counts;
  }, []);

  const formatsByCategory = useMemo(() => {
    const map = new Map<FormatCategory, typeof ALL_FORMATS>();
    for (const cat of FORMAT_CATEGORIES) {
      map.set(
        cat.id,
        ALL_FORMATS.filter((f) => f.category === cat.id)
      );
    }
    return map;
  }, []);

  const activeDropzoneTargets = useMemo(() => {
    if (preferredSourceExt === 'auto') {
      return UNIVERSAL_DEFAULT_TARGETS;
    }
    return getSupportedTargets(preferredSourceExt);
  }, [preferredSourceExt]);

  const activeDropzoneGroupedTargets = useMemo(() => {
    if (preferredSourceExt === 'auto') return null;
    return getGroupedSupportedTargets(preferredSourceExt);
  }, [preferredSourceExt]);

  const activeSourceSpec = useMemo(() => {
    if (preferredSourceExt === 'auto') return null;
    return getFormatSpec(preferredSourceExt) || null;
  }, [preferredSourceExt]);

  const searchMatches = useMemo(() => {
    const q = formatQuery.trim().toLowerCase();
    if (!q) return null;
    return ALL_FORMATS.filter(
      (f) =>
        f.ext.toLowerCase().includes(q) ||
        f.label.toLowerCase().includes(q) ||
        f.description[lang].toLowerCase().includes(q)
    );
  }, [formatQuery, lang]);

  const activeCategoryMeta = useMemo(
    () => FORMAT_CATEGORIES.find((c) => c.id === activeCategory) || FORMAT_CATEGORIES[0],
    [activeCategory]
  );

  const visibleCatalogFormats = useMemo(() => {
    if (searchMatches) return searchMatches;
    return ALL_FORMATS.filter((f) => f.category === activeCategory);
  }, [searchMatches, activeCategory]);

  const inspectedCatalogSpec = useMemo(() => {
    return (
      visibleCatalogFormats.find((f) => f.ext === selectedCatalogExt) ||
      visibleCatalogFormats[0] ||
      null
    );
  }, [visibleCatalogFormats, selectedCatalogExt]);

  const inspectedCatalogGroupedTargets = useMemo(() => {
    if (!inspectedCatalogSpec) return [];
    return getGroupedSupportedTargets(inspectedCatalogSpec.ext);
  }, [inspectedCatalogSpec]);

  const handleSampleClick = async (kind: SampleFileKind) => {
    setLoadingSample(kind);
    try {
      await onLoadSample(kind);
    } finally {
      setLoadingSample(null);
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    dragDepth.current = 0;
    setIsDragging(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      onAddFiles(e.dataTransfer.files);
    }
  };

  const getCategoryLabel = (catId: FormatCategory): string => {
    const found = FORMAT_CATEGORIES.find((c) => c.id === catId);
    return found ? found.label[lang] : catId;
  };

  const sampleButtons: Array<{
    kind: SampleFileKind;
    label: string;
    hint: string;
    icon: React.ComponentType<{ className?: string }>;
  }> = [
    { kind: 'markdown', label: 'cetak-biru.md', hint: 'MD → PDF / DOCX', icon: FileText },
    { kind: 'csv', label: 'katalog-vz.csv', hint: 'CSV → XLSX / JSON', icon: FileSpreadsheet },
    { kind: 'pptx', label: 'presentasi.pptx', hint: 'PPTX → PDF / TXT', icon: Presentation },
    { kind: 'png', label: 'banner-uji.png', hint: 'PNG → WebP / JPG', icon: ImageIcon },
    { kind: 'vzdoc', label: 'proposal.vzdoc', hint: '.vzdoc → DOCX / PDF', icon: Package },
    { kind: 'pdf', label: 'dokumen-uji.pdf', hint: 'PDF → TXT / MD (OCR)', icon: FileCode2 },
  ];

  const activeQuotaNumbers = authUser.isAuthenticated
    ? quotaPolicy.ssoMaxMb
    : quotaPolicy.guestMaxMb;

  return (
    <div className="space-y-8">
      {/* Concise Workspace Header */}
      <section className="space-y-2.5">
        <p className="font-mono text-xs text-[#2563EB] dark:text-blue-400">
          {seoPairBanner
            ? `convert.vz.gay/${seoPairBanner.sourceExt}-ke-${seoPairBanner.targetExt} · Dynamic SEO Route`
            : t.hero.kicker}
        </p>
        <h1 className="font-display font-bold text-2xl sm:text-3xl tracking-tight text-slate-900 dark:text-slate-100 text-balance max-w-3xl">
          {seoPairBanner
            ? lang === 'id'
              ? `Konversi ${seoPairBanner.sourceExt.toUpperCase()} ke ${seoPairBanner.targetExt.toUpperCase()} langsung di browser & edge`
              : `Convert ${seoPairBanner.sourceExt.toUpperCase()} to ${seoPairBanner.targetExt.toUpperCase()} directly in browser & edge`
            : t.hero.title}
        </h1>
        <p className="text-sm sm:text-[15px] text-slate-600 dark:text-slate-400 max-w-3xl leading-relaxed">
          {t.hero.subtitle}
        </p>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          {t.hero.privacyNote}
        </p>
      </section>

      {/* Primary Dropzone Surface with N-to-M Cross-Conversion Bar & Quota Guard */}
      <section aria-label="Unggah berkas untuk konversi" className="space-y-3">
        <input
          ref={fileInputRef}
          type="file"
          multiple
          className="hidden"
          onChange={(e) => {
            if (e.target.files && e.target.files.length > 0) {
              onAddFiles(e.target.files);
              e.target.value = '';
            }
          }}
        />

        {/* Quota Rejection / Batch Limit Notice Banner */}
        {quotaNotices.length > 0 ? (
          <div
            role="alert"
            className="rounded-xl border border-amber-300 dark:border-amber-500/40 bg-amber-50/90 dark:bg-amber-500/10 p-4 flex flex-col sm:flex-row sm:items-start justify-between gap-3"
          >
            <div className="flex items-start gap-2.5 text-xs text-amber-900 dark:text-amber-200">
              <AlertCircle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <div className="font-semibold">
                  {lang === 'id'
                    ? 'Batas Ukuran Berkas atau Kuota Antrean Batch Tercapai'
                    : 'File Size or Batch Queue Quota Reached'}
                </div>
                <ul className="list-disc list-inside space-y-0.5 text-amber-800 dark:text-amber-300">
                  {quotaNotices.map((msg, idx) => (
                    <li key={idx}>{msg}</li>
                  ))}
                </ul>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {!authUser.isAuthenticated ? (
                <button
                  type="button"
                  onClick={onOpenAuthModal}
                  className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-medium transition-colors cursor-pointer whitespace-nowrap"
                >
                  <ShieldCheck className="w-3.5 h-3.5" />
                  <span>
                    {lang === 'id' ? 'Masuk Akun VZ (Kuota 4×)' : 'VZ Account Sign In (4× Quota)'}
                  </span>
                </button>
              ) : null}
              <button
                type="button"
                onClick={onDismissQuotaNotices}
                aria-label="Tutup peringatan kuota"
                className="p-1.5 rounded-lg text-amber-700 hover:bg-amber-100 dark:text-amber-300 dark:hover:bg-amber-500/20 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
        ) : null}

        <div
          onDragEnter={(e) => {
            e.preventDefault();
            dragDepth.current += 1;
            setIsDragging(true);
          }}
          onDragOver={(e) => e.preventDefault()}
          onDragLeave={(e) => {
            e.preventDefault();
            dragDepth.current = Math.max(0, dragDepth.current - 1);
            if (dragDepth.current === 0) setIsDragging(false);
          }}
          onDrop={handleDrop}
          className={`rounded-xl border-2 border-dashed transition-colors bg-white dark:bg-[#13161C] overflow-hidden ${
            isDragging
              ? 'border-[#2563EB] bg-blue-50/40 dark:bg-blue-500/10'
              : 'border-slate-300 dark:border-[#2A303E] hover:border-slate-400 dark:hover:border-slate-500'
          }`}
        >
          {/* Interactive CloudConvert-Style N-to-M Selector Bar */}
          <div className="px-4 sm:px-6 py-3.5 bg-slate-50/90 dark:bg-[#0F1218] border-b border-slate-200 dark:border-[#232732] flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-semibold text-slate-700 dark:text-slate-200 whitespace-nowrap">
                {lang === 'id' ? 'Konversi Silang (N → M):' : 'Cross-Convert (N → M):'}
              </span>

              <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300 max-w-full min-w-0 w-full sm:w-auto">
                <span className="shrink-0">{lang === 'id' ? 'Dari' : 'From'}</span>
                <select
                  aria-label="Pilih format sumber konversi"
                  value={preferredSourceExt}
                  onChange={(e) => onChangePreferredSourceExt(e.target.value)}
                  className="h-8 px-2.5 rounded-lg border border-slate-200 dark:border-[#2A303E] bg-white dark:bg-[#181C24] font-mono text-xs font-semibold text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-[#2563EB]/40 min-w-0 flex-1 sm:flex-initial max-w-full"
                >
                  <option value="auto">
                    {lang === 'id'
                      ? `Deteksi Otomatis (Semua ${ALL_FORMATS.length} Format)`
                      : `Auto-Detect (All ${ALL_FORMATS.length} Formats)`}
                  </option>
                  {FORMAT_CATEGORIES.map((cat) => {
                    const list = formatsByCategory.get(cat.id) || [];
                    return (
                      <optgroup
                        key={cat.id}
                        label={`${cat.label[lang]} (${list.length} format)`}
                      >
                        {list.map((fmt) => (
                          <option key={fmt.ext} value={fmt.ext}>
                            .{fmt.ext.toUpperCase()} — {fmt.label}
                          </option>
                        ))}
                      </optgroup>
                    );
                  })}
                </select>
              </label>

              <ArrowRight className="w-3.5 h-3.5 text-[#2563EB] dark:text-blue-400 shrink-0" />

              <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300">
                <span>{lang === 'id' ? 'Menjadi' : 'To'}</span>
                <select
                  aria-label="Pilih format tujuan konversi"
                  value={preferredTargetExt}
                  onChange={(e) => onChangePreferredTargetExt(e.target.value)}
                  className="h-8 px-2.5 rounded-lg border border-slate-200 dark:border-[#2A303E] bg-white dark:bg-[#181C24] font-mono text-xs uppercase font-semibold text-[#2563EB] dark:text-blue-400 focus:outline-none focus:ring-2 focus:ring-[#2563EB]/40"
                >
                  {activeDropzoneGroupedTargets
                    ? activeDropzoneGroupedTargets.map((grp) => (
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
                      ))
                    : activeDropzoneTargets.map((ext) => (
                        <option key={ext} value={ext}>
                          .{ext.toUpperCase()}
                        </option>
                      ))}
                </select>
              </label>

              {queue.length > 0 ? (
                <button
                  type="button"
                  onClick={() => onApplyTargetToAll(preferredTargetExt)}
                  className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border border-slate-200 dark:border-[#2A303E] bg-white dark:bg-[#181C24] hover:bg-slate-50 dark:hover:bg-[#1E2430] text-xs font-medium text-slate-700 dark:text-slate-200 transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Layers className="w-3.5 h-3.5 text-[#2563EB] dark:text-blue-400" />
                  <span>
                    {lang === 'id'
                      ? `Setel Semua Antrean ke .${preferredTargetExt.toUpperCase()}`
                      : `Set All Queued to .${preferredTargetExt.toUpperCase()}`}
                  </span>
                </button>
              ) : null}
            </div>

            <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">
              {activeSourceSpec
                ? lang === 'id'
                  ? `.${activeSourceSpec.ext.toUpperCase()} → ${activeDropzoneTargets.length} format tujuan tersedia · Maks ${getMaxFileMbForExtension(activeSourceSpec.ext, authUser.isAuthenticated, quotaPolicy)} MB/berkas`
                  : `.${activeSourceSpec.ext.toUpperCase()} → ${activeDropzoneTargets.length} target formats · Max ${getMaxFileMbForExtension(activeSourceSpec.ext, authUser.isAuthenticated, quotaPolicy)} MB/file`
                : lang === 'id'
                  ? `${ALL_FORMATS.length} format input (12 kategori) → konversi silang N ke M penuh`
                  : `${ALL_FORMATS.length} input formats (12 categories) → full N-to-M cross-conversion`}
            </div>
          </div>

          {/* Live N-to-M Matrix Breakdown Strip when a specific Source Extension is selected */}
          {activeSourceSpec && activeDropzoneGroupedTargets ? (
            <div className="px-4 sm:px-6 py-3 bg-blue-50/50 dark:bg-blue-500/5 border-b border-slate-200 dark:border-[#232732] space-y-2 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5 text-slate-700 dark:text-slate-200">
                  <span className="font-semibold">
                    {lang === 'id' ? 'Matriks Konversi dari' : 'Conversion Matrix from'}
                  </span>
                  <span className="font-mono font-bold text-[#2563EB] dark:text-blue-400 uppercase">
                    .{activeSourceSpec.ext}
                  </span>
                  <span className="text-slate-500 dark:text-slate-400">
                    ({activeSourceSpec.label} · {getCategoryLabel(activeSourceSpec.category)})
                  </span>
                  <span>→</span>
                  <span className="font-semibold text-slate-900 dark:text-slate-100">
                    {activeDropzoneTargets.length}{' '}
                    {lang === 'id' ? 'format target didukung:' : 'supported target formats:'}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => onChangePreferredSourceExt('auto')}
                  className="text-[11px] font-medium text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200 cursor-pointer"
                >
                  {lang === 'id' ? 'Reset ke Deteksi Otomatis' : 'Reset to Auto-Detect'}
                </button>
              </div>

              <div className="flex flex-wrap gap-1.5">
                {activeDropzoneGroupedTargets.map((grp) =>
                  grp.extensions.map((tgtExt) => {
                    const active = preferredTargetExt === tgtExt;
                    return (
                      <button
                        key={tgtExt}
                        type="button"
                        onClick={() => onChangePreferredTargetExt(tgtExt)}
                        className={`px-2 py-1 rounded border font-mono text-[11px] uppercase font-semibold transition-colors cursor-pointer ${
                          active
                            ? 'border-[#2563EB] bg-[#2563EB] text-white'
                            : 'border-slate-200 dark:border-[#2A303E] bg-white dark:bg-[#161A22] text-slate-700 dark:text-slate-300 hover:border-[#2563EB]'
                        }`}
                      >
                        .{activeSourceSpec.ext} → .{tgtExt}
                      </button>
                    );
                  })
                )}
              </div>
            </div>
          ) : null}

          {/* Main Dropzone Body */}
          <div className="p-6 sm:p-8">
            <div className="flex flex-col items-center text-center max-w-3xl mx-auto">
              <div className="w-11 h-11 rounded-xl bg-blue-50 dark:bg-blue-500/15 text-[#2563EB] dark:text-blue-400 flex items-center justify-center mb-3.5">
                <Upload className="w-5 h-5" />
              </div>
              <h2 className="font-display font-semibold text-base sm:text-lg text-slate-900 dark:text-slate-100">
                {t.dropzone.title}
              </h2>
              <p className="mt-1.5 text-xs sm:text-sm text-slate-500 dark:text-slate-400 leading-relaxed">
                {lang === 'id'
                  ? `Menerima seluruh ${ALL_FORMATS.length} ekstensi input lintas 12 kategori dengan konversi silang N ke M penuh (termasuk ekstrak .RAR & .ZST/.TAR.ZST):`
                  : `Accepts all ${ALL_FORMATS.length} input extensions across 12 categories with full N-to-M cross-conversion (including .RAR extract & .ZST/.TAR.ZST):`}
              </p>

              {/* All 12 Categories Quick-Select Matrix Chips inside Dropzone */}
              <div className="mt-3.5 flex flex-wrap justify-center gap-1.5">
                {FORMAT_CATEGORIES.map((cat) => {
                  const list = formatsByCategory.get(cat.id) || [];
                  const sampleExts = list
                    .slice(0, 4)
                    .map((f) => f.ext.toUpperCase())
                    .join(', ');
                  return (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => {
                        setActiveCategory(cat.id);
                        if (list[0]) {
                          setSelectedCatalogExt(list[0].ext);
                          onChangePreferredSourceExt(list[0].ext);
                        }
                      }}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-slate-200 dark:border-[#262C39] bg-slate-50/80 hover:bg-blue-50/60 dark:bg-[#171B23] dark:hover:bg-[#1E2430] text-[11px] text-slate-700 dark:text-slate-300 transition-colors cursor-pointer"
                    >
                      <span className="font-semibold text-slate-900 dark:text-slate-100">
                        {cat.label[lang]} ({list.length})
                      </span>
                      <span className="font-mono text-[10px] text-slate-500 dark:text-slate-400">
                        {sampleExts}…
                      </span>
                    </button>
                  );
                })}
              </div>

              <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-2 h-10 px-5 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-sm font-medium transition-colors cursor-pointer"
                >
                  <Upload className="w-4 h-4" />
                  <span>{t.dropzone.browseBtn}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowUrlPanel((prev) => !prev)}
                  className={`inline-flex items-center gap-2 h-10 px-4 rounded-lg border text-sm font-medium transition-colors cursor-pointer ${
                    showUrlPanel
                      ? 'border-[#2563EB] bg-blue-50 dark:bg-blue-500/15 text-[#2563EB] dark:text-blue-400'
                      : 'border-slate-300 dark:border-[#2A303E] bg-white dark:bg-[#181C24] hover:bg-slate-50 dark:hover:bg-[#1E2430] text-slate-800 dark:text-slate-100'
                  }`}
                >
                  <Link2 className="w-4 h-4 text-[#2563EB] dark:text-blue-400" />
                  <span>
                    {lang === 'id' ? 'Konversi dari Tautan (URL)' : 'Convert from Link (URL)'}
                  </span>
                </button>
              </div>
            </div>

            {showUrlPanel ? (
              <UrlIngestPanel
                lang={lang}
                mode="converter_batch"
                isAuthenticated={authUser.isAuthenticated}
                authBearerToken={authBearerToken}
                existingQueueCount={queue.length}
                targetFormat={preferredTargetExt}
                onOpenAuthModal={onOpenAuthModal}
                onQueueBatchUrls={onQueueRemoteUrls}
                onConvertBatchUrlsNow={onConvertUrlsNow}
                onClose={() => setShowUrlPanel(false)}
              />
            ) : null}

            {/* Active Quota Tier Bar (Guest ÷ 4 vs Akun VZ) */}
            <div className="mt-6 pt-4 border-t border-slate-200 dark:border-[#232732] flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-slate-600 dark:text-slate-400 font-mono tabular-nums">
                <span className="font-sans font-semibold text-slate-800 dark:text-slate-200">
                  {authUser.isAuthenticated
                    ? lang === 'id'
                      ? 'Kuota Akun VZ Aktif (4×):'
                      : 'Active VZ Account Quota (4×):'
                    : lang === 'id'
                      ? 'Kuota Mode Publik (Non-Login = Akun VZ ÷ 4):'
                      : 'Public Guest Quota (VZ Account ÷ 4):'}
                </span>
                <span>
                  {lang === 'id' ? `Maks ${maxBatchFiles} berkas/batch` : `Max ${maxBatchFiles} files/batch`}
                </span>
                <span>·</span>
                <span>
                  {lang === 'id' ? 'Gambar/RAW' : 'Image/RAW'} {activeQuotaNumbers.image_raw} MB
                </span>
                <span>·</span>
                <span>
                  Office/Doc {activeQuotaNumbers.office_doc} MB
                </span>
                <span>·</span>
                <span>
                  {lang === 'id' ? 'Arsip' : 'Archive'} {activeQuotaNumbers.archive} MB
                </span>
                <span>·</span>
                <span>
                  Video/Audio {activeQuotaNumbers.media_av} MB
                </span>
              </div>

              {!authUser.isAuthenticated ? (
                <button
                  type="button"
                  onClick={onOpenAuthModal}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#2563EB] dark:text-blue-400 hover:underline cursor-pointer shrink-0"
                >
                  <ShieldCheck className="w-3.5 h-3.5" />
                  <span>
                    {lang === 'id'
                      ? 'Masuk Akun VZ → Naikkan ke 50 berkas & 128/64/256/768 MB'
                      : 'Sign In with VZ Account → Upgrade to 50 files & 128/64/256/768 MB'}
                  </span>
                </button>
              ) : null}
            </div>

            {/* Instant Sample File Bar */}
            <div className="mt-4 pt-4 border-t border-slate-200 dark:border-[#232732]">
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400 mb-2.5 text-center sm:text-left">
                {t.dropzone.sampleLabel}
              </p>
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
                {sampleButtons.map((s) => {
                  const Icon = s.icon;
                  const busy = loadingSample === s.kind;
                  return (
                    <button
                      key={s.kind}
                      type="button"
                      disabled={busy}
                      onClick={() => handleSampleClick(s.kind)}
                      className="flex items-center gap-2 px-2.5 py-2 rounded-lg border border-slate-200 dark:border-[#262C39] bg-slate-50/70 hover:bg-slate-100 dark:bg-[#171B23] dark:hover:bg-[#1E2430] text-left transition-colors cursor-pointer disabled:opacity-60"
                    >
                      {busy ? (
                        <Loader2 className="w-4 h-4 animate-spin text-[#2563EB] shrink-0" />
                      ) : (
                        <Icon className="w-4 h-4 text-[#2563EB] dark:text-blue-400 shrink-0" />
                      )}
                      <div className="min-w-0">
                        <div className="font-mono text-xs font-medium text-slate-800 dark:text-slate-100 truncate">
                          {s.label}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                          {s.hint}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Active Conversion Queue with Batch Cap Counter & Download All ZIP */}
      <section className="rounded-xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#13161C] overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-[#232732] flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            {queue.length > 0 ? (
              <input
                type="checkbox"
                aria-label={lang === 'id' ? 'Pilih semua berkas di antrean' : 'Select all queued files'}
                checked={queue.length > 0 && activeSelectedIds.length === queue.length}
                onChange={toggleSelectAll}
                className="w-4 h-4 rounded border-slate-300 dark:border-slate-600 text-[#2563EB] cursor-pointer"
              />
            ) : null}
            <h2 className="font-display font-semibold text-sm sm:text-base text-slate-900 dark:text-slate-100">
              {t.queue.title}
            </h2>
            <span className="font-mono text-xs tabular-nums text-slate-500 dark:text-slate-400">
              ({queue.length}/{maxBatchFiles} {lang === 'id' ? 'berkas' : 'files'})
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {completedLocalCount >= 2 ? (
              <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-600 dark:text-slate-300 cursor-pointer px-2 py-1 rounded border border-slate-200 dark:border-[#2A303E]">
                <input
                  type="checkbox"
                  checked={nestedBatchZip}
                  onChange={(e) => setNestedBatchZip(e.target.checked)}
                  className="rounded border-slate-300 dark:border-slate-600 text-[#2563EB]"
                />
                <span>{lang === 'id' ? 'ZIP dalam ZIP' : 'ZIP-in-ZIP'}</span>
              </label>
            ) : null}
            {completedLocalCount > 0 ? (
              <button
                type="button"
                disabled={zipBundling}
                onClick={() => onDownloadAllZip(nestedBatchZip)}
                className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-medium transition-colors cursor-pointer disabled:opacity-60"
              >
                {zipBundling ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <FileArchive className="w-3.5 h-3.5" />
                )}
                <span>
                  {lang === 'id'
                    ? `Unduh Semua .ZIP (${completedLocalCount})`
                    : `Download All .ZIP (${completedLocalCount})`}
                </span>
              </button>
            ) : null}
            {completedCount > 0 ? (
              <button
                type="button"
                onClick={onClearCompleted}
                className="h-8 px-3 rounded-lg border border-slate-200 dark:border-[#2A303E] text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-[#1C212B] cursor-pointer"
              >
                {t.queue.clearCompleted}
              </button>
            ) : null}
            {pendingCount > 0 ? (
              <button
                type="button"
                onClick={onConvertAll}
                className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-medium transition-colors cursor-pointer"
              >
                <Play className="w-3.5 h-3.5" />
                <span>
                  {t.queue.convertAll} ({pendingCount})
                </span>
              </button>
            ) : null}
          </div>
        </div>

        {/* Contextual Cross-Extension Merge Toolbar when >= 2 queue items are checked */}
        {activeSelectedIds.length >= 2 && onMergeSelected ? (
          <div
            data-testid="batch-merge-toolbar"
            className="px-5 py-3 bg-blue-50/80 dark:bg-blue-500/10 border-b border-blue-200 dark:border-blue-500/30 flex flex-wrap items-center justify-between gap-3"
          >
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <Layers className="w-4 h-4 text-[#2563EB] dark:text-blue-400 shrink-0" />
              <span className="font-semibold text-slate-900 dark:text-slate-100">
                {lang === 'id'
                  ? `${activeSelectedIds.length} berkas dipilih untuk Gabung (Merge) Lintas Ekstensi`
                  : `${activeSelectedIds.length} files selected for Cross-Extension Merge`}
              </span>
              {!mergePlan.canMerge ? (
                <span className="text-amber-700 dark:text-amber-300">
                  — {lang === 'id' ? mergePlan.reasonId : mergePlan.reasonEn}
                </span>
              ) : null}
            </div>

            {mergePlan.canMerge ? (
              <div className="flex flex-wrap items-center gap-2">
                {mergePlan.family === 'archive' ? (
                  <select
                    aria-label={lang === 'id' ? 'Mode penggabungan arsip' : 'Archive merge mode'}
                    value={archiveMergeMode}
                    onChange={(e) =>
                      setArchiveMergeMode(e.target.value as 'extract_repack' | 'nested_zip')
                    }
                    className="h-8 px-2.5 rounded-lg border border-blue-300 dark:border-blue-500/40 bg-white dark:bg-[#161A22] text-xs text-slate-800 dark:text-slate-100"
                  >
                    <option value="extract_repack">
                      {lang === 'id' ? 'Mode 1: Ekstrak Dulu & Bungkus Ulang' : 'Mode 1: Extract & Repack'}
                    </option>
                    <option value="nested_zip">
                      {lang === 'id' ? 'Mode 2: Arsip Bersarang (ZIP dalam ZIP)' : 'Mode 2: Nested Archive (ZIP-in-ZIP)'}
                    </option>
                  </select>
                ) : null}

                <select
                  aria-label={lang === 'id' ? 'Format hasil gabungan' : 'Merged output format'}
                  value={effectiveMergeTarget}
                  onChange={(e) => setMergeTargetExt(e.target.value)}
                  className="h-8 px-2.5 rounded-lg border border-blue-300 dark:border-blue-500/40 bg-white dark:bg-[#161A22] font-mono text-xs uppercase font-semibold text-[#2563EB] dark:text-blue-400"
                >
                  {mergePlan.allowedTargets.map((ext) => (
                    <option key={ext} value={ext}>
                      → .{ext.toUpperCase()}
                    </option>
                  ))}
                </select>

                <button
                  type="button"
                  disabled={mergeRunning}
                  onClick={() =>
                    onMergeSelected({
                      ids: activeSelectedIds,
                      targetExt: effectiveMergeTarget,
                      archiveMergeMode,
                    })
                  }
                  className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-medium transition-colors cursor-pointer disabled:opacity-60 whitespace-nowrap"
                >
                  {mergeRunning ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Layers className="w-3.5 h-3.5" />
                  )}
                  <span>
                    {lang === 'id'
                      ? `Gabung (${activeSelectedIds.length}) ke .${effectiveMergeTarget.toUpperCase()}`
                      : `Merge (${activeSelectedIds.length}) to .${effectiveMergeTarget.toUpperCase()}`}
                  </span>
                </button>
              </div>
            ) : null}
          </div>
        ) : null}

        {queue.length === 0 ? (
          <div className="px-6 py-10 text-center space-y-1.5">
            <p className="text-sm font-medium text-slate-700 dark:text-slate-200">
              {t.queue.emptyTitle}
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
              {t.queue.emptyBody}
            </p>
          </div>
        ) : (
          <div className="divide-y divide-slate-200 dark:divide-[#232732]">
            {queue.map((item) => {
              const groupedTargets = getGroupedSupportedTargets(item.sourceExt);
              const ocrEligible = supportsOcrForFormat(item.sourceExt);
              const ocrOn = Boolean(item.options.ocrEnabled);
              const effectiveItemBytes = item.remoteProbedSizeBytes ?? item.file.size;
              const liveTier = resolveExecutionTier(
                item.sourceExt,
                item.targetExt,
                effectiveItemBytes,
                ocrOn
              );
              const isCloudOnly =
                Boolean(item.remoteSourceUrl) ||
                liveTier === 'azure_media_worker' ||
                liveTier === 'cf_container' ||
                liveTier === 'cf_niche_container';
              const advCaps = getAdvancedOptionsCapabilities(item.sourceExt, item.targetExt);
              const showOptions = openOptionsId === item.id && advCaps.hasAdvancedConfigs;
              const itemMaxMb = getMaxFileMbForExtension(
                item.sourceExt,
                authUser.isAuthenticated,
                quotaPolicy
              );
              const liveTelemetry =
                (item.remoteJobId ? queueStatus?.jobs[item.remoteJobId] : undefined) ||
                item.queueTelemetry;
              const lifecycle = resolveQueueItemPublicLifecycle(item, liveTelemetry, lang);

              return (
                <div key={item.id} className="p-4 sm:px-5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    {/* File Info + Multi-Select Checkbox */}
                    <div className="min-w-[260px] flex-1 flex items-start gap-2.5">
                      <input
                        type="checkbox"
                        aria-label={lang === 'id' ? `Pilih ${item.file.name} untuk digabung` : `Select ${item.file.name} for merge`}
                        checked={activeSelectedIds.includes(item.id)}
                        onChange={() => toggleSelectItem(item.id)}
                        className="mt-0.5 w-4 h-4 rounded border-slate-300 dark:border-slate-600 text-[#2563EB] cursor-pointer shrink-0"
                      />
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex items-center gap-2 min-w-0">
                          {item.remoteSourceUrl ? (
                            <Link2 className="w-3.5 h-3.5 text-[#2563EB] dark:text-blue-400 shrink-0" />
                          ) : null}
                          <span
                            title={item.remoteSourceUrl || item.file.name}
                            className="font-medium text-sm text-slate-900 dark:text-slate-100 truncate"
                          >
                            {item.file.name}
                          </span>
                        </div>
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                        <span className="uppercase font-semibold text-slate-700 dark:text-slate-300">
                          .{item.sourceExt}
                        </span>
                        <span>·</span>
                        <span>
                          {item.remoteSourceUrl && item.remoteProbedSizeBytes == null
                            ? lang === 'id'
                              ? `Tautan Langsung Server (Maks ${itemMaxMb} MB)`
                              : `Direct Server Link (Max ${itemMaxMb} MB)`
                            : `${formatBytes(effectiveItemBytes)} / ${itemMaxMb} MB`}
                        </span>
                        {item.remoteSourceUrl ? (
                          <>
                            <span>·</span>
                            <span className="font-sans text-[#2563EB] dark:text-blue-400">
                              {item.remoteProviderLabel || 'URL'} · 0 B {lang === 'id' ? 'Kuota Klien' : 'Client Quota'}
                            </span>
                          </>
                        ) : null}
                        <span>·</span>
                        <span
                          className={`font-sans font-medium ${
                            lifecycle.tone === 'emerald'
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : lifecycle.tone === 'red'
                                ? 'text-red-600 dark:text-red-400'
                                : lifecycle.tone === 'amber'
                                  ? 'text-amber-600 dark:text-amber-400'
                                  : lifecycle.tone === 'blue'
                                    ? 'text-[#2563EB] dark:text-blue-400'
                                    : 'text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          {lifecycle.label}
                          {lifecycle.detail && lifecycle.phase !== 'upload_failed' && lifecycle.phase !== 'process_failed' && lifecycle.phase !== 'cdn_failed'
                            ? ` · ${lifecycle.detail}`
                            : ''}
                        </span>
                        {ocrOn ? (
                          <>
                            <span>·</span>
                            <span className="font-sans font-medium text-[#2563EB] dark:text-blue-400">
                              OCR ({item.options.ocrLanguage || 'ind+eng'})
                            </span>
                          </>
                        ) : null}
                        {item.result ? (
                          <>
                            <span>·</span>
                            <span className="text-emerald-600 dark:text-emerald-400">
                              {formatBytes(item.result.outputBytes)}
                              {item.result.outputWidth && item.result.outputHeight
                                ? ` · ${item.result.outputWidth}×${item.result.outputHeight} px`
                                : ''}{' '}
                              ({item.result.durationMs} ms)
                            </span>
                          </>
                        ) : null}
                        {item.reusedR2Source ? (
                          <>
                            <span>·</span>
                            <span
                              data-testid={`queue-reused-hash-${item.id}`}
                              className="font-sans font-medium text-emerald-700 dark:text-emerald-400"
                            >
                              {lang === 'id' ? '0 B upload ulang · SHA-256 terverifikasi' : '0 B re-upload · SHA-256 verified'}
                            </span>
                          </>
                        ) : null}
                        {(() => {
                          const effectiveExpiresAt = item.shareLink?.expiresAt || item.serverExpiresAt;
                          if (!effectiveExpiresAt || item.purgedFromServer) return null;
                          const retentionPolicy = resolveDynamicRetentionPolicy({
                            sourceFormat: item.sourceExt,
                            targetFormat: item.targetExt,
                            fileName: item.file.name,
                            sizeBytes: effectiveItemBytes,
                          });
                          const retState = computeShareRetentionState({
                            expiresAt: effectiveExpiresAt,
                            retentionSeconds:
                              item.shareLink?.retentionSeconds ||
                              item.serverRetentionSeconds ||
                              retentionPolicy.retentionSeconds,
                            fileLandedAt: item.shareLink?.fileLandedAt || null,
                            createdAt: item.shareLink?.createdAt || null,
                            timerOrigin:
                              item.shareLink?.timerOrigin ||
                              (item.remoteJobId ? 'server_job' : 'share_upload'),
                            lang,
                            nowMs,
                          });
                          return (
                            <>
                              <span>·</span>
                              <span
                                data-testid={`queue-retention-${item.id}`}
                                className={`inline-flex items-center gap-1 font-mono tabular-nums ${
                                  retState.expired
                                    ? 'text-red-600 dark:text-red-400 font-medium'
                                    : retState.expiringSoon
                                      ? 'text-amber-700 dark:text-amber-400 font-semibold'
                                      : 'text-slate-600 dark:text-slate-300'
                                }`}
                                title={retState.originSummary}
                              >
                                <Clock className="w-3 h-3 shrink-0" />
                                <span>
                                  {retState.expired
                                    ? lang === 'id'
                                      ? 'Masa simpan server habis'
                                      : 'Server retention expired'
                                    : lang === 'id'
                                      ? `Sisa ${retState.compactRemainingText} · Habis ${retState.expiresClockLabel}`
                                      : `${retState.compactRemainingText} left · Until ${retState.expiresClockLabel}`}
                                </span>
                              </span>
                            </>
                          );
                        })()}
                      </div>
                      </div>
                    </div>

                    {/* Inline OCR Toggle + Grouped Target Format Selector + Actions */}
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {ocrEligible ? (
                        <button
                          type="button"
                          role="switch"
                          aria-checked={ocrOn}
                          aria-label={`Toggle OCR untuk ${item.file.name}`}
                          disabled={item.status === 'converting'}
                          onClick={() =>
                            onUpdateOptions(item.id, {
                              ocrEnabled: !ocrOn,
                              ocrLanguage: item.options.ocrLanguage || 'ind+eng',
                              ocrMode: item.options.ocrMode || 'extract_text',
                            })
                          }
                          className={`inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border text-xs font-medium transition-colors cursor-pointer ${
                            ocrOn
                              ? 'border-[#2563EB] bg-blue-50 text-[#1D4ED8] dark:bg-blue-500/20 dark:text-blue-300'
                              : 'border-slate-200 dark:border-[#2A303E] bg-white dark:bg-[#181C24] text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-[#1C212B]'
                          }`}
                        >
                          <ScanText className="w-3.5 h-3.5 shrink-0" />
                          <span>OCR</span>
                          <span
                            className={`inline-flex h-4 w-7 items-center rounded-full p-0.5 transition-colors ${
                              ocrOn ? 'bg-[#2563EB]' : 'bg-slate-300 dark:bg-slate-600'
                            }`}
                          >
                            <span
                              className={`h-3 w-3 rounded-full bg-white transition-transform ${
                                ocrOn ? 'translate-x-3' : 'translate-x-0'
                              }`}
                            />
                          </span>
                        </button>
                      ) : null}

                      <div className="flex items-center gap-1.5">
                        <ArrowRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                        <select
                          aria-label={`Format target untuk ${item.file.name}`}
                          value={item.targetExt}
                          disabled={item.status === 'converting'}
                          onChange={(e) => onUpdateTarget(item.id, e.target.value)}
                          className="h-8 px-2.5 rounded-lg border border-slate-200 dark:border-[#2A303E] bg-white dark:bg-[#181C24] font-mono text-xs uppercase font-semibold text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-[#2563EB]/40"
                        >
                          {groupedTargets.map((grp) => (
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
                      </div>

                      {advCaps.supportsThumbnailPreview && item.file.size > 0 && !item.remoteSourceUrl ? (
                        <button
                          type="button"
                          onClick={() => setVisualStudioItemId(item.id)}
                          data-testid={`open-visual-studio-btn-${item.id}`}
                          aria-label={
                            lang === 'id'
                              ? `Buka kanvas visual untuk ${item.file.name}`
                              : `Open visual canvas for ${item.file.name}`
                          }
                          className="inline-flex items-center gap-1 h-8 px-2.5 rounded-lg border border-slate-200 dark:border-[#2A303E] text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-[#1C212B] transition-colors cursor-pointer whitespace-nowrap"
                        >
                          <Crop className="w-3.5 h-3.5 text-[#2563EB] dark:text-blue-400" />
                          <span className="hidden sm:inline">{lang === 'id' ? 'Kanvas' : 'Canvas'}</span>
                        </button>
                      ) : null}

                      {advCaps.hasAdvancedConfigs ? (
                        <button
                          type="button"
                          onClick={() => setOpenOptionsId(showOptions ? null : item.id)}
                          aria-expanded={showOptions}
                          aria-label={lang === 'id' ? `Opsi lanjutan untuk ${item.file.name}` : `Advanced options for ${item.file.name}`}
                          className={`inline-flex items-center gap-1 h-8 px-2.5 rounded-lg border text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                            showOptions
                              ? 'border-[#2563EB] text-[#2563EB] bg-blue-50 dark:bg-blue-500/15 dark:text-blue-300'
                              : 'border-slate-200 dark:border-[#2A303E] text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-[#1C212B]'
                          }`}
                        >
                          <SlidersHorizontal className="w-3.5 h-3.5" />
                          <span className="hidden sm:inline">{lang === 'id' ? 'Opsi Lanjutan' : 'Advanced'}</span>
                        </button>
                      ) : null}

                      {item.status === 'converting' ? (
                        <div className="inline-flex items-center gap-1.5">
                          <span className="inline-flex items-center gap-1.5 h-8 px-2.5 text-xs font-medium text-[#2563EB] dark:text-blue-400">
                            <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                            <span>{lifecycle.label}</span>
                          </span>
                          {lifecycle.canCancel ? (
                            <button
                              type="button"
                              onClick={() => onCancelItem(item.id)}
                              className="inline-flex items-center gap-1 h-8 px-2.5 rounded-lg border border-red-200 dark:border-red-500/40 bg-red-50/80 dark:bg-red-500/10 text-xs font-medium text-red-700 dark:text-red-300 hover:bg-red-100 dark:hover:bg-red-500/20 transition-colors cursor-pointer"
                            >
                              <X className="w-3.5 h-3.5 shrink-0" />
                              <span>{lang === 'id' ? 'Batal' : 'Cancel'}</span>
                            </button>
                          ) : null}
                        </div>
                      ) : item.status === 'completed' && item.result ? (
                        <>
                          {item.optionsDirty && onReconvertItem ? (
                            <button
                              type="button"
                              onClick={() => onReconvertItem(item.id)}
                              data-testid={`queue-reconvert-btn-${item.id}`}
                              className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-medium transition-colors cursor-pointer whitespace-nowrap"
                            >
                              <RefreshCw className="w-3.5 h-3.5" />
                              <span>{lang === 'id' ? 'Konversi Ulang' : 'Re-convert'}</span>
                            </button>
                          ) : null}
                          {(item.result.previewText || item.result.previewDataUrl) ? (
                            <button
                              type="button"
                              onClick={() => setPreviewItem(item)}
                              className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border border-slate-200 dark:border-[#2A303E] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#1C212B] cursor-pointer"
                            >
                              <Eye className="w-3.5 h-3.5" />
                              <span>{t.queue.preview}</span>
                            </button>
                          ) : null}
                          {(() => {
                            const activeShare =
                              item.shareLink && !isShareExpired(item.shareLink.expiresAt, nowMs)
                                ? item.shareLink
                                : null;
                            const effectiveExp = activeShare?.expiresAt || item.serverExpiresAt || null;
                            const shareState = effectiveExp
                              ? computeShareRetentionState({
                                  expiresAt: effectiveExp,
                                  retentionSeconds:
                                    activeShare?.retentionSeconds ||
                                    item.serverRetentionSeconds ||
                                    resolveDynamicRetentionPolicy({
                                      sourceFormat: item.sourceExt,
                                      targetFormat: item.targetExt,
                                      fileName: item.file.name,
                                      sizeBytes: effectiveItemBytes,
                                    }).retentionSeconds,
                                  fileLandedAt: activeShare?.fileLandedAt || null,
                                  createdAt: activeShare?.createdAt || null,
                                  timerOrigin:
                                    activeShare?.timerOrigin ||
                                    (item.remoteJobId ? 'server_job' : 'share_upload'),
                                  lang,
                                  nowMs,
                                })
                              : null;

                            return (
                              <button
                                type="button"
                                disabled={lifecycle.phase === 'uploading_cdn'}
                                onClick={() => onShareItem(item.id)}
                                data-testid={`workspace-share-btn-${item.id}`}
                                title={
                                  activeShare && shareState && !shareState.expired
                                    ? lang === 'id'
                                      ? `Buka tautan aktif · Sisa ${shareState.compactRemainingText} · Habis ${shareState.expiresClockLabel}`
                                      : `Open active link · ${shareState.compactRemainingText} left · Until ${shareState.expiresClockLabel}`
                                    : shareState && !shareState.expired && item.remoteJobId
                                      ? lang === 'id'
                                        ? `Aktifkan tautan berbagi (mengikuti sisa retensi server · Habis ${shareState.expiresClockLabel})`
                                        : `Activate share link (inherits server retention · Until ${shareState.expiresClockLabel})`
                                      : lang === 'id'
                                        ? 'Unggah hasil lokal & buat tautan berbagi sementara'
                                        : 'Upload local result & create temporary share link'
                                }
                                className={`inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                                  activeShare
                                    ? shareState?.expiringSoon
                                      ? 'border-amber-400 bg-amber-50 text-amber-800 dark:border-amber-500/40 dark:bg-amber-500/15 dark:text-amber-300'
                                      : 'border-[#2563EB] bg-blue-50 text-[#1D4ED8] dark:bg-blue-500/20 dark:text-blue-300'
                                    : 'border-slate-200 dark:border-[#2A303E] text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#1C212B]'
                                }`}
                              >
                                {lifecycle.phase === 'uploading_cdn' ? (
                                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                ) : (
                                  <Share2 className="w-3.5 h-3.5" />
                                )}
                                <span className={activeShare ? 'font-mono tabular-nums' : undefined}>
                                  {lifecycle.phase === 'uploading_cdn'
                                    ? lifecycle.label
                                    : activeShare && shareState && !shareState.expired
                                      ? lang === 'id'
                                        ? `Tautan · ${shareState.compactRemainingText}`
                                        : `Link · ${shareState.compactRemainingText}`
                                      : lang === 'id'
                                        ? 'Bagikan'
                                        : 'Share'}
                                </span>
                              </button>
                            );
                          })()}
                          <button
                            type="button"
                            onClick={() => triggerBlobDownload(item.result!.blob, item.result!.outputFileName)}
                            className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-medium transition-colors cursor-pointer whitespace-nowrap"
                          >
                            <Download className="w-3.5 h-3.5" />
                            <span>{t.queue.download}</span>
                          </button>
                          {onPurgeItemNow ? (
                            <button
                              type="button"
                              onClick={() => onPurgeItemNow(item.id)}
                              data-testid={`workspace-purge-now-${item.id}`}
                              title={
                                lang === 'id'
                                  ? 'Hapus permanen berkas dari server & memori browser sekarang juga'
                                  : 'Permanently delete file from server & browser memory right now'
                              }
                              className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border border-red-200 dark:border-red-500/35 bg-red-50/80 dark:bg-red-500/10 text-red-700 dark:text-red-300 hover:bg-red-100 dark:hover:bg-red-500/20 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              <span>{lang === 'id' ? 'Hapus Permanen' : 'Delete Now'}</span>
                            </button>
                          ) : null}
                        </>
                      ) : (
                        <button
                          type="button"
                          onClick={() =>
                            item.optionsDirty && onReconvertItem
                              ? onReconvertItem(item.id)
                              : onConvertOne(item.id)
                          }
                          data-testid={
                            item.optionsDirty ? `queue-reconvert-btn-${item.id}` : undefined
                          }
                          className={`inline-flex items-center gap-1.5 h-8 px-3.5 rounded-lg text-white text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                            item.optionsDirty
                              ? 'bg-amber-600 hover:bg-amber-700'
                              : 'bg-[#2563EB] hover:bg-[#1D4ED8]'
                          }`}
                        >
                          {item.optionsDirty ? (
                            <RefreshCw className="w-3.5 h-3.5" />
                          ) : isCloudOnly ? (
                            <CloudUpload className="w-3.5 h-3.5" />
                          ) : (
                            <Play className="w-3.5 h-3.5" />
                          )}
                          <span>
                            {item.optionsDirty
                              ? lang === 'id'
                                ? 'Konversi Ulang'
                                : 'Re-convert'
                              : lifecycle.canRetry
                                ? lang === 'id'
                                  ? 'Coba Lagi'
                                  : 'Retry'
                                : isCloudOnly
                                  ? t.queue.offloadCloud
                                  : t.queue.convertOne}
                          </span>
                        </button>
                      )}

                      {!(item.status === 'completed' && item.result && onPurgeItemNow) ? (
                        <button
                          type="button"
                          onClick={() => onRemoveItem(item.id)}
                          aria-label={t.queue.remove}
                          className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-500/10 transition-colors cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      ) : null}
                    </div>
                  </div>

                  {/* Live Upload Progress Bar (MB uploaded / total MB & %) */}
                  {lifecycle.phase === 'uploading' ? (
                    <div className="rounded-lg border border-slate-200 dark:border-[#232732] bg-slate-50/80 dark:bg-[#0F1218] p-3 space-y-2">
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-medium text-slate-700 dark:text-slate-200">
                          {lifecycle.label}
                        </span>
                        <span className="font-mono tabular-nums font-semibold text-[#2563EB] dark:text-blue-400">
                          {lifecycle.detail}
                        </span>
                      </div>
                      <div className="h-1.5 w-full rounded-sm bg-slate-200 dark:bg-[#232732] overflow-hidden">
                        <div
                          className="h-full bg-[#2563EB] dark:bg-blue-500 transition-all duration-150"
                          style={{ width: `${Math.min(100, Math.max(2, item.progress))}%` }}
                        />
                      </div>
                    </div>
                  ) : null}

                  {/* Live Queue & Processing Status Card */}
                  {item.status === 'converting' &&
                  (lifecycle.phase === 'queued' || lifecycle.phase === 'processing') &&
                  (isCloudOnly || item.queueTelemetry) ? (() => {
                    const resolvedPool =
                      liveTelemetry?.poolKey || resolvePoolKeyForJob(liveTier, item.sourceExt);
                    const poolSnapshot = resolvedPool ? queueStatus?.pools[resolvedPool] : undefined;
                    return (
                      <LiveQueueStatusCard
                        lang={lang}
                        telemetry={liveTelemetry}
                        poolSnapshot={poolSnapshot}
                        isAuthenticated={authUser.isAuthenticated}
                        onOpenAuthModal={onOpenAuthModal}
                      />
                    );
                  })() : null}

                  {/* Status / Notes Row */}
                  {item.status === 'completed' && item.result ? (() => {
                    const itemRetention = resolveDynamicRetentionPolicy({
                      sourceFormat: item.sourceExt,
                      targetFormat: item.targetExt,
                      fileName: item.file.name,
                      sizeBytes: Math.max(item.file.size, item.result.outputBytes),
                    });
                    const retentionHint =
                      item.remoteJobId || item.shareLink
                        ? lang === 'id'
                          ? `Auto-hapus ${formatRetentionDurationLabel(item.serverRetentionSeconds || item.shareLink?.retentionSeconds || itemRetention.retentionSeconds, 'id')} · atau klik Hapus Permanen setelah mengunduh`
                          : `Auto-delete ${formatRetentionDurationLabel(item.serverRetentionSeconds || item.shareLink?.retentionSeconds || itemRetention.retentionSeconds, 'en')} · or click Delete Now after downloading`
                        : lang === 'id'
                          ? 'Diproses lokal di browser · 0 B di server'
                          : 'Processed locally in browser · 0 B on server';
                    return (
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-emerald-700 dark:text-emerald-400">
                        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                        <span className="font-mono">{item.result.outputFileName}</span>
                        <span className="text-slate-500 dark:text-slate-400">
                          · {retentionHint}
                        </span>
                      </div>
                    );
                  })() : null}

                  {item.status === 'offloaded' ? (() => {
                    const itemRetention = resolveDynamicRetentionPolicy({
                      sourceFormat: item.sourceExt,
                      targetFormat: item.targetExt,
                      fileName: item.file.name,
                      sizeBytes: item.remoteProbedSizeBytes || item.file.size,
                    });
                    const durLabel = formatRetentionDurationLabel(
                      item.serverRetentionSeconds || itemRetention.retentionSeconds,
                      lang
                    );
                    return (
                      <div className="flex flex-wrap items-center gap-2 text-xs text-amber-700 dark:text-amber-300">
                        <CloudUpload className="w-3.5 h-3.5 shrink-0" />
                        <span>
                          {lang === 'id'
                            ? `Dalam antrean pemrosesan · auto-hapus ${durLabel} (bisa dihapus permanen kapan saja di Riwayat Job).`
                            : `In processing queue · auto-deletes after ${durLabel} (can be permanently deleted anytime in Job History).`}
                        </span>
                      </div>
                    );
                  })() : null}

                  {(item.status === 'error' || lifecycle.phase === 'cdn_failed') && (item.error || lifecycle.detail) ? (
                    <div className="flex items-center gap-2 text-xs text-red-600 dark:text-red-400">
                      <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                      <span>
                        <strong className="font-semibold">{lifecycle.label}:</strong>{' '}
                        {item.error || lifecycle.detail}
                      </span>
                    </div>
                  ) : null}

                  {lifecycle.phase === 'cancelled' && item.status === 'ready' ? (
                    <div className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400">
                      <X className="w-3.5 h-3.5 shrink-0" />
                      <span>
                        {lang === 'id'
                          ? 'Dibatalkan · Tekan "Coba Lagi" jika ingin mengulang konversi berkas ini.'
                          : 'Cancelled · Click "Retry" if you want to convert this file again.'}
                      </span>
                    </div>
                  ) : null}

                  {/* Output-Driven Per-File Advanced Options Box (only shown when advCaps.hasAdvancedConfigs === true) */}
                  {showOptions ? (
                    <FileAdvancedOptionsPanel
                      item={item}
                      lang={lang}
                      capabilities={advCaps}
                      onUpdateOptions={onUpdateOptions}
                      onOpenVisualStudio={(target) => setVisualStudioItemId(target.id)}
                      onReconvertItem={
                        onReconvertItem
                          ? (targetId) => {
                              void onReconvertItem(targetId);
                            }
                          : undefined
                      }
                    />
                  ) : null}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Complete 245-Format Catalog (12 Categories) + Interactive N-to-M Matrix Inspector */}
      <section className="rounded-xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#13161C] p-5 sm:p-6 space-y-5">
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
          <div className="space-y-1">
            <h2 className="font-display font-bold text-lg sm:text-xl text-slate-900 dark:text-slate-100">
              {lang === 'id'
                ? 'Katalog Format Lengkap & Matriks Konversi Silang (N → M)'
                : 'Complete Format Catalog & Cross-Conversion Matrix (N → M)'}
            </h2>
            <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
              {lang === 'id'
                ? `Klik salah satu dari ${ALL_FORMATS.length} ekstensi di bawah untuk melihat rincian format tujuan (M) yang dapat dikonversi silang, batas ukuran berkasnya, dan menerapkan pasangan konversi ke Dropzone.`
                : `Click any of the ${ALL_FORMATS.length} extensions below to inspect all supported target formats (M), file size quotas, and apply the conversion pair to the Dropzone.`}
            </p>
          </div>
          <input
            type="search"
            value={formatQuery}
            onChange={(e) => setFormatQuery(e.target.value)}
            placeholder={lang === 'id' ? `Cari ${ALL_FORMATS.length} format (heic, tar.zst, rar, dwg)...` : `Search ${ALL_FORMATS.length} formats (heic, tar.zst, rar, dwg)...`}
            className="h-9 w-full md:w-72 shrink-0 px-3 rounded-lg border border-slate-200 dark:border-[#2A303E] bg-slate-50 dark:bg-[#0F1218] text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#2563EB]/40"
          />
        </div>

        {/* 12 Category Tabs with Exact Counts */}
        <div className="flex flex-wrap gap-1.5 border-b border-slate-200 dark:border-[#232732] pb-3">
          {FORMAT_CATEGORIES.map((cat) => {
            const isSelected = !searchMatches && activeCategory === cat.id;
            return (
              <button
                key={cat.id}
                type="button"
                onClick={() => {
                  setFormatQuery('');
                  setActiveCategory(cat.id);
                  const first = ALL_FORMATS.find((f) => f.category === cat.id);
                  if (first) setSelectedCatalogExt(first.ext);
                }}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                  isSelected
                    ? 'bg-blue-50 text-[#1D4ED8] dark:bg-blue-500/20 dark:text-blue-300'
                    : 'text-slate-600 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-[#1C212B]'
                }`}
              >
                <span>{cat.label[lang]}</span>
                <span className="font-mono text-[11px] tabular-nums opacity-70">
                  {categoryCounts[cat.id] || 0}
                </span>
              </button>
            );
          })}
        </div>

        {/* CloudConvert-inspired 2-Column Catalog Body */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left: Compact Uppercase Extension Grid + Detailed N-to-M Target Matrix */}
          <div className="lg:col-span-8 space-y-3">
            <div className="flex items-center justify-between text-[11px] font-mono uppercase tracking-wider text-slate-500 dark:text-slate-400">
              <span>
                {searchMatches
                  ? lang === 'id'
                    ? `Hasil pencarian "${formatQuery}"`
                    : `Search results for "${formatQuery}"`
                  : `${activeCategoryMeta.label[lang]} · ${activeCategoryMeta.summary[lang]}`}
              </span>
              <span className="tabular-nums shrink-0 ml-2">
                {visibleCatalogFormats.length} {lang === 'id' ? 'terdaftar' : 'listed'}
              </span>
            </div>

            {visibleCatalogFormats.length === 0 ? (
              <p className="text-xs text-slate-500 py-6">
                {lang === 'id' ? 'Ekstensi tidak ditemukan pada katalog.' : 'No matching extensions found.'}
              </p>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {visibleCatalogFormats.map((fmt) => {
                  const selected = inspectedCatalogSpec?.ext === fmt.ext;
                  return (
                    <button
                      key={fmt.ext}
                      type="button"
                      onClick={() => setSelectedCatalogExt(fmt.ext)}
                      className={`px-2.5 py-1.5 rounded-md border font-mono text-[11px] uppercase font-semibold transition-colors cursor-pointer ${
                        selected
                          ? 'border-[#2563EB] bg-blue-50 text-[#1D4ED8] dark:bg-blue-500/20 dark:text-blue-300'
                          : 'border-slate-200 dark:border-[#262C39] bg-slate-50/60 dark:bg-[#0F1218] text-slate-700 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-500'
                      }`}
                    >
                      {fmt.ext}
                    </button>
                  );
                })}
              </div>
            )}

            {/* Selected Extension N-to-M Cross-Conversion Detail Card */}
            {inspectedCatalogSpec ? (
              <div className="rounded-lg border border-slate-200 dark:border-[#232732] bg-slate-50/70 dark:bg-[#0F1218] p-4 space-y-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono font-bold text-sm text-[#2563EB] dark:text-blue-400 uppercase">
                      .{inspectedCatalogSpec.ext}
                    </span>
                    <span className="font-semibold text-slate-900 dark:text-slate-100">
                      {inspectedCatalogSpec.label}
                    </span>
                    {supportsOcrForFormat(inspectedCatalogSpec.ext) ? (
                      <span className="font-mono text-[11px] text-emerald-700 dark:text-emerald-400">
                        · OCR Tersedia
                      </span>
                    ) : null}
                    <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                      ·{' '}
                      {lang === 'id'
                        ? `Batas: ${getMaxFileMbForExtension(inspectedCatalogSpec.ext, false, quotaPolicy)} MB (Publik) / ${getMaxFileMbForExtension(inspectedCatalogSpec.ext, true, quotaPolicy)} MB (SSO)`
                        : `Limit: ${getMaxFileMbForExtension(inspectedCatalogSpec.ext, false, quotaPolicy)} MB (Guest) / ${getMaxFileMbForExtension(inspectedCatalogSpec.ext, true, quotaPolicy)} MB (SSO)`}
                    </span>
                  </div>
                  <span className="font-mono text-[11px] text-slate-500">
                    {inspectedCatalogSpec.vzSubdomain || inspectedCatalogSpec.mimeType}
                  </span>
                </div>

                <p className="text-slate-600 dark:text-slate-400">
                  {inspectedCatalogSpec.description[lang]}
                </p>

                <div className="space-y-2 pt-2 border-t border-slate-200 dark:border-[#232732]">
                  <div className="font-semibold text-slate-800 dark:text-slate-200">
                    {lang === 'id'
                      ? `Dari .${inspectedCatalogSpec.ext.toUpperCase()} dapat dikonversi menjadi ${getSupportedTargets(inspectedCatalogSpec.ext).length} format tujuan (klik untuk memilih):`
                      : `From .${inspectedCatalogSpec.ext.toUpperCase()} converts to ${getSupportedTargets(inspectedCatalogSpec.ext).length} target formats (click to select):`}
                  </div>

                  <div className="space-y-2">
                    {inspectedCatalogGroupedTargets.map((grp) => (
                      <div key={grp.category} className="flex flex-wrap items-center gap-1.5">
                        <span className="font-sans text-[11px] font-medium text-slate-500 dark:text-slate-400 min-w-[120px]">
                          {getCategoryLabel(grp.category)}:
                        </span>
                        {grp.extensions.map((tgtExt) => (
                          <button
                            key={tgtExt}
                            type="button"
                            onClick={() => {
                              onChangePreferredSourceExt(inspectedCatalogSpec.ext);
                              onChangePreferredTargetExt(tgtExt);
                              window.scrollTo({ top: 0, behavior: 'smooth' });
                            }}
                            className="px-2 py-1 rounded border border-slate-200 dark:border-[#2A303E] bg-white dark:bg-[#161A22] hover:border-[#2563EB] hover:text-[#2563EB] dark:hover:text-blue-400 font-mono text-[11px] uppercase font-semibold text-slate-700 dark:text-slate-200 transition-colors cursor-pointer"
                          >
                            .{inspectedCatalogSpec.ext} → .{tgtExt}
                          </button>
                        ))}
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            ) : null}
          </div>

          {/* Right: Common Conversion Types + Smallpdf-style 1-Hour Data Security */}
          <div className="lg:col-span-4 space-y-5 lg:border-l lg:border-slate-200 lg:dark:border-[#232732] lg:pl-6">
            <div className="space-y-3">
              <h3 className="font-mono text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                {lang === 'id' ? 'Konversi Populer' : 'Common Conversion Types'}
              </h3>
              <ul className="space-y-2.5">
                {activeCategoryMeta.commonConversions.map((pair) => (
                  <li key={`${pair.from}-${pair.to}`} className="space-y-0.5">
                    <button
                      type="button"
                      onClick={() => {
                        onChangePreferredSourceExt(pair.from);
                        onChangePreferredTargetExt(pair.to);
                        window.scrollTo({ top: 0, behavior: 'smooth' });
                      }}
                      className="flex items-center gap-1.5 font-mono text-xs font-bold text-slate-900 dark:text-slate-100 hover:text-[#2563EB] uppercase cursor-pointer"
                    >
                      <span>{pair.from}</span>
                      <ArrowRight className="w-3 h-3 text-slate-400" />
                      <span className="text-[#2563EB] dark:text-blue-400">{pair.to}</span>
                    </button>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {pair.caption[lang]}
                    </p>
                  </li>
                ))}
              </ul>
            </div>

            <div className="pt-4 border-t border-slate-200 dark:border-[#232732] space-y-2 text-xs">
              <div className="flex items-center gap-1.5 font-semibold text-slate-900 dark:text-slate-100">
                <Clock className="w-4 h-4 text-[#2563EB] dark:text-blue-400 shrink-0" />
                <span>
                  {lang === 'id'
                    ? 'Retensi Dinamis (1 Jam / 3 Jam) + Hapus Permanen Instan'
                    : 'Dynamic Retention (1h / 3h) + Instant Permanent Delete'}
                </span>
              </div>
              <p className="text-slate-600 dark:text-slate-400 leading-relaxed">
                {lang === 'id'
                  ? 'Berkas ringan (Dokumen, PDF, Gambar, E-book ≤ 25 MB) otomatis dihapus permanen dalam 1 jam demi privasi ketat. Berkas berat (Video, Audio, Arsip, RAW, CAD atau > 25 MB) disimpan hingga 3 jam agar aman diunduh di koneksi lambat. Anda juga bisa klik "Hapus Permanen" seketika setelah mengunduh.'
                  : 'Lightweight files (Documents, PDFs, Images, E-books <= 25 MB) are permanently deleted after 1 hour for strict privacy. Heavy files (Video, Audio, Archives, RAW, CAD, or > 25 MB) stay for up to 3 hours for slower links. You can also click "Delete Now" right after downloading.'}
              </p>
              <div className="flex items-center gap-1.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                <span>Zero data mining · Patuh UU PDP & UU ITE</span>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Safe Sandboxed Output Preview Modal */}
      {previewItem && previewItem.result ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          aria-label="Pratinjau hasil konversi"
        >
          <div className="w-full max-w-2xl max-h-[85vh] flex flex-col rounded-xl bg-white dark:bg-[#13161C] border border-slate-200 dark:border-[#232732] shadow-2xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-[#232732] flex items-center justify-between gap-3">
              <div className="min-w-0">
                <h3 className="font-mono text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                  {previewItem.result.outputFileName}
                </h3>
                <p className="font-mono text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                  {formatBytes(previewItem.result.outputBytes)}
                  {previewItem.result.outputWidth && previewItem.result.outputHeight
                    ? ` · ${previewItem.result.outputWidth}×${previewItem.result.outputHeight} px`
                    : ''}{' '}
                  · {previewItem.result.outputMime}
                  {previewItem.result.sha256 ? ` · SHA-256 ${previewItem.result.sha256.slice(0, 12)}…` : ''}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPreviewItem(null)}
                aria-label="Tutup pratinjau"
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-[#1C212B] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-auto p-5 bg-slate-50 dark:bg-[#0B0D11]">
              {previewItem.result.previewDataUrl ? (
                <div className="flex justify-center">
                  <img
                    src={previewItem.result.previewDataUrl}
                    alt={previewItem.result.outputFileName}
                    referrerPolicy="no-referrer"
                    className="max-h-[55vh] rounded-lg border border-slate-200 dark:border-[#232732] object-contain"
                  />
                </div>
              ) : (
                <pre className="font-mono text-xs text-slate-800 dark:text-slate-200 whitespace-pre-wrap break-words leading-relaxed">
                  {previewItem.result.previewText}
                </pre>
              )}
            </div>

            <div className="px-5 py-3 border-t border-slate-200 dark:border-[#232732] flex justify-end gap-2 bg-white dark:bg-[#13161C]">
              <button
                type="button"
                onClick={() => setPreviewItem(null)}
                className="h-9 px-3.5 rounded-lg border border-slate-200 dark:border-[#2A303E] text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer"
              >
                {lang === 'id' ? 'Tutup' : 'Close'}
              </button>
              <button
                type="button"
                onClick={() =>
                  triggerBlobDownload(previewItem.result!.blob, previewItem.result!.outputFileName)
                }
                className="inline-flex items-center gap-1.5 h-9 px-4 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-medium cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>{t.queue.download}</span>
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* Large Interactive Visual Canvas Modal (Photo/Vector Crop/Rotate/Resize, Video Trim, Audio Waveform) */}
      {activeVisualStudioItem && activeVisualStudioItem.file.size > 0 ? (
        <VisualMediaStudio
          file={activeVisualStudioItem.file}
          sourceExt={activeVisualStudioItem.sourceExt}
          targetExt={activeVisualStudioItem.targetExt}
          mediaKind={inferVisualMediaKind(activeVisualStudioItem)}
          options={activeVisualStudioItem.options}
          lang={lang}
          variant="modal"
          onUpdateOptions={(patch) => onUpdateOptions(activeVisualStudioItem.id, patch)}
          onClose={() => setVisualStudioItemId(null)}
          footerAction={
            activeVisualStudioItem.status === 'completed' || activeVisualStudioItem.status === 'offloaded' ? (
              <button
                type="button"
                onClick={() => {
                  const targetId = activeVisualStudioItem.id;
                  setVisualStudioItemId(null);
                  if (onReconvertItem) {
                    void onReconvertItem(targetId);
                  } else {
                    void onConvertOne(targetId);
                  }
                }}
                data-testid="visual-studio-apply-reconvert-btn"
                className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-medium transition-colors cursor-pointer whitespace-nowrap"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>
                  {lang === 'id' ? 'Terapkan & Konversi Ulang' : 'Apply & Re-convert'}
                </span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  const targetId = activeVisualStudioItem.id;
                  setVisualStudioItemId(null);
                  void onConvertOne(targetId);
                }}
                data-testid="visual-studio-apply-convert-btn"
                className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-medium transition-colors cursor-pointer whitespace-nowrap"
              >
                <Play className="w-3.5 h-3.5" />
                <span>{lang === 'id' ? 'Terapkan & Konversi' : 'Apply & Convert'}</span>
              </button>
            )
          }
        />
      ) : null}
    </div>
  );
};
