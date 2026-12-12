/**
 * VZ Convert (convert.vz.gay) — R2 Multipart Chunked Upload, Signed Container R2 Streaming,
 * Abort Cleanup, and Public-Facing Lifecycle Status Formatter.
 *
 * Solves two production limits for large files (up to 768 MB SSO):
 * 1. Browser -> Worker: Splits files > 20 MiB into 20 MiB R2 multipart parts (well below Cloudflare's
 *    100 MB per-request body limit) with real-time byte/percentage progress and immediate R2
 *    `multipart.abort()` cleanup when the user clicks Cancel.
 * 2. Worker <-> All 4 Containers (Cloudflare Containers & Azure Container Apps): Provides short-lived
 *    HMAC-SHA256 signed streaming endpoints (`/api/v1/internal/r2-stream`) so containers stream input
 *    directly from R2 to disk and upload output (single PUT <= 20 MiB or chunked multipart > 20 MiB)
 *    back to R2 without hitting Base64 / 128 MB Worker isolate memory limits.
 */
import type {
  ConversionOptions,
  ConversionQueueItem,
  JobQueueTelemetry,
  Language,
  OcrLanguageCode,
  QueueLifecyclePhase,
  ServerConversionJob,
} from '../types/converter';
import { computeHmacSha256Hex, timingSafeStringEqual } from './vzAuthVerify';
import { sanitizeConversionOptions } from './advancedOptionsMatrix';
import {
  canAttemptClientR2Reuse,
  computeBlobSha256Hex,
  normalizeReusableJobId,
  normalizeSha256Hex,
} from './r2SourceReuse';

export const DEFAULT_MULTIPART_CHUNK_BYTES = 20 * 1024 * 1024; // 20 MiB per part (>= 5 MiB R2 minimum, <= 100 MB CF cap)
export const LOW_END_MULTIPART_CHUNK_BYTES = 5 * 1024 * 1024; // 5 MiB per part for RAM <= 4 GB (desktop & mobile) or mobile viewports
export const MIN_R2_MULTIPART_PART_BYTES = 5 * 1024 * 1024; // 5 MiB R2 minimum part size (except last part)
export const DIRECT_STREAM_PART_BYTES = 8 * 1024 * 1024; // 8 MiB streaming chunk for CF Container -> Worker -> R2 (keeps Worker RAM constant << 128 MB)
export const MAX_SINGLE_PART_UPLOAD_BYTES = 20 * 1024 * 1024; // Desktop default switch to multipart when file > 20 MiB
export const LOW_END_SINGLE_PART_UPLOAD_BYTES = 5 * 1024 * 1024; // Low-end/mobile switch to zero-copy sliced multipart at > 5 MiB
export const LARGE_VIDEO_THUMBNAIL_DEFER_BYTES = 48 * 1024 * 1024; // Defer auto-thumbnail on video > 48 MB for low-end/mobile devices
export const MAX_CONTAINER_INLINE_BASE64_BYTES = 16 * 1024 * 1024; // Only inline base64 for files <= 16 MiB

export interface AdaptiveUploadProfile {
  isLowEndOrMobile: boolean;
  reason: 'low_memory' | 'mobile_viewport' | 'mobile_low_cpu' | 'desktop_standard';
  chunkSizeBytes: number;
  singlePartMaxBytes: number;
  deferLargeVideoThumbnail: boolean;
}

export interface AdaptiveDeviceHints {
  deviceMemoryGb?: number | null;
  hardwareConcurrency?: number | null;
  viewportWidth?: number | null;
  userAgent?: string | null;
}

/**
 * Resolves the memory-safe upload chunk profile for BOTH desktop and mobile browsers:
 * - Any device (desktop/laptop OR mobile) with `deviceMemory <= 4 GB` -> 5 MiB zero-copy slices.
 * - Mobile viewport (`< 768px`) or mobile UA with low CPU cores (`<= 4`) -> 5 MiB zero-copy slices.
 * - Standard desktop (`> 4 GB RAM` and desktop viewport) -> 20 MiB slices for maximum throughput.
 */
export function resolveAdaptiveUploadProfile(hints?: AdaptiveDeviceHints): AdaptiveUploadProfile {
  const nav =
    typeof navigator !== 'undefined'
      ? (navigator as Navigator & { deviceMemory?: number })
      : undefined;
  const win = typeof window !== 'undefined' ? window : undefined;

  const deviceMemoryGb =
    hints && 'deviceMemoryGb' in hints
      ? hints.deviceMemoryGb
      : typeof nav?.deviceMemory === 'number'
        ? nav.deviceMemory
        : null;
  const hardwareConcurrency =
    hints && 'hardwareConcurrency' in hints
      ? hints.hardwareConcurrency
      : typeof nav?.hardwareConcurrency === 'number'
        ? nav.hardwareConcurrency
        : null;
  const viewportWidth =
    hints && 'viewportWidth' in hints
      ? hints.viewportWidth
      : typeof win?.innerWidth === 'number'
        ? win.innerWidth
        : null;
  const userAgent =
    hints && 'userAgent' in hints
      ? hints.userAgent || ''
      : typeof nav?.userAgent === 'string'
        ? nav.userAgent
        : '';

  const isMobileUa = /Android|iPhone|iPad|iPod|Mobile|webOS/i.test(userAgent);

  if (typeof deviceMemoryGb === 'number' && Number.isFinite(deviceMemoryGb) && deviceMemoryGb <= 4) {
    return {
      isLowEndOrMobile: true,
      reason: 'low_memory',
      chunkSizeBytes: LOW_END_MULTIPART_CHUNK_BYTES,
      singlePartMaxBytes: LOW_END_SINGLE_PART_UPLOAD_BYTES,
      deferLargeVideoThumbnail: true,
    };
  }

  if (typeof viewportWidth === 'number' && Number.isFinite(viewportWidth) && viewportWidth > 0 && viewportWidth < 768) {
    return {
      isLowEndOrMobile: true,
      reason: 'mobile_viewport',
      chunkSizeBytes: LOW_END_MULTIPART_CHUNK_BYTES,
      singlePartMaxBytes: LOW_END_SINGLE_PART_UPLOAD_BYTES,
      deferLargeVideoThumbnail: true,
    };
  }

  if (
    isMobileUa &&
    (hardwareConcurrency == null || (Number.isFinite(hardwareConcurrency) && hardwareConcurrency <= 4))
  ) {
    return {
      isLowEndOrMobile: true,
      reason: 'mobile_low_cpu',
      chunkSizeBytes: LOW_END_MULTIPART_CHUNK_BYTES,
      singlePartMaxBytes: LOW_END_SINGLE_PART_UPLOAD_BYTES,
      deferLargeVideoThumbnail: true,
    };
  }

  return {
    isLowEndOrMobile: false,
    reason: 'desktop_standard',
    chunkSizeBytes: DEFAULT_MULTIPART_CHUNK_BYTES,
    singlePartMaxBytes: MAX_SINGLE_PART_UPLOAD_BYTES,
    deferLargeVideoThumbnail: false,
  };
}

