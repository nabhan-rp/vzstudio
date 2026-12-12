export type Language = 'id' | 'en';
export type ThemeMode = 'light' | 'dark';

export type AppView =
  | 'converter'
  | 'pdf-studio'
  | 'media-studio'
  | 'vz-package'
  | 'jobs'
  | 'ecosystem'
  | 'changelog'
  | 'legal';

export type FormatCategory =
  | 'document'
  | 'image'
  | 'video'
  | 'audio'
  | 'spreadsheet'
  | 'presentation'
  | 'ebook'
  | 'archive'
  | 'vector'
  | 'cad'
  | 'font'
  | 'vz_native';

export type ExecutionTier =
  | 'browser_edge'
  | 'cf_worker'
  | 'cf_container'
  | 'azure_media_worker'
  | 'cf_niche_container';

export type EcosystemSourceApp =
  | 'portal'
  | 'vz-desk'
  | 'vz-builder'
  | 'vz-work'
  | 'vz-files';

export type JobStatus =
  | 'queued'
  | 'processing'
  | 'completed'
  | 'offloaded'
  | 'failed';

export type OcrLanguageCode = 'ind+eng' | 'ind' | 'eng' | 'jpn' | 'ara' | 'chi_sim';
export type OcrMode = 'extract_text' | 'searchable_pdf';
export type OcrPdfSubMode = 'dual_layer' | 'reflowed_clean';

export interface FileFormatSpec {
  ext: string; // lowercase without leading dot, e.g. 'docx', 'tar.gz', 'vzdoc'
  label: string;
  mimeType: string;
  category: FormatCategory;
  description: { id: string; en: string };
  supportsInput: boolean;
  supportsOutput: boolean;
  supportsOcr?: boolean;
  vzSubdomain?: string;
}

export interface CommonConversionPair {
  from: string;
  to: string;
  caption: { id: string; en: string };
}

export type ImageResizeMode = 'contain' | 'cover' | 'pad' | 'stretch';
export type ImageUpscaleMode = 'sharp' | 'smooth' | 'pixel';

export interface NormalizedCropRect {
  x: number; // 0..1
  y: number; // 0..1
  w: number; // 0.02..1
  h: number; // 0.02..1
}