/**
 * Clamps client-requested multipart chunk size on Cloudflare Worker to [5 MiB, 20 MiB].
 */
export function clampRequestedMultipartChunkBytes(rawBytes: unknown): number {
  const n = typeof rawBytes === 'number' ? rawBytes : Number(rawBytes);
  if (!Number.isFinite(n) || n <= 0) return DEFAULT_MULTIPART_CHUNK_BYTES;
  return Math.max(MIN_R2_MULTIPART_PART_BYTES, Math.min(DEFAULT_MULTIPART_CHUNK_BYTES, Math.floor(n)));
}

export interface R2StreamMultipartHandle {
  uploadId: string;
  key: string;
  uploadPart(
    partNumber: number,
    value: ReadableStream<Uint8Array> | ArrayBuffer | Uint8Array | string
  ): Promise<{ partNumber: number; etag: string }>;
  complete(uploadedParts: Array<{ partNumber: number; etag: string }>): Promise<{ key: string; etag?: string }>;
  abort(): Promise<void>;
}

export interface R2StreamTargetBucket {
  put(
    key: string,
    value: ReadableStream<Uint8Array> | ArrayBuffer | Uint8Array | string,
    opts?: Record<string, unknown>
  ): Promise<unknown>;
  createMultipartUpload?(
    key: string,
    opts?: Record<string, unknown>
  ): Promise<R2StreamMultipartHandle>;
}

export interface StreamReadableToR2Result {
  r2Key: string;
  totalBytes: number;
  usedMultipart: boolean;
  partsCount: number;
  peakBufferedBytes: number;
}

export interface MultipartPartDescriptor {
  partNumber: number; // 1-based (1..10000)
  startByte: number;
  endByte: number; // exclusive
  sizeBytes: number;
}

export interface UploadedMultipartPart {
  partNumber: number;
  etag: string;
}

/**
 * Computes deterministic 1-based part slices for a file of `totalBytes`.
 */
export function planMultipartChunks(
  totalBytes: number,
  chunkSizeBytes = DEFAULT_MULTIPART_CHUNK_BYTES
): MultipartPartDescriptor[] {
  const safeTotal = Math.max(0, Math.floor(totalBytes));
  const safeChunk = Math.max(MIN_R2_MULTIPART_PART_BYTES, Math.floor(chunkSizeBytes));
  if (safeTotal === 0) return [];

  const parts: MultipartPartDescriptor[] = [];
  let offset = 0;
  let partNumber = 1;
  while (offset < safeTotal) {
    const endByte = Math.min(safeTotal, offset + safeChunk);
    parts.push({
      partNumber,
      startByte: offset,
      endByte,
      sizeBytes: endByte - offset,
    });
    offset = endByte;
    partNumber++;
  }
  return parts;
}

/**
 * Creates a short-lived HMAC-SHA256 token authorizing a client session to upload parts,
 * complete, or abort a specific `(jobId, uploadId, r2InputKey)` tuple.
 */
export async function createSignedUploadSessionToken(params: {
  jobId: string;
  uploadId: string;
  r2InputKey: string;
  inputBytes: number;
  expiresAtEpochSec: number;
  secret: string;
}): Promise<string> {
  const payload = `vz-mp-v1|${params.jobId}|${params.uploadId}|${params.r2InputKey}|${params.inputBytes}|${params.expiresAtEpochSec}`;
  const sig = await computeHmacSha256Hex(params.secret, payload);
  return `${params.expiresAtEpochSec}.${sig}`;
}

export async function verifySignedUploadSessionToken(params: {
  token: string | null | undefined;
  jobId: string;
  uploadId: string;
  r2InputKey: string;
  inputBytes: number;
  secret: string;
  nowEpochSec?: number;
}): Promise<boolean> {
  if (!params.token || !params.secret) return false;
  const dotIdx = params.token.indexOf('.');
  if (dotIdx <= 0) return false;
  const expSec = Number(params.token.slice(0, dotIdx));
  const providedSig = params.token.slice(dotIdx + 1).trim();
  const nowSec = params.nowEpochSec ?? Math.floor(Date.now() / 1000);
  if (!Number.isFinite(expSec) || expSec < nowSec || !providedSig) {
    return false;
  }
  const payload = `vz-mp-v1|${params.jobId}|${params.uploadId}|${params.r2InputKey}|${params.inputBytes}|${expSec}`;
  const expectedSig = await computeHmacSha256Hex(params.secret, payload);
  return timingSafeStringEqual(providedSig, expectedSig);
}

export type InternalR2StreamMode = 'read' | 'write';

/**
 * Creates an HMAC-SHA256 signature for internal Worker <-> Container R2 streaming
 * (`/api/v1/internal/r2-stream`), valid for both Cloudflare Containers and Azure Container Apps.
 */
export async function signInternalR2StreamParams(params: {
  jobId: string;
  r2Key: string;
  mode: InternalR2StreamMode;
  expiresAtEpochSec: number;
  secret: string;
}): Promise<string> {
  const canonical = `vz-r2stream-v1|${params.jobId}|${params.r2Key}|${params.mode}|${params.expiresAtEpochSec}`;
  return computeHmacSha256Hex(params.secret, canonical);
}

export async function verifyInternalR2StreamParams(params: {
  jobId: string;
  r2Key: string;
  mode: InternalR2StreamMode;
  expiresAtEpochSec: number;
  signature: string | null | undefined;
  secret: string;
  nowEpochSec?: number;
}): Promise<boolean> {
  if (!params.signature || !params.secret || !params.jobId || !params.r2Key) {
    return false;
  }
  const nowSec = params.nowEpochSec ?? Math.floor(Date.now() / 1000);
  if (!Number.isFinite(params.expiresAtEpochSec) || params.expiresAtEpochSec < nowSec) {
    return false;
  }
  const expected = await signInternalR2StreamParams({
    jobId: params.jobId,
    r2Key: params.r2Key,
    mode: params.mode,
    expiresAtEpochSec: params.expiresAtEpochSec,
    secret: params.secret,
  });
  return timingSafeStringEqual(params.signature.trim(), expected);
}

export async function buildSignedContainerR2StreamUrls(params: {
  baseOrigin: string;
  jobId: string;
  r2InputKey: string;
  r2OutputKey: string;
  secret: string;
  ttlSeconds?: number;
  nowEpochSec?: number;
}): Promise<{ inputStreamUrl: string; outputStreamUrl: string; expiresAtEpochSec: number }> {
  const origin = params.baseOrigin.replace(/\/+$/, '');
  const nowSec = params.nowEpochSec ?? Math.floor(Date.now() / 1000);
  const expiresAtEpochSec = nowSec + (params.ttlSeconds ?? 3600);

  const [readSig, writeSig] = await Promise.all([
    signInternalR2StreamParams({
      jobId: params.jobId,
      r2Key: params.r2InputKey,
      mode: 'read',
      expiresAtEpochSec,
      secret: params.secret,
    }),
    signInternalR2StreamParams({
      jobId: params.jobId,
      r2Key: params.r2OutputKey,
      mode: 'write',
      expiresAtEpochSec,
      secret: params.secret,
    }),
  ]);

  const readQs = new URLSearchParams({
    jobId: params.jobId,
    key: params.r2InputKey,
    mode: 'read',
    exp: String(expiresAtEpochSec),
    sig: readSig,
  });

  const writeQs = new URLSearchParams({
    jobId: params.jobId,
    key: params.r2OutputKey,
    mode: 'write',
    exp: String(expiresAtEpochSec),
    sig: writeSig,
  });

  return {
    inputStreamUrl: `${origin}/api/v1/internal/r2-stream?${readQs.toString()}`,
    outputStreamUrl: `${origin}/api/v1/internal/r2-stream?${writeQs.toString()}`,
    expiresAtEpochSec,
  };
}

export function formatMegabytesTabular(bytes: number): string {
  const safe = Math.max(0, Number(bytes) || 0);
  if (safe < 1024 * 1024) {
    return `${(safe / 1024).toFixed(1)} KB`;
  }
  return `${(safe / (1024 * 1024)).toFixed(2)} MB`;
}

export interface PublicLifecyclePresentation {
  phase: QueueLifecyclePhase;
  label: string;
  detail: string | null;
  tone: 'neutral' | 'blue' | 'amber' | 'emerald' | 'red';
  canCancel: boolean;
  canRetry: boolean;
}

/**
 * Resolves the effective public-facing lifecycle phase for a queue item and formats clean,
 * non-technical bilingual status copy with zero internal pool/container/R2 system names.
 */