export interface ConversionOptions {
  // OCR options (PDF, PPT/PPTX, DjVu, Images)
  ocrEnabled?: boolean;
  enableOcr?: boolean;
  ocrLanguage?: OcrLanguageCode;
  ocrMode?: OcrMode;
  ocrPdfSubMode?: OcrPdfSubMode;
  ocrCopyProtectionPin?: string;
  // Shared visual & Image options
  quality?: number; // 1 - 100
  maxWidth?: number; // target resize width px (supports both upscale & downscale)
  maxHeight?: number; // target resize height px (supports both upscale & downscale)
  resizeMode?: ImageResizeMode; // 'contain' (default) | 'cover' | 'pad' | 'stretch'
  upscaleMode?: ImageUpscaleMode; // 'sharp' (default stepped + unsharp) | 'smooth' | 'pixel'
  aspectRatio?: 'original' | '16:9' | '9:16' | '4:3' | '3:4' | '1:1' | '21:9' | '3:2' | '4:5' | 'custom';
  customAspectWidth?: number; // 1 - 999 (used when aspectRatio === 'custom')
  customAspectHeight?: number; // 1 - 999 (used when aspectRatio === 'custom')
  cropRect?: NormalizedCropRect; // visual studio normalized crop box (0..1)
  rotate?: 0 | 90 | 180 | 270;
  stripMetadata?: boolean;
  stripGpsOnly?: boolean; // Privacy-first: strip ONLY GPS EXIF tags while preserving camera/author EXIF
  backgroundHex?: string; // for JPG/BMP flattening & 'pad' canvas background
  exifArtist?: string;
  exifCopyright?: string;
  exifDescription?: string;
  exifSoftware?: string;
  exifDateTime?: string;
  // Privacy-first write-only GPS/location overwrite (never read/displayed from source in browser)
  exifGpsLat?: number;
  exifGpsLng?: number;
  exifLocationName?: string;
  // Video options (H.264, H.265, MPEG4, VP9, AV1, bitrate, CRF, FPS, slow-motion, resolution up to 96p & custom)
  videoCodec?: 'auto' | 'h264' | 'h265' | 'mpeg4' | 'mpeg2' | 'vp9' | 'vp8' | 'av1' | 'copy';
  videoBitrate?: string;
  videoCrf?: number; // 14 - 42
  videoFps?: number; // 12, 15, 24, 25, 30, 48, 50, 60, 120
  videoSlowMotion?: 'none' | '0.75x' | '0.5x' | '0.25x';
  resolution?:
    | 'original'
    | '2160p'
    | '1440p'
    | '1080p'
    | '720p'
    | '480p'
    | '360p'
    | '240p'
    | '144p'
    | '96p'
    | 'custom';
  videoCustomWidth?: number; // 32 - 7680 px
  videoCustomHeight?: number; // 32 - 4320 px
  videoScaleFilter?: 'lanczos' | 'bicubic' | 'bilinear' | 'neighbor';
  videoSharpen?: boolean; // Detail sharpening pass for micro resolutions (240p/144p/96p) or upscaling
  // Flexible Media Split (Video & Audio -> ZIP)
  mediaSplitEnabled?: boolean;
  mediaSplitMode?: 'ranges' | 'equal_parts' | 'fixed_duration';
  mediaSplitRanges?: string; // e.g. "00:00.00 - 00:10.12, 00:15.00 - 00:30.24"
  mediaSplitParts?: number; // 2 - 50 equal parts
  mediaSplitDurationSec?: number; // e.g. 30 seconds per clip
  mediaSplitBundleZip?: boolean; // Download split clips bundled in ZIP
  // Archive merge mode
  archiveMergeMode?: 'extract_repack' | 'nested_zip';
  // Audio options
  audioCodec?: 'auto' | 'aac' | 'mp3' | 'opus' | 'flac' | 'pcm' | 'ac3' | 'vorbis' | 'copy';
  audioBitrate?: string;
  audioCompressionLevel?: number; // 0 - 12 (FLAC / MP3 / OGG)
  sampleRate?: number; // 16000 | 22050 | 44100 | 48000 | 96000
  mono?: boolean;
  audioChannels?: 'original' | 'stereo' | 'mono';
  // Media metadata (Video / Audio ID3 / Vorbis / MP4 / WAV RIFF INFO tags)
  metaTitle?: string;
  metaArtist?: string;
  metaAlbum?: string;
  metaYear?: string;
  metaGenre?: string;
  metaComment?: string;
  metaTrack?: string;
  metaCopyright?: string;
  metaComposer?: string;
  metaLanguage?: string; // ISO 639-2 3-letter language code (e.g. ind, eng, jpn)
  // Data / Spreadsheet options
  delimiter?: ',' | ';' | '\t';
  prettyJson?: boolean;
  sheetName?: string;
  // Document / Office & PDF options (iLovePDF + Smallpdf + Classic Metadata + Lock/Unlock + Custom Size)
  docTitle?: string;
  docAuthor?: string;
  docSubject?: string;
  docKeywords?: string;
  docCompany?: string;
  docDescription?: string;
  pageSize?: 'A4' | 'Letter' | 'Legal' | 'A3' | 'A5' | 'F4' | 'custom';
  pdfCustomWidth?: number;
  pdfCustomHeight?: number;
  pdfCustomUnit?: 'mm' | 'cm' | 'in' | 'ft';
  pageOrientation?: 'auto' | 'portrait' | 'landscape';
  pdfCompression?: 'none' | 'screen' | 'ebook' | 'printer' | 'prepress';
  pdfUserPassword?: string;
  pdfOwnerPassword?: string;
  pdfUnlockPassword?: string;
  pdfLockAll?: boolean;
  pdfAllowPrint?: boolean;
  pdfAllowModify?: boolean;
  pdfAllowCopy?: boolean;
  pdfTitle?: string;
  pdfAuthor?: string;
  pdfSubject?: string;
  pdfKeywords?: string;
  pdfCreator?: string;
  pdfProducer?: string;
  pdfWatermark?: string;
  pdfRotation?: 0 | 90 | 180 | 270;
  // Archive options
  archiveCompressionLevel?: number; // 0 - 9
  // E-book options
  ebookTitle?: string;
  ebookAuthor?: string;
  ebookLanguage?: string;
  ebookPublisher?: string;
  ebookIsbn?: string;
  ebookDescription?: string;
  // Packaging options
  vzDocTitle?: string;
  vzAuthor?: string;
}