export function resolveQueueItemPublicLifecycle(
  item: Pick<
    ConversionQueueItem,
    | 'status'
    | 'lifecyclePhase'
    | 'progress'
    | 'uploadedBytes'
    | 'totalUploadBytes'
    | 'uploadSpeedBps'
    | 'uploadEtaSeconds'
    | 'file'
    | 'error'
    | 'queueTelemetry'
  >,
  liveTelemetry: JobQueueTelemetry | undefined,
  lang: Language
): PublicLifecyclePresentation {
  const isId = lang === 'id';
  const totalBytes = item.totalUploadBytes || item.file?.size || 0;
  const uploadedBytes = Math.min(totalBytes, Math.max(0, item.uploadedBytes ?? 0));

  let phase: QueueLifecyclePhase = item.lifecyclePhase || 'ready';
  if (!item.lifecyclePhase) {
    if (item.status === 'ready') phase = 'ready';
    else if (item.status === 'completed') phase = 'completed';
    else if (item.status === 'offloaded') phase = 'queued';
    else if (item.status === 'error') phase = 'process_failed';
    else if (item.status === 'converting') {
      if (liveTelemetry?.status === 'queued') phase = 'queued';
      else phase = 'processing';
    }
  } else if (item.status === 'converting' && (phase === 'queued' || phase === 'processing') && liveTelemetry) {
    if (liveTelemetry.status === 'processing') phase = 'processing';
    else if (liveTelemetry.status === 'queued') phase = 'queued';
  }

  switch (phase) {
    case 'uploading': {
      const pct =
        totalBytes > 0
          ? Math.min(100, Math.max(0, Math.round((uploadedBytes / totalBytes) * 100)))
          : Math.min(100, Math.max(0, Math.round(item.progress)));
      const parts: string[] = [];
      if (totalBytes > 0) {
        parts.push(`${pct}%`);
        parts.push(`${formatMegabytesTabular(uploadedBytes)} / ${formatMegabytesTabular(totalBytes)}`);
      } else {
        parts.push(`${pct}%`);
      }
      if (typeof item.uploadSpeedBps === 'number' && item.uploadSpeedBps > 0) {
        parts.push(formatTransferSpeed(item.uploadSpeedBps));
      }
      if (typeof item.uploadEtaSeconds === 'number' && Number.isFinite(item.uploadEtaSeconds) && item.uploadEtaSeconds > 0) {
        parts.push(`~${formatEtaDuration(item.uploadEtaSeconds, lang)}`);
      }
      return {
        phase,
        label: isId ? 'Sedang diunggah' : 'Uploading',
        detail: parts.join(' · '),
        tone: 'blue',
        canCancel: true,
        canRetry: false,
      };
    }
    case 'upload_failed':
      return {
        phase,
        label: isId ? 'Gagal mengunggah' : 'Upload failed',
        detail: item.error || (isId ? 'Koneksi unggahan terputus.' : 'Upload connection interrupted.'),
        tone: 'red',
        canCancel: false,
        canRetry: true,
      };
    case 'queued': {
      const pos = liveTelemetry?.queuePosition;
      const queueHint =
        pos && pos > 0
          ? isId
            ? `Antrean #${pos}`
            : `Queue #${pos}`
          : isId
            ? 'Menunggu giliran pemrosesan'
            : 'Waiting for processing turn';
      return {
        phase,
        label: isId ? 'Dalam antrean' : 'In queue',
        detail: queueHint,
        tone: 'amber',
        canCancel: true,
        canRetry: false,
      };
    }
    case 'extracting':
      return {
        phase,
        label: isId ? 'Mengekstrak arsip' : 'Extracting archive',
        detail: isId ? 'Membongkar isi arsip dengan aman...' : 'Safely unpacking archive contents...',
        tone: 'blue',
        canCancel: true,
        canRetry: false,
      };
    case 'splitting':
      return {
        phase,
        label: isId ? 'Memotong media' : 'Splitting media',
        detail: isId ? 'Memisahkan segmen sesuai rentang waktu...' : 'Splitting segments per time ranges...',
        tone: 'blue',
        canCancel: true,
        canRetry: false,
      };
    case 'merging':
      return {
        phase,
        label: isId ? 'Menggabungkan berkas' : 'Merging files',
        detail: isId ? 'Menyatukan beberapa berkas ke format tujuan...' : 'Joining selected files into target format...',
        tone: 'blue',
        canCancel: true,
        canRetry: false,
      };
    case 'packing_zip':
      return {
        phase,
        label: isId ? 'Mengemas arsip ZIP' : 'Packing ZIP bundle',
        detail: isId ? 'Menyusun arsip unduhan siap pakai...' : 'Building downloadable ZIP archive...',
        tone: 'blue',
        canCancel: false,
        canRetry: false,
      };
    case 'translating':
      return {
        phase,
        label: isId ? 'Menerjemahkan dokumen' : 'Translating document',
        detail: isId ? 'Memproses terjemahan teks & menyusun ulang dokumen...' : 'Translating text & rebuilding document...',
        tone: 'blue',
        canCancel: true,
        canRetry: false,
      };
    case 'repairing':
      return {
        phase,
        label: isId ? 'Memperbaiki struktur PDF' : 'Repairing PDF structure',
        detail: isId ? 'Memulihkan tabel objek & halaman PDF...' : 'Recovering PDF object table & pages...',
        tone: 'blue',
        canCancel: false,
        canRetry: false,
      };
    case 'processing':
      return {
        phase,
        label: isId ? 'Sedang diproses' : 'Processing',
        detail: isId ? 'Mengonversi berkas Anda...' : 'Converting your file...',
        tone: 'blue',
        canCancel: true,
        canRetry: false,
      };
    case 'process_failed':
      return {
        phase,
        label: isId ? 'Gagal diproses' : 'Processing failed',
        detail: item.error || (isId ? 'Konversi berkas tidak berhasil.' : 'File conversion did not succeed.'),
        tone: 'red',
        canCancel: false,
        canRetry: true,
      };
    case 'uploading_cdn':
      return {
        phase,
        label: isId ? 'Mengunggah ke CDN' : 'Uploading to CDN',
        detail: isId ? 'Menyiapkan tautan berbagi...' : 'Preparing share link...',
        tone: 'blue',
        canCancel: false,
        canRetry: false,
      };
    case 'cdn_failed':
      return {
        phase,
        label: isId ? 'Gagal unggah ke CDN' : 'CDN upload failed',
        detail: item.error || (isId ? 'Gagal membuat tautan berbagi.' : 'Could not create share link.'),
        tone: 'red',
        canCancel: false,
        canRetry: true,
      };
    case 'completed':
      return {
        phase,
        label: isId ? 'Berhasil' : 'Completed',
        detail: isId ? 'Selesai dan siap diunduh' : 'Finished and ready to download',
        tone: 'emerald',
        canCancel: false,
        canRetry: false,
      };
    case 'cancelled':
      return {
        phase,
        label: isId ? 'Dibatalkan' : 'Cancelled',
        detail: isId ? 'Unggahan atau konversi dibatalkan' : 'Upload or conversion cancelled',
        tone: 'neutral',
        canCancel: false,
        canRetry: true,
      };
    case 'ready':
    default:
      return {
        phase: 'ready',
        label: isId ? 'Siap dikonversi' : 'Ready',
        detail: null,
        tone: 'neutral',
        canCancel: false,
        canRetry: false,
      };
  }
}

/**
 * Smoothed EWMA upload speed (bytes/sec) and ETA (seconds) calculator.
 */
export function computeUploadSpeedAndEta(params: {
  deltaBytes: number;
  deltaMs: number;
  uploadedBytes: number;
  totalBytes: number;
  prevEwmaBps?: number;
  totalElapsedMs?: number;
}): { speedBps: number; etaSeconds: number | null } {
  const remaining = Math.max(0, params.totalBytes - params.uploadedBytes);
  let instantBps = 0;
  if (params.deltaBytes > 0 && params.deltaMs >= 50) {
    instantBps = (params.deltaBytes * 1000) / params.deltaMs;
  } else if (params.uploadedBytes > 0 && params.totalElapsedMs && params.totalElapsedMs >= 100) {
    instantBps = (params.uploadedBytes * 1000) / params.totalElapsedMs;
  }

  let speedBps = params.prevEwmaBps ?? 0;
  if (instantBps > 0) {
    speedBps = speedBps > 0 ? speedBps * 0.65 + instantBps * 0.35 : instantBps;
  }

  if (speedBps <= 0) {
    return { speedBps: 0, etaSeconds: null };
  }
  const etaSeconds = remaining > 0 ? Math.max(1, Math.round(remaining / speedBps)) : 0;
  return { speedBps, etaSeconds };
}

export function formatTransferSpeed(bytesPerSec: number): string {
  if (!Number.isFinite(bytesPerSec) || bytesPerSec <= 0) return '0 KB/s';
  if (bytesPerSec >= 1024 * 1024) {
    return `${(bytesPerSec / (1024 * 1024)).toFixed(2)} MB/s`;
  }
  if (bytesPerSec >= 1024) {
    return `${(bytesPerSec / 1024).toFixed(0)} KB/s`;
  }
  return `${Math.round(bytesPerSec)} B/s`;
}

export function formatEtaDuration(seconds: number, lang: Language): string {
  const s = Math.max(1, Math.round(seconds));
  if (s < 60) {
    return lang === 'id' ? `${s} dtk` : `${s}s`;
  }
  const mins = Math.floor(s / 60);
  const rem = s % 60;
  if (mins < 60) {
    return lang === 'id' ? `${mins}m ${rem}d` : `${mins}m ${rem}s`;
  }
  const hrs = Math.floor(mins / 60);
  const remMins = mins % 60;
  return lang === 'id' ? `${hrs}j ${remMins}m` : `${hrs}h ${remMins}m`;
}

export interface BrowserCloudUploadParams {
  file: File;
  sourceExt: string;
  targetExt: string;
  ocrEnabled: boolean;
  ocrLanguage: OcrLanguageCode;
  options?: ConversionOptions;
  authBearerToken?: string | null;
  reuseSourceJobId?: string | null;
  cachedSourceSha256?: string | null;
  serverExpiresAt?: string | null;
  purgedFromServer?: boolean;
  signal: AbortSignal;
  onProgress: (progress: {
    uploadedBytes: number;
    totalBytes: number;
    percent: number;
    speedBps?: number;
    etaSeconds?: number | null;
    uploadId?: string;
  }) => void;
}

export interface BrowserCloudUploadResult {
  job: ServerConversionJob;
  queueTelemetry?: JobQueueTelemetry;
  sourceSha256?: string | null;
  reusedR2Source?: boolean;
}

/**
 * Sends a binary chunk or FormData with XMLHttpRequest so the browser emits granular
 * `xhr.upload.onprogress` events and supports immediate `AbortSignal` cancellation.
 */
function sendXhrWithUploadProgress(params: {
  method: 'POST' | 'PUT';
  url: string;
  headers: Record<string, string>;
  body: Blob | FormData;
  signal: AbortSignal;
  onBytesUploaded?: (loadedBytes: number) => void;
}): Promise<{ status: number; responseText: string }> {
  return new Promise((resolve, reject) => {
    if (params.signal.aborted) {
      reject(new DOMException('Upload dibatalkan oleh pengguna.', 'AbortError'));
      return;
    }

    const xhr = new XMLHttpRequest();
    xhr.open(params.method, params.url, true);

    for (const [k, v] of Object.entries(params.headers)) {
      if (v) xhr.setRequestHeader(k, v);
    }

    const onAbort = () => {
      try {
        xhr.abort();
      } catch {
        // ignore
      }
      reject(new DOMException('Upload dibatalkan oleh pengguna.', 'AbortError'));
    };

    params.signal.addEventListener('abort', onAbort, { once: true });

    if (xhr.upload && params.onBytesUploaded) {
      xhr.upload.onprogress = (ev) => {
        if (ev.lengthComputable) {
          params.onBytesUploaded!(ev.loaded);
        }
      };
    }

    xhr.onload = () => {
      params.signal.removeEventListener('abort', onAbort);
      resolve({ status: xhr.status, responseText: xhr.responseText || '' });
    };

    xhr.onerror = () => {
      params.signal.removeEventListener('abort', onAbort);
      reject(new Error('Koneksi jaringan terputus saat mengunggah berkas.'));
    };

    xhr.onabort = () => {
      params.signal.removeEventListener('abort', onAbort);
      reject(new DOMException('Upload dibatalkan oleh pengguna.', 'AbortError'));
    };

    xhr.send(params.body);
  });
}

/**
 * Browser uploader that automatically uses:
 * - Direct single-request XHR upload with live `upload.onprogress` for files <= 20 MiB
 * - R2 Multipart Chunked Upload (20 MiB parts) for files > 20 MiB up to 768 MiB
 * - Immediate `POST /api/v1/upload/multipart/abort` cleanup on user cancellation so 0 B
 *   of incomplete chunks remain in Cloudflare R2.
 */