export interface ConversionResultPayload {
  blob: Blob;
  outputFileName: string;
  outputMime: string;
  outputBytes: number;
  durationMs: number;
  tier: ExecutionTier;
  ocrApplied?: boolean;
  notes?: string;
  previewText?: string;
  previewDataUrl?: string;
  outputWidth?: number;
  outputHeight?: number;
  sha256?: string;
}

export type ShareTimerOrigin = 'server_job' | 'share_upload';

export interface ShareLinkRecord {
  token: string;
  jobId?: string | null;
  fileName: string;
  sourceFormat?: string | null;
  targetFormat?: string | null;
  mimeType: string;
  sizeBytes: number;
  sha256?: string | null;
  r2Key: string;
  shareUrl: string;
  downloadUrl: string;
  cdnDirectUrl: string;
  cdnEnabled: boolean;
  cdnDomain: string;
  downloadsCount: number;
  retentionSeconds: number;
  timerOrigin?: ShareTimerOrigin;
  fileLandedAt?: string;
  createdAt: string;
  expiresAt: string;
  revokeToken?: string;
}

export type ContainerPoolKey = 'office' | 'asset' | 'media' | 'niche';
export type ContainerSlotProvider = 'cloudflare' | 'azure';
export type JobPriorityTier = 'sso_priority' | 'standard';

export type ContainerSlotState = 'busy' | 'idle_warm' | 'idle_cold';

export interface ContainerSlotSnapshot {
  slotIndex: number; // 1-based (1..8 for office/asset, 1..4 for media/niche when hybrid active)
  poolName: string; // e.g. 'office-basic-pool-1' or 'azure-office-pool-1'
  provider: ContainerSlotProvider;
  state: ContainerSlotState;
  warmRemainingSec: number;
  leaseRemainingSec: number;
  activeJobId?: string | null; // only populated for caller's own job or admin
}

export interface ContainerPoolSnapshot {
  poolKey: ContainerPoolKey;
  label: { id: string; en: string };
  instanceType: string;
  sleepAfterSec: number;
  maxSlots: number;
  cloudflareMaxSlots: number;
  azureMaxSlots: number;
  hybridEnabled: boolean;
  busySlots: number;
  cloudflareBusySlots: number;
  azureBusySlots: number;
  warmIdleSlots: number;
  coldIdleSlots: number;
  waitingCount: number;
  ssoWaitingCount: number;
  avgDurationSec: number;
  isFull: boolean;
  slots: ContainerSlotSnapshot[];
}

export interface JobQueueTelemetry {
  jobId: string;
  poolKey: ContainerPoolKey;
  status: 'queued' | 'processing' | 'completed' | 'failed';
  priorityTier: JobPriorityTier;
  agingBoosted: boolean;
  queuePosition: number | null; // 1-based when waiting, null when processing/done
  totalWaitingInPool: number;
  assignedSlot: number | null;
  usedWarmSlot: boolean;
  etaSeconds: number;
  busySlots: number;
  maxSlots: number;
  warmIdleSlots: number;
  updatedAt: string;
}

export interface QueueStatusResponse {
  timestamp: string;
  pools: Record<ContainerPoolKey, ContainerPoolSnapshot>;
  jobs: Record<string, JobQueueTelemetry>;
}

export type QueueLifecyclePhase =
  | 'ready'
  | 'uploading'
  | 'upload_failed'
  | 'queued'
  | 'extracting'
  | 'splitting'
  | 'merging'
  | 'packing_zip'
  | 'translating'
  | 'repairing'
  | 'processing'
  | 'process_failed'
  | 'uploading_cdn'
  | 'cdn_failed'
  | 'completed'
  | 'cancelled';