export async function uploadCloudJobWithProgressAndMultipart(
  params: BrowserCloudUploadParams
): Promise<BrowserCloudUploadResult> {
  const totalBytes = params.file.size;
  const authHeaders: Record<string, string> = {
    'X-VZ-Source-App': 'portal',
    'X-Requested-With': 'XMLHttpRequest',
    ...(params.authBearerToken ? { Authorization: `Bearer ${params.authBearerToken}` } : {}),
  };

  const sanitizedOpts = params.options ? sanitizeConversionOptions(params.options) : {};
  const hasSanitizedOpts = Object.keys(sanitizedOpts).length > 0;

  const uploadStartMs = performance.now();
  let lastTickMs = uploadStartMs;
  let lastTickBytes = 0;
  let ewmaSpeedBps = 0;

  const emitProgressWithSpeed = (uploadedBytes: number, percent: number, uploadId?: string) => {
    const now = performance.now();
    const deltaMs = now - lastTickMs;
    const deltaBytes = Math.max(0, uploadedBytes - lastTickBytes);
    const computed = computeUploadSpeedAndEta({
      deltaBytes,
      deltaMs,
      uploadedBytes,
      totalBytes,
      prevEwmaBps: ewmaSpeedBps,
      totalElapsedMs: now - uploadStartMs,
    });
    if (deltaMs >= 180 || deltaBytes >= 256 * 1024) {
      ewmaSpeedBps = computed.speedBps;
      lastTickMs = now;
      lastTickBytes = uploadedBytes;
    }
    params.onProgress({
      uploadedBytes,
      totalBytes,
      percent,
      speedBps: computed.speedBps,
      etaSeconds: computed.etaSeconds,
      uploadId,
    });
  };

  params.onProgress({ uploadedBytes: 0, totalBytes, percent: 0, speedBps: 0, etaSeconds: null });

  // Compute or reuse cached SHA-256 of the source file (hardware WebCrypto <= 32 MiB, streaming 4 MiB chunks > 32 MiB)
  let sourceSha256: string | null = normalizeSha256Hex(params.cachedSourceSha256);
  if (!sourceSha256 && totalBytes > 0) {
    try {
      sourceSha256 = await computeBlobSha256Hex(params.file, params.signal);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        throw err;
      }
      sourceSha256 = null;
    }
  }

  // Fast Path 0: Zero-reupload R2 source reuse (< 1h / < 3h) with SHA-256 proof-of-possession
  const candidateReuseJobId = normalizeReusableJobId(params.reuseSourceJobId);
  if (
    candidateReuseJobId &&
    sourceSha256 &&
    canAttemptClientR2Reuse({
      remoteJobId: candidateReuseJobId,
      purgedFromServer: params.purgedFromServer,
      serverExpiresAt: params.serverExpiresAt,
    })
  ) {
    const reuseRes = await fetch('/api/v1/convert/jobs', {
      method: 'POST',
      headers: {
        ...authHeaders,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        sourceApp: 'portal',
        reuseSourceJobId: candidateReuseJobId,
        sourceSha256,
        inputFileName: params.file.name,
        sourceFormat: params.sourceExt,
        targetFormat: params.targetExt,
        inputBytes: totalBytes,
        ocrEnabled: Boolean(params.ocrEnabled),
        ocrLanguage: params.ocrLanguage || 'ind+eng',
        ...(hasSanitizedOpts ? { options: sanitizedOpts } : {}),
      }),
      signal: params.signal,
    });

    const reuseJson = (await reuseRes.json().catch(() => ({}))) as {
      job?: ServerConversionJob;
      queueTelemetry?: JobQueueTelemetry;
      reusedR2Source?: boolean;
      reuseUnavailable?: boolean;
      code?: string;
      error?: string;
    };

    if (reuseRes.ok && reuseJson.job) {
      params.onProgress({ uploadedBytes: totalBytes, totalBytes, percent: 100, speedBps: 0, etaSeconds: 0 });
      return {
        job: reuseJson.job,
        queueTelemetry: reuseJson.queueTelemetry,
        sourceSha256,
        reusedR2Source: Boolean(reuseJson.reusedR2Source ?? reuseJson.job.reusedR2Source ?? true),
      };
    }

    // Only fall back to fresh upload when server reports the cached R2 object is unavailable/expired/mismatched
    const canFallback =
      reuseRes.status === 409 &&
      (reuseJson.reuseUnavailable || reuseJson.code === 'REUSE_UNAVAILABLE');
    if (!canFallback) {
      throw new Error(reuseJson.error || `Gagal memulai konversi ulang (HTTP ${reuseRes.status}).`);
    }
  }

  const adaptiveProfile = resolveAdaptiveUploadProfile();

  // Path A: Small files (<= 5 MiB on low-end/mobile, <= 20 MiB on standard desktop) -> Single XHR with real byte progress
  if (totalBytes <= adaptiveProfile.singlePartMaxBytes) {
    const form = new FormData();
    form.append('file', params.file, params.file.name);
    form.append('sourceApp', 'portal');
    form.append('inputFileName', params.file.name);
    form.append('sourceFormat', params.sourceExt);
    form.append('targetFormat', params.targetExt);
    form.append('inputBytes', String(totalBytes));
    form.append('ocrEnabled', String(Boolean(params.ocrEnabled)));
    form.append('ocrLanguage', params.ocrLanguage || 'ind+eng');
    if (sourceSha256) {
      form.append('sourceSha256', sourceSha256);
    }
    if (hasSanitizedOpts) {
      form.append('options', JSON.stringify(sanitizedOpts));
    }

    const res = await sendXhrWithUploadProgress({
      method: 'POST',
      url: '/api/v1/convert/jobs',
      headers: authHeaders,
      body: form,
      signal: params.signal,
      onBytesUploaded: (loaded) => {
        const clamped = Math.min(totalBytes, Math.max(0, loaded));
        const pct = totalBytes > 0 ? Math.min(100, Math.round((clamped / totalBytes) * 100)) : 100;
        emitProgressWithSpeed(clamped, pct);
      },
    });

    let parsed: { job?: ServerConversionJob; queueTelemetry?: JobQueueTelemetry; reusedR2Source?: boolean; error?: string } = {};
    try {
      parsed = JSON.parse(res.responseText);
    } catch {
      throw new Error(`Unggahan gagal (HTTP ${res.status}).`);
    }
    if (res.status < 200 || res.status >= 300 || !parsed.job) {
      throw new Error(parsed.error || `Gagal mengunggah berkas (HTTP ${res.status}).`);
    }
    params.onProgress({ uploadedBytes: totalBytes, totalBytes, percent: 100, speedBps: ewmaSpeedBps, etaSeconds: 0 });
    return {
      job: parsed.job,
      queueTelemetry: parsed.queueTelemetry,
      sourceSha256: sourceSha256 || parsed.job.sourceSha256 || null,
      reusedR2Source: Boolean(parsed.reusedR2Source),
    };
  }

  // Path B: Large files (> 5 MiB low-end/mobile or > 20 MiB desktop, up to 768 MiB)
  // Streams directly from File handle via zero-copy `file.slice(start, end)` without loading full file into RAM
  const initRes = await fetch('/api/v1/upload/multipart/init', {
    method: 'POST',
    headers: {
      ...authHeaders,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      sourceApp: 'portal',
      inputFileName: params.file.name,
      sourceFormat: params.sourceExt,
      targetFormat: params.targetExt,
      inputBytes: totalBytes,
      chunkSizeBytes: adaptiveProfile.chunkSizeBytes,
      mimeType: params.file.type || 'application/octet-stream',
      ocrEnabled: Boolean(params.ocrEnabled),
      ocrLanguage: params.ocrLanguage || 'ind+eng',
      ...(sourceSha256 ? { sourceSha256 } : {}),
    }),
    signal: params.signal,
  });

  const initJson = (await initRes.json().catch(() => ({}))) as {
    jobId?: string;
    uploadId?: string;
    r2InputKey?: string;
    uploadToken?: string;
    chunkSizeBytes?: number;
    error?: string;
  };

  if (!initRes.ok || !initJson.jobId || !initJson.uploadId || !initJson.r2InputKey || !initJson.uploadToken) {
    throw new Error(initJson.error || `Gagal memulai unggahan bertahap (HTTP ${initRes.status}).`);
  }

  const { jobId, uploadId, r2InputKey, uploadToken } = initJson;
  const chunkSizeBytes = clampRequestedMultipartChunkBytes(
    initJson.chunkSizeBytes || adaptiveProfile.chunkSizeBytes
  );
  const chunks = planMultipartChunks(totalBytes, chunkSizeBytes);
  const completedParts: UploadedMultipartPart[] = [];

  const abortMultipartOnServer = async () => {
    try {
      await fetch('/api/v1/upload/multipart/abort', {
        method: 'POST',
        headers: {
          ...authHeaders,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          jobId,
          uploadId,
          r2InputKey,
          inputBytes: totalBytes,
          uploadToken,
        }),
      });
    } catch {
      // Best-effort abort cleanup
    }
  };

  try {
    for (const chunk of chunks) {
      if (params.signal.aborted) {
        throw new DOMException('Upload dibatalkan oleh pengguna.', 'AbortError');
      }

      const sliceBlob = params.file.slice(chunk.startByte, chunk.endByte);
      const qs = new URLSearchParams({
        jobId,
        uploadId,
        r2InputKey,
        partNumber: String(chunk.partNumber),
        inputBytes: String(totalBytes),
        uploadToken,
      });

      const partRes = await sendXhrWithUploadProgress({
        method: 'PUT',
        url: `/api/v1/upload/multipart/part?${qs.toString()}`,
        headers: {
          ...authHeaders,
          'Content-Type': 'application/octet-stream',
        },
        body: sliceBlob,
        signal: params.signal,
        onBytesUploaded: (loadedInChunk) => {
          const aggregateLoaded = Math.min(
            totalBytes,
            chunk.startByte + Math.min(chunk.sizeBytes, Math.max(0, loadedInChunk))
          );
          const pct = Math.min(99, Math.max(1, Math.round((aggregateLoaded / totalBytes) * 100)));
          emitProgressWithSpeed(aggregateLoaded, pct, uploadId);
        },
      });

      let partJson: { partNumber?: number; etag?: string; error?: string } = {};
      try {
        partJson = JSON.parse(partRes.responseText);
      } catch {
        throw new Error(`Gagal mengunggah bagian #${chunk.partNumber} (HTTP ${partRes.status}).`);
      }

      if (partRes.status < 200 || partRes.status >= 300 || !partJson.etag) {
        throw new Error(
          partJson.error || `Gagal mengunggah bagian #${chunk.partNumber} (HTTP ${partRes.status}).`
        );
      }

      completedParts.push({
        partNumber: chunk.partNumber,
        etag: partJson.etag,
      });

      const finishedBytes = chunk.endByte;
      const pct = Math.min(99, Math.max(1, Math.round((finishedBytes / totalBytes) * 100)));
      emitProgressWithSpeed(finishedBytes, pct, uploadId);
    }

    const completeRes = await fetch('/api/v1/upload/multipart/complete', {
      method: 'POST',
      headers: {
        ...authHeaders,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        jobId,
        uploadId,
        r2InputKey,
        uploadToken,
        sourceApp: 'portal',
        inputFileName: params.file.name,
        sourceFormat: params.sourceExt,
        targetFormat: params.targetExt,
        inputBytes: totalBytes,
        ocrEnabled: Boolean(params.ocrEnabled),
        ocrLanguage: params.ocrLanguage || 'ind+eng',
        ...(sourceSha256 ? { sourceSha256 } : {}),
        ...(hasSanitizedOpts ? { options: sanitizedOpts } : {}),
        parts: completedParts,
      }),
      signal: params.signal,
    });

    const completeJson = (await completeRes.json().catch(() => ({}))) as {
      job?: ServerConversionJob;
      queueTelemetry?: JobQueueTelemetry;
      error?: string;
    };

    if (!completeRes.ok || !completeJson.job) {
      throw new Error(
        completeJson.error || `Gagal menyelesaikan penggabungan berkas (HTTP ${completeRes.status}).`
      );
    }

    params.onProgress({
      uploadedBytes: totalBytes,
      totalBytes,
      percent: 100,
      speedBps: ewmaSpeedBps,
      etaSeconds: 0,
      uploadId,
    });

    return {
      job: completeJson.job,
      queueTelemetry: completeJson.queueTelemetry,
      sourceSha256: sourceSha256 || completeJson.job.sourceSha256 || null,
      reusedR2Source: false,
    };
  } catch (err) {
    // Immediately abort R2 multipart upload on cancellation OR part failure so zero orphan parts consume R2 quota
    await abortMultipartOnServer();
    throw err;
  }
}

/**
 * Pure streaming ReadableStream -> Cloudflare R2 native binding writer.
 *
 * Used by Cloudflare Containers' zero-outbound-egress Direct Response Stream (`tcpPort.fetch`):
 * - NEVER calls `.arrayBuffer()` on the HTTP response body (respects Cloudflare Workers' 128 MB RAM limit even for 768 MB outputs).
 * - Buffers at most `partSizeBytes` (default 8 MiB, >= R2's 5 MiB minimum part size) at a time and immediately uploads each part via `createMultipartUpload().uploadPart()`, allowing GC to reclaim memory between parts.
 * - Uses single `bucket.put()` automatically for small outputs (< `partSizeBytes`) with zero multipart overhead.
 * - Immediately calls `multipart.abort()` on any stream/upload failure or byte-count truncation so 0 orphan parts remain in R2.
 */
export async function streamReadableToR2Multipart(params: {
  bucket: R2StreamTargetBucket;
  r2Key: string;
  stream: ReadableStream<Uint8Array>;
  customMetadata?: Record<string, string>;
  partSizeBytes?: number;
  expectedBytes?: number | null;
}): Promise<StreamReadableToR2Result> {
  const partSize = Math.max(1024, Math.floor(params.partSizeBytes ?? DIRECT_STREAM_PART_BYTES));
  const reader = params.stream.getReader();

  let stagedChunks: Uint8Array[] = [];
  let stagedBytes = 0;
  let totalBytes = 0;
  let peakBufferedBytes = 0;
  let multipart: R2StreamMultipartHandle | null = null;
  const uploadedParts: UploadedMultipartPart[] = [];
  let nextPartNumber = 1;

  const takeExactBytes = (count: number): Uint8Array => {
    const out = new Uint8Array(count);
    let written = 0;
    while (written < count && stagedChunks.length > 0) {
      const head = stagedChunks[0];
      const needed = count - written;
      if (head.byteLength <= needed) {
        out.set(head, written);
        written += head.byteLength;
        stagedChunks.shift();
      } else {
        out.set(head.subarray(0, needed), written);
        stagedChunks[0] = head.subarray(needed);
        written += needed;
      }
    }
    stagedBytes -= written;
    return out;
  };

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;

      const chunk = value instanceof Uint8Array ? value : new Uint8Array(value);
      stagedChunks.push(chunk);
      stagedBytes += chunk.byteLength;
      totalBytes += chunk.byteLength;
      if (stagedBytes > peakBufferedBytes) {
        peakBufferedBytes = stagedBytes;
      }

      // Flush fixed-size parts immediately so Worker RAM stays constant (~8 MiB) even for 768 MB videos
      while (stagedBytes >= partSize) {
        if (!params.bucket.createMultipartUpload) {
          throw new Error('R2 bucket binding tidak mendukung createMultipartUpload untuk berkas streaming besar.');
        }
        if (!multipart) {
          multipart = await params.bucket.createMultipartUpload(params.r2Key, {
            customMetadata: params.customMetadata,
          });
        }
        const partBytes = takeExactBytes(partSize);
        const partNum = nextPartNumber++;
        const uploaded = await multipart.uploadPart(partNum, partBytes);
        uploadedParts.push({ partNumber: uploaded.partNumber || partNum, etag: uploaded.etag });
      }
    }

    if (
      typeof params.expectedBytes === 'number' &&
      Number.isFinite(params.expectedBytes) &&
      params.expectedBytes > 0 &&
      totalBytes !== params.expectedBytes
    ) {
      throw new Error(
        `Stream hasil konversi terputus sebelum lengkap (${totalBytes} dari ${params.expectedBytes} byte diterima).`
      );
    }

    if (!multipart) {
      // Output fit below 1 part (< 8 MiB) -> single native R2 put with zero multipart overhead
      const singleBuf = stagedBytes > 0 ? takeExactBytes(stagedBytes) : new Uint8Array(0);
      await params.bucket.put(params.r2Key, singleBuf, {
        customMetadata: params.customMetadata,
      });
      return {
        r2Key: params.r2Key,
        totalBytes,
        usedMultipart: false,
        partsCount: 1,
        peakBufferedBytes,
      };
    }

    // Final trailing part (R2 allows last part to be smaller than 5 MiB)
    if (stagedBytes > 0) {
      const tailBytes = takeExactBytes(stagedBytes);
      const partNum = nextPartNumber++;
      const uploaded = await multipart.uploadPart(partNum, tailBytes);
      uploadedParts.push({ partNumber: uploaded.partNumber || partNum, etag: uploaded.etag });
    }

    await multipart.complete(uploadedParts);
    return {
      r2Key: params.r2Key,
      totalBytes,
      usedMultipart: true,
      partsCount: uploadedParts.length,
      peakBufferedBytes,
    };
  } catch (err) {
    try {
      await reader.cancel();
    } catch {
      // ignore reader cancel failure
    }
    if (multipart) {
      try {
        await multipart.abort();
      } catch {
        // ignore abort cleanup failure
      }
    }
    throw err;
  } finally {
    stagedChunks = [];
    stagedBytes = 0;
    try {
      reader.releaseLock();
    } catch {
      // ignore
    }
  }
}