export interface ConversionQueueItem {
  id: string;
  file: File;
  sourceExt: string;
  targetExt: string;
  status: 'ready' | 'converting' | 'completed' | 'offloaded' | 'error';
  lifecyclePhase?: QueueLifecyclePhase;
  progress: number;
  uploadedBytes?: number;
  totalUploadBytes?: number;
  uploadSpeedBps?: number;
  uploadEtaSeconds?: number | null;
  uploadId?: string;
  tier: ExecutionTier;
  options: ConversionOptions;
  result?: ConversionResultPayload;
  shareLink?: ShareLinkRecord;
  remoteJobId?: string;
  sourceSha256?: string | null;
  reusedR2Source?: boolean;
  remoteSourceUrl?: string;
  remoteProvider?: string;
  remoteProviderLabel?: string;
  remoteProbedSizeBytes?: number | null;
  serverExpiresAt?: string | null;
  serverRetentionSeconds?: number | null;
  purgedFromServer?: boolean;
  optionsDirty?: boolean;
  queueTelemetry?: JobQueueTelemetry;
  error?: string;
}

export interface ServerConversionJob {
  id: string;
  sourceApp: EcosystemSourceApp;
  actorSub?: string | null;
  actorLegacySub?: string | null;
  actorEmail: string | null;
  guestSessionId?: string | null;
  inputFileName: string;
  sourceFormat: string;
  targetFormat: string;
  inputBytes: number;
  outputBytes: number | null;
  executionTier: ExecutionTier;
  status: JobStatus;
  priorityTier?: JobPriorityTier;
  poolKey?: ContainerPoolKey | null;
  assignedSlot?: number | null;
  ocrEnabled?: boolean;
  ocrLanguage?: OcrLanguageCode | null;
  r2InputKey: string | null;
  r2OutputKey: string | null;
  sourceSha256?: string | null;
  reusedR2Source?: boolean;
  durationMs: number | null;
  notes: string | null;
  retentionSeconds?: number | null;
  retentionTier?: 'lightweight_1h' | 'heavy_3h' | null;
  expiresAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface VzPackageEntryInfo {
  path: string;
  sizeBytes: number;
  isDirectory: boolean;
}

export interface VzPackageInspection {
  fileName: string;
  extension: string;
  packageKind: 'vz-open-package-v2' | 'vz-shortcut-v1' | 'vz-builder-backup' | 'standard-zip';
  mimeType: string;
  schemaVersion: string | null;
  docTitle: string;
  appName: string;
  subdomain: string | null;
  sha256: string;
  totalBytes: number;
  entries: VzPackageEntryInfo[];
  manifestRaw: Record<string, unknown> | null;
  contentPreview: string;
  extractedMarkdown: string;
  extractedRows: string[][] | null;
  extractedSvg?: string | null;
  contentSha256Verified?: boolean | null;
}

export interface PendingGuestClaimSummary {
  count: number;
  sampleFileNames: string[];
  jobIds: string[];
}

export interface AuthSessionUser {
  isAuthenticated: boolean;
  isAdmin?: boolean;
  role?: 'admin' | 'member' | 'guest';
  sub?: string | null;
  legacyAuth0Sub?: string | null;
  vzMail?: string | null;
  username?: string | null;
  email: string | null;
  emailVerified?: boolean;
  verifiedEmails?: string[];
  legacyEmails?: string[];
  hasLegacyAuth0Link?: boolean;
  recoveredLegacyCount?: number;
  pendingGuestClaimCount?: number;
  name: string | null;
  provider: 'vzaccounts' | 'guest';
  authMethod: 'jwt-jwks' | 'userinfo' | 'vzaccounts-binding' | 'local-dev-fallback' | 'guest';
}

export type FfmpegRoutingMode =
  | 'cf_primary_azure_fallback'
  | 'azure_primary_cf_fallback'
  | 'auto_rotate_hybrid'
  | 'cf_only'
  | 'azure_only';

export type FfmpegEngineTarget = 'cf_container' | 'azure_worker';

export interface FfmpegEngineCircuitState {
  engine: FfmpegEngineTarget;
  label: string;
  configured: boolean;
  status: 'healthy' | 'cooldown' | 'unconfigured';
  openUntilIso: string | null;
  remainingCooldownSec: number;
  consecutiveFailures: number;
  lastError: string | null;
  totalDispatched: number;
  totalFailures: number;
  lastUsedAt: string | null;
}

export interface FfmpegFailoverEvent {
  at: string;
  from: FfmpegEngineTarget;
  to: FfmpegEngineTarget;
  reason: string;
  simulated?: boolean;
}

export interface HybridPoolUsageCounts {
  cfJobs: number;
  azureJobs: number;
  overflowToAzureJobs: number;
  quotaShiftJobs: number;
}

export interface HybridMonthlyUsageSnapshot {
  monthKey: string; // e.g. "2026-12"
  cfBudgetShare: number; // fraction of account-wide 22.5k vCPU-s / 90k GiB-s allocated to VZ Convert
  azureBudgetShare: number; // fraction of subscription-wide 180k vCPU-s / 360k GiB-s / 100GB egress allocated to VZ Convert
  softCapRatio: number; // default 0.85
  cf: {
    vcpuSeconds: number;
    gibSeconds: number;
    jobsCount: number;
    accountFreeVcpuSec: number;
    accountFreeGibSec: number;
    allocatedVcpuSec: number;
    allocatedGibSec: number;
    vcpuPct: number;
    gibPct: number;
    peakPct: number;
    isSoftCapped: boolean;
  };
  azure: {
    vcpuSeconds: number;
    gibSeconds: number;
    egressBytes: number;
    jobsCount: number;
    accountFreeVcpuSec: number;
    accountFreeGibSec: number;
    accountFreeEgressBytes: number;
    allocatedVcpuSec: number;
    allocatedGibSec: number;
    allocatedEgressBytes: number;
    vcpuPct: number;
    gibPct: number;
    egressPct: number;
    peakPct: number;
    isSoftCapped: boolean;
  };
  perPool: Record<ContainerPoolKey, HybridPoolUsageCounts>;
  configuredAzurePools: Record<ContainerPoolKey, boolean>;
  updatedAt: string;
}

export interface FfmpegRoutingStateSnapshot {
  mode: FfmpegRoutingMode;
  defaultMode: FfmpegRoutingMode;
  source: 'kv_override' | 'runtime_override' | 'env_default';
  cooldownSeconds: number;
  requestTimeoutMs: number;
  rotationCounter: number;
  cfConfigured: boolean;
  azureConfigured: boolean;
  azureHost: string | null;
  engines: Record<FfmpegEngineTarget, FfmpegEngineCircuitState>;
  lastFailoverEvent: FfmpegFailoverEvent | null;
  hybridQuota?: HybridMonthlyUsageSnapshot;
}

export interface SystemCapabilitiesResponse {
  service: string;
  domain: string;
  version: string;
  runtime: 'node-express-dev' | 'cloudflare-workers-paid';
  retentionMinutes: number;
  totalFormats: number;
  totalCategories: number;
  tiers: {
    tier1EdgeWasm: { enabled: boolean; maxInputMb: number; cpuLimitSec: number };
    tier2CfContainer: { enabled: boolean; engines: string[]; ocrEngines: string[]; configured: boolean };
    tier3MediaWorker: { enabled: boolean; configured: boolean; provider: string };
    tier4SpecializedNiche?: {
      enabled: boolean;
      configured: boolean;
      instanceType: string;
      scaleToZero: string;
      engines: string[];
    };
    optionalCloudConvertApi: { configured: boolean; freeCreditsPerDay: number; paidStartUsd: number };
  };
  bindings: {
    d1: boolean;
    r2: boolean;
    kv: boolean;
    queues: boolean;
    durableObjects: boolean;
    cronRetentionCleanup: string;
    serviceBindings: string[];
  };
  r2CdnDomain?: string;
  accountsIssuer: string;
  oidcClientId: string;
  oidcConfigured: boolean;
  auth0Domain?: string;
  auth0Configured?: boolean;
}

