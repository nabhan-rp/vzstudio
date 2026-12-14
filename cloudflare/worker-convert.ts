/**
 * VZ Convert (convert.vz.gay) — Cloudflare Workers Paid Production Entrypoint.
 * Exports:
 *  - default { fetch, queue, scheduled } : Static SPA + HTMLRewriter Dynamic SEO + REST v1 API + Queue consumer + Cron purge
 *  - ConverterRPC                        : Zero-latency Service Binding RPC for desk.vz.gay & builder.vz.gay
 *  - ConvertJobTrackerDO                 : Durable Object for real-time job status coordination
 *  - OfficeContainer                     : Cloudflare Container 1 (basic 1 GiB · sleep 1m · LibreOffice + OCR + Pandoc)
 *  - AssetRawArchiveContainer            : Cloudflare Container 2 (lite 256 MiB · sleep 1m · ImageMagick + LibRaw + librsvg2 + 7z/unar)
 *  - MediaFfmpegContainer                : Cloudflare Container 3 (standard-2 6 GiB · sleep 1m · FFmpeg + SoX + FluidSynth)
 *  - SpecializedNicheContainer           : Cloudflare Container 4 (standard-1 4 GiB / 8 GB disk · sleep 1m · Calibre + Inkscape + GNU LibreDWG + ezdxf)
 */
import { DurableObject, WorkerEntrypoint } from 'cloudflare:workers';
import {
  ALL_FORMATS,
  FORMAT_CATEGORIES,
  getFormatSpec,
  normalizeExtension,
  resolveDynamicSeoMeta,
  resolveExecutionTier,
} from '../src/data/formats';
import { APP_VERSION } from '../src/data/i18n';
import type {
  ContainerPoolKey,
  ContainerSlotProvider,
  ConversionOptions,
  EcosystemSourceApp,
  FfmpegEngineTarget,
  FfmpegRoutingMode,
  JobPriorityTier,
  JobQueueTelemetry,
  OcrLanguageCode,
  PendingGuestClaimSummary,
  QueueStatusResponse,
  ServerConversionJob,
  ShareLinkRecord,
} from '../src/types/converter';
import {
  isScannerProbePath,
  sanitizeConversionOptions,
} from '../src/utils/advancedOptionsMatrix';
import {
  ContainerPoolCoordinator,
  resolvePoolKeyForJob,
  resolveSafeCloudflarePoolName,
  type AcquireSlotResult,
} from '../src/utils/containerPoolScheduler';
import {
  buildAuthSessionSetCookieHeader,
  buildClearAuthSessionCookieHeader,
  buildClearGuestSessionCookieHeader,
  buildContentSecurityPolicyHeader,
  buildDualIdentityJobWhereClause,
  buildGuestSessionSetCookieHeader,
  buildSafeTempR2InputKey,
  buildSafeTempR2OutputKey,
  canActorAccessConversionJob,
  computeAuthCookieMaxAgeSeconds,
  createSignedGuestSessionCookieValue,
  DEFAULT_VZ_ACCOUNTS_ISSUER,
  doesDualIdentityOwnRecord,
  evictSessionCacheByBearer,
  executeReadOnlyUserSummaryQuery,
  extractVerifiedGuestSessionId,
  isAllowedVzOrigin,
  resolveEffectiveAuthHeader,
  revokeVzAccountsAccessToken,
  sanitizeR2ObjectKey,
  sealAuthSessionCookieValue,
  timingSafeStringEqual,
  validateConfiguredMediaWorkerUrl,
  verifyAdminAccess,
  verifyHmacSha256Hex,
  verifyMutationCsrfGuard,
  verifyVzAccountsBearerToken,
  type AuthVerifyOptions,
  type VzServiceBindingFetcher,
} from '../src/utils/vzAuthVerify';
import type { AuthSessionUser } from '../src/types/converter';
import {
  buildHumansTxt,
  buildLlmsFullText,
  buildLlmsSummaryText,
  buildRobotsTxt,
  buildSitemapXml,
  renderAdaptiveMonogramSvg,
  renderDynamicOgCardSvg,
} from '../src/utils/seoAndCrawlerAssets';
import { handleDocumentTranslateRequest } from '../src/utils/serverTranslateHandler';
import {
  resolveQuotaPolicy,
  validateFileAgainstQuota,
} from '../src/utils/quotaConfig';
import {
  buildShareR2ObjectKey,
  buildShareUrls,
  DEFAULT_R2_CDN_DOMAIN,
  DEFAULT_SHARE_TTL_SECONDS,
  extractShareTokenFromPath,
  generateUrlSafeShareToken,
  isShareExpired,
  isValidShareToken,
  MAX_BROWSER_SHARE_UPLOAD_BYTES,
  normalizeR2CdnBaseUrl,
  sanitizeShareFileName,
} from '../src/utils/shareLinkConfig';
import {
  formatRetentionDurationLabel,
  HEAVY_RETENTION_SECONDS,
  inferJobRetentionPolicy,
  LIGHTWEIGHT_RETENTION_SECONDS,
  resolveDynamicRetentionPolicy,
} from '../src/utils/retentionPolicy';
import {
  buildFfmpegRoutingSnapshot,
  createInitialRouterState,
  DEFAULT_FFMPEG_CIRCUIT_COOLDOWN_SEC,
  DEFAULT_FFMPEG_REQUEST_TIMEOUT_MS,
  executeWithHybridFfmpegFailover,
  isValidFfmpegRoutingMode,
  parseFfmpegRoutingMode,
  parsePositiveInt,
  resetFfmpegCircuitBreaker,
  type HybridFfmpegRouterState,
} from '../src/utils/ffmpegRouter';
import {
  CONVERSION_JOBS_D1_MIGRATIONS,
  computeMissingD1Migrations,
  needsSpaShellFallback,
} from '../src/utils/workerSpaRouting';
import {
  getUtcMonthKey,
  resolveHybridQuotaConfig,
  SmartQuotaEgressGuard,
  type HybridDecisionKind,
  type SerializedMonthlyUsageState,
} from '../src/utils/hybridQuotaGuard';
import {
  buildSignedContainerR2StreamUrls,
  clampRequestedMultipartChunkBytes,
  createSignedUploadSessionToken,
  DIRECT_STREAM_PART_BYTES,
  MAX_CONTAINER_INLINE_BASE64_BYTES,
  streamReadableToR2Multipart,
  verifyInternalR2StreamParams,
  verifySignedUploadSessionToken,
  type UploadedMultipartPart,
} from '../src/utils/r2MultipartAndStream';
import {
  BLOCKED_MALICIOUS_INPUT_EXTENSIONS,
  getSupportedInputFormatCatalog,
  normalizeUrlConversionItems,
  openGuardedRemoteUrlStream,
  parseAndValidateUrlBatch,
  pickSmartDefaultTarget,
  probeRemoteUrlMetadata,
  resolveCloudProviderUrl,
  validateConversionPairForUrl,
  VZ_DESK_17_APP_SUBDOMAINS,
} from '../src/utils/remoteUrlIngestion';
import { inspectVzOrZipArchive } from '../src/utils/vzPackageEngine';
import { getSupportedTargets } from '../src/data/formats';
import {
  computeBytesSha256Hex,
  evaluateR2SourceReuse,
  normalizeReusableJobId,
  normalizeSha256Hex,
  selectDeletableR2Keys,
} from '../src/utils/r2SourceReuse';

interface D1PreparedStatementLike {
  bind(...values: unknown[]): D1PreparedStatementLike;
  all<T = Record<string, unknown>>(): Promise<{ results?: T[] }>;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  run(): Promise<{ success: boolean }>;
}

interface D1DatabaseLike {
  prepare(sql: string): D1PreparedStatementLike;
  exec(sql: string): Promise<unknown>;
}

interface KVNamespaceLike {
  get(key: string): Promise<string | null>;
  put(key: string, value: string, opts?: { expirationTtl?: number }): Promise<void>;
}

interface R2MultipartPartResult {
  partNumber: number;
  etag: string;
}

interface R2MultipartUploadLike {
  uploadId: string;
  key: string;
  uploadPart(
    partNumber: number,
    value: ReadableStream<Uint8Array> | ArrayBuffer | Uint8Array | string
  ): Promise<R2MultipartPartResult>;
  complete(uploadedParts: R2MultipartPartResult[]): Promise<{ key: string; etag?: string }>;
  abort(): Promise<void>;
}

interface R2BucketLike {
  get(key: string): Promise<{ arrayBuffer(): Promise<ArrayBuffer>; body?: ReadableStream<Uint8Array> | null; size: number } | null>;
  head?(key: string): Promise<{ size: number; uploaded: Date; customMetadata?: Record<string, string> } | null>;
  put(
    key: string,
    value: ReadableStream<Uint8Array> | ArrayBuffer | Uint8Array | string,
    opts?: Record<string, unknown>
  ): Promise<unknown>;
  createMultipartUpload?(key: string, opts?: Record<string, unknown>): Promise<R2MultipartUploadLike>;
  resumeMultipartUpload?(key: string, uploadId: string): R2MultipartUploadLike;
  list?(opts?: {
    prefix?: string;
    cursor?: string;
    include?: Array<'httpMetadata' | 'customMetadata'>;
  }): Promise<{
    objects: Array<{ key: string; uploaded: Date; customMetadata?: Record<string, string> }>;
    truncated: boolean;
    cursor?: string;
  }>;
  delete?(keys: string | string[]): Promise<void>;
}

interface QueueLike<T = unknown> {
  send(message: T): Promise<void>;
}

interface DurableObjectNamespaceLike {
  idFromName(name: string): unknown;
  get(id: unknown): { fetch(input: Request | string, init?: RequestInit): Promise<Response> };
}

export interface CfConvertEnv {
  ASSETS: { fetch(req: Request): Promise<Response> };
  VZACCOUNTS?: VzServiceBindingFetcher;
  CONVERT_DB: D1DatabaseLike;
  CONVERT_KV: KVNamespaceLike;
  CONVERT_TEMP_R2: R2BucketLike;
  DESK_R2?: R2BucketLike;
  BUILDER_MEDIA_R2?: R2BucketLike;
  CONVERT_QUEUE?: QueueLike<QueueJobMessage>;
  JOB_TRACKER_DO?: DurableObjectNamespaceLike;
  OFFICE_CONTAINER?: DurableObjectNamespaceLike;
  ASSET_CONTAINER?: DurableObjectNamespaceLike;
  MEDIA_CONTAINER?: DurableObjectNamespaceLike;
  NICHE_CONTAINER?: DurableObjectNamespaceLike;
  APP_URL?: string;
  R2_CDN_URL?: string;
  VZ_ACCOUNTS_ISSUER?: string;
  VZ_OIDC_CLIENT_ID?: string;
  VZ_MYACCOUNT_URL?: string;
  AUTH0_DOMAIN?: string;
  AUTH0_CLIENT_ID?: string;
  AUTH0_AUDIENCE?: string;
  INTERNAL_RPC_SECRET?: string;
  TEMP_RETENTION_SECONDS?: string;
  MAX_MB_IMAGE_SSO?: string;
  MAX_MB_OFFICE_SSO?: string;
  MAX_MB_ARCHIVE_SSO?: string;
  MAX_MB_MEDIA_SSO?: string;
  GUEST_QUOTA_DIVISOR?: string;
  MAX_BATCH_FILES_GUEST?: string;
  MAX_BATCH_FILES_SSO?: string;
  MEDIA_WORKER_URL?: string;
  AZURE_NICHE_WORKER_URL?: string;
  AZURE_OFFICE_WORKER_URL?: string;
  AZURE_ASSET_WORKER_URL?: string;
  MEDIA_WORKER_SECRET?: string;
  CALLBACK_HMAC_SECRET?: string;
  SESSION_SECRET?: string;
  VZ_ECOSYSTEM_SHARED_SECRET?: string;
  ADMIN_EMAILS?: string;
  FFMPEG_ROUTING_MODE?: string;
  FFMPEG_CIRCUIT_COOLDOWN_SECONDS?: string;
  FFMPEG_REQUEST_TIMEOUT_MS?: string;
  HYBRID_CF_BUDGET_SHARE?: string;
  HYBRID_AZURE_BUDGET_SHARE?: string;
  HYBRID_SOFT_CAP_RATIO?: string;
  CLOUDCONVERT_API_KEY?: string;
}

function resolveWorkerAuthOptions(env: CfConvertEnv): AuthVerifyOptions {
  return {
    accountsIssuer: env.VZ_ACCOUNTS_ISSUER || env.AUTH0_DOMAIN || DEFAULT_VZ_ACCOUNTS_ISSUER,
    expectedAudience: env.VZ_OIDC_CLIENT_ID || env.AUTH0_AUDIENCE || undefined,
    vzAccountsBinding: env.VZACCOUNTS,
    internalRpcSecret: env.INTERNAL_RPC_SECRET,
    adminEmails: env.ADMIN_EMAILS,
    allowLocalDevFallback: false,
  };
}

interface QueueJobMessage {
  jobId: string;
  sourceApp: EcosystemSourceApp;
  inputFileName: string;
  sourceFormat: string;
  targetFormat: string;
  ocrEnabled?: boolean;
  ocrLanguage?: OcrLanguageCode | null;
  r2InputKey: string | null;
  r2OutputKey: string | null;
  executionTier: ServerConversionJob['executionTier'];
  priorityTier?: JobPriorityTier;
  poolKey?: ContainerPoolKey | null;
  inputBytes?: number;
  ffmpegModeOverride?: FfmpegRoutingMode;
  options?: ConversionOptions;
}

const KV_FFMPEG_MODE_KEY = 'config:ffmpeg_routing_mode';
const KV_FFMPEG_CIRCUIT_PREFIX = 'circuit:ffmpeg:';
const KV_FFMPEG_ROTATION_KEY = 'counter:ffmpeg_rotation';
const KV_HYBRID_USAGE_PREFIX = 'vz:hybrid:usage:';
const KV_RATELIMIT_PREFIX = 'rl:';
const DEFAULT_TEMP_RETENTION_SECONDS = 10_800; // 3 hours (180 minutes)
const MAX_JSON_BODY_BYTES = 1_048_576; // 1 MiB for REST API control payloads

const ALLOWED_SOURCE_APPS: ReadonlySet<EcosystemSourceApp> = new Set([
  'portal',
  'vz-desk',
  'vz-builder',
  'vz-work',
  'vz-files',
]);

const ALLOWED_OCR_LANGS: ReadonlySet<OcrLanguageCode> = new Set([
  'ind+eng',
  'ind',
  'eng',
  'jpn',
  'ara',
  'chi_sim',
]);

const workerFfmpegState: HybridFfmpegRouterState = createInitialRouterState();
const workerHybridQuotaGuard = new SmartQuotaEgressGuard();

function resolveAzurePoolUrls(env: CfConvertEnv): {
  urls: Record<ContainerPoolKey, URL | null>;
  configured: Record<ContainerPoolKey, boolean>;
} {
  const hasSecret = Boolean(env.MEDIA_WORKER_SECRET);
  const urls: Record<ContainerPoolKey, URL | null> = {
    office: validateConfiguredMediaWorkerUrl(env.AZURE_OFFICE_WORKER_URL, false),
    asset: validateConfiguredMediaWorkerUrl(env.AZURE_ASSET_WORKER_URL, false),
    media: validateConfiguredMediaWorkerUrl(env.MEDIA_WORKER_URL, false),
    niche: validateConfiguredMediaWorkerUrl(env.AZURE_NICHE_WORKER_URL, false),
  };
  return {
    urls,
    configured: {
      office: Boolean(hasSecret && urls.office),
      asset: Boolean(hasSecret && urls.asset),
      media: Boolean(hasSecret && urls.media),
      niche: Boolean(hasSecret && urls.niche),
    },
  };
}

async function hydrateHybridQuotaFromKv(env: CfConvertEnv): Promise<void> {
  workerHybridQuotaGuard.updateConfig(resolveHybridQuotaConfig(env));
  if (!env.CONVERT_KV) return;
  try {
    const monthKey = getUtcMonthKey();
    const raw = await env.CONVERT_KV.get(`${KV_HYBRID_USAGE_PREFIX}${monthKey}`);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<SerializedMonthlyUsageState>;
      workerHybridQuotaGuard.hydrate(parsed);
    }
  } catch {
    // Non-fatal fallback to in-isolate counters
  }
}

async function persistHybridQuotaToKv(env: CfConvertEnv): Promise<void> {
  if (!env.CONVERT_KV) return;
  try {
    const serialized = workerHybridQuotaGuard.serialize();
    await env.CONVERT_KV.put(
      `${KV_HYBRID_USAGE_PREFIX}${serialized.monthKey}`,
      JSON.stringify(serialized),
      { expirationTtl: 40 * 86_400 } // Retain for 40 days across month boundary
    );
  } catch {
    // Non-blocking KV sync
  }
}

function resolveInternalHmacSecret(env: CfConvertEnv): string {
  return (
    env.CALLBACK_HMAC_SECRET ||
    env.MEDIA_WORKER_SECRET ||
    env.INTERNAL_RPC_SECRET ||
    env.VZ_ECOSYSTEM_SHARED_SECRET ||
    'vz-convert-internal-hmac-fallback-v1'
  );
}

function resolveCookieSessionSecret(env: CfConvertEnv): string {
  return (
    env.SESSION_SECRET ||
    env.CALLBACK_HMAC_SECRET ||
    env.MEDIA_WORKER_SECRET ||
    env.INTERNAL_RPC_SECRET ||
    env.VZ_ECOSYSTEM_SHARED_SECRET ||
    'vz-convert-internal-hmac-fallback-v1'
  );
}

async function invokeAzurePoolEndpoint(params: {
  endpointUrl: URL;
  path: '/convert' | '/transcode' | '/split' | '/merge' | '/merge-archive';
  secret: string;
  job: QueueJobMessage;
  base64Input?: string;
  inputStreamUrl?: string;
  outputStreamUrl?: string;
  appUrl?: string;
  timeoutMs: number;
}): Promise<{ uploadedToR2?: boolean; outputBase64?: string; outputBytes?: number }> {
  const target = new URL(params.path, params.endpointUrl);
  const res = await fetch(target.toString(), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${params.secret}`,
    },
    body: JSON.stringify({
      ...params.job,
      ...(params.base64Input ? { base64Input: params.base64Input } : {}),
      ...(params.inputStreamUrl ? { inputStreamUrl: params.inputStreamUrl, presignedInputUrl: params.inputStreamUrl } : {}),
      ...(params.outputStreamUrl ? { outputStreamUrl: params.outputStreamUrl, presignedOutputUrl: params.outputStreamUrl } : {}),
      syncResponse: true,
      callbackUrl: `${params.appUrl || 'https://convert.vz.gay'}/api/v1/callbacks/media-worker`,
    }),
    signal: AbortSignal.timeout(Math.max(params.timeoutMs, 180_000)),
  });
  if (!res.ok) {
    const errBody = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(
      errBody.error
        ? `Azure Container (${params.endpointUrl.hostname}): ${errBody.error}`
        : `Azure Container (${params.endpointUrl.hostname}) HTTP ${res.status}`
    );
  }
  return (await res.json().catch(() => ({}))) as {
    uploadedToR2?: boolean;
    outputBase64?: string;
    outputBytes?: number;
  };
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

async function readJsonBody<T = Record<string, unknown>>(
  request: Request,
  maxBytes = MAX_JSON_BODY_BYTES
): Promise<{ ok: true; data: T } | { ok: false; status: number; error: string }> {
  const contentLength = Number(request.headers.get('Content-Length') || '0');
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    return { ok: false, status: 413, error: 'Ukuran payload JSON melebihi batas maksimum server.' };
  }
  try {
    const text = await request.text();
    if (text.length > maxBytes) {
      return { ok: false, status: 413, error: 'Ukuran payload JSON melebihi batas maksimum server.' };
    }
    if (!text.trim()) {
      return { ok: true, data: {} as T };
    }
    return { ok: true, data: JSON.parse(text) as T };
  } catch {
    return { ok: false, status: 400, error: 'Format body JSON tidak valid.' };
  }
}

async function checkKvRateLimit(
  kv: KVNamespaceLike | undefined,
  bucketKey: string,
  maxRequests: number,
  windowSeconds: number
): Promise<boolean> {
  if (!kv) return true;
  try {
    const windowSlot = Math.floor(Date.now() / (windowSeconds * 1000));
    const key = `${KV_RATELIMIT_PREFIX}${bucketKey}:${windowSlot}`;
    const raw = await kv.get(key);
    const current = raw ? Number(raw) : 0;
    if (Number.isFinite(current) && current >= maxRequests) {
      return false;
    }
    await kv.put(key, String((Number.isFinite(current) ? current : 0) + 1), {
      expirationTtl: Math.max(60, windowSeconds + 30),
    });
    return true;
  } catch {
    // Fail open only if KV is temporarily unavailable so valid traffic isn't dropped
    return true;
  }
}

function getClientIp(request: Request): string {
  return (
    request.headers.get('CF-Connecting-IP') ||
    request.headers.get('X-Forwarded-For')?.split(',')[0]?.trim() ||
    'unknown'
  );
}

/**
 * Persists converted bytes returned by a Cloudflare Container directly into
 * `CONVERT_TEMP_R2` BEFORE marking the job completed or acknowledging the queue message.
 * Because the HTTP request to the container remains active until conversion finishes and
 * this R2 upload completes, `sleepAfter = '1m'` can never interrupt an upload.
 */
async function persistContainerOutputToR2(params: {
  env: CfConvertEnv;
  job: QueueJobMessage;
  containerBody: { uploadedToR2?: boolean; outputBase64?: string; outputBytes?: number };
  retentionSeconds: number;
}): Promise<{ r2OutputKey: string | null; outputBytes: number | null; r2Confirmed: boolean }> {
  const safeOutputKey =
    sanitizeR2ObjectKey(
      params.job.r2OutputKey || buildSafeTempR2OutputKey(params.job.jobId, params.job.inputFileName, params.job.targetFormat)
    ) || buildSafeTempR2OutputKey(params.job.jobId, params.job.inputFileName, params.job.targetFormat);

  if (params.containerBody.uploadedToR2) {
    return {
      r2OutputKey: safeOutputKey,
      outputBytes: typeof params.containerBody.outputBytes === 'number' ? params.containerBody.outputBytes : null,
      r2Confirmed: true,
    };
  }

  if (params.containerBody.outputBase64 && params.env.CONVERT_TEMP_R2) {
    const outBytes = base64ToBytes(params.containerBody.outputBase64);
    const expiresAt = new Date(Date.now() + params.retentionSeconds * 1000).toISOString();
    await params.env.CONVERT_TEMP_R2.put(safeOutputKey, outBytes, {
      customMetadata: {
        jobId: params.job.jobId,
        targetFormat: params.job.targetFormat,
        expiresAt,
      },
    });
    return {
      r2OutputKey: safeOutputKey,
      outputBytes: outBytes.byteLength,
      r2Confirmed: true,
    };
  }

  return {
    r2OutputKey: params.job.r2OutputKey,
    outputBytes: typeof params.containerBody.outputBytes === 'number' ? params.containerBody.outputBytes : null,
    r2Confirmed: false,
  };
}

/**
 * Consumes a Cloudflare Container `tcpPort.fetch()` Response using pure streaming
 * (`X-VZ-Direct-Stream: 1`) into `env.CONVERT_TEMP_R2` via 8 MiB chunked multipart upload.
 * - NEVER calls `.arrayBuffer()` on the Response (keeps Worker RAM constant << 128 MB even for 768 MB outputs).
 * - Eliminates Cloudflare Container outbound egress completely (0 bytes sent over public internet).
 * - Falls back cleanly to JSON payload parsing if a container responds with legacy JSON.
 */
async function persistContainerResponseToR2(params: {
  env: CfConvertEnv;
  job: QueueJobMessage;
  response: Response;
  retentionSeconds: number;
}): Promise<{ r2OutputKey: string | null; outputBytes: number | null; r2Confirmed: boolean }> {
  const isDirectStream = params.response.headers.get('X-VZ-Direct-Stream') === '1';
  if (isDirectStream) {
    if (!params.env.CONVERT_TEMP_R2) {
      throw new Error('Binding CONVERT_TEMP_R2 tidak tersedia untuk menyimpan stream hasil konversi.');
    }
    if (!params.response.body) {
      throw new Error('Body stream hasil konversi dari Cloudflare Container kosong.');
    }
    const safeOutputKey =
      sanitizeR2ObjectKey(
        params.job.r2OutputKey || buildSafeTempR2OutputKey(params.job.jobId, params.job.inputFileName, params.job.targetFormat)
      ) || buildSafeTempR2OutputKey(params.job.jobId, params.job.inputFileName, params.job.targetFormat);
    const expiresAt = new Date(Date.now() + params.retentionSeconds * 1000).toISOString();
    const rawHeaderBytes =
      params.response.headers.get('X-VZ-Output-Bytes') || params.response.headers.get('Content-Length');
    const parsedExpectedBytes = rawHeaderBytes ? Number(rawHeaderBytes) : null;
    const expectedBytes =
      parsedExpectedBytes !== null && Number.isFinite(parsedExpectedBytes) && parsedExpectedBytes > 0
        ? parsedExpectedBytes
        : null;

    const streamed = await streamReadableToR2Multipart({
      bucket: params.env.CONVERT_TEMP_R2,
      r2Key: safeOutputKey,
      stream: params.response.body,
      customMetadata: {
        jobId: params.job.jobId,
        targetFormat: params.job.targetFormat,
        expiresAt,
      },
      partSizeBytes: DIRECT_STREAM_PART_BYTES,
      expectedBytes,
    });
    return {
      r2OutputKey: streamed.r2Key,
      outputBytes: streamed.totalBytes,
      r2Confirmed: true,
    };
  }

  const containerBody = (await params.response.json().catch(() => ({}))) as {
    uploadedToR2?: boolean;
    outputBase64?: string;
    outputBytes?: number;
  };
  return persistContainerOutputToR2({
    env: params.env,
    job: params.job,
    containerBody,
    retentionSeconds: params.retentionSeconds,
  });
}

async function hydrateWorkerFfmpegStateFromKv(env: CfConvertEnv): Promise<void> {
  if (!env.CONVERT_KV) return;
  try {
    const [kvMode, cfOpenUntil, azOpenUntil, rotRaw] = await Promise.all([
      env.CONVERT_KV.get(KV_FFMPEG_MODE_KEY),
      env.CONVERT_KV.get(`${KV_FFMPEG_CIRCUIT_PREFIX}cf_container`),
      env.CONVERT_KV.get(`${KV_FFMPEG_CIRCUIT_PREFIX}azure_worker`),
      env.CONVERT_KV.get(KV_FFMPEG_ROTATION_KEY),
    ]);
    workerFfmpegState.overrideMode = isValidFfmpegRoutingMode(kvMode) ? kvMode : null;
    if (cfOpenUntil) {
      const parsed = JSON.parse(cfOpenUntil) as { openUntilMs?: number; lastError?: string };
      workerFfmpegState.engines.cf_container.openUntilMs = Number(parsed.openUntilMs || 0);
      workerFfmpegState.engines.cf_container.lastError = parsed.lastError || null;
    }
    if (azOpenUntil) {
      const parsed = JSON.parse(azOpenUntil) as { openUntilMs?: number; lastError?: string };
      workerFfmpegState.engines.azure_worker.openUntilMs = Number(parsed.openUntilMs || 0);
      workerFfmpegState.engines.azure_worker.lastError = parsed.lastError || null;
    }
    if (rotRaw) {
      const rotNum = Number(rotRaw);
      if (Number.isFinite(rotNum) && rotNum >= 0) {
        workerFfmpegState.rotationCounter = Math.max(workerFfmpegState.rotationCounter, Math.floor(rotNum));
      }
    }
  } catch {
    // Fallback gracefully to in-isolate state if KV read fails
  }
}

async function persistWorkerCircuitToKv(
  env: CfConvertEnv,
  cooldownSec: number
): Promise<void> {
  if (!env.CONVERT_KV) return;
  try {
    const now = Date.now();
    const ops: Promise<void>[] = [
      env.CONVERT_KV.put(KV_FFMPEG_ROTATION_KEY, String(workerFfmpegState.rotationCounter), {
        expirationTtl: 86_400,
      }),
    ];
    for (const eng of ['cf_container', 'azure_worker'] as FfmpegEngineTarget[]) {
      const rec = workerFfmpegState.engines[eng];
      if (rec.openUntilMs > now) {
        const ttl = Math.max(60, Math.ceil((rec.openUntilMs - now) / 1000) + 15);
        ops.push(
          env.CONVERT_KV.put(
            `${KV_FFMPEG_CIRCUIT_PREFIX}${eng}`,
            JSON.stringify({ openUntilMs: rec.openUntilMs, lastError: rec.lastError }),
            { expirationTtl: Math.max(ttl, cooldownSec) }
          )
        );
      }
    }
    await Promise.all(ops);
  } catch {
    // Non-blocking KV sync
  }
}

let ddlInitialized = false;

const D1_SCHEMA_STATEMENTS: readonly string[] = [
  "CREATE TABLE IF NOT EXISTS conversion_jobs (id TEXT PRIMARY KEY, source_app TEXT NOT NULL DEFAULT 'portal', actor_sub TEXT, actor_legacy_sub TEXT, actor_email TEXT, guest_session_id TEXT, input_file_name TEXT NOT NULL, source_format TEXT NOT NULL, target_format TEXT NOT NULL, input_bytes INTEGER NOT NULL DEFAULT 0, output_bytes INTEGER, execution_tier TEXT NOT NULL DEFAULT 'browser_edge', status TEXT NOT NULL DEFAULT 'queued', priority_tier TEXT NOT NULL DEFAULT 'standard', pool_key TEXT, assigned_slot INTEGER, ocr_enabled INTEGER NOT NULL DEFAULT 0, ocr_language TEXT, r2_input_key TEXT, r2_output_key TEXT, source_sha256 TEXT, duration_ms INTEGER, notes TEXT, expires_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)",
  'CREATE TABLE IF NOT EXISTS abuse_reports (id TEXT PRIMARY KEY, category TEXT NOT NULL, reporter_email TEXT NOT NULL, reference_url TEXT, details TEXT NOT NULL, created_at TEXT NOT NULL)',
  'CREATE TABLE IF NOT EXISTS shared_files (token TEXT PRIMARY KEY, job_id TEXT, actor_email TEXT, file_name TEXT NOT NULL, source_format TEXT, target_format TEXT, mime_type TEXT NOT NULL, size_bytes INTEGER NOT NULL DEFAULT 0, sha256 TEXT, r2_key TEXT NOT NULL, revoke_hash TEXT NOT NULL, downloads_count INTEGER NOT NULL DEFAULT 0, retention_seconds INTEGER NOT NULL DEFAULT 10800, created_at TEXT NOT NULL, expires_at TEXT NOT NULL)',
];

async function ensureD1Schema(db: D1DatabaseLike): Promise<void> {
  if (ddlInitialized) return;
  for (const sql of D1_SCHEMA_STATEMENTS) {
    await db.prepare(sql).run();
  }
  // Check existing columns once via PRAGMA table_info so already-migrated D1 databases
  // execute ZERO failing ALTER TABLE statements (eliminating d1_run ERROR noise & latency).
  let existingColNames: string[] | null = null;
  try {
    const info = await db.prepare('PRAGMA table_info(conversion_jobs)').all<{ name?: string }>();
    if (Array.isArray(info.results) && info.results.length > 0) {
      existingColNames = info.results
        .map((row) => String(row.name || '').trim())
        .filter(Boolean);
    }
  } catch {
    existingColNames = null;
  }

  const missingMigrations = computeMissingD1Migrations(
    existingColNames,
    CONVERSION_JOBS_D1_MIGRATIONS
  );
  for (const mig of missingMigrations) {
    try {
      await db.prepare(mig.alterSql).run();
    } catch {
      // Column already exists (or added concurrently by another isolate)
    }
  }
  try {
    await db
      .prepare(
        'CREATE INDEX IF NOT EXISTS idx_conversion_jobs_guest_session ON conversion_jobs (guest_session_id, created_at DESC)'
      )
      .run();
  } catch {
    // Index creation non-fatal
  }
  ddlInitialized = true;
}

async function sha256HexString(input: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function mapDbRowToShareRecord(
  row: Record<string, unknown>,
  env: CfConvertEnv,
  requestOrigin: string,
  includeRevokeToken?: string
): ShareLinkRecord {
  const token = String(row.token);
  const r2Key = String(row.r2_key);
  const cdnBase = normalizeR2CdnBaseUrl(env.R2_CDN_URL);
  const cdnDomain = new URL(cdnBase).hostname || DEFAULT_R2_CDN_DOMAIN;
  const appOrigin = (env.APP_URL || requestOrigin || 'https://convert.vz.gay').replace(/\/+$/, '');
  const urls = buildShareUrls({
    appOrigin,
    r2CdnUrl: cdnBase,
    token,
    r2Key,
  });
  const jobId = row.job_id ? String(row.job_id) : null;
  const createdAt = String(row.created_at);
  const shareExpiresAt = String(row.expires_at);
  const jobExpiresAt = row.job_expires_at ? String(row.job_expires_at) : null;
  const effectiveExpiresAt =
    jobExpiresAt && Number.isFinite(Date.parse(jobExpiresAt)) && Date.parse(jobExpiresAt) < Date.parse(shareExpiresAt)
      ? jobExpiresAt
      : shareExpiresAt;
  const fileLandedAt = row.file_landed_at
    ? String(row.file_landed_at)
    : row.job_created_at
      ? String(row.job_created_at)
      : createdAt;
  const timerOrigin = jobId ? 'server_job' : 'share_upload';

  return {
    token,
    jobId,
    fileName: String(row.file_name),
    sourceFormat: row.source_format ? String(row.source_format) : null,
    targetFormat: row.target_format ? String(row.target_format) : null,
    mimeType: String(row.mime_type || 'application/octet-stream'),
    sizeBytes: Number(row.size_bytes || 0),
    sha256: row.sha256 ? String(row.sha256) : null,
    r2Key,
    shareUrl: urls.shareUrl,
    downloadUrl: urls.downloadUrl,
    cdnDirectUrl: urls.cdnDirectUrl,
    cdnEnabled: true,
    cdnDomain,
    downloadsCount: Number(row.downloads_count || 0),
    retentionSeconds: Number(row.retention_seconds || DEFAULT_SHARE_TTL_SECONDS),
    timerOrigin,
    fileLandedAt,
    createdAt,
    expiresAt: effectiveExpiresAt,
    ...(includeRevokeToken ? { revokeToken: includeRevokeToken } : {}),
  };
}

async function resolveActiveShareRow(
  env: CfConvertEnv,
  token: string
): Promise<Record<string, unknown> | null> {
  if (!isValidShareToken(token)) return null;
  await ensureD1Schema(env.CONVERT_DB);
  const row = await env.CONVERT_DB.prepare(
    `SELECT s.*, j.created_at AS job_created_at, j.expires_at AS job_expires_at, j.r2_output_key AS job_r2_output_key
     FROM shared_files s
     LEFT JOIN conversion_jobs j ON j.id = s.job_id
     WHERE s.token = ?`
  )
    .bind(token)
    .first();
  if (!row) return null;

  const r2Key = String(row.r2_key || '');
  const shareExpiresAt = String(row.expires_at || '');
  const jobExpiresAt = row.job_expires_at ? String(row.job_expires_at) : null;
  const effectiveExpiresAt =
    jobExpiresAt && Number.isFinite(Date.parse(jobExpiresAt)) && Date.parse(jobExpiresAt) < Date.parse(shareExpiresAt)
      ? jobExpiresAt
      : shareExpiresAt;
  const linkedJobPurged = Boolean(row.job_id && row.job_created_at && !row.job_r2_output_key);
  const expired = linkedJobPurged || isShareExpired(effectiveExpiresAt);
  let fileMissing = false;
  if (!expired && env.CONVERT_TEMP_R2) {
    if (env.CONVERT_TEMP_R2.head) {
      const head = await env.CONVERT_TEMP_R2.head(r2Key);
      fileMissing = !head;
    } else {
      const obj = await env.CONVERT_TEMP_R2.get(r2Key);
      fileMissing = !obj;
    }
  }

  if (expired || fileMissing) {
    await env.CONVERT_DB.prepare('DELETE FROM shared_files WHERE token = ?').bind(token).run();
    if (expired && r2Key.startsWith('temp/shares/') && env.CONVERT_TEMP_R2?.delete) {
      try {
        await env.CONVERT_TEMP_R2.delete(r2Key);
      } catch {
        // Best-effort cleanup
      }
    }
    return null;
  }

  return row;
}

function buildSecurityHeaders(origin: string | null, includeCors = true): Headers {
  const headers = new Headers({
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Permissions-Policy': 'camera=(), microphone=(self), geolocation=()',
    'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
    'Content-Security-Policy': buildContentSecurityPolicyHeader(false),
  });
  if (includeCors && origin && isAllowedVzOrigin(origin, false)) {
    headers.set('Access-Control-Allow-Origin', origin);
    headers.set('Vary', 'Origin');
    headers.set('Access-Control-Allow-Credentials', 'true');
    headers.set('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
    headers.set(
      'Access-Control-Allow-Headers',
      'Authorization, Content-Type, X-Requested-With, X-VZ-Source-App, X-VZ-Signature, X-VZ-Admin-Secret, X-VZ-FFmpeg-Mode, X-VZ-File-Name, X-VZ-Source-Format, X-VZ-Target-Format, X-VZ-SHA256, X-VZ-Revoke-Token'
    );
  }
  return headers;
}

function jsonResponse(
  payload: unknown,
  status: number,
  origin: string | null,
  extraHeaders?: Record<string, string | string[] | null | undefined>
): Response {
  const headers = buildSecurityHeaders(origin, true);
  headers.set('Content-Type', 'application/json; charset=utf-8');
  if (extraHeaders) {
    for (const [k, v] of Object.entries(extraHeaders)) {
      if (Array.isArray(v)) {
        for (const item of v) {
          if (item) headers.append(k, item);
        }
      } else if (v) {
        headers.set(k, v);
      }
    }
  }
  return new Response(JSON.stringify(payload), { status, headers });
}

function isHttpsRequest(request: Request): boolean {
  try {
    const forwarded = (request.headers.get('X-Forwarded-Proto') || '').trim().toLowerCase();
    if (forwarded) return forwarded === 'https';
    return new URL(request.url).protocol === 'https:';
  } catch {
    return true;
  }
}

async function resolveWorkerAuthHeader(
  request: Request,
  env: CfConvertEnv
): Promise<{ authHeader: string | null; source: 'header' | 'cookie' | 'none' }> {
  return resolveEffectiveAuthHeader(
    request.headers.get('Authorization'),
    request.headers.get('Cookie'),
    resolveCookieSessionSecret(env)
  );
}

async function resolveWorkerGuestSession(
  request: Request,
  env: CfConvertEnv,
  createIfMissing: boolean
): Promise<{ guestSessionId: string | null; setCookieHeader: string | null }> {
  const secret = resolveCookieSessionSecret(env);
  const existing = await extractVerifiedGuestSessionId(request.headers.get('Cookie'), secret);
  if (existing) {
    return { guestSessionId: existing, setCookieHeader: null };
  }
  if (!createIfMissing) {
    return { guestSessionId: null, setCookieHeader: null };
  }
  const created = await createSignedGuestSessionCookieValue(secret);
  const setCookieHeader = buildGuestSessionSetCookieHeader(created.cookieValue, {
    isSecure: isHttpsRequest(request),
  });
  return { guestSessionId: created.guestSessionId, setCookieHeader };
}

async function getPendingGuestClaimSummaryD1(
  db: D1DatabaseLike,
  guestSessionId: string | null
): Promise<PendingGuestClaimSummary> {
  if (!guestSessionId) {
    return { count: 0, sampleFileNames: [], jobIds: [] };
  }
  try {
    const res = await db
      .prepare(
        `SELECT id, input_file_name FROM conversion_jobs
         WHERE guest_session_id = ?
           AND actor_sub IS NULL
           AND actor_email IS NULL
           AND source_app = 'portal'
         ORDER BY created_at DESC
         LIMIT 50`
      )
      .bind(guestSessionId)
      .all<{ id?: string; input_file_name?: string }>();
    const rows = res.results || [];
    return {
      count: rows.length,
      sampleFileNames: rows
        .slice(0, 3)
        .map((r) => String(r.input_file_name || '').trim())
        .filter(Boolean),
      jobIds: rows.map((r) => String(r.id || '')).filter(Boolean),
    };
  } catch {
    return { count: 0, sampleFileNames: [], jobIds: [] };
  }
}

async function backfillLegacyAuth0JobsD1(
  db: D1DatabaseLike,
  session: AuthSessionUser
): Promise<number> {
  if (!session.isAuthenticated || !session.sub) return 0;
  const dualWhere = buildDualIdentityJobWhereClause({
    sub: session.sub,
    legacyAuth0Sub: session.legacyAuth0Sub,
    primaryEmail: session.email,
    vzMail: session.vzMail,
    verifiedEmails: session.verifiedEmails,
    emailVerified: session.emailVerified,
  });
  if (!dualWhere) return 0;

  try {
    const pendingRow = await db
      .prepare(
        `SELECT COUNT(*) AS cnt FROM conversion_jobs
         WHERE ${dualWhere.whereSql}
           AND (actor_sub IS NULL OR actor_sub != ?)`
      )
      .bind(...dualWhere.params, session.sub)
      .first<{ cnt?: number | string }>();
    const newlyRecovered = Number(pendingRow?.cnt || 0);

    if (newlyRecovered > 0) {
      const nowIso = new Date().toISOString();
      await db
        .prepare(
          `UPDATE conversion_jobs
           SET actor_legacy_sub = COALESCE(
                 actor_legacy_sub,
                 CASE WHEN actor_sub IS NOT NULL AND actor_sub != ? THEN actor_sub ELSE ? END
               ),
               actor_sub = ?,
               actor_email = COALESCE(actor_email, ?),
               guest_session_id = NULL,
               updated_at = ?
           WHERE ${dualWhere.whereSql}
             AND (actor_sub IS NULL OR actor_sub != ?)`
        )
        .bind(
          session.sub,
          session.legacyAuth0Sub || null,
          session.sub,
          session.email || null,
          nowIso,
          ...dualWhere.params,
          session.sub
        )
        .run();
      return newlyRecovered;
    }

    if (session.hasLegacyAuth0Link) {
      const linkedRow = await db
        .prepare(
          `SELECT COUNT(*) AS cnt FROM conversion_jobs
           WHERE actor_sub = ? AND actor_legacy_sub IS NOT NULL`
        )
        .bind(session.sub)
        .first<{ cnt?: number | string }>();
      return Number(linkedRow?.cnt || 0);
    }
    return 0;
  } catch {
    return 0;
  }
}

function mapDbRowToJob(row: Record<string, unknown>): ServerConversionJob {
  const tier = (row.execution_tier as ServerConversionJob['executionTier']) || 'browser_edge';
  const src = String(row.source_format || '');
  const tgt = String(row.target_format || '');
  const inputFileName = String(row.input_file_name);
  const inputBytes = Number(row.input_bytes || 0);
  const outputBytes =
    row.output_bytes === null || row.output_bytes === undefined ? null : Number(row.output_bytes);
  const createdAt = String(row.created_at);
  const expiresAt = row.expires_at ? String(row.expires_at) : null;
  const inferredRetention = inferJobRetentionPolicy({
    sourceFormat: src,
    targetFormat: tgt,
    inputFileName,
    inputBytes,
    outputBytes,
  });
  let retentionSeconds = inferredRetention.retentionSeconds;
  if (expiresAt && createdAt) {
    const diffSec = Math.round((Date.parse(expiresAt) - Date.parse(createdAt)) / 1000);
    if (Number.isFinite(diffSec) && diffSec >= 300 && diffSec <= HEAVY_RETENTION_SECONDS * 2) {
      retentionSeconds = diffSec;
    }
  }
  const retentionTier =
    retentionSeconds <= LIGHTWEIGHT_RETENTION_SECONDS ? 'lightweight_1h' : 'heavy_3h';

  return {
    id: String(row.id),
    sourceApp: (row.source_app as EcosystemSourceApp) || 'portal',
    actorSub: row.actor_sub ? String(row.actor_sub) : null,
    actorLegacySub: row.actor_legacy_sub ? String(row.actor_legacy_sub) : null,
    actorEmail: row.actor_email ? String(row.actor_email) : null,
    guestSessionId: row.guest_session_id ? String(row.guest_session_id) : null,
    inputFileName,
    sourceFormat: src,
    targetFormat: tgt,
    inputBytes,
    outputBytes,
    executionTier: tier,
    status: (row.status as ServerConversionJob['status']) || 'queued',
    priorityTier:
      row.priority_tier === 'sso_priority' || Boolean(row.actor_email) || Boolean(row.actor_sub)
        ? 'sso_priority'
        : 'standard',
    poolKey:
      row.pool_key === 'office' ||
      row.pool_key === 'asset' ||
      row.pool_key === 'media' ||
      row.pool_key === 'niche'
        ? row.pool_key
        : resolvePoolKeyForJob(tier, src),
    assignedSlot:
      row.assigned_slot === null || row.assigned_slot === undefined ? null : Number(row.assigned_slot),
    ocrEnabled: Boolean(row.ocr_enabled),
    ocrLanguage: row.ocr_language ? (String(row.ocr_language) as OcrLanguageCode) : null,
    r2InputKey: row.r2_input_key ? String(row.r2_input_key) : null,
    r2OutputKey: row.r2_output_key ? String(row.r2_output_key) : null,
    sourceSha256: row.source_sha256 ? normalizeSha256Hex(row.source_sha256) : null,
    durationMs: row.duration_ms === null || row.duration_ms === undefined ? null : Number(row.duration_ms),
    notes: row.notes ? String(row.notes) : null,
    retentionSeconds,
    retentionTier,
    expiresAt,
    createdAt,
    updatedAt: String(row.updated_at),
  };
}

function redactGuestJob(job: ServerConversionJob): ServerConversionJob {
  return {
    ...job,
    actorSub: null,
    actorLegacySub: null,
    actorEmail: null,
    guestSessionId: null,
    r2InputKey: null,
    r2OutputKey: null,
    sourceSha256: null,
  };
}

function canActorAccessJob(
  job: ServerConversionJob,
  session: Pick<
    AuthSessionUser,
    'isAuthenticated' | 'sub' | 'legacyAuth0Sub' | 'email' | 'emailVerified' | 'vzMail' | 'verifiedEmails'
  >,
  isAdmin: boolean,
  guestSessionId?: string | null
): boolean {
  return canActorAccessConversionJob(job, session, { isAdmin, guestSessionId });
}

async function findActiveSharedR2InputKeys(
  db: D1DatabaseLike | undefined,
  candidateInputKeys: ReadonlyArray<string | null | undefined>,
  excludeJobIds: ReadonlyArray<string>,
  nowIso: string
): Promise<Set<string>> {
  const stillActive = new Set<string>();
  if (!db) return stillActive;

  const uniqueKeys = Array.from(
    new Set(
      candidateInputKeys
        .map((k) => sanitizeR2ObjectKey(k))
        .filter((k): k is string => Boolean(k && k.startsWith('temp/')))
    )
  );
  if (uniqueKeys.length === 0) return stillActive;

  const excluded = new Set(excludeJobIds.filter(Boolean));
  for (const key of uniqueKeys) {
    try {
      const refs = await db
        .prepare(
          `SELECT id FROM conversion_jobs
           WHERE r2_input_key = ?
             AND (expires_at IS NULL OR expires_at > ?)`
        )
        .bind(key, nowIso)
        .all<{ id?: string }>();
      const hasOtherActive = (refs.results || []).some((r) => r.id && !excluded.has(String(r.id)));
      if (hasOtherActive) {
        stillActive.add(key);
      }
    } catch {
      // Fail-safe: do not delete potentially shared input key if D1 query transiently errors
      stillActive.add(key);
    }
  }
  return stillActive;
}

const GLOBAL_POOL_COORDINATOR_NAME = 'global-pool-coordinator';

async function callPoolCoordinator<T>(
  env: CfConvertEnv,
  path: string,
  payload?: unknown
): Promise<T | null> {
  if (!env.JOB_TRACKER_DO) return null;
  try {
    const stub = env.JOB_TRACKER_DO.get(env.JOB_TRACKER_DO.idFromName(GLOBAL_POOL_COORDINATOR_NAME));
    const res = await stub.fetch(`http://pool-coordinator${path}`, {
      method: payload !== undefined ? 'POST' : 'GET',
      headers: payload !== undefined ? { 'Content-Type': 'application/json' } : undefined,
      body: payload !== undefined ? JSON.stringify(payload) : undefined,
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

async function enqueueConversionJobRecord(
  env: CfConvertEnv,
  params: {
    jobIdOverride?: string;
    sourceApp: EcosystemSourceApp;
    actorSub?: string | null;
    actorLegacySub?: string | null;
    actorEmail?: string | null;
    guestSessionId?: string | null;
    inputFileName: string;
    sourceFormat: string;
    targetFormat: string;
    inputBytes?: number;
    ocrEnabled?: boolean;
    ocrLanguage?: OcrLanguageCode | null;
    r2InputKey?: string | null;
    sourceSha256?: string | null;
    reusedR2Source?: boolean;
    expiresAtOverride?: string | null;
    ffmpegModeOverride?: FfmpegRoutingMode;
    options?: ConversionOptions;
    notesPrefix?: string;
  }
): Promise<ServerConversionJob> {
  await ensureD1Schema(env.CONVERT_DB);
  const src = normalizeExtension(params.sourceFormat);
  const tgt = normalizeExtension(params.targetFormat);
  const safeR2Key = sanitizeR2ObjectKey(params.r2InputKey);
  const normalizedSourceSha256 = normalizeSha256Hex(params.sourceSha256);
  const ocrEnabled = Boolean(params.ocrEnabled);
  const ocrLanguage: OcrLanguageCode | null =
    ocrEnabled && params.ocrLanguage && ALLOWED_OCR_LANGS.has(params.ocrLanguage)
      ? params.ocrLanguage
      : ocrEnabled
        ? 'ind+eng'
        : null;
  const inputBytes = Math.max(0, Math.min(Number(params.inputBytes || 0), 2 * 1024 * 1024 * 1024));
  const tier = resolveExecutionTier(src, tgt, inputBytes, ocrEnabled);
  const poolKey = resolvePoolKeyForJob(tier, src);
  // Server-authoritative priority assignment: verified Akun VZ identity gets Priority Lane
  const priorityTier: JobPriorityTier = params.actorEmail || params.actorSub ? 'sso_priority' : 'standard';
  const effectiveGuestSessionId =
    params.actorSub || params.actorEmail ? null : params.guestSessionId || null;
  const id =
    params.jobIdOverride && /^vzc_[a-zA-Z0-9_-]{6,32}$/.test(params.jobIdOverride)
      ? params.jobIdOverride
      : `vzc_${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`;
  const now = new Date().toISOString();
  const safeFileName = params.inputFileName.trim().slice(0, 180) || `document.${src}`;
  const retentionPolicy = resolveDynamicRetentionPolicy({
    sourceFormat: src,
    targetFormat: tgt,
    fileName: safeFileName,
    sizeBytes: inputBytes,
    maxOverrideSeconds: env.TEMP_RETENTION_SECONDS ? Number(env.TEMP_RETENTION_SECONDS) : undefined,
  });
  const retentionSeconds = retentionPolicy.retentionSeconds;
  const defaultExpiresAt = new Date(Date.now() + retentionSeconds * 1000).toISOString();
  const expiresAt =
    params.expiresAtOverride && Number.isFinite(Date.parse(params.expiresAtOverride))
      ? params.expiresAtOverride
      : defaultExpiresAt;
  const r2OutputKey = buildSafeTempR2OutputKey(id, safeFileName, tgt);
  const notes =
    params.notesPrefix ||
    `Diterima via Service Binding RPC (${params.sourceApp}) · Auto-hapus ${formatRetentionDurationLabel(retentionSeconds, 'id')}`;

  await env.CONVERT_DB.prepare(
    `INSERT INTO conversion_jobs
     (id, source_app, actor_sub, actor_legacy_sub, actor_email, guest_session_id, input_file_name, source_format, target_format, input_bytes, execution_tier, status, priority_tier, pool_key, assigned_slot, ocr_enabled, ocr_language, r2_input_key, r2_output_key, source_sha256, notes, expires_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(
      id,
      params.sourceApp,
      params.actorSub || null,
      params.actorLegacySub || null,
      params.actorEmail || null,
      effectiveGuestSessionId,
      safeFileName,
      src,
      tgt,
      inputBytes,
      tier,
      'queued',
      priorityTier,
      poolKey,
      ocrEnabled ? 1 : 0,
      ocrLanguage,
      safeR2Key,
      r2OutputKey,
      normalizedSourceSha256,
      notes,
      expiresAt,
      now,
      now
    )
    .run();

  if (poolKey) {
    await callPoolCoordinator<JobQueueTelemetry>(env, '/pool/enqueue', {
      jobId: id,
      poolKey,
      priorityTier,
      inputBytes,
    });
  }

  if (env.CONVERT_QUEUE) {
    await env.CONVERT_QUEUE.send({
      jobId: id,
      sourceApp: params.sourceApp,
      inputFileName: safeFileName,
      sourceFormat: src,
      targetFormat: tgt,
      ocrEnabled,
      ocrLanguage,
      r2InputKey: safeR2Key,
      r2OutputKey,
      executionTier: tier,
      priorityTier,
      poolKey,
      inputBytes,
      ffmpegModeOverride: params.ffmpegModeOverride,
      options: params.options ? sanitizeConversionOptions(params.options) : undefined,
    });
  }

  return {
    id,
    sourceApp: params.sourceApp,
    actorSub: params.actorSub || null,
    actorLegacySub: params.actorLegacySub || null,
    actorEmail: params.actorEmail || null,
    guestSessionId: effectiveGuestSessionId,
    inputFileName: safeFileName,
    sourceFormat: src,
    targetFormat: tgt,
    inputBytes,
    outputBytes: null,
    executionTier: tier,
    status: 'queued',
    priorityTier,
    poolKey,
    assignedSlot: null,
    ocrEnabled,
    ocrLanguage,
    r2InputKey: safeR2Key,
    r2OutputKey,
    sourceSha256: normalizedSourceSha256,
    reusedR2Source: Boolean(params.reusedR2Source),
    durationMs: null,
    notes,
    retentionSeconds,
    retentionTier: retentionPolicy.tier,
    expiresAt,
    createdAt: now,
    updatedAt: now,
  };
}

/**
 * Service Binding RPC Class for zero-latency calls from desk.vz.gay (React) and builder.vz.gay (Next.js).
 */
export class ConverterRPC extends WorkerEntrypoint<CfConvertEnv> {
  async enqueueEcosystemJob(params: {
    sourceApp: EcosystemSourceApp;
    actorEmail?: string | null;
    inputFileName: string;
    sourceFormat: string;
    targetFormat: string;
    inputBytes?: number;
    ocrEnabled?: boolean;
    ocrLanguage?: OcrLanguageCode | null;
    r2InputKey?: string | null;
    ffmpegModeOverride?: FfmpegRoutingMode;
  }): Promise<ServerConversionJob> {
    const safeSourceApp: EcosystemSourceApp = ALLOWED_SOURCE_APPS.has(params.sourceApp)
      ? params.sourceApp
      : 'portal';
    return enqueueConversionJobRecord(this.env, {
      ...params,
      sourceApp: safeSourceApp,
    });
  }
}

/**
 * Durable Object coordinating real-time progress updates AND global multi-slot
 * container pool leasing (4/4 Office & Asset, 2/2 Media & Niche) with warm-slot reuse.
 */
export class ConvertJobTrackerDO extends DurableObject<CfConvertEnv> {
  private progress = 0;
  private status = 'queued';
  private poolCoordinator = new ContainerPoolCoordinator();

  async fetch(request: Request): Promise<Response> {
    const reqUrl = new URL(request.url);
    if (reqUrl.pathname.startsWith('/pool/')) {
      this.poolCoordinator.configureHybridPools(resolveAzurePoolUrls(this.env).configured);
    }

    if (reqUrl.pathname === '/pool/enqueue' && request.method === 'POST') {
      const parsed = await readJsonBody<{
        jobId: string;
        poolKey: ContainerPoolKey;
        priorityTier?: JobPriorityTier;
        inputBytes?: number;
      }>(request, 16_384);
      if (!parsed.ok || !parsed.data.jobId || !parsed.data.poolKey) {
        return new Response(JSON.stringify({ error: 'Payload enqueue tidak valid.' }), {
          status: 400,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      const telemetry = this.poolCoordinator.enqueueJob({
        jobId: parsed.data.jobId,
        poolKey: parsed.data.poolKey,
        priorityTier: parsed.data.priorityTier === 'sso_priority' ? 'sso_priority' : 'standard',
        inputBytes: parsed.data.inputBytes,
      });
      return new Response(JSON.stringify(telemetry), {
        headers: { 'Content-Type': 'application/json' },
      });
    }

    if (reqUrl.pathname === '/pool/acquire' && request.method === 'POST') {
      const parsed = await readJsonBody<{
        jobId: string;
        poolKey: ContainerPoolKey;
        priorityTier?: JobPriorityTier;
        preferredProvider?: ContainerSlotProvider | 'any';
        inputBytes?: number;
      }>(request, 16_384);
      if (!parsed.ok || !parsed.data.jobId || !parsed.data.poolKey) {
        return new Response(JSON.stringify({ error: 'Payload acquire tidak valid.' }), {
          status: 400,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      const result = this.poolCoordinator.acquireSlot({
        jobId: parsed.data.jobId,
        poolKey: parsed.data.poolKey,
        priorityTier: parsed.data.priorityTier === 'sso_priority' ? 'sso_priority' : 'standard',
        preferredProvider: parsed.data.preferredProvider,
        inputBytes: parsed.data.inputBytes,
      });
      return new Response(JSON.stringify(result), {
        headers: { 'Content-Type': 'application/json' },
      });
    }

    if (reqUrl.pathname === '/pool/release' && request.method === 'POST') {
      const parsed = await readJsonBody<{
        jobId: string;
        poolKey?: ContainerPoolKey;
        durationMs?: number;
      }>(request, 16_384);
      if (!parsed.ok || !parsed.data.jobId) {
        return new Response(JSON.stringify({ error: 'Payload release tidak valid.' }), {
          status: 400,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      const released = this.poolCoordinator.releaseSlot({
        jobId: parsed.data.jobId,
        poolKey: parsed.data.poolKey,
        durationMs: parsed.data.durationMs,
      });
      return new Response(JSON.stringify(released), {
        headers: { 'Content-Type': 'application/json' },
      });
    }

    if (reqUrl.pathname === '/pool/status') {
      let authorizedJobIds = new Set<string>();
      const priorityByJobId = new Map<string, JobPriorityTier>();
      if (request.method === 'POST') {
        const parsed = await readJsonBody<{
          authorizedJobIds?: string[];
          priorityByJobId?: Record<string, JobPriorityTier>;
        }>(request, 32_768);
        if (parsed.ok) {
          if (Array.isArray(parsed.data.authorizedJobIds)) {
            authorizedJobIds = new Set(parsed.data.authorizedJobIds.slice(0, 50));
          }
          if (parsed.data.priorityByJobId && typeof parsed.data.priorityByJobId === 'object') {
            for (const [k, v] of Object.entries(parsed.data.priorityByJobId)) {
              if (v === 'sso_priority' || v === 'standard') {
                priorityByJobId.set(k, v);
              }
            }
          }
        }
      }
      const snapshot = this.poolCoordinator.buildStatusResponse({
        authorizedJobIds,
        priorityByJobId,
      });
      return new Response(JSON.stringify(snapshot), {
        headers: { 'Content-Type': 'application/json' },
      });
    }

    if (request.method === 'POST') {
      const parsed = await readJsonBody<{ progress?: number; status?: string }>(request, 16_384);
      if (!parsed.ok) {
        return new Response(JSON.stringify({ error: parsed.error }), {
          status: parsed.status,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (typeof parsed.data.progress === 'number') {
        this.progress = Math.max(0, Math.min(100, parsed.data.progress));
      }
      if (typeof parsed.data.status === 'string') {
        this.status = parsed.data.status.slice(0, 32);
      }
    }
    return new Response(JSON.stringify({ status: this.status, progress: this.progress }), {
      headers: { 'Content-Type': 'application/json' },
    });
  }
}

/**
 * Base Cloudflare Container Durable Object implementing the real `this.ctx.container`
 * lifecycle (`start`, `setInactivityTimeout`, `getTcpPort().fetch()` with cold-start retry).
 */
abstract class BaseVzContainer extends DurableObject<CfConvertEnv> {
  abstract readonly defaultPort: number;
  /** Numeric inactivity timeout in milliseconds required by Cloudflare `ctx.container.setInactivityTimeout(ms)` */
  readonly sleepAfterMs: number = 60_000;

  protected getContainerEnv(): Record<string, string> {
    const containerEnv: Record<string, string> = {
      ALLOW_CF_INTERNAL_CONTAINER: '1',
      PORT: String(this.defaultPort),
    };
    if (this.env.MEDIA_WORKER_SECRET) {
      containerEnv.MEDIA_WORKER_SECRET = this.env.MEDIA_WORKER_SECRET;
    }
    if (this.env.CALLBACK_HMAC_SECRET) {
      containerEnv.CALLBACK_HMAC_SECRET = this.env.CALLBACK_HMAC_SECRET;
    }
    return containerEnv;
  }

  async fetch(request: Request): Promise<Response> {
    try {
      const container = this.ctx.container;
      if (!container) {
        return new Response(
          JSON.stringify({ ok: false, error: 'Cloudflare Container runtime tidak tersedia pada binding ini.' }),
          { status: 503, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (!container.running) {
        container.start({
          env: this.getContainerEnv(),
          enableInternet: true,
        });
      }
      try {
        container.setInactivityTimeout?.(this.sleepAfterMs);
      } catch (timeoutErr) {
        console.warn('[VZContainerTimeoutWarn]', {
          port: this.defaultPort,
          sleepAfterMs: this.sleepAfterMs,
          error: timeoutErr instanceof Error ? timeoutErr.message : String(timeoutErr),
        });
      }

      const bodyBuffer =
        request.method !== 'GET' && request.method !== 'HEAD' ? await request.arrayBuffer() : undefined;
      const tcpPort = container.getTcpPort(this.defaultPort);

      let lastErr: unknown = null;
      const maxAttempts = 20;
      for (let attempt = 0; attempt < maxAttempts; attempt++) {
        try {
          const forwarded = new Request(request.url, {
            method: request.method,
            headers: request.headers,
            body: bodyBuffer ? bodyBuffer.slice(0) : undefined,
          });
          return await tcpPort.fetch(forwarded);
        } catch (err) {
          lastErr = err;
          const msg = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
          const isBooting =
            msg.includes('econnrefused') ||
            msg.includes('connect') ||
            msg.includes('listening') ||
            msg.includes('starting') ||
            msg.includes('reset') ||
            msg.includes('not running');
          if (!isBooting || attempt === maxAttempts - 1) {
            break;
          }
          await new Promise((resolve) => setTimeout(resolve, 400));
        }
      }

      console.error('[VZContainerFetchError]', {
        port: this.defaultPort,
        error: lastErr instanceof Error ? lastErr.message : String(lastErr),
      });
      return new Response(
        JSON.stringify({
          ok: false,
          error: lastErr instanceof Error ? lastErr.message : 'Container gagal merespons pada port internal.',
        }),
        { status: 502, headers: { 'Content-Type': 'application/json' } }
      );
    } catch (fatalErr) {
      console.error('[VZContainerFatalError]', {
        port: this.defaultPort,
        error: fatalErr instanceof Error ? fatalErr.message : String(fatalErr),
      });
      return new Response(
        JSON.stringify({
          ok: false,
          error: fatalErr instanceof Error ? fatalErr.message : 'Kesalahan internal saat memulai container.',
        }),
        { status: 500, headers: { 'Content-Type': 'application/json' } }
      );
    }
  }
}

/**
 * Cloudflare Container 1 (`instance_type = "basic"`, 1/4 vCPU, 1 GiB RAM, 4 GB Disk):
 * Handles LibreOffice headless, Pandoc, DjVu, Poppler, Ghostscript, qpdf, Tesseract OCR (5 langs), OCRmyPDF.
 * Scales to zero after 60s of idle (`sleepAfterMs = 60_000`) ONLY AFTER conversion & R2 upload complete.
 */
export class OfficeContainer extends BaseVzContainer {
  readonly defaultPort = 8080;
}

/**
 * Cloudflare Container 2 (`instance_type = "lite"`, 1/16 vCPU, 256 MiB RAM, 2 GB Disk):
 * Handles ImageMagick (capped at 180MiB), LibRaw/dcraw, LibHEIF, LibJXL, MuPDF, librsvg2, FontForge/woff2, and 39 archive formats (7z/unar/tar/zstd).
 * Scales to zero after 60s of idle (`sleepAfterMs = 60_000`) ONLY AFTER output is persisted to R2.
 */
export class AssetRawArchiveContainer extends BaseVzContainer {
  readonly defaultPort = 8082;
}

/**
 * Cloudflare Container 3 (`instance_type = "standard-2"`, 1 vCPU, 6 GiB RAM, 12 GB Disk):
 * Handles FFmpeg, SoX, and FluidSynth natively for fast 1080p/4K encoding up to 768 MB without OOM.
 * Scales to zero after 45s of idle (`sleepAfterMs = 45_000`) ONLY AFTER transcode & R2 upload complete.
 */
export class MediaFfmpegContainer extends BaseVzContainer {
  readonly defaultPort = 8081;
  readonly sleepAfterMs = 45_000;
}

/**
 * Cloudflare Container 4 / Tier 4 (`instance_type = "standard-1"`, 1/2 vCPU, 4 GiB RAM, 8 GB Disk):
 * Isolated scale-to-zero container for heavy niche formats ONLY:
 * Calibre (Kindle/Legacy E-book), Inkscape (CDR/VSD/AI/EMF/WMF), GNU LibreDWG (DWG), and Python ezdxf+matplotlib (DXF).
 * Scales to zero after 45s of idle (`sleepAfterMs = 45_000`) ONLY AFTER output is persisted to R2.
 */
export class SpecializedNicheContainer extends BaseVzContainer {
  readonly defaultPort = 8083;
  readonly sleepAfterMs = 45_000;
}

async function handleWorkerFetch(
  request: Request,
  env: CfConvertEnv,
  url: URL,
  origin: string | null
): Promise<Response> {
    if (isScannerProbePath(url.pathname)) {
      return new Response('Not Found', {
        status: 404,
        headers: {
          'Content-Type': 'text/plain; charset=utf-8',
          'Cache-Control': 'no-store',
          'X-Robots-Tag': 'noindex, nofollow',
        },
      });
    }

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: buildSecurityHeaders(origin, true) });
    }

    // ── Strictly Read-Only Internal Endpoint for vzdashboard (myaccount.vz.gay) Service Binding ──
    // ZERO mutations to D1 / KV / R2 — only parameterized SELECT WHERE scoped to the authenticated user.
    if (url.pathname === '/internal/v1/user-summary') {
      if (request.method !== 'GET') {
        return jsonResponse({ ok: false, error: 'METHOD_NOT_ALLOWED' }, 405, null);
      }
      const expectedSecret = (env.INTERNAL_RPC_SECRET || '').trim();
      if (!expectedSecret) {
        return jsonResponse({ ok: false, error: 'INTERNAL_RPC_NOT_CONFIGURED' }, 503, null);
      }
      const providedSecret = (request.headers.get('X-VZ-Internal-Secret') || '').trim();
      if (!providedSecret || !(await timingSafeStringEqual(expectedSecret, providedSecret))) {
        return jsonResponse({ ok: false, error: 'UNAUTHORIZED' }, 401, null);
      }

      const identity = {
        sub: request.headers.get('X-VZ-User-Sub'),
        legacyAuth0Sub: request.headers.get('X-VZ-Legacy-Sub'),
        primaryEmail: request.headers.get('X-VZ-User-Email'),
        vzMail: request.headers.get('X-VZ-Mail') || request.headers.get('X-VZ-User-VzMail'),
      };

      const summary = await executeReadOnlyUserSummaryQuery(env.CONVERT_DB, identity);
      const headers = buildSecurityHeaders(null, false);
      headers.set('Content-Type', 'application/json; charset=utf-8');
      headers.set('Cache-Control', 'private, no-store');
      return new Response(JSON.stringify(summary), { status: 200, headers });
    }

    if (
      url.pathname.startsWith('/api/') &&
      url.pathname !== '/api/v1/callbacks/media-worker' &&
      url.pathname !== '/api/v1/internal/r2-stream'
    ) {
      const csrfCheck = verifyMutationCsrfGuard({
        method: request.method,
        originHeader: origin,
        requestedWithHeader: request.headers.get('X-Requested-With'),
        hostHeader: request.headers.get('Host') || url.host,
        allowLocalDev: false,
      });
      if (!csrfCheck.allowed) {
        return jsonResponse({ error: csrfCheck.reason || 'Permintaan lintas-situs ditolak.' }, 403, origin);
      }
    }

    // ── Internal Signed HMAC R2 Streaming Endpoint for All 4 Containers (CF & Azure) ──
    if (url.pathname === '/api/v1/internal/r2-stream') {
      const jobId = (url.searchParams.get('jobId') || '').trim();
      const rawKey = (url.searchParams.get('key') || '').trim();
      const mode = url.searchParams.get('mode') === 'write' ? 'write' : 'read';
      const expSec = Number(url.searchParams.get('exp') || '0');
      const sig = url.searchParams.get('sig') || '';
      const safeKey = sanitizeR2ObjectKey(rawKey);
      if (!safeKey || !env.CONVERT_TEMP_R2) {
        return jsonResponse({ error: 'Invalid or unavailable R2 stream key.' }, 400, origin);
      }
      const validSig = await verifyInternalR2StreamParams({
        jobId,
        r2Key: safeKey,
        mode,
        expiresAtEpochSec: expSec,
        signature: sig,
        secret: resolveInternalHmacSecret(env),
      });
      if (!validSig) {
        return jsonResponse({ error: 'Unauthorized or expired R2 stream signature.' }, 401, origin);
      }

      if (mode === 'read' && request.method === 'GET') {
        const obj = await env.CONVERT_TEMP_R2.get(safeKey);
        if (!obj) {
          return jsonResponse({ error: 'R2 input object not found.' }, 404, origin);
        }
        const headers = buildSecurityHeaders(origin, true);
        headers.set('Content-Type', 'application/octet-stream');
        headers.set('Content-Length', String(obj.size));
        headers.set('Cache-Control', 'private, no-store');
        const payload = obj.body ?? (await obj.arrayBuffer());
        return new Response(payload, { status: 200, headers });
      }

      const retentionSeconds = Math.max(300, Number(env.TEMP_RETENTION_SECONDS || DEFAULT_TEMP_RETENTION_SECONDS));
      const expiresAt = new Date(Date.now() + retentionSeconds * 1000).toISOString();

      if (mode === 'write' && request.method === 'PUT') {
        const action = url.searchParams.get('action') || 'single';
        if (action === 'part') {
          const uploadId = (url.searchParams.get('uploadId') || '').trim();
          const partNumber = Number(url.searchParams.get('partNumber') || '0');
          if (!uploadId || !Number.isInteger(partNumber) || partNumber < 1 || partNumber > 10_000) {
            return jsonResponse({ error: 'Invalid multipart write part parameters.' }, 400, origin);
          }
          if (env.CONVERT_TEMP_R2.resumeMultipartUpload) {
            const mp = env.CONVERT_TEMP_R2.resumeMultipartUpload(safeKey, uploadId);
            const partBody = (request.body as ReadableStream<Uint8Array> | null) ?? (await request.arrayBuffer());
            const uploadedPart = await mp.uploadPart(partNumber, partBody);
            return jsonResponse({ ok: true, partNumber: uploadedPart.partNumber, etag: uploadedPart.etag }, 200, origin);
          }
          const rawBytes = new Uint8Array(await request.arrayBuffer());
          const fallbackPartKey = `temp/mp-out/${uploadId}/${String(partNumber).padStart(5, '0')}`;
          await env.CONVERT_TEMP_R2.put(fallbackPartKey, rawBytes);
          return jsonResponse({ ok: true, partNumber, etag: `etag-part-${partNumber}` }, 200, origin);
        }

        const streamBody = (request.body as ReadableStream<Uint8Array> | null) ?? (await request.arrayBuffer());
        await env.CONVERT_TEMP_R2.put(safeKey, streamBody, {
          customMetadata: { jobId, expiresAt },
        });
        return jsonResponse({ ok: true, r2Key: safeKey }, 200, origin);
      }

      if (mode === 'write' && request.method === 'POST') {
        const action = url.searchParams.get('action') || '';
        if (action === 'init') {
          if (env.CONVERT_TEMP_R2.createMultipartUpload) {
            const mp = await env.CONVERT_TEMP_R2.createMultipartUpload(safeKey, {
              customMetadata: { jobId, expiresAt },
            });
            return jsonResponse({ ok: true, uploadId: mp.uploadId, key: safeKey }, 200, origin);
          }
          const fallbackId = `mpout_${crypto.randomUUID().replace(/-/g, '')}`;
          return jsonResponse({ ok: true, uploadId: fallbackId, key: safeKey }, 200, origin);
        }

        if (action === 'complete') {
          const parsed = await readJsonBody<{ uploadId?: string; parts?: UploadedMultipartPart[] }>(request, 524_288);
          if (!parsed.ok || !parsed.data.uploadId || !Array.isArray(parsed.data.parts)) {
            return jsonResponse({ error: 'Invalid multipart complete payload.' }, 400, origin);
          }
          const { uploadId, parts } = parsed.data;
          if (env.CONVERT_TEMP_R2.resumeMultipartUpload) {
            const mp = env.CONVERT_TEMP_R2.resumeMultipartUpload(safeKey, uploadId);
            await mp.complete(parts.map((p) => ({ partNumber: Number(p.partNumber), etag: String(p.etag) })));
            return jsonResponse({ ok: true, r2Key: safeKey }, 200, origin);
          }
          return jsonResponse({ ok: true, r2Key: safeKey }, 200, origin);
        }

        if (action === 'abort') {
          const parsed = await readJsonBody<{ uploadId?: string }>(request, 65_536);
          const uploadId = parsed.ok && parsed.data.uploadId ? parsed.data.uploadId : url.searchParams.get('uploadId') || '';
          if (uploadId && env.CONVERT_TEMP_R2.resumeMultipartUpload) {
            try {
              const mp = env.CONVERT_TEMP_R2.resumeMultipartUpload(safeKey, uploadId);
              await mp.abort();
            } catch {
              // ignore already aborted
            }
          }
          return jsonResponse({ ok: true, aborted: true }, 200, origin);
        }
      }

      return jsonResponse({ error: 'Unsupported R2 stream method.' }, 405, origin);
    }

    if (url.pathname === '/api/icon') {
      const size = Number(url.searchParams.get('size') || 64);
      const headers = buildSecurityHeaders(origin, true);
      headers.set('Content-Type', 'image/svg+xml; charset=utf-8');
      headers.set('Cache-Control', 'public, max-age=86400');
      return new Response(renderAdaptiveMonogramSvg(size), { status: 200, headers });
    }

    if (url.pathname === '/api/og') {
      const pathname = url.searchParams.get('path') || '/';
      const from = url.searchParams.get('from');
      const to = url.searchParams.get('to');
      const view = url.searchParams.get('view');
      const headers = buildSecurityHeaders(origin, true);
      headers.set('Content-Type', 'image/svg+xml; charset=utf-8');
      headers.set('Cache-Control', 'public, max-age=3600');
      return new Response(renderDynamicOgCardSvg({ pathname, from, to, view }), { status: 200, headers });
    }

    if (url.pathname === '/llms.txt' || url.pathname === '/llvm.txt' || url.pathname === '/llvm') {
      const headers = buildSecurityHeaders(origin, true);
      headers.set('Content-Type', 'text/plain; charset=utf-8');
      headers.set('Cache-Control', 'public, max-age=3600');
      return new Response(buildLlmsSummaryText(), { status: 200, headers });
    }

    if (
      url.pathname === '/llms-full.txt' ||
      url.pathname === '/llms-full' ||
      url.pathname === '/llvm-full.txt' ||
      url.pathname === '/llvm-full'
    ) {
      const headers = buildSecurityHeaders(origin, true);
      headers.set('Content-Type', 'text/plain; charset=utf-8');
      headers.set('Cache-Control', 'public, max-age=3600');
      return new Response(buildLlmsFullText(), { status: 200, headers });
    }

    if (url.pathname === '/humans.txt') {
      const headers = buildSecurityHeaders(origin, true);
      headers.set('Content-Type', 'text/plain; charset=utf-8');
      headers.set('Cache-Control', 'public, max-age=86400');
      return new Response(buildHumansTxt(), { status: 200, headers });
    }

    if (url.pathname === '/robots.txt') {
      const headers = buildSecurityHeaders(origin, true);
      headers.set('Content-Type', 'text/plain; charset=utf-8');
      headers.set('Cache-Control', 'public, max-age=3600');
      return new Response(buildRobotsTxt(), { status: 200, headers });
    }

    if (url.pathname === '/sitemap.xml') {
      const headers = buildSecurityHeaders(origin, true);
      headers.set('Content-Type', 'application/xml; charset=utf-8');
      headers.set('Cache-Control', 'public, max-age=3600');
      return new Response(buildSitemapXml(), { status: 200, headers });
    }

    if (url.pathname === '/api/health') {
      return jsonResponse(
        {
          ok: true,
          service: 'vz-converter',
          domain: 'convert.vz.gay',
          version: APP_VERSION,
          runtime: 'cloudflare-workers-paid',
        },
        200,
        origin
      );
    }

    if (url.pathname === '/api/v1/capabilities') {
      const mediaUrl = validateConfiguredMediaWorkerUrl(env.MEDIA_WORKER_URL, false);
      const retentionSec = Math.max(300, Number(env.TEMP_RETENTION_SECONDS || DEFAULT_TEMP_RETENTION_SECONDS));
      const retentionMinutes = Math.round(retentionSec / 60);
      return jsonResponse(
        {
          service: 'vz-converter',
          domain: 'convert.vz.gay',
          version: APP_VERSION,
          runtime: 'cloudflare-workers-paid',
          retentionMinutes,
          totalFormats: ALL_FORMATS.length,
          totalCategories: FORMAT_CATEGORIES.length,
          tiers: {
            tier1EdgeWasm: { enabled: true, maxInputMb: 32, cpuLimitSec: 30 },
            tier2CfContainer: {
              enabled: true,
              engines: [
                'OfficeContainer (basic 1 GiB · sleep 1m · LibreOffice nogui + Tesseract OCR + Pandoc + DjVu)',
                'AssetRawArchiveContainer (lite 256 MiB · sleep 1m · ImageMagick 180MiB + LibRaw + librsvg2 + fontforge-nox + 7z/unar)',
              ],
              ocrEngines: ['Tesseract OCR (ind+eng/jpn/ara/chi_sim)', 'OCRmyPDF Searchable Layer'],
              configured: Boolean(env.OFFICE_CONTAINER || env.ASSET_CONTAINER),
            },
            tier3MediaWorker: {
              enabled: true,
              configured: Boolean(env.MEDIA_CONTAINER || mediaUrl),
              provider: mediaUrl
                ? `Hybrid CF standard-2 + External HTTP Worker (${mediaUrl.hostname})`
                : 'Cloudflare Container Native (MediaFfmpegContainer · standard-2 · 1 vCPU / 6 GiB · sleep 1m)',
            },
            tier4SpecializedNiche: {
              enabled: true,
              configured: Boolean(env.NICHE_CONTAINER),
              instanceType: 'standard-1 (1/2 vCPU · 4 GiB RAM · 8 GB Disk)',
              scaleToZero: 'sleep 1m · max_instances 2',
              engines: [
                'Calibre (Kindle/Legacy E-book: MOBI, AZW3, LIT, LRF, PDB, CHM)',
                'Inkscape (Proprietary Vector: CDR, VSD, AI, EMF, WMF)',
                'GNU LibreDWG + Python ezdxf/matplotlib (CAD: DWG, DXF, DGN)',
              ],
            },
            optionalCloudConvertApi: {
              configured: Boolean(env.CLOUDCONVERT_API_KEY),
              freeCreditsPerDay: 10,
              paidStartUsd: 9,
            },
          },
          bindings: {
            d1: Boolean(env.CONVERT_DB),
            r2: Boolean(env.CONVERT_TEMP_R2),
            kv: Boolean(env.CONVERT_KV),
            queues: Boolean(env.CONVERT_QUEUE),
            durableObjects: Boolean(env.JOB_TRACKER_DO),
            cronRetentionCleanup: `*/15 * * * * (auto-purge R2 temp > ${retentionMinutes}m)`,
            serviceBindings: [
              'ConverterRPC (desk.vz.gay)',
              'VZ_CONVERT_SERVICE (builder.vz.gay)',
              'VZACCOUNTS (accounts.vz.gay)',
              'Internal Read-Only Summary (myaccount.vz.gay)',
            ],
          },
          r2CdnDomain: new URL(normalizeR2CdnBaseUrl(env.R2_CDN_URL)).hostname,
          accountsIssuer: env.VZ_ACCOUNTS_ISSUER || DEFAULT_VZ_ACCOUNTS_ISSUER,
          oidcClientId: env.VZ_OIDC_CLIENT_ID || 'vzconvert',
          oidcConfigured: true,
        },
        200,
        origin
      );
    }

    if (url.pathname === '/api/auth/session') {
      const clientIp = getClientIp(request);
      const allowed = await checkKvRateLimit(env.CONVERT_KV, `auth_session:${clientIp}`, 90, 60);
      if (!allowed) {
        return jsonResponse({ error: 'Terlalu banyak permintaan verifikasi sesi. Silakan tunggu sebentar.' }, 429, origin);
      }
      const resolvedAuth = await resolveWorkerAuthHeader(request, env);
      const user = await verifyVzAccountsBearerToken(
        resolvedAuth.authHeader,
        resolveWorkerAuthOptions(env)
      );
      let recoveredLegacyCount = 0;
      let pendingGuestClaim: PendingGuestClaimSummary = { count: 0, sampleFileNames: [], jobIds: [] };
      const extraHeaders: Record<string, string | string[] | null | undefined> = {
        'Cache-Control': 'private, no-store',
      };
      if (user.isAuthenticated) {
        await ensureD1Schema(env.CONVERT_DB);
        recoveredLegacyCount = await backfillLegacyAuth0JobsD1(env.CONVERT_DB, user);
        const guestSess = await resolveWorkerGuestSession(request, env, false);
        if (guestSess.guestSessionId) {
          pendingGuestClaim = await getPendingGuestClaimSummaryD1(env.CONVERT_DB, guestSess.guestSessionId);
        }
        if (resolvedAuth.source === 'header' && resolvedAuth.authHeader) {
          const maxAgeSeconds = computeAuthCookieMaxAgeSeconds(resolvedAuth.authHeader);
          if (maxAgeSeconds > 0) {
            const sealed = await sealAuthSessionCookieValue(
              resolvedAuth.authHeader,
              resolveCookieSessionSecret(env)
            );
            if (sealed) {
              extraHeaders['Set-Cookie'] = buildAuthSessionSetCookieHeader(sealed, {
                isSecure: isHttpsRequest(request),
                hostname: url.hostname,
                maxAgeSeconds,
              });
            }
          }
        }
      } else if (resolvedAuth.source === 'cookie') {
        extraHeaders['Set-Cookie'] = buildClearAuthSessionCookieHeader({
          isSecure: isHttpsRequest(request),
          hostname: url.hostname,
        });
      }
      return jsonResponse(
        {
          ...user,
          recoveredLegacyCount,
          pendingGuestClaimCount: pendingGuestClaim.count,
          pendingGuestClaim,
          accountsIssuer: env.VZ_ACCOUNTS_ISSUER || DEFAULT_VZ_ACCOUNTS_ISSUER,
          oidcClientId: env.VZ_OIDC_CLIENT_ID || 'vzconvert',
        },
        200,
        origin,
        extraHeaders
      );
    }

    if (url.pathname === '/api/auth/logout' && request.method === 'POST') {
      const resolvedAuth = await resolveWorkerAuthHeader(request, env);
      const [evicted, revoked] = await Promise.all([
        evictSessionCacheByBearer(resolvedAuth.authHeader),
        revokeVzAccountsAccessToken(resolvedAuth.authHeader, resolveWorkerAuthOptions(env)),
      ]);
      const isSecure = isHttpsRequest(request);
      return jsonResponse(
        { ok: true, evicted, revoked },
        200,
        origin,
        {
          'Cache-Control': 'private, no-store',
          'Set-Cookie': [
            buildClearAuthSessionCookieHeader({ isSecure, hostname: url.hostname }),
            buildClearGuestSessionCookieHeader(isSecure),
          ],
        }
      );
    }

    // ── Explicit Guest-to-Account History Claim / Discard (Requires Confirmed User Action) ──
    if (url.pathname === '/api/v1/convert/guest-claim/pending' && request.method === 'GET') {
      const resolvedAuth = await resolveWorkerAuthHeader(request, env);
      const session = await verifyVzAccountsBearerToken(
        resolvedAuth.authHeader,
        resolveWorkerAuthOptions(env)
      );
      if (!session.isAuthenticated) {
        return jsonResponse({ error: 'Masuk dengan Akun VZ terlebih dahulu.' }, 401, origin, {
          'Cache-Control': 'private, no-store',
        });
      }
      await ensureD1Schema(env.CONVERT_DB);
      const guestSess = await resolveWorkerGuestSession(request, env, false);
      const pending = await getPendingGuestClaimSummaryD1(env.CONVERT_DB, guestSess.guestSessionId);
      return jsonResponse({ pending }, 200, origin, { 'Cache-Control': 'private, no-store' });
    }

    if (url.pathname === '/api/v1/convert/guest-claim' && request.method === 'POST') {
      const resolvedAuth = await resolveWorkerAuthHeader(request, env);
      const session = await verifyVzAccountsBearerToken(
        resolvedAuth.authHeader,
        resolveWorkerAuthOptions(env)
      );
      if (!session.isAuthenticated || !session.sub) {
        return jsonResponse({ error: 'Masuk dengan Akun VZ terlebih dahulu.' }, 401, origin, {
          'Cache-Control': 'private, no-store',
        });
      }
      const parsed = await readJsonBody<{ action?: string }>(request, 16_384);
      if (!parsed.ok) {
        return jsonResponse({ error: parsed.error }, parsed.status, origin);
      }
      const action = parsed.data.action === 'discard' ? 'discard' : parsed.data.action === 'claim' ? 'claim' : null;
      if (!action) {
        return jsonResponse({ error: 'Aksi tidak valid. Pilih "claim" atau "discard".' }, 400, origin);
      }
      await ensureD1Schema(env.CONVERT_DB);
      const guestSess = await resolveWorkerGuestSession(request, env, false);
      const clearCookie = buildClearGuestSessionCookieHeader(isHttpsRequest(request));
      if (!guestSess.guestSessionId) {
        return jsonResponse(
          { ok: true, action, affectedCount: 0, pending: { count: 0, sampleFileNames: [], jobIds: [] } },
          200,
          origin,
          { 'Cache-Control': 'private, no-store', 'Set-Cookie': clearCookie }
        );
      }

      const matchingRes = await env.CONVERT_DB.prepare(
        `SELECT id, r2_input_key, r2_output_key FROM conversion_jobs
         WHERE guest_session_id = ?
           AND actor_sub IS NULL
           AND actor_email IS NULL
           AND source_app = 'portal'`
      )
        .bind(guestSess.guestSessionId)
        .all<{ id?: string; r2_input_key?: string | null; r2_output_key?: string | null }>();
      const matchingRows = matchingRes.results || [];
      const affectedCount = matchingRows.length;
      const nowIso = new Date().toISOString();

      if (affectedCount > 0 && action === 'claim') {
        await env.CONVERT_DB.prepare(
          `UPDATE conversion_jobs
           SET actor_sub = ?,
               actor_legacy_sub = COALESCE(actor_legacy_sub, ?),
               actor_email = ?,
               guest_session_id = NULL,
               priority_tier = 'sso_priority',
               updated_at = ?
           WHERE guest_session_id = ?
             AND actor_sub IS NULL
             AND actor_email IS NULL
             AND source_app = 'portal'`
        )
          .bind(
            session.sub,
            session.legacyAuth0Sub || null,
            session.email || null,
            nowIso,
            guestSess.guestSessionId
          )
          .run();
      } else if (affectedCount > 0 && action === 'discard') {
        const jobIds = matchingRows.map((r) => String(r.id || '')).filter(Boolean);
        const stillActiveInputs = await findActiveSharedR2InputKeys(
          env.CONVERT_DB,
          matchingRows.map((r) => r.r2_input_key),
          jobIds,
          nowIso
        );
        const keysToDeleteSet = new Set<string>(
          selectDeletableR2Keys(
            matchingRows.flatMap((r) => [r.r2_input_key, r.r2_output_key]),
            stillActiveInputs
          )
        );
        for (const jid of jobIds) {
          try {
            const linked = await env.CONVERT_DB.prepare('SELECT r2_key FROM shared_files WHERE job_id = ?')
              .bind(jid)
              .all<{ r2_key?: string }>();
            for (const s of linked.results || []) {
              const safeShareKey = sanitizeR2ObjectKey(s.r2_key);
              if (safeShareKey && safeShareKey.startsWith('temp/')) {
                keysToDeleteSet.add(safeShareKey);
              }
            }
            await env.CONVERT_DB.prepare('DELETE FROM shared_files WHERE job_id = ?').bind(jid).run();
          } catch {
            // Non-fatal
          }
        }
        const keysToDelete = Array.from(keysToDeleteSet);
        if (env.CONVERT_TEMP_R2?.delete && keysToDelete.length > 0) {
          try {
            await env.CONVERT_TEMP_R2.delete(keysToDelete);
          } catch {
            // Best-effort temp cleanup
          }
        }
        await env.CONVERT_DB.prepare(
          `DELETE FROM conversion_jobs
           WHERE guest_session_id = ?
             AND actor_sub IS NULL
             AND actor_email IS NULL
             AND source_app = 'portal'`
        )
          .bind(guestSess.guestSessionId)
          .run();
      }

      return jsonResponse(
        {
          ok: true,
          action,
          affectedCount,
          pending: { count: 0, sampleFileNames: [], jobIds: [] },
        },
        200,
        origin,
        { 'Cache-Control': 'private, no-store', 'Set-Cookie': clearCookie }
      );
    }

    // ── Admin-Only Hybrid FFmpeg Routing & Circuit Breaker Controls ──────
    if (
      url.pathname === '/api/v1/admin/ffmpeg-routing' ||
      url.pathname === '/api/v1/admin/ffmpeg-routing/reset' ||
      url.pathname === '/api/v1/admin/ffmpeg-routing/simulate-failover'
    ) {
      const adminCheck = await verifyAdminAccess({
        authHeader: (await resolveWorkerAuthHeader(request, env)).authHeader,
        adminSecretHeader: request.headers.get('X-VZ-Admin-Secret'),
        expectedEcosystemSecret: env.INTERNAL_RPC_SECRET || env.VZ_ECOSYSTEM_SHARED_SECRET,
        authOptions: resolveWorkerAuthOptions(env),
      });
      if (!adminCheck.authorized) {
        return jsonResponse(
          {
            error:
              'Akses ditolak (403). Kontrol routing FFmpeg hanya untuk Operator Admin terdaftar di ADMIN_EMAILS atau X-VZ-Admin-Secret.',
          },
          403,
          origin
        );
      }

      await Promise.all([hydrateWorkerFfmpegStateFromKv(env), hydrateHybridQuotaFromKv(env)]);
      const defaultMode = parseFfmpegRoutingMode(env.FFMPEG_ROUTING_MODE);
      const cooldownSec = parsePositiveInt(
        env.FFMPEG_CIRCUIT_COOLDOWN_SECONDS,
        DEFAULT_FFMPEG_CIRCUIT_COOLDOWN_SEC,
        30,
        3600
      );
      const timeoutMs = parsePositiveInt(
        env.FFMPEG_REQUEST_TIMEOUT_MS,
        DEFAULT_FFMPEG_REQUEST_TIMEOUT_MS,
        1000,
        120_000
      );
      const azurePools = resolveAzurePoolUrls(env);
      const mediaUrl = azurePools.urls.media;
      const cfConfigured = Boolean(env.MEDIA_CONTAINER);
      const azureConfigured = azurePools.configured.media;

      if (url.pathname === '/api/v1/admin/ffmpeg-routing' && request.method === 'PUT') {
        const parsed = await readJsonBody<{ mode?: string }>(request, 16_384);
        if (!parsed.ok) {
          return jsonResponse({ error: parsed.error }, parsed.status, origin);
        }
        if (!isValidFfmpegRoutingMode(parsed.data.mode)) {
          return jsonResponse(
            {
              error:
                'Mode tidak valid. Gunakan: cf_primary_azure_fallback, azure_primary_cf_fallback, auto_rotate_hybrid, cf_only, atau azure_only.',
            },
            400,
            origin
          );
        }
        workerFfmpegState.overrideMode = parsed.data.mode;
        if (env.CONVERT_KV) {
          await env.CONVERT_KV.put(KV_FFMPEG_MODE_KEY, parsed.data.mode);
        }
      } else if (url.pathname === '/api/v1/admin/ffmpeg-routing/reset' && request.method === 'POST') {
        const parsed = await readJsonBody<{ target?: FfmpegEngineTarget | 'all' }>(request, 16_384);
        const body = parsed.ok ? parsed.data : {};
        const target =
          body.target === 'cf_container' || body.target === 'azure_worker' ? body.target : 'all';
        resetFfmpegCircuitBreaker(workerFfmpegState, target);
        if (env.CONVERT_KV) {
          const targets: FfmpegEngineTarget[] =
            target === 'all' ? ['cf_container', 'azure_worker'] : [target];
          await Promise.all(
            targets.map((eng) =>
              env.CONVERT_KV.put(
                `${KV_FFMPEG_CIRCUIT_PREFIX}${eng}`,
                JSON.stringify({ openUntilMs: 0, lastError: null }),
                { expirationTtl: 60 }
              )
            )
          );
        }
      } else if (url.pathname === '/api/v1/admin/ffmpeg-routing/simulate-failover' && request.method === 'POST') {
        const parsed = await readJsonBody<{ failEngine?: FfmpegEngineTarget }>(request, 16_384);
        const body = parsed.ok ? parsed.data : {};
        const activeMode = workerFfmpegState.overrideMode ?? defaultMode;
        const failEngine: FfmpegEngineTarget =
          body.failEngine === 'azure_worker' ? 'azure_worker' : 'cf_container';

        const outcome = await executeWithHybridFfmpegFailover({
          state: workerFfmpegState,
          mode: activeMode,
          cfConfigured: true,
          azureConfigured: true,
          cooldownSeconds: cooldownSec,
          simulated: true,
          executor: async (engine) => {
            if (engine === failEngine) {
              throw new Error(`Simulasi timeout/kendala pada ${engine}`);
            }
            return { handledBy: engine };
          },
        });
        await persistWorkerCircuitToKv(env, cooldownSec);

        const snapshot = {
          ...buildFfmpegRoutingSnapshot({
            state: workerFfmpegState,
            defaultMode,
            source: workerFfmpegState.overrideMode ? 'kv_override' : 'env_default',
            cooldownSeconds: cooldownSec,
            requestTimeoutMs: timeoutMs,
            cfConfigured,
            azureConfigured,
            azureHost: mediaUrl ? mediaUrl.hostname : null,
          }),
          hybridQuota: workerHybridQuotaGuard.getUsageSnapshot(azurePools.configured),
        };
        return jsonResponse({ ok: outcome.ok, actor: adminCheck.actor, outcome, routing: snapshot }, 200, origin);
      }

      const snapshot = {
        ...buildFfmpegRoutingSnapshot({
          state: workerFfmpegState,
          defaultMode,
          source: workerFfmpegState.overrideMode ? 'kv_override' : 'env_default',
          cooldownSeconds: cooldownSec,
          requestTimeoutMs: timeoutMs,
          cfConfigured,
          azureConfigured,
          azureHost: mediaUrl ? mediaUrl.hostname : null,
        }),
        hybridQuota: workerHybridQuotaGuard.getUsageSnapshot(azurePools.configured),
      };
      return jsonResponse({ ok: true, actor: adminCheck.actor, routing: snapshot }, 200, origin);
    }

    // ── Live Multi-Slot Pool Capacity & Anonymized Queue Status Telemetry ──
    if (url.pathname === '/api/v1/queue/status' && request.method === 'GET') {
      await ensureD1Schema(env.CONVERT_DB);
      const adminCheck = await verifyAdminAccess({
        authHeader: (await resolveWorkerAuthHeader(request, env)).authHeader,
        adminSecretHeader: request.headers.get('X-VZ-Admin-Secret'),
        expectedEcosystemSecret: env.INTERNAL_RPC_SECRET || env.VZ_ECOSYSTEM_SHARED_SECRET,
        authOptions: resolveWorkerAuthOptions(env),
      });
      const session = adminCheck.user;
      const guestSess = !adminCheck.authorized && !session.isAuthenticated
        ? await resolveWorkerGuestSession(request, env, false)
        : { guestSessionId: null, setCookieHeader: null };
      const rawJobIds = (url.searchParams.get('jobIds') || '')
        .split(',')
        .map((s) => s.trim())
        .filter((s) => /^vzc_[a-zA-Z0-9_-]{4,40}$/.test(s))
        .slice(0, 40);

      const authorizedJobIds: string[] = [];
      const priorityByJobId: Record<string, JobPriorityTier> = {};

      for (const jid of rawJobIds) {
        const row = await env.CONVERT_DB.prepare('SELECT * FROM conversion_jobs WHERE id = ?').bind(jid).first();
        if (!row) continue;
        const job = mapDbRowToJob(row);
        if (canActorAccessJob(job, session, adminCheck.authorized, guestSess.guestSessionId)) {
          authorizedJobIds.push(job.id);
          priorityByJobId[job.id] = job.priorityTier || 'standard';
        }
      }

      const doStatus = await callPoolCoordinator<QueueStatusResponse>(env, '/pool/status', {
        authorizedJobIds,
        priorityByJobId,
      });
      if (doStatus) {
        return jsonResponse(doStatus, 200, origin, { 'Cache-Control': 'private, no-store' });
      }

      // Fallback when JOB_TRACKER_DO is not bound: synthesize a hybrid-aware coordinator snapshot
      const fallback = new ContainerPoolCoordinator(resolveAzurePoolUrls(env).configured).buildStatusResponse({
        authorizedJobIds: new Set(authorizedJobIds),
        priorityByJobId: new Map(Object.entries(priorityByJobId)),
      });
      return jsonResponse(fallback, 200, origin, { 'Cache-Control': 'private, no-store' });
    }

    // ── List Scoped Conversion Jobs (Dual-Identity Lookup & Strict Per-User / Per-Guest Isolation) ──
    if (url.pathname === '/api/v1/convert/jobs' && request.method === 'GET') {
      await ensureD1Schema(env.CONVERT_DB);
      const adminCheck = await verifyAdminAccess({
        authHeader: (await resolveWorkerAuthHeader(request, env)).authHeader,
        adminSecretHeader: request.headers.get('X-VZ-Admin-Secret'),
        expectedEcosystemSecret: env.INTERNAL_RPC_SECRET || env.VZ_ECOSYSTEM_SHARED_SECRET,
        authOptions: resolveWorkerAuthOptions(env),
      });
      const session = adminCheck.user;

      let rows: Record<string, unknown>[] = [];
      if (adminCheck.authorized) {
        const res = await env.CONVERT_DB.prepare(
          'SELECT * FROM conversion_jobs ORDER BY created_at DESC LIMIT 100'
        ).all();
        rows = res.results || [];
      } else if (session.isAuthenticated) {
        await backfillLegacyAuth0JobsD1(env.CONVERT_DB, session);
        const dualWhere = buildDualIdentityJobWhereClause({
          sub: session.sub,
          legacyAuth0Sub: session.legacyAuth0Sub,
          primaryEmail: session.email,
          vzMail: session.vzMail,
          verifiedEmails: session.verifiedEmails,
          emailVerified: session.emailVerified,
        });
        if (dualWhere) {
          const res = await env.CONVERT_DB.prepare(
            `SELECT * FROM conversion_jobs WHERE ${dualWhere.whereSql} ORDER BY created_at DESC LIMIT 100`
          )
            .bind(...dualWhere.params)
            .all();
          rows = res.results || [];
        }
      } else {
        const guestSess = await resolveWorkerGuestSession(request, env, false);
        if (guestSess.guestSessionId) {
          const res = await env.CONVERT_DB.prepare(
            "SELECT * FROM conversion_jobs WHERE guest_session_id = ? AND actor_email IS NULL AND actor_sub IS NULL AND source_app = 'portal' ORDER BY created_at DESC LIMIT 50"
          )
            .bind(guestSess.guestSessionId)
            .all();
          rows = res.results || [];
        } else {
          rows = [];
        }
      }

      const sourceFilter = (url.searchParams.get('sourceApp') || '').trim();
      const statusFilter = (url.searchParams.get('status') || '').trim();
      const queryText = (url.searchParams.get('q') || '').trim().toLowerCase();

      let jobs = rows.map(mapDbRowToJob);
      if (!adminCheck.authorized && !session.isAuthenticated) {
        jobs = jobs.map(redactGuestJob);
      }
      if (sourceFilter && sourceFilter !== 'all') {
        jobs = jobs.filter((j) => j.sourceApp === sourceFilter);
      }
      if (statusFilter && statusFilter !== 'all') {
        jobs = jobs.filter((j) => j.status === statusFilter);
      }
      if (queryText) {
        jobs = jobs.filter(
          (j) =>
            j.inputFileName.toLowerCase().includes(queryText) ||
            j.sourceFormat.toLowerCase().includes(queryText) ||
            j.targetFormat.toLowerCase().includes(queryText) ||
            j.id.toLowerCase().includes(queryText)
        );
      }
      return jsonResponse({ jobs, total: jobs.length }, 200, origin, {
        'Cache-Control': 'private, no-store',
      });
    }

    // ── Download Completed Cloud Job Output (Strict Ownership Enforcement) ──
    const downloadJobMatch = url.pathname.match(/^\/api\/v1\/convert\/jobs\/([a-zA-Z0-9_-]{4,64})\/download$/);
    if (downloadJobMatch && request.method === 'GET') {
      const jobId = downloadJobMatch[1];
      await ensureD1Schema(env.CONVERT_DB);
      const row = await env.CONVERT_DB.prepare('SELECT * FROM conversion_jobs WHERE id = ?').bind(jobId).first();
      if (!row) {
        return jsonResponse({ error: 'Job konversi tidak ditemukan.' }, 404, origin);
      }
      const job = mapDbRowToJob(row);
      const adminCheck = await verifyAdminAccess({
        authHeader: (await resolveWorkerAuthHeader(request, env)).authHeader,
        adminSecretHeader: request.headers.get('X-VZ-Admin-Secret'),
        expectedEcosystemSecret: env.INTERNAL_RPC_SECRET || env.VZ_ECOSYSTEM_SHARED_SECRET,
        authOptions: resolveWorkerAuthOptions(env),
      });
      const session = adminCheck.user;
      const guestSess = !adminCheck.authorized && !session.isAuthenticated
        ? await resolveWorkerGuestSession(request, env, false)
        : { guestSessionId: null, setCookieHeader: null };
      if (!canActorAccessJob(job, session, adminCheck.authorized, guestSess.guestSessionId)) {
        return jsonResponse({ error: 'Akses ditolak (403). Job ini milik pengguna lain.' }, 403, origin);
      }
      if (job.status !== 'completed') {
        return jsonResponse({ error: `Output belum siap diunduh (status saat ini: ${job.status}).` }, 409, origin);
      }
      const safeKey = sanitizeR2ObjectKey(job.r2OutputKey);
      if (!safeKey || !env.CONVERT_TEMP_R2) {
        return jsonResponse({ error: 'Berkas hasil konversi sementara sudah kedaluwarsa atau tidak tersedia di R2.' }, 404, origin);
      }
      const r2Obj = await env.CONVERT_TEMP_R2.get(safeKey);
      if (!r2Obj) {
        return jsonResponse({ error: 'Berkas hasil konversi tidak ditemukan di penyimpanan sementara R2 (retensi 3 jam).' }, 404, origin);
      }
      const targetSpec = getFormatSpec(job.targetFormat);
      const safeBaseName = sanitizeShareFileName(
        `${job.inputFileName.replace(/\.[^/.]+$/, '') || 'converted'}.${job.targetFormat}`
      );
      const headers = buildSecurityHeaders(origin, true);
      headers.set('Content-Type', targetSpec?.mimeType || 'application/octet-stream');
      headers.set('Content-Disposition', `attachment; filename="${safeBaseName}"`);
      headers.set('Cache-Control', 'private, no-store');
      const bodyPayload = r2Obj.body ?? (await r2Obj.arrayBuffer());
      return new Response(bodyPayload, { status: 200, headers });
    }

    // ── Inspect or Delete Single Job (Strict Ownership Enforcement) ──────
    const singleJobMatch = url.pathname.match(/^\/api\/v1\/convert\/jobs\/([a-zA-Z0-9_-]{4,64})$/);
    if (singleJobMatch && (request.method === 'GET' || request.method === 'DELETE')) {
      const jobId = singleJobMatch[1];
      await ensureD1Schema(env.CONVERT_DB);
      const row = await env.CONVERT_DB.prepare('SELECT * FROM conversion_jobs WHERE id = ?').bind(jobId).first();
      if (!row) {
        return jsonResponse({ error: 'Job konversi tidak ditemukan.' }, 404, origin);
      }
      const job = mapDbRowToJob(row);
      const adminCheck = await verifyAdminAccess({
        authHeader: (await resolveWorkerAuthHeader(request, env)).authHeader,
        adminSecretHeader: request.headers.get('X-VZ-Admin-Secret'),
        expectedEcosystemSecret: env.INTERNAL_RPC_SECRET || env.VZ_ECOSYSTEM_SHARED_SECRET,
        authOptions: resolveWorkerAuthOptions(env),
      });
      const session = adminCheck.user;
      const guestSess = !adminCheck.authorized && !session.isAuthenticated
        ? await resolveWorkerGuestSession(request, env, false)
        : { guestSessionId: null, setCookieHeader: null };

      if (!canActorAccessJob(job, session, adminCheck.authorized, guestSess.guestSessionId)) {
        return jsonResponse({ error: 'Akses ditolak (403). Job ini milik pengguna lain.' }, 403, origin);
      }

      if (request.method === 'GET') {
        const safeJob = !adminCheck.authorized && !session.isAuthenticated ? redactGuestJob(job) : job;
        return jsonResponse({ job: safeJob }, 200, origin, { 'Cache-Control': 'private, no-store' });
      }

      const mode = url.searchParams.get('mode') === 'files_only' ? 'files_only' : 'full';
      const nowIso = new Date().toISOString();
      const stillActiveInputs = await findActiveSharedR2InputKeys(
        env.CONVERT_DB,
        [job.r2InputKey],
        [jobId],
        nowIso
      );
      const keysToDeleteSet = new Set<string>(
        selectDeletableR2Keys([job.r2InputKey, job.r2OutputKey], stillActiveInputs)
      );

      // Cascade revoke any shared_files linked to this job or its R2 output object
      let revokedShareCount = 0;
      try {
        const shareQuery = job.r2OutputKey
          ? env.CONVERT_DB.prepare('SELECT token, r2_key FROM shared_files WHERE job_id = ? OR r2_key = ?').bind(
              jobId,
              job.r2OutputKey
            )
          : env.CONVERT_DB.prepare('SELECT token, r2_key FROM shared_files WHERE job_id = ?').bind(jobId);
        const linkedShares = await shareQuery.all<{ token: string; r2_key: string }>();
        for (const s of linkedShares.results || []) {
          const safeShareKey = sanitizeR2ObjectKey(s.r2_key);
          if (safeShareKey && safeShareKey.startsWith('temp/')) {
            keysToDeleteSet.add(safeShareKey);
          }
          revokedShareCount += 1;
        }
        if (job.r2OutputKey) {
          await env.CONVERT_DB.prepare('DELETE FROM shared_files WHERE job_id = ? OR r2_key = ?')
            .bind(jobId, job.r2OutputKey)
            .run();
        } else {
          await env.CONVERT_DB.prepare('DELETE FROM shared_files WHERE job_id = ?').bind(jobId).run();
        }
      } catch {
        // Ignore if shared_files table does not yet have matching rows
      }

      const keysToDelete = Array.from(keysToDeleteSet);
      if (env.CONVERT_TEMP_R2?.delete && keysToDelete.length > 0) {
        try {
          await env.CONVERT_TEMP_R2.delete(keysToDelete);
        } catch {
          // Best-effort temp cleanup
        }
      }

      // Release Durable Object pool lease if job was still active/queued
      const jobPoolKey = job.poolKey || resolvePoolKeyForJob(job.executionTier, job.sourceFormat);
      if (jobPoolKey && (job.status === 'queued' || job.status === 'processing')) {
        await callPoolCoordinator(env, '/pool/release', {
          jobId,
          poolKey: jobPoolKey,
          durationMs: 0,
        });
      }

      if (mode === 'files_only') {
        await env.CONVERT_DB.prepare(
          `UPDATE conversion_jobs
           SET r2_input_key = NULL, r2_output_key = NULL, expires_at = ?, notes = ?, updated_at = ?
           WHERE id = ?`
        )
          .bind(
            nowIso,
            'Berkas sementara telah dihapus permanen oleh pengguna (privasi instan).',
            nowIso,
            jobId
          )
          .run();
      } else {
        await env.CONVERT_DB.prepare('DELETE FROM conversion_jobs WHERE id = ?').bind(jobId).run();
      }

      return jsonResponse(
        {
          deleted: true,
          purgedFromServer: true,
          mode,
          id: jobId,
          purgedR2KeysCount: keysToDelete.length,
          revokedShareCount,
        },
        200,
        origin
      );
    }

    // ── Cancel In-Queue or Processing Job & Clean Up R2 Input ────────────
    const cancelJobMatch = url.pathname.match(/^\/api\/v1\/convert\/jobs\/([a-zA-Z0-9_-]{4,64})\/cancel$/);
    if (cancelJobMatch && request.method === 'POST') {
      const jobId = cancelJobMatch[1];
      await ensureD1Schema(env.CONVERT_DB);
      const row = await env.CONVERT_DB.prepare('SELECT * FROM conversion_jobs WHERE id = ?').bind(jobId).first();
      if (!row) {
        return jsonResponse({ ok: true, cancelled: true, id: jobId }, 200, origin);
      }
      const job = mapDbRowToJob(row);
      const adminCheck = await verifyAdminAccess({
        authHeader: (await resolveWorkerAuthHeader(request, env)).authHeader,
        adminSecretHeader: request.headers.get('X-VZ-Admin-Secret'),
        expectedEcosystemSecret: env.INTERNAL_RPC_SECRET || env.VZ_ECOSYSTEM_SHARED_SECRET,
        authOptions: resolveWorkerAuthOptions(env),
      });
      const session = adminCheck.user;
      const guestSess = !adminCheck.authorized && !session.isAuthenticated
        ? await resolveWorkerGuestSession(request, env, false)
        : { guestSessionId: null, setCookieHeader: null };
      if (!canActorAccessJob(job, session, adminCheck.authorized, guestSess.guestSessionId)) {
        return jsonResponse({ error: 'Akses ditolak (403). Job ini milik pengguna lain.' }, 403, origin);
      }

      const cancelNowIso = new Date().toISOString();
      await env.CONVERT_DB.prepare(
        'UPDATE conversion_jobs SET status = ?, notes = ?, updated_at = ? WHERE id = ?'
      )
        .bind('failed', 'Dibatalkan oleh pengguna.', cancelNowIso, jobId)
        .run();

      if (env.JOB_TRACKER_DO && job.poolKey) {
        try {
          const trackerStub = env.JOB_TRACKER_DO.get(env.JOB_TRACKER_DO.idFromName('global-pool-coordinator'));
          await trackerStub.fetch('http://do/pool/release', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              jobId,
              poolKey: job.poolKey,
              durationMs: 500,
            }),
          });
        } catch {
          // Best-effort DO slot release
        }
      }

      if (env.CONVERT_TEMP_R2?.delete) {
        const stillActiveInputs = await findActiveSharedR2InputKeys(
          env.CONVERT_DB,
          [job.r2InputKey],
          [jobId],
          cancelNowIso
        );
        const keysToDelete = selectDeletableR2Keys([job.r2InputKey, job.r2OutputKey], stillActiveInputs);
        if (keysToDelete.length > 0) {
          try {
            await env.CONVERT_TEMP_R2.delete(keysToDelete);
          } catch {
            // Best-effort R2 cleanup
          }
        }
      }

      console.info('[VZObservability] Job cancelled and temporary R2 objects purged', { jobId, r2InputKey: job.r2InputKey });
      return jsonResponse({ ok: true, cancelled: true, id: jobId }, 200, origin);
    }

    // ── R2 Multipart Chunked Upload (Supports Large Files up to 768 MB + Immediate Abort Cleanup) ──
    if (url.pathname === '/api/v1/upload/multipart/init' && request.method === 'POST') {
      const allowedRate = await checkKvRateLimit(env.CONVERT_KV, `mpinit:${getClientIp(request)}`, 45, 60);
      if (!allowedRate) {
        return jsonResponse({ error: 'Batas antrean unggahan sementara tercapai (rate limit).' }, 429, origin);
      }
      const parsed = await readJsonBody<Record<string, unknown>>(request, 65_536);
      if (!parsed.ok) {
        return jsonResponse({ error: parsed.error }, parsed.status, origin);
      }
      const body = parsed.data;
      const src = normalizeExtension(String(body.sourceFormat || ''));
      const tgt = normalizeExtension(String(body.targetFormat || ''));
      if (!getFormatSpec(src) || !getFormatSpec(tgt)) {
        return jsonResponse({ error: 'Format sumber atau target tidak didukung.' }, 400, origin);
      }
      const session = await verifyVzAccountsBearerToken(
        (await resolveWorkerAuthHeader(request, env)).authHeader,
        resolveWorkerAuthOptions(env)
      );

      const inputFileName = String(body.inputFileName || `document.${src}`).trim().slice(0, 180);
      const inputBytes = Math.max(0, Number(body.inputBytes || 0));
      const mimeType = String(body.mimeType || 'application/octet-stream').trim().slice(0, 120);

      const policy = resolveQuotaPolicy({
        MAX_MB_IMAGE_SSO: env.MAX_MB_IMAGE_SSO,
        MAX_MB_OFFICE_SSO: env.MAX_MB_OFFICE_SSO,
        MAX_MB_ARCHIVE_SSO: env.MAX_MB_ARCHIVE_SSO,
        MAX_MB_MEDIA_SSO: env.MAX_MB_MEDIA_SSO,
        GUEST_QUOTA_DIVISOR: env.GUEST_QUOTA_DIVISOR,
      });
      const quotaCheck = validateFileAgainstQuota(inputFileName, inputBytes, session.isAuthenticated, policy);
      if (!quotaCheck.allowed) {
        return jsonResponse({ error: quotaCheck.reasonId }, 413, origin);
      }
      if (!env.CONVERT_TEMP_R2) {
        return jsonResponse({ error: 'Penyimpanan sementara R2 belum tersedia.' }, 503, origin);
      }

      const jobId = `vzc_${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`;
      const r2InputKey = buildSafeTempR2InputKey(jobId, inputFileName, src);
      const retentionPolicy = resolveDynamicRetentionPolicy({
        sourceFormat: src,
        targetFormat: tgt,
        fileName: inputFileName,
        sizeBytes: inputBytes,
        maxOverrideSeconds: env.TEMP_RETENTION_SECONDS ? Number(env.TEMP_RETENTION_SECONDS) : undefined,
      });
      const retentionSeconds = retentionPolicy.retentionSeconds;
      const expiresAtIso = new Date(Date.now() + retentionSeconds * 1000).toISOString();

      const mpInitSourceSha256 = normalizeSha256Hex(body.sourceSha256);
      let uploadId = '';
      if (env.CONVERT_TEMP_R2.createMultipartUpload) {
        const mp = await env.CONVERT_TEMP_R2.createMultipartUpload(r2InputKey, {
          httpMetadata: { contentType: mimeType },
          customMetadata: {
            jobId,
            sourceFormat: src,
            targetFormat: tgt,
            expiresAt: expiresAtIso,
            ...(mpInitSourceSha256 ? { sourceSha256: mpInitSourceSha256 } : {}),
          },
        });
        uploadId = mp.uploadId;
      } else {
        uploadId = `mp_${crypto.randomUUID().replace(/-/g, '')}`;
      }

      const expiresAtEpochSec = Math.floor(Date.now() / 1000) + 7200; // 2h upload window
      const uploadToken = await createSignedUploadSessionToken({
        jobId,
        uploadId,
        r2InputKey,
        inputBytes,
        expiresAtEpochSec,
        secret: resolveInternalHmacSecret(env),
      });

      const negotiatedChunkSizeBytes = clampRequestedMultipartChunkBytes(body.chunkSizeBytes);

      console.info('[VZObservability] R2 Multipart upload initialized', {
        jobId,
        uploadId,
        r2InputKey,
        inputBytes,
        chunkSizeBytes: negotiatedChunkSizeBytes,
        actor: session.email || 'guest',
      });

      return jsonResponse(
        {
          ok: true,
          jobId,
          uploadId,
          r2InputKey,
          uploadToken,
          chunkSizeBytes: negotiatedChunkSizeBytes,
        },
        200,
        origin
      );
    }

    if (url.pathname === '/api/v1/upload/multipart/part' && request.method === 'PUT') {
      const jobId = (url.searchParams.get('jobId') || '').trim();
      const uploadId = (url.searchParams.get('uploadId') || '').trim();
      const rawKey = (url.searchParams.get('r2InputKey') || '').trim();
      const partNumber = Number(url.searchParams.get('partNumber') || '0');
      const inputBytes = Number(url.searchParams.get('inputBytes') || '0');
      const uploadToken = (url.searchParams.get('uploadToken') || '').trim();

      const safeKey = sanitizeR2ObjectKey(rawKey);
      if (
        !jobId ||
        !uploadId ||
        !safeKey ||
        !Number.isInteger(partNumber) ||
        partNumber < 1 ||
        partNumber > 10_000 ||
        !env.CONVERT_TEMP_R2
      ) {
        return jsonResponse({ error: 'Parameter bagian unggahan multipart tidak valid.' }, 400, origin);
      }

      const validToken = await verifySignedUploadSessionToken({
        token: uploadToken,
        jobId,
        uploadId,
        r2InputKey: safeKey,
        inputBytes,
        secret: resolveInternalHmacSecret(env),
      });
      if (!validToken) {
        return jsonResponse({ error: 'Sesi unggahan tidak valid atau sudah kedaluwarsa.' }, 401, origin);
      }

      const contentLength = Number(request.headers.get('Content-Length') || '0');
      if (Number.isFinite(contentLength) && contentLength > 32 * 1024 * 1024) {
        return jsonResponse({ error: 'Ukuran potongan melebihi batas per-bagian (32 MB).' }, 413, origin);
      }

      if (env.CONVERT_TEMP_R2.resumeMultipartUpload) {
        const mp = env.CONVERT_TEMP_R2.resumeMultipartUpload(safeKey, uploadId);
        const bodyStream = (request.body as ReadableStream<Uint8Array> | null) ?? (await request.arrayBuffer());
        const partRes = await mp.uploadPart(partNumber, bodyStream);
        return jsonResponse({ ok: true, partNumber: partRes.partNumber, etag: partRes.etag }, 200, origin);
      }

      const chunkBytes = new Uint8Array(await request.arrayBuffer());
      const fallbackPartKey = `temp/mp-in/${uploadId}/${String(partNumber).padStart(5, '0')}`;
      await env.CONVERT_TEMP_R2.put(fallbackPartKey, chunkBytes);
      return jsonResponse({ ok: true, partNumber, etag: `etag-${partNumber}` }, 200, origin);
    }

    if (url.pathname === '/api/v1/upload/multipart/complete' && request.method === 'POST') {
      const parsed = await readJsonBody<Record<string, unknown>>(request, 524_288);
      if (!parsed.ok) {
        return jsonResponse({ error: parsed.error }, parsed.status, origin);
      }
      const body = parsed.data;
      const jobId = String(body.jobId || '').trim();
      const uploadId = String(body.uploadId || '').trim();
      const rawKey = String(body.r2InputKey || '').trim();
      const uploadToken = String(body.uploadToken || '').trim();
      const inputBytes = Math.max(0, Number(body.inputBytes || 0));
      const safeKey = sanitizeR2ObjectKey(rawKey);
      const parts = Array.isArray(body.parts) ? (body.parts as UploadedMultipartPart[]) : [];

      if (!jobId || !uploadId || !safeKey || parts.length === 0 || !env.CONVERT_TEMP_R2) {
        return jsonResponse({ error: 'Data penyelesaian multipart tidak lengkap.' }, 400, origin);
      }

      const validToken = await verifySignedUploadSessionToken({
        token: uploadToken,
        jobId,
        uploadId,
        r2InputKey: safeKey,
        inputBytes,
        secret: resolveInternalHmacSecret(env),
      });
      if (!validToken) {
        return jsonResponse({ error: 'Token sesi unggahan tidak valid atau kedaluwarsa.' }, 401, origin);
      }

      const src = normalizeExtension(String(body.sourceFormat || ''));
      const tgt = normalizeExtension(String(body.targetFormat || ''));
      if (!getFormatSpec(src) || !getFormatSpec(tgt)) {
        return jsonResponse({ error: 'Format sumber atau target tidak didukung.' }, 400, origin);
      }

      const adminCheck = await verifyAdminAccess({
        authHeader: (await resolveWorkerAuthHeader(request, env)).authHeader,
        adminSecretHeader: request.headers.get('X-VZ-Admin-Secret'),
        expectedEcosystemSecret: env.INTERNAL_RPC_SECRET || env.VZ_ECOSYSTEM_SHARED_SECRET,
        authOptions: resolveWorkerAuthOptions(env),
      });
      const session = adminCheck.user;

      if (env.CONVERT_TEMP_R2.resumeMultipartUpload) {
        const mp = env.CONVERT_TEMP_R2.resumeMultipartUpload(safeKey, uploadId);
        const normalizedParts = parts
          .map((p) => ({ partNumber: Number(p.partNumber), etag: String(p.etag || '') }))
          .sort((a, b) => a.partNumber - b.partNumber);
        await mp.complete(normalizedParts);
      }

      const sourceAppRaw = String(body.sourceApp || 'portal') as EcosystemSourceApp;
      const sourceApp: EcosystemSourceApp = ALLOWED_SOURCE_APPS.has(sourceAppRaw) ? sourceAppRaw : 'portal';
      const ocrEnabled = Boolean(body.ocrEnabled);
      const rawOcrLang = String(body.ocrLanguage || 'ind+eng') as OcrLanguageCode;
      const ocrLanguage: OcrLanguageCode | null = ocrEnabled
        ? ALLOWED_OCR_LANGS.has(rawOcrLang)
          ? rawOcrLang
          : 'ind+eng'
        : null;
      const inputFileName = String(body.inputFileName || `document.${src}`).trim().slice(0, 180);
      const retentionPolicy = resolveDynamicRetentionPolicy({
        sourceFormat: src,
        targetFormat: tgt,
        fileName: inputFileName,
        sizeBytes: inputBytes,
        maxOverrideSeconds: env.TEMP_RETENTION_SECONDS ? Number(env.TEMP_RETENTION_SECONDS) : undefined,
      });
      const retentionSeconds = retentionPolicy.retentionSeconds;
      const sanitizedOptions = sanitizeConversionOptions(body.options);

      const mpSourceSha256 = normalizeSha256Hex(body.sourceSha256);
      const guestSess = !session.isAuthenticated
        ? await resolveWorkerGuestSession(request, env, true)
        : { guestSessionId: null, setCookieHeader: null };
      const job = await enqueueConversionJobRecord(env, {
        jobIdOverride: jobId,
        sourceApp,
        actorSub: session.sub || null,
        actorLegacySub: session.legacyAuth0Sub || null,
        actorEmail: session.email,
        guestSessionId: guestSess.guestSessionId,
        inputFileName,
        sourceFormat: src,
        targetFormat: tgt,
        inputBytes,
        ocrEnabled,
        ocrLanguage,
        r2InputKey: safeKey,
        sourceSha256: mpSourceSha256,
        options: Object.keys(sanitizedOptions).length > 0 ? sanitizedOptions : undefined,
        notesPrefix: `Antrean REST API v1 (${sourceApp}) · Auto-hapus ${formatRetentionDurationLabel(retentionSeconds, 'id')}`,
      });

      console.info('[VZObservability] R2 Multipart upload completed and job enqueued', {
        jobId,
        uploadId,
        partsCount: parts.length,
        inputBytes,
        poolKey: job.poolKey,
      });

      const safeJob = !adminCheck.authorized && !session.isAuthenticated ? redactGuestJob(job) : job;
      return jsonResponse(
        { job: safeJob },
        202,
        origin,
        guestSess.setCookieHeader ? { 'Set-Cookie': guestSess.setCookieHeader } : undefined
      );
    }

    // ── Input Format Truth Table (`supportsInput: true`) & VZ Desk 17-App DLP Catalog ──
    if (url.pathname === '/api/v1/formats/input-truth-table' && request.method === 'GET') {
      const catalog = getSupportedInputFormatCatalog();
      return jsonResponse(
        {
          ...catalog,
          blockedMaliciousExtensions: Array.from(BLOCKED_MALICIOUS_INPUT_EXTENSIONS),
          vzDeskSubdomains: VZ_DESK_17_APP_SUBDOMAINS,
        },
        200,
        origin
      );
    }

    // ── Lightweight Server-Side URL Metadata Probe (`POST /api/v1/url/probe`) ──
    if (url.pathname === '/api/v1/url/probe' && request.method === 'POST') {
      const allowedRate = await checkKvRateLimit(
        env.CONVERT_KV,
        `url_probe:${getClientIp(request)}`,
        60,
        60
      );
      if (!allowedRate) {
        return jsonResponse(
          { error: 'Batas pemeriksaan metadata tautan sementara tercapai (rate limit).' },
          429,
          origin
        );
      }

      const parsed = await readJsonBody<Record<string, unknown>>(request, MAX_JSON_BODY_BYTES);
      if (!parsed.ok) {
        return jsonResponse({ error: parsed.error }, parsed.status, origin);
      }
      const body = parsed.data;

      const adminCheck = await verifyAdminAccess({
        authHeader: (await resolveWorkerAuthHeader(request, env)).authHeader,
        adminSecretHeader: request.headers.get('X-VZ-Admin-Secret'),
        expectedEcosystemSecret: env.INTERNAL_RPC_SECRET || env.VZ_ECOSYSTEM_SHARED_SECRET,
        authOptions: resolveWorkerAuthOptions(env),
      });
      const session = adminCheck.user;
      const policy = resolveQuotaPolicy({
        MAX_MB_IMAGE_SSO: env.MAX_MB_IMAGE_SSO,
        MAX_MB_OFFICE_SSO: env.MAX_MB_OFFICE_SSO,
        MAX_MB_ARCHIVE_SSO: env.MAX_MB_ARCHIVE_SSO,
        MAX_MB_MEDIA_SSO: env.MAX_MB_MEDIA_SSO,
        GUEST_QUOTA_DIVISOR: env.GUEST_QUOTA_DIVISOR,
      });

      const rawUrls = Array.isArray(body.urls)
        ? body.urls.map((u) => String(u || '').trim()).filter(Boolean)
        : typeof body.url === 'string' && body.url.trim()
          ? [body.url.trim()]
          : [];
      const maxAllowed = session.isAuthenticated
        ? policy.maxBatchFilesSso
        : policy.maxBatchFilesGuest;
      const cappedUrls = rawUrls.slice(0, maxAllowed);
      if (cappedUrls.length === 0) {
        return jsonResponse({ error: 'Daftar tautan URL tidak boleh kosong.' }, 400, origin);
      }

      const concurrency = 5;
      const probeResults: Array<Awaited<ReturnType<typeof probeRemoteUrlMetadata>>> = new Array(
        cappedUrls.length
      );
      let cursor = 0;

      const runWorker = async () => {
        while (cursor < cappedUrls.length) {
          const idx = cursor++;
          probeResults[idx] = await probeRemoteUrlMetadata({
            rawUrl: cappedUrls[idx],
            isAuthenticated: session.isAuthenticated,
            quotaPolicy: policy,
            allowLocalDev: false,
          });
        }
      };

      await Promise.all(
        Array.from({ length: Math.min(concurrency, cappedUrls.length) }, () => runWorker())
      );

      return jsonResponse(
        {
          isAuthenticated: session.isAuthenticated,
          maxBatchAllowed: maxAllowed,
          results: probeResults,
        },
        200,
        origin
      );
    }

    // ── Zero-Client-Bandwidth Server-Side Multi-URL Conversion (`POST /api/v1/convert/from-url`) ──
    if (url.pathname === '/api/v1/convert/from-url' && request.method === 'POST') {
      const allowedRate = await checkKvRateLimit(
        env.CONVERT_KV,
        `url_convert:${getClientIp(request)}`,
        30,
        60
      );
      if (!allowedRate) {
        return jsonResponse(
          { error: 'Batas permintaan konversi tautan sementara tercapai (rate limit).' },
          429,
          origin
        );
      }

      const parsed = await readJsonBody<Record<string, unknown>>(request, MAX_JSON_BODY_BYTES);
      if (!parsed.ok) {
        return jsonResponse({ error: parsed.error }, parsed.status, origin);
      }
      const body = parsed.data;

      const adminCheck = await verifyAdminAccess({
        authHeader: (await resolveWorkerAuthHeader(request, env)).authHeader,
        adminSecretHeader: request.headers.get('X-VZ-Admin-Secret'),
        expectedEcosystemSecret: env.INTERNAL_RPC_SECRET || env.VZ_ECOSYSTEM_SHARED_SECRET,
        authOptions: resolveWorkerAuthOptions(env),
      });
      const session = adminCheck.user;

      const policy = resolveQuotaPolicy({
        MAX_MB_IMAGE_SSO: env.MAX_MB_IMAGE_SSO,
        MAX_MB_OFFICE_SSO: env.MAX_MB_OFFICE_SSO,
        MAX_MB_ARCHIVE_SSO: env.MAX_MB_ARCHIVE_SSO,
        MAX_MB_MEDIA_SSO: env.MAX_MB_MEDIA_SSO,
        GUEST_QUOTA_DIVISOR: env.GUEST_QUOTA_DIVISOR,
      });

      const { urls: normalizedUrls, perUrlSpec } = normalizeUrlConversionItems(body);
      const existingQueueCount = Math.max(0, Math.floor(Number(body.existingQueueCount || 0)));

      const batchValidation = parseAndValidateUrlBatch({
        rawMultilineText: normalizedUrls,
        existingQueueCount,
        isAuthenticated: session.isAuthenticated,
        quotaPolicy: policy,
        allowLocalDev: false,
      });

      if (!batchValidation.allowed) {
        return jsonResponse(
          {
            error: batchValidation.reasonId,
            maxBatchAllowed: batchValidation.maxBatchAllowed,
            existingQueueCount: batchValidation.existingQueueCount,
            requestedUrlCount: batchValidation.requestedUrlCount,
            remainingSlots: batchValidation.remainingSlots,
          },
          batchValidation.requestedUrlCount === 0 ? 400 : 413,
          origin
        );
      }

      const globalOcrEnabled = Boolean(body.ocrEnabled);
      const globalOcrLang = String(body.ocrLanguage || 'ind+eng') as OcrLanguageCode;
      const globalSanitizedOptions = sanitizeConversionOptions(body.options);
      const sourceAppRaw = String(
        request.headers.get('X-VZ-Source-App') || body.sourceApp || 'portal'
      ) as EcosystemSourceApp;
      const sourceApp: EcosystemSourceApp = ALLOWED_SOURCE_APPS.has(sourceAppRaw)
        ? sourceAppRaw
        : 'portal';
      const retentionSeconds = Math.max(
        300,
        Number(env.TEMP_RETENTION_SECONDS || DEFAULT_TEMP_RETENTION_SECONDS)
      );

      const guestSess = !session.isAuthenticated
        ? await resolveWorkerGuestSession(request, env, true)
        : { guestSessionId: null, setCookieHeader: null };
      const results: Array<Record<string, unknown>> = [];
      let acceptedCount = 0;
      let rejectedCount = 0;

      for (const entry of batchValidation.entries) {
        const providerPreview = entry.resolved || resolveCloudProviderUrl(entry.rawUrl);
        const itemSpec = perUrlSpec.get(entry.rawUrl);
        const itemSanitizedOptions = itemSpec?.options
          ? sanitizeConversionOptions(itemSpec.options)
          : globalSanitizedOptions;
        const itemRequestedTarget = itemSpec?.targetFormat || '';
        const itemPreferredSource = itemSpec?.preferredSourceExt || null;
        const itemOcrEnabled = Boolean(
          itemSpec?.options?.ocrEnabled ?? globalOcrEnabled
        );
        const rawItemOcrLang = String(
          itemSpec?.options?.ocrLanguage || globalOcrLang || 'ind+eng'
        ) as OcrLanguageCode;
        const itemOcrLanguage: OcrLanguageCode | null = itemOcrEnabled
          ? ALLOWED_OCR_LANGS.has(rawItemOcrLang)
            ? rawItemOcrLang
            : 'ind+eng'
          : null;

        if (!entry.safety.valid) {
          rejectedCount++;
          results.push({
            url: entry.rawUrl,
            ok: false,
            provider: providerPreview.provider,
            providerLabel: providerPreview.providerLabel,
            error: entry.safety.reasonId || 'Tautan URL tidak aman.',
          });
          continue;
        }

        if (entry.extensionCheck && !entry.extensionCheck.allowed) {
          rejectedCount++;
          results.push({
            url: entry.rawUrl,
            ok: false,
            provider: providerPreview.provider,
            providerLabel: providerPreview.providerLabel,
            error: entry.extensionCheck.reasonId,
          });
          continue;
        }

        try {
          const guarded = await openGuardedRemoteUrlStream({
            rawUrl: entry.rawUrl,
            isAuthenticated: session.isAuthenticated,
            preferredSourceExt: itemPreferredSource,
            quotaPolicy: policy,
            allowLocalDev: false,
          });

          const supportedTargets = getSupportedTargets(guarded.sourceExt);
          const resolvedTargetExt =
            itemRequestedTarget && supportedTargets.includes(itemRequestedTarget)
              ? itemRequestedTarget
              : pickSmartDefaultTarget(guarded.sourceExt);

          const pairValidation = validateConversionPairForUrl(
            guarded.sourceExt,
            resolvedTargetExt
          );
          if (!pairValidation.forwardAllowed) {
            try {
              await guarded.stream.cancel();
            } catch {
              // ignore
            }
            throw new Error(
              pairValidation.reasonId ||
                `Konversi dari .${guarded.sourceExt.toUpperCase()} ke .${resolvedTargetExt.toUpperCase()} tidak didukung.`
            );
          }

          const jobId = `vzc_${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`;
          const confinedInputKey = buildSafeTempR2InputKey(
            jobId,
            guarded.fileName,
            guarded.sourceExt
          );

          const urlRetentionPolicy = resolveDynamicRetentionPolicy({
            sourceFormat: guarded.sourceExt,
            targetFormat: resolvedTargetExt,
            fileName: guarded.fileName,
            sizeBytes: guarded.declaredBytes || 0,
            maxOverrideSeconds: retentionSeconds,
          });
          let ingestedBytes = guarded.declaredBytes || 0;
          if (env.CONVERT_TEMP_R2) {
            const r2Res = await streamReadableToR2Multipart({
              bucket: env.CONVERT_TEMP_R2,
              r2Key: confinedInputKey,
              stream: guarded.stream,
              partSizeBytes: DIRECT_STREAM_PART_BYTES,
              customMetadata: {
                jobId,
                sourceUrlHost: entry.safety.hostname || 'remote',
                provider: guarded.provider,
                sourceFormat: guarded.sourceExt,
                targetFormat: resolvedTargetExt,
                expiresAt: new Date(Date.now() + urlRetentionPolicy.retentionSeconds * 1000).toISOString(),
              },
            });
            ingestedBytes = r2Res.totalBytes;
          } else {
            // Drain stream to validate magic bytes & quota cutoff when R2 binding is absent
            const reader = guarded.stream.getReader();
            let total = 0;
            while (true) {
              const { value, done } = await reader.read();
              if (done) break;
              if (value) total += value.byteLength;
            }
            ingestedBytes = total;
          }

          const finalUrlRetention = resolveDynamicRetentionPolicy({
            sourceFormat: guarded.sourceExt,
            targetFormat: resolvedTargetExt,
            fileName: guarded.fileName,
            sizeBytes: ingestedBytes,
            maxOverrideSeconds: retentionSeconds,
          });
          const job = await enqueueConversionJobRecord(env, {
            jobIdOverride: jobId,
            sourceApp,
            actorSub: session.sub || null,
            actorLegacySub: session.legacyAuth0Sub || null,
            actorEmail: session.email,
            guestSessionId: guestSess.guestSessionId,
            inputFileName: guarded.fileName,
            sourceFormat: guarded.sourceExt,
            targetFormat: resolvedTargetExt,
            inputBytes: ingestedBytes,
            ocrEnabled: itemOcrEnabled,
            ocrLanguage: itemOcrLanguage,
            r2InputKey: env.CONVERT_TEMP_R2 ? confinedInputKey : null,
            options: Object.keys(itemSanitizedOptions).length > 0 ? itemSanitizedOptions : undefined,
            notesPrefix: `Ingesti Server-Side (${guarded.providerLabel} · 0 B kuota klien) · Auto-hapus ${formatRetentionDurationLabel(finalUrlRetention.retentionSeconds, 'id')}`,
          });

          const safeJob =
            !adminCheck.authorized && !session.isAuthenticated ? redactGuestJob(job) : job;
          acceptedCount++;
          results.push({
            url: entry.rawUrl,
            ok: true,
            provider: guarded.provider,
            providerLabel: guarded.providerLabel,
            fileName: guarded.fileName,
            sourceFormat: guarded.sourceExt,
            targetFormat: resolvedTargetExt,
            inputBytes: ingestedBytes,
            job: safeJob,
          });
        } catch (err) {
          rejectedCount++;
          results.push({
            url: entry.rawUrl,
            ok: false,
            provider: providerPreview.provider,
            providerLabel: providerPreview.providerLabel,
            error: err instanceof Error ? err.message : 'Gagal mengambil berkas dari tautan.',
          });
        }
      }

      const status = acceptedCount > 0 ? 202 : 400;
      return jsonResponse(
        {
          acceptedCount,
          rejectedCount,
          maxBatchAllowed: batchValidation.maxBatchAllowed,
          isAuthenticated: session.isAuthenticated,
          results,
        },
        status,
        origin,
        guestSess.setCookieHeader && acceptedCount > 0
          ? { 'Set-Cookie': guestSess.setCookieHeader }
          : undefined
      );
    }

    // ── Server-Side Guarded URL File Fetch & Inspection (`POST /api/v1/url/fetch-file`) ──
    if (url.pathname === '/api/v1/url/fetch-file' && request.method === 'POST') {
      const allowedRate = await checkKvRateLimit(
        env.CONVERT_KV,
        `url_fetch:${getClientIp(request)}`,
        30,
        60
      );
      if (!allowedRate) {
        return jsonResponse(
          { error: 'Batas pengambilan tautan sementara tercapai (rate limit).' },
          429,
          origin
        );
      }

      const parsed = await readJsonBody<Record<string, unknown>>(request, MAX_JSON_BODY_BYTES);
      if (!parsed.ok) {
        return jsonResponse({ error: parsed.error }, parsed.status, origin);
      }
      const body = parsed.data;
      const rawUrl = String(body.url || '').trim();
      const mode = String(body.mode || 'raw'); // 'raw' | 'inspect_package' | 'pdf_studio'

      const session = await verifyVzAccountsBearerToken(
        (await resolveWorkerAuthHeader(request, env)).authHeader,
        resolveWorkerAuthOptions(env)
      );

      const policy = resolveQuotaPolicy({
        MAX_MB_IMAGE_SSO: env.MAX_MB_IMAGE_SSO,
        MAX_MB_OFFICE_SSO: env.MAX_MB_OFFICE_SSO,
        MAX_MB_ARCHIVE_SSO: env.MAX_MB_ARCHIVE_SSO,
        MAX_MB_MEDIA_SSO: env.MAX_MB_MEDIA_SSO,
        GUEST_QUOTA_DIVISOR: env.GUEST_QUOTA_DIVISOR,
      });

      try {
        const guarded = await openGuardedRemoteUrlStream({
          rawUrl,
          isAuthenticated: session.isAuthenticated,
          preferredSourceExt: body.preferredSourceExt ? String(body.preferredSourceExt) : null,
          quotaPolicy: policy,
          allowLocalDev: false,
        });

        if (mode === 'pdf_studio') {
          const allowedPdfStudioExts = new Set(['pdf', 'png', 'jpg', 'jpeg', 'webp']);
          if (!allowedPdfStudioExts.has(guarded.sourceExt)) {
            try {
              await guarded.stream.cancel();
            } catch {
              // ignore
            }
            return jsonResponse(
              {
                error: `PDF Studio & OCR hanya menerima tautan berkas PDF atau gambar (.PDF, .PNG, .JPG, .WEBP), sedangkan tautan ini adalah .${guarded.sourceExt.toUpperCase()}.`,
              },
              400,
              origin
            );
          }
        }

        if (mode === 'inspect_package') {
          const reader = guarded.stream.getReader();
          const chunks: Uint8Array[] = [];
          let total = 0;
          while (true) {
            const { value, done } = await reader.read();
            if (done) break;
            if (value) {
              chunks.push(value);
              total += value.byteLength;
            }
          }
          const combined = new Uint8Array(total);
          let offset = 0;
          for (const c of chunks) {
            combined.set(c, offset);
            offset += c.byteLength;
          }
          const inspection = await inspectVzOrZipArchive(guarded.fileName, combined);
          return jsonResponse(
            {
              ok: true,
              fileName: guarded.fileName,
              sourceFormat: guarded.sourceExt,
              provider: guarded.provider,
              providerLabel: guarded.providerLabel,
              inputBytes: total,
              inspection,
            },
            200,
            origin
          );
        }

        // Stream validated bytes with metadata headers
        const headers = buildSecurityHeaders(origin, true);
        headers.set('Content-Type', guarded.spec.mimeType || 'application/octet-stream');
        headers.set('X-VZ-File-Name', encodeURIComponent(guarded.fileName));
        headers.set('X-VZ-Source-Ext', guarded.sourceExt);
        headers.set('X-VZ-Provider-Label', encodeURIComponent(guarded.providerLabel));
        return new Response(guarded.stream, {
          status: 200,
          headers,
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Gagal mengambil berkas dari tautan.';
        const status = msg.includes('privasi dokumen VZ Desk') ? 403 : 400;
        return jsonResponse({ error: msg }, status, origin);
      }
    }

    if (url.pathname === '/api/v1/upload/multipart/abort' && request.method === 'POST') {
      const parsed = await readJsonBody<Record<string, unknown>>(request, 65_536);
      if (!parsed.ok) {
        return jsonResponse({ error: parsed.error }, parsed.status, origin);
      }
      const body = parsed.data;
      const jobId = String(body.jobId || '').trim();
      const uploadId = String(body.uploadId || '').trim();
      const rawKey = String(body.r2InputKey || '').trim();
      const uploadToken = String(body.uploadToken || '').trim();
      const inputBytes = Math.max(0, Number(body.inputBytes || 0));
      const safeKey = sanitizeR2ObjectKey(rawKey);

      if (!jobId || !uploadId || !safeKey || !env.CONVERT_TEMP_R2) {
        return jsonResponse({ ok: true, aborted: false }, 200, origin);
      }

      const validToken = await verifySignedUploadSessionToken({
        token: uploadToken,
        jobId,
        uploadId,
        r2InputKey: safeKey,
        inputBytes,
        secret: resolveInternalHmacSecret(env),
      });
      if (!validToken) {
        return jsonResponse({ error: 'Token sesi pembatalan tidak valid.' }, 401, origin);
      }

      if (env.CONVERT_TEMP_R2.resumeMultipartUpload) {
        try {
          const mp = env.CONVERT_TEMP_R2.resumeMultipartUpload(safeKey, uploadId);
          await mp.abort();
        } catch {
          // Already aborted or completed
        }
      }
      if (env.CONVERT_TEMP_R2.delete) {
        try {
          await env.CONVERT_TEMP_R2.delete(safeKey);
        } catch {
          // Best-effort cleanup
        }
      }

      console.info('[VZObservability] R2 Multipart upload aborted and parts purged', {
        jobId,
        uploadId,
        r2InputKey: safeKey,
      });

      return jsonResponse({ ok: true, aborted: true, jobId, uploadId }, 200, origin);
    }

    // ── Record Client-Side Local Conversion Metadata ─────────────────────
    if (url.pathname === '/api/v1/convert/record' && request.method === 'POST') {
      const allowedRate = await checkKvRateLimit(env.CONVERT_KV, `record:${getClientIp(request)}`, 120, 60);
      if (!allowedRate) {
        return jsonResponse({ error: 'Batas permintaan tercapai. Coba lagi sebentar.' }, 429, origin);
      }
      const parsed = await readJsonBody<Record<string, unknown>>(request, 65_536);
      if (!parsed.ok) {
        return jsonResponse({ error: parsed.error }, parsed.status, origin);
      }
      const body = parsed.data;
      const inputFileName = String(body.inputFileName || '').trim().slice(0, 180);
      const sourceFormat = normalizeExtension(String(body.sourceFormat || ''));
      const targetFormat = normalizeExtension(String(body.targetFormat || ''));
      const inputBytes = Math.max(0, Math.min(Number(body.inputBytes || 0), 2 * 1024 * 1024 * 1024));
      const outputBytes = Math.max(0, Math.min(Number(body.outputBytes || 0), 2 * 1024 * 1024 * 1024));
      const durationMs = Math.max(1, Math.min(Number(body.durationMs || 1), 600_000));

      if (!inputFileName || !sourceFormat || !targetFormat) {
        return jsonResponse(
          { error: 'Parameter inputFileName, sourceFormat, dan targetFormat wajib diisi.' },
          400,
          origin
        );
      }

      const session = await verifyVzAccountsBearerToken(
        (await resolveWorkerAuthHeader(request, env)).authHeader,
        resolveWorkerAuthOptions(env)
      );
      const guestSess = !session.isAuthenticated
        ? await resolveWorkerGuestSession(request, env, true)
        : { guestSessionId: null, setCookieHeader: null };

      const sourceAppRaw = String(body.sourceApp || 'portal') as EcosystemSourceApp;
      const sourceApp: EcosystemSourceApp = ALLOWED_SOURCE_APPS.has(sourceAppRaw) ? sourceAppRaw : 'portal';

      await ensureD1Schema(env.CONVERT_DB);
      const id = `vzc_${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`;
      const now = new Date().toISOString();
      const notes = 'Konversi lokal di browser (zero upload · tanpa retensi server)';

      await env.CONVERT_DB.prepare(
        `INSERT INTO conversion_jobs
         (id, source_app, actor_sub, actor_legacy_sub, actor_email, guest_session_id, input_file_name, source_format, target_format, input_bytes, output_bytes, execution_tier, status, ocr_enabled, ocr_language, r2_input_key, r2_output_key, duration_ms, notes, expires_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'browser_edge', 'completed', 0, NULL, NULL, NULL, ?, ?, NULL, ?, ?)`
      )
        .bind(
          id,
          sourceApp,
          session.sub || null,
          session.legacyAuth0Sub || null,
          session.email,
          guestSess.guestSessionId,
          inputFileName,
          sourceFormat,
          targetFormat,
          inputBytes,
          outputBytes,
          durationMs,
          notes,
          now,
          now
        )
        .run();

      const record: ServerConversionJob = {
        id,
        sourceApp,
        actorSub: session.sub || null,
        actorLegacySub: session.legacyAuth0Sub || null,
        actorEmail: session.email,
        guestSessionId: null,
        inputFileName,
        sourceFormat,
        targetFormat,
        inputBytes,
        outputBytes,
        executionTier: 'browser_edge',
        status: 'completed',
        ocrEnabled: false,
        ocrLanguage: null,
        r2InputKey: null,
        r2OutputKey: null,
        durationMs,
        notes,
        expiresAt: null,
        createdAt: now,
        updatedAt: now,
      };
      return jsonResponse(
        { job: !session.isAuthenticated ? redactGuestJob(record) : record },
        201,
        origin,
        guestSess.setCookieHeader ? { 'Set-Cookie': guestSess.setCookieHeader } : undefined
      );
    }

    // ── Enqueue Server Conversion Job (Supports both multipart/form-data file upload & application/json) ──
    if (url.pathname === '/api/v1/convert/jobs' && request.method === 'POST') {
      const allowedRate = await checkKvRateLimit(env.CONVERT_KV, `jobs:${getClientIp(request)}`, 60, 60);
      if (!allowedRate) {
        return jsonResponse({ error: 'Batas antrean sementara tercapai (rate limit).' }, 429, origin);
      }

      const reqContentType = (request.headers.get('Content-Type') || '').toLowerCase();
      let body: Record<string, unknown> = {};
      let uploadedFileBytes: Uint8Array | null = null;
      let uploadedFileMime = 'application/octet-stream';
      let uploadedFileNameFromForm = '';

      if (reqContentType.includes('multipart/form-data')) {
        const contentLength = Number(request.headers.get('Content-Length') || '0');
        const hardUploadCap = 96 * 1024 * 1024;
        if (Number.isFinite(contentLength) && contentLength > hardUploadCap) {
          return jsonResponse({ error: 'Ukuran berkas unggahan melebihi batas unggahan langsung Worker (96 MB).' }, 413, origin);
        }
        let form: FormData;
        try {
          form = await request.formData();
        } catch {
          return jsonResponse({ error: 'Format unggahan multipart/form-data tidak valid.' }, 400, origin);
        }
        const rawFile = form.get('file');
        if (rawFile && typeof rawFile === 'object' && 'arrayBuffer' in rawFile) {
          const blob = rawFile as Blob & { name?: string; type?: string };
          if (blob.size > hardUploadCap) {
            return jsonResponse({ error: 'Ukuran berkas unggahan melebihi batas unggahan langsung Worker (96 MB).' }, 413, origin);
          }
          uploadedFileBytes = new Uint8Array(await blob.arrayBuffer());
          uploadedFileMime = blob.type || 'application/octet-stream';
          uploadedFileNameFromForm = typeof blob.name === 'string' ? blob.name : '';
        }
        body = {
          sourceApp: form.get('sourceApp') || 'portal',
          inputFileName: form.get('inputFileName') || uploadedFileNameFromForm,
          sourceFormat: form.get('sourceFormat') || '',
          targetFormat: form.get('targetFormat') || '',
          inputBytes: uploadedFileBytes ? uploadedFileBytes.byteLength : Number(form.get('inputBytes') || 0),
          ocrEnabled: String(form.get('ocrEnabled') || '') === 'true',
          ocrLanguage: form.get('ocrLanguage') || 'ind+eng',
          options: (() => {
            const rawOpts = form.get('options');
            if (typeof rawOpts === 'string' && rawOpts.trim()) {
              try {
                return JSON.parse(rawOpts);
              } catch {
                return undefined;
              }
            }
            return undefined;
          })(),
        };
      } else {
        const parsed = await readJsonBody<Record<string, unknown>>(request, MAX_JSON_BODY_BYTES);
        if (!parsed.ok) {
          return jsonResponse({ error: parsed.error }, parsed.status, origin);
        }
        body = parsed.data;
      }

      const src = normalizeExtension(String(body.sourceFormat || ''));
      const tgt = normalizeExtension(String(body.targetFormat || ''));
      if (!getFormatSpec(src) || !getFormatSpec(tgt)) {
        return jsonResponse({ error: 'Format sumber atau target tidak didukung.' }, 400, origin);
      }

      const adminCheck = await verifyAdminAccess({
        authHeader: (await resolveWorkerAuthHeader(request, env)).authHeader,
        adminSecretHeader: request.headers.get('X-VZ-Admin-Secret'),
        expectedEcosystemSecret: env.INTERNAL_RPC_SECRET || env.VZ_ECOSYSTEM_SHARED_SECRET,
        authOptions: resolveWorkerAuthOptions(env),
      });
      const session = adminCheck.user;

      // Prevent cross-tenant arbitrary R2 bucket key reads by untrusted callers
      let r2InputKey: string | null = null;
      if (typeof body.r2InputKey === 'string' && body.r2InputKey.trim()) {
        if (!adminCheck.authorized) {
          return jsonResponse(
            {
              error:
                'Akses ditolak (403). Referensi r2InputKey langsung hanya diizinkan untuk layanan internal terotorisasi atau Operator Admin.',
            },
            403,
            origin
          );
        }
        const sanitized = sanitizeR2ObjectKey(body.r2InputKey);
        if (!sanitized) {
          return jsonResponse({ error: 'r2InputKey tidak valid.' }, 400, origin);
        }
        r2InputKey = sanitized;
      }

      const headerMode = request.headers.get('X-VZ-FFmpeg-Mode');
      const ffmpegModeOverride =
        adminCheck.authorized && isValidFfmpegRoutingMode(headerMode) ? headerMode : undefined;

      const sourceAppRaw = String(request.headers.get('X-VZ-Source-App') || body.sourceApp || 'portal') as EcosystemSourceApp;
      const sourceApp: EcosystemSourceApp = ALLOWED_SOURCE_APPS.has(sourceAppRaw) ? sourceAppRaw : 'portal';
      const ocrEnabled = Boolean(body.ocrEnabled);
      const rawOcrLang = String(body.ocrLanguage || 'ind+eng') as OcrLanguageCode;
      const ocrLanguage: OcrLanguageCode | null = ocrEnabled
        ? ALLOWED_OCR_LANGS.has(rawOcrLang)
          ? rawOcrLang
          : 'ind+eng'
        : null;

      const inputFileName = String(body.inputFileName || uploadedFileNameFromForm || `document.${src}`).trim().slice(0, 180);
      const inputBytes = uploadedFileBytes
        ? uploadedFileBytes.byteLength
        : Math.max(0, Number(body.inputBytes || 0));
      const policy = resolveQuotaPolicy({
        MAX_MB_IMAGE_SSO: env.MAX_MB_IMAGE_SSO,
        MAX_MB_OFFICE_SSO: env.MAX_MB_OFFICE_SSO,
        MAX_MB_ARCHIVE_SSO: env.MAX_MB_ARCHIVE_SSO,
        MAX_MB_MEDIA_SSO: env.MAX_MB_MEDIA_SSO,
        GUEST_QUOTA_DIVISOR: env.GUEST_QUOTA_DIVISOR,
      });
      const quotaCheck = validateFileAgainstQuota(
        inputFileName,
        inputBytes,
        session.isAuthenticated,
        policy
      );
      if (!quotaCheck.allowed) {
        return jsonResponse({ error: quotaCheck.reasonId }, 413, origin);
      }

      const jobId = `vzc_${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`;
      const retentionPolicy = resolveDynamicRetentionPolicy({
        sourceFormat: src,
        targetFormat: tgt,
        fileName: inputFileName,
        sizeBytes: inputBytes,
        maxOverrideSeconds: env.TEMP_RETENTION_SECONDS ? Number(env.TEMP_RETENTION_SECONDS) : undefined,
      });
      const retentionSeconds = retentionPolicy.retentionSeconds;
      let resolvedSourceSha256: string | null = null;
      let reusedR2Source = false;
      let reusedExpiresAtOverride: string | null = null;

      const guestSess = !session.isAuthenticated
        ? await resolveWorkerGuestSession(request, env, true)
        : { guestSessionId: null, setCookieHeader: null };

      // Zero-reupload R2 source reuse (< 1h / < 3h) with actor ownership + constant-time SHA-256 verification
      const requestedReuseJobId =
        !uploadedFileBytes && !r2InputKey ? normalizeReusableJobId(body.reuseSourceJobId) : null;
      if (requestedReuseJobId) {
        await ensureD1Schema(env.CONVERT_DB);
        const sourceRow = await env.CONVERT_DB.prepare('SELECT * FROM conversion_jobs WHERE id = ?')
          .bind(requestedReuseJobId)
          .first();
        if (!sourceRow) {
          return jsonResponse(
            {
              code: 'REUSE_UNAVAILABLE',
              reuseUnavailable: true,
              reason: 'source_job_not_found',
              error: 'Berkas sumber lama tidak ditemukan atau sudah kedaluwarsa. Mengunggah ulang otomatis.',
            },
            409,
            origin
          );
        }
        const sourceJob = mapDbRowToJob(sourceRow);
        const actorCanAccessSource = canActorAccessJob(
          sourceJob,
          session,
          adminCheck.authorized,
          guestSess.guestSessionId
        );
        if (!actorCanAccessSource) {
          return jsonResponse(
            { error: 'Akses ditolak (403). Tidak berwenang memakai ulang berkas milik pengguna lain.' },
            403,
            origin
          );
        }

        let r2ObjectMeta: { exists: boolean; sizeBytes?: number | null; customExpiresAt?: string | null } | undefined;
        let effectiveServerSha256 = sourceJob.sourceSha256 || null;
        const candidateSafeKey = sanitizeR2ObjectKey(sourceJob.r2InputKey);

        if (candidateSafeKey && candidateSafeKey.startsWith('temp/') && env.CONVERT_TEMP_R2) {
          if (env.CONVERT_TEMP_R2.head) {
            const headObj = await env.CONVERT_TEMP_R2.head(candidateSafeKey);
            if (!headObj) {
              r2ObjectMeta = { exists: false };
            } else {
              r2ObjectMeta = {
                exists: true,
                sizeBytes: headObj.size,
                customExpiresAt: headObj.customMetadata?.expiresAt ?? null,
              };
              if (!effectiveServerSha256 && headObj.customMetadata?.sourceSha256) {
                effectiveServerSha256 = normalizeSha256Hex(headObj.customMetadata.sourceSha256);
              }
            }
          }
          // Legacy pre-migration fallback: compute SHA-256 on the fly for small R2 objects (<= 32 MiB)
          if (!effectiveServerSha256 && (!r2ObjectMeta || r2ObjectMeta.exists) && sourceJob.inputBytes <= 32 * 1024 * 1024) {
            const obj = await env.CONVERT_TEMP_R2.get(candidateSafeKey);
            if (!obj) {
              r2ObjectMeta = { exists: false };
            } else {
              const objBytes = new Uint8Array(await obj.arrayBuffer());
              effectiveServerSha256 = await computeBytesSha256Hex(objBytes);
              r2ObjectMeta = {
                exists: true,
                sizeBytes: objBytes.byteLength,
                customExpiresAt: r2ObjectMeta?.customExpiresAt ?? null,
              };
              await env.CONVERT_DB.prepare('UPDATE conversion_jobs SET source_sha256 = ? WHERE id = ?')
                .bind(effectiveServerSha256, sourceJob.id)
                .run();
            }
          }
        }

        const reuseEval = await evaluateR2SourceReuse({
          actorCanAccessSource,
          sourceR2InputKey: sourceJob.r2InputKey,
          sourceFormat: sourceJob.sourceFormat,
          requestedSourceFormat: src,
          sourceInputBytes: sourceJob.inputBytes,
          requestedInputBytes: inputBytes,
          sourceSha256: effectiveServerSha256,
          requestedSha256: typeof body.sourceSha256 === 'string' ? body.sourceSha256 : null,
          sourceExpiresAt: sourceJob.expiresAt,
          r2ObjectMeta,
        });

        if (!reuseEval.allowed || !reuseEval.r2InputKey) {
          return jsonResponse(
            {
              code: 'REUSE_UNAVAILABLE',
              reuseUnavailable: true,
              reason: reuseEval.reason || 'reuse_rejected',
              error: 'Berkas sumber R2 sudah kedaluwarsa atau hash berbeda. Mengunggah ulang berkas.',
            },
            409,
            origin
          );
        }

        r2InputKey = reuseEval.r2InputKey;
        resolvedSourceSha256 = reuseEval.verifiedSha256;
        reusedR2Source = true;
        reusedExpiresAtOverride = reuseEval.effectiveExpiresAt;
      } else if (uploadedFileBytes && uploadedFileBytes.byteLength > 0 && env.CONVERT_TEMP_R2) {
        resolvedSourceSha256 = await computeBytesSha256Hex(uploadedFileBytes);
        const confinedInputKey = buildSafeTempR2InputKey(jobId, inputFileName, src);
        await env.CONVERT_TEMP_R2.put(confinedInputKey, uploadedFileBytes, {
          httpMetadata: { contentType: uploadedFileMime },
          customMetadata: {
            jobId,
            sourceFormat: src,
            targetFormat: tgt,
            sourceSha256: resolvedSourceSha256,
            expiresAt: new Date(Date.now() + retentionSeconds * 1000).toISOString(),
          },
        });
        r2InputKey = confinedInputKey;
      } else {
        resolvedSourceSha256 = normalizeSha256Hex(body.sourceSha256);
      }

      const sanitizedOptions = sanitizeConversionOptions(body.options);
      const job = await enqueueConversionJobRecord(env, {
        jobIdOverride: jobId,
        sourceApp,
        actorSub: session.sub || null,
        actorLegacySub: session.legacyAuth0Sub || null,
        actorEmail: session.email,
        guestSessionId: guestSess.guestSessionId,
        inputFileName,
        sourceFormat: src,
        targetFormat: tgt,
        inputBytes,
        ocrEnabled,
        ocrLanguage,
        r2InputKey,
        sourceSha256: resolvedSourceSha256,
        reusedR2Source,
        expiresAtOverride: reusedExpiresAtOverride,
        ffmpegModeOverride,
        options: Object.keys(sanitizedOptions).length > 0 ? sanitizedOptions : undefined,
        notesPrefix: reusedR2Source
          ? `Konversi ulang hemat R2 (0 B upload ulang · SHA-256 terverifikasi) · Auto-hapus ${formatRetentionDurationLabel(retentionSeconds, 'id')}`
          : `Antrean REST API v1 (${sourceApp}) · Auto-hapus ${formatRetentionDurationLabel(retentionSeconds, 'id')}`,
      });
      const safeJob = !adminCheck.authorized && !session.isAuthenticated ? redactGuestJob(job) : job;
      return jsonResponse(
        { job: safeJob, reusedR2Source },
        202,
        origin,
        guestSess.setCookieHeader ? { 'Set-Cookie': guestSess.setCookieHeader } : undefined
      );
    }

    // ── Legal Abuse / DMCA Reporting Endpoint ────────────────────────────
    if (url.pathname === '/api/v1/legal/abuse-report' && request.method === 'POST') {
      const allowedRate = await checkKvRateLimit(env.CONVERT_KV, `abuse:${getClientIp(request)}`, 10, 60);
      if (!allowedRate) {
        return jsonResponse({ error: 'Terlalu banyak laporan dalam waktu singkat.' }, 429, origin);
      }
      const parsed = await readJsonBody<Record<string, unknown>>(request, 32_768);
      if (!parsed.ok) {
        return jsonResponse({ error: parsed.error }, parsed.status, origin);
      }
      const body = parsed.data;
      const category = String(body.category || '').trim().slice(0, 60);
      const reporterEmail = String(body.reporterEmail || '').trim().slice(0, 120);
      const referenceUrl = String(body.referenceUrl || '').trim().slice(0, 240);
      const details = String(body.details || '').trim().slice(0, 2000);

      if (!category || !reporterEmail || !reporterEmail.includes('@') || details.length < 10) {
        return jsonResponse(
          { error: 'Mohon lengkapi kategori, email pelapor yang valid, dan deskripsi minimal 10 karakter.' },
          400,
          origin
        );
      }

      await ensureD1Schema(env.CONVERT_DB);
      const ticketId = `vza_${crypto.randomUUID().replace(/-/g, '').slice(0, 8)}`;
      await env.CONVERT_DB.prepare(
        `INSERT INTO abuse_reports (id, category, reporter_email, reference_url, details, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
        .bind(ticketId, category, reporterEmail, referenceUrl, details, new Date().toISOString())
        .run();

      return jsonResponse(
        {
          ok: true,
          ticketId,
          routedTo: 'abuse@imy.li',
          message: 'Laporan diterima dan dicatat untuk peninjauan kepatuhan PT Galeri Langkah Bahagia Yuwana (galbay).',
        },
        201,
        origin
      );
    }

    // ── Signed Media Worker Callback ─────────────────────────────────────
    if (url.pathname === '/api/v1/callbacks/media-worker' && request.method === 'POST') {
      const rawText = await request.text();
      if (rawText.length > 262_144) {
        return jsonResponse({ error: 'Callback payload terlalu besar.' }, 413, origin);
      }
      const sig = request.headers.get('X-VZ-Signature') || '';
      const auth = request.headers.get('Authorization') || '';
      let ok = false;
      if (env.CALLBACK_HMAC_SECRET && sig) {
        ok = await verifyHmacSha256Hex(env.CALLBACK_HMAC_SECRET, rawText, sig);
      } else if (env.MEDIA_WORKER_SECRET && auth.startsWith('Bearer ')) {
        ok = await timingSafeStringEqual(env.MEDIA_WORKER_SECRET, auth.slice(7).trim());
      }
      if (!ok) {
        return jsonResponse({ error: 'Unauthorized callback signature.' }, 401, origin);
      }
      let payload: {
        jobId?: string;
        status?: string;
        outputBytes?: number;
        durationMs?: number;
        notes?: string;
      };
      try {
        payload = JSON.parse(rawText);
      } catch {
        return jsonResponse({ error: 'Invalid callback JSON body.' }, 400, origin);
      }
      if (!payload.jobId || typeof payload.jobId !== 'string') {
        return jsonResponse({ error: 'Missing jobId in callback payload.' }, 400, origin);
      }
      await ensureD1Schema(env.CONVERT_DB);
      await env.CONVERT_DB.prepare(
        'UPDATE conversion_jobs SET status = ?, output_bytes = ?, duration_ms = ?, notes = ?, updated_at = ? WHERE id = ?'
      )
        .bind(
          payload.status === 'failed' ? 'failed' : 'completed',
          typeof payload.outputBytes === 'number' ? payload.outputBytes : null,
          typeof payload.durationMs === 'number' ? payload.durationMs : null,
          typeof payload.notes === 'string' ? payload.notes.slice(0, 300) : 'Selesai oleh Media Worker FFmpeg',
          new Date().toISOString(),
          payload.jobId
        )
        .run();
      return jsonResponse({ ok: true, jobId: payload.jobId }, 200, origin);
    }

    // ── Temporary 3-Hour Share Links (Upload, Job Share, Inspect, Download, Revoke) ──
    if (url.pathname === '/api/v1/shares' && request.method === 'POST') {
      const allowedRate = await checkKvRateLimit(env.CONVERT_KV, `share:${getClientIp(request)}`, 30, 60);
      if (!allowedRate) {
        return jsonResponse({ error: 'Batas unggah tautan berbagi tercapai. Coba lagi sebentar.' }, 429, origin);
      }

      const contentLength = Number(request.headers.get('Content-Length') || '0');
      if (Number.isFinite(contentLength) && contentLength > MAX_BROWSER_SHARE_UPLOAD_BYTES) {
        return jsonResponse(
          { error: 'Ukuran berkas untuk tautan berbagi langsung melebihi batas 25 MB.' },
          413,
          origin
        );
      }

      const rawBytes = new Uint8Array(await request.arrayBuffer());
      if (rawBytes.byteLength === 0) {
        return jsonResponse({ error: 'Berkas kosong tidak dapat dibagikan.' }, 400, origin);
      }
      if (rawBytes.byteLength > MAX_BROWSER_SHARE_UPLOAD_BYTES) {
        return jsonResponse(
          { error: 'Ukuran berkas untuk tautan berbagi langsung melebihi batas 25 MB.' },
          413,
          origin
        );
      }

      const session = await verifyVzAccountsBearerToken(
        (await resolveWorkerAuthHeader(request, env)).authHeader,
        resolveWorkerAuthOptions(env)
      );

      const rawFileNameHeader = request.headers.get('X-VZ-File-Name') || 'vz-converted.bin';
      let decodedName = rawFileNameHeader;
      try {
        decodedName = decodeURIComponent(rawFileNameHeader);
      } catch {
        decodedName = rawFileNameHeader;
      }
      const targetFormat = normalizeExtension(request.headers.get('X-VZ-Target-Format') || '');
      const sourceFormat = normalizeExtension(request.headers.get('X-VZ-Source-Format') || '');
      const safeFileName = sanitizeShareFileName(decodedName, targetFormat || 'bin');
      const policy = resolveQuotaPolicy({
        MAX_MB_IMAGE_SSO: env.MAX_MB_IMAGE_SSO,
        MAX_MB_OFFICE_SSO: env.MAX_MB_OFFICE_SSO,
        MAX_MB_ARCHIVE_SSO: env.MAX_MB_ARCHIVE_SSO,
        MAX_MB_MEDIA_SSO: env.MAX_MB_MEDIA_SSO,
        GUEST_QUOTA_DIVISOR: env.GUEST_QUOTA_DIVISOR,
      });
      const quotaCheck = validateFileAgainstQuota(safeFileName, rawBytes.byteLength, session.isAuthenticated, policy);
      if (!quotaCheck.allowed) {
        return jsonResponse({ error: quotaCheck.reasonId }, 413, origin);
      }

      const token = generateUrlSafeShareToken(16);
      const revokeToken = generateUrlSafeShareToken(16);
      const revokeHash = await sha256HexString(revokeToken);
      const r2Key = buildShareR2ObjectKey(token, safeFileName);
      const shareRetentionPolicy = resolveDynamicRetentionPolicy({
        sourceFormat,
        targetFormat,
        fileName: safeFileName,
        sizeBytes: rawBytes.byteLength,
        maxOverrideSeconds: env.TEMP_RETENTION_SECONDS ? Number(env.TEMP_RETENTION_SECONDS) : DEFAULT_SHARE_TTL_SECONDS,
      });
      const retentionSeconds = shareRetentionPolicy.retentionSeconds;
      const now = new Date();
      const createdAt = now.toISOString();
      const expiresAt = new Date(now.getTime() + retentionSeconds * 1000).toISOString();
      const mimeType = (request.headers.get('Content-Type') || 'application/octet-stream').split(';')[0].trim() || 'application/octet-stream';
      const providedSha = (request.headers.get('X-VZ-SHA256') || '').trim();
      const sha256 = /^[a-f0-9]{64}$/i.test(providedSha) ? providedSha.toLowerCase() : null;

      await env.CONVERT_TEMP_R2.put(r2Key, rawBytes, {
        httpMetadata: {
          contentType: mimeType,
          contentDisposition: `attachment; filename="${safeFileName}"`,
          cacheControl: 'public, max-age=300',
        },
        customMetadata: {
          shareToken: token,
          fileName: safeFileName,
          expiresAt,
        },
      });

      await ensureD1Schema(env.CONVERT_DB);
      await env.CONVERT_DB.prepare(
        `INSERT INTO shared_files
         (token, job_id, actor_email, file_name, source_format, target_format, mime_type, size_bytes, sha256, r2_key, revoke_hash, downloads_count, retention_seconds, created_at, expires_at)
         VALUES (?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)`
      )
        .bind(
          token,
          session.email,
          safeFileName,
          sourceFormat || null,
          targetFormat || null,
          mimeType,
          rawBytes.byteLength,
          sha256,
          r2Key,
          revokeHash,
          retentionSeconds,
          createdAt,
          expiresAt
        )
        .run();

      const share = mapDbRowToShareRecord(
        {
          token,
          job_id: null,
          file_name: safeFileName,
          source_format: sourceFormat || null,
          target_format: targetFormat || null,
          mime_type: mimeType,
          size_bytes: rawBytes.byteLength,
          sha256,
          r2_key: r2Key,
          downloads_count: 0,
          retention_seconds: retentionSeconds,
          file_landed_at: createdAt,
          created_at: createdAt,
          expires_at: expiresAt,
        },
        env,
        url.origin,
        revokeToken
      );
      return jsonResponse({ share }, 201, origin);
    }

    const shareFromJobMatch = url.pathname.match(/^\/api\/v1\/shares\/from-job\/([a-zA-Z0-9_-]{4,64})$/);
    if (shareFromJobMatch && request.method === 'POST') {
      const jobId = shareFromJobMatch[1];
      await ensureD1Schema(env.CONVERT_DB);
      const jobRow = await env.CONVERT_DB.prepare('SELECT * FROM conversion_jobs WHERE id = ?').bind(jobId).first();
      if (!jobRow) {
        return jsonResponse({ error: 'Job konversi tidak ditemukan.' }, 404, origin);
      }
      const job = mapDbRowToJob(jobRow);
      const adminCheck = await verifyAdminAccess({
        authHeader: (await resolveWorkerAuthHeader(request, env)).authHeader,
        adminSecretHeader: request.headers.get('X-VZ-Admin-Secret'),
        expectedEcosystemSecret: env.INTERNAL_RPC_SECRET || env.VZ_ECOSYSTEM_SHARED_SECRET,
        authOptions: resolveWorkerAuthOptions(env),
      });
      const guestSess = !adminCheck.authorized && !adminCheck.user.isAuthenticated
        ? await resolveWorkerGuestSession(request, env, false)
        : { guestSessionId: null, setCookieHeader: null };
      if (!canActorAccessJob(job, adminCheck.user, adminCheck.authorized, guestSess.guestSessionId)) {
        return jsonResponse({ error: 'Akses ditolak (403). Anda hanya dapat membagikan job milik sendiri.' }, 403, origin);
      }
      const jobRetentionPolicy = resolveDynamicRetentionPolicy({
        sourceFormat: job.sourceFormat,
        targetFormat: job.targetFormat,
        fileName: job.inputFileName,
        sizeBytes: Math.max(job.outputBytes || 0, job.inputBytes || 0),
        maxOverrideSeconds: env.TEMP_RETENTION_SECONDS ? Number(env.TEMP_RETENTION_SECONDS) : DEFAULT_SHARE_TTL_SECONDS,
      });
      const retentionSeconds = job.retentionSeconds || jobRetentionPolicy.retentionSeconds;
      const retentionHoursLabel = retentionSeconds <= 3600 ? '1 jam' : `${Math.round(retentionSeconds / 3600)} jam`;
      if (!job.r2OutputKey || (job.expiresAt && isShareExpired(job.expiresAt))) {
        return jsonResponse(
          { error: `Berkas hasil konversi sudah tidak tersedia atau telah melewati masa retensi ${retentionHoursLabel}.` },
          404,
          origin
        );
      }
      const safeKey = sanitizeR2ObjectKey(job.r2OutputKey);
      if (!safeKey) {
        return jsonResponse({ error: 'Kunci berkas R2 tidak valid.' }, 400, origin);
      }
      let sizeBytes = job.outputBytes || 0;
      if (env.CONVERT_TEMP_R2?.head) {
        const head = await env.CONVERT_TEMP_R2.head(safeKey);
        if (!head) {
          return jsonResponse({ error: 'Berkas hasil konversi tidak ditemukan di penyimpanan R2 (404).' }, 404, origin);
        }
        sizeBytes = head.size;
      }

      const token = generateUrlSafeShareToken(16);
      const revokeToken = generateUrlSafeShareToken(16);
      const revokeHash = await sha256HexString(revokeToken);
      const now = new Date();
      const createdAt = now.toISOString();
      const jobLandedMs = Date.parse(job.createdAt);
      const fallbackExpires = new Date(
        (Number.isFinite(jobLandedMs) ? jobLandedMs : now.getTime()) + retentionSeconds * 1000
      ).toISOString();
      const expiresAt = job.expiresAt || fallbackExpires;
      if (isShareExpired(expiresAt, now.getTime())) {
        return jsonResponse(
          { error: `Masa simpan berkas di server (${retentionHoursLabel}) sudah berakhir.` },
          404,
          origin
        );
      }
      const safeFileName = sanitizeShareFileName(
        `${job.inputFileName.replace(/\.[^/.]+$/, '')}.${job.targetFormat}`,
        job.targetFormat
      );
      const spec = getFormatSpec(job.targetFormat);
      const mimeType = spec?.mimeType || 'application/octet-stream';

      await env.CONVERT_DB.prepare(
        `INSERT INTO shared_files
         (token, job_id, actor_email, file_name, source_format, target_format, mime_type, size_bytes, sha256, r2_key, revoke_hash, downloads_count, retention_seconds, created_at, expires_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, 0, ?, ?, ?)`
      )
        .bind(
          token,
          job.id,
          adminCheck.user.email,
          safeFileName,
          job.sourceFormat,
          job.targetFormat,
          mimeType,
          sizeBytes,
          safeKey,
          revokeHash,
          retentionSeconds,
          createdAt,
          expiresAt
        )
        .run();

      const share = mapDbRowToShareRecord(
        {
          token,
          job_id: job.id,
          job_created_at: job.createdAt,
          job_expires_at: expiresAt,
          file_name: safeFileName,
          source_format: job.sourceFormat,
          target_format: job.targetFormat,
          mime_type: mimeType,
          size_bytes: sizeBytes,
          sha256: null,
          r2_key: safeKey,
          downloads_count: 0,
          retention_seconds: retentionSeconds,
          created_at: createdAt,
          expires_at: expiresAt,
        },
        env,
        url.origin,
        revokeToken
      );
      return jsonResponse({ share }, 201, origin);
    }

    const shareDownloadMatch = url.pathname.match(/^\/api\/v1\/shares\/([A-Za-z0-9_-]{12,48})\/download$/);
    if (shareDownloadMatch && request.method === 'GET') {
      const token = shareDownloadMatch[1];
      const row = await resolveActiveShareRow(env, token);
      if (!row) {
        return jsonResponse(
          { error: 'Tautan berbagi telah kedaluwarsa (melewati masa retensi 1–3 jam) atau berkas sudah dihapus.', expired: true },
          404,
          origin
        );
      }
      const r2Key = String(row.r2_key);
      const obj = await env.CONVERT_TEMP_R2.get(r2Key);
      if (!obj) {
        await env.CONVERT_DB.prepare('DELETE FROM shared_files WHERE token = ?').bind(token).run();
        return jsonResponse(
          { error: 'Berkas tidak ditemukan di server (sudah terhapus otomatis sesuai masa retensi atau dicabut pengirim).', expired: true },
          404,
          origin
        );
      }

      await env.CONVERT_DB.prepare('UPDATE shared_files SET downloads_count = downloads_count + 1 WHERE token = ?')
        .bind(token)
        .run();

      const safeFileName = sanitizeShareFileName(String(row.file_name));
      const headers = buildSecurityHeaders(origin, true);
      headers.set('Content-Type', String(row.mime_type || 'application/octet-stream'));
      headers.set('Content-Disposition', `attachment; filename="${safeFileName}"`);
      headers.set('Content-Security-Policy', "default-src 'none'; sandbox");
      headers.set('Cache-Control', 'private, no-store');
      const payloadBody = obj.body ?? (await obj.arrayBuffer());
      return new Response(payloadBody, { status: 200, headers });
    }

    const shareItemMatch = url.pathname.match(/^\/api\/v1\/shares\/([A-Za-z0-9_-]{12,48})$/);
    if (shareItemMatch && (request.method === 'GET' || request.method === 'DELETE')) {
      const token = shareItemMatch[1];
      if (request.method === 'GET') {
        const row = await resolveActiveShareRow(env, token);
        if (!row) {
          return jsonResponse(
            { error: 'Tautan berbagi telah kedaluwarsa (melewati masa retensi 1–3 jam) atau berkas sudah dihapus.', expired: true },
            404,
            origin
          );
        }
        return jsonResponse({ share: mapDbRowToShareRecord(row, env, url.origin) }, 200, origin);
      }

      await ensureD1Schema(env.CONVERT_DB);
      const row = await env.CONVERT_DB.prepare('SELECT * FROM shared_files WHERE token = ?').bind(token).first();
      if (!row) {
        return jsonResponse({ error: 'Tautan berbagi tidak ditemukan atau sudah terhapus.' }, 404, origin);
      }
      const providedRevoke = request.headers.get('X-VZ-Revoke-Token') || '';
      let authorized = false;
      if (providedRevoke) {
        const providedHash = await sha256HexString(providedRevoke.trim());
        authorized = await timingSafeStringEqual(String(row.revoke_hash || ''), providedHash);
      }
      if (!authorized) {
        const adminCheck = await verifyAdminAccess({
          authHeader: (await resolveWorkerAuthHeader(request, env)).authHeader,
          adminSecretHeader: request.headers.get('X-VZ-Admin-Secret'),
          expectedEcosystemSecret: env.INTERNAL_RPC_SECRET || env.VZ_ECOSYSTEM_SHARED_SECRET,
          authOptions: resolveWorkerAuthOptions(env),
        });
        if (adminCheck.authorized) {
          authorized = true;
        } else if (
          adminCheck.user.isAuthenticated &&
          doesDualIdentityOwnRecord(
            { actorEmail: row.actor_email ? String(row.actor_email) : null },
            {
              sub: adminCheck.user.sub,
              legacyAuth0Sub: adminCheck.user.legacyAuth0Sub,
              primaryEmail: adminCheck.user.email,
              vzMail: adminCheck.user.vzMail,
            }
          )
        ) {
          authorized = true;
        }
      }
      if (!authorized) {
        return jsonResponse({ error: 'Akses ditolak (403). Anda tidak berwenang mencabut tautan berbagi ini.' }, 403, origin);
      }

      await env.CONVERT_DB.prepare('DELETE FROM shared_files WHERE token = ?').bind(token).run();
      const r2Key = String(row.r2_key || '');
      if (r2Key.startsWith('temp/shares/') && env.CONVERT_TEMP_R2?.delete) {
        try {
          await env.CONVERT_TEMP_R2.delete(r2Key);
        } catch {
          // Best-effort cleanup
        }
      }
      return jsonResponse({ deleted: true, token }, 200, origin);
    }

    // ── 2-Mode Document / PDF Text Translate (Free No-Key & BYOK HTTPS Anti-SSRF) ──
    if (url.pathname === '/api/v1/translate' && request.method === 'POST') {
      const clientIp = getClientIp(request);
      const allowed = await checkKvRateLimit(env.CONVERT_KV, `translate:${clientIp}`, 40, 60);
      if (!allowed) {
        return jsonResponse({ error: 'Terlalu banyak permintaan terjemahan. Silakan tunggu sebentar.' }, 429, origin);
      }
      const parsed = await readJsonBody<Record<string, unknown>>(request, 65_536);
      if (!parsed.ok) {
        return jsonResponse({ error: parsed.error }, parsed.status, origin);
      }
      const outcome = await handleDocumentTranslateRequest(parsed.data);
      if (!outcome.ok) {
        return jsonResponse({ error: outcome.error }, outcome.status, origin);
      }
      return jsonResponse(
        {
          ok: true,
          translatedText: outcome.translatedText,
          engine: outcome.engine,
        },
        200,
        origin
      );
    }

    // ── Cross-Extension Batch Merge (Video / Audio / Archive -> CF Containers) ──
    if (url.pathname === '/api/v1/convert/batch-merge' && request.method === 'POST') {
      const clientIp = getClientIp(request);
      const allowed = await checkKvRateLimit(env.CONVERT_KV, `batch_merge:${clientIp}`, 20, 60);
      if (!allowed) {
        return jsonResponse({ error: 'Batas antrean penggabungan tercapai. Silakan tunggu sebentar.' }, 429, origin);
      }
      const formData = await request.formData().catch(() => null);
      if (!formData) {
        return jsonResponse({ error: 'Format multipart/form-data wajib digunakan untuk penggabungan berkas.' }, 400, origin);
      }
      const kind = String(formData.get('kind') || 'video');
      const targetFormat = normalizeExtension(String(formData.get('targetFormat') || ''));
      const archiveMergeMode = String(formData.get('archiveMergeMode') || 'nested_zip');
      if (targetFormat === 'rar' || targetFormat === 'cbr') {
        return jsonResponse(
          { error: 'Format .rar hanya didukung untuk ekstrak (input), bukan format keluaran (lisensi WinRAR).' },
          400,
          origin
        );
      }
      const uploadedFiles = formData.getAll('files').filter((v): v is File => typeof v === 'object' && v !== null && 'arrayBuffer' in v);
      if (uploadedFiles.length < 2) {
        return jsonResponse({ error: 'Minimal 2 berkas dibutuhkan untuk penggabungan.' }, 400, origin);
      }

      const inputsPayload = await Promise.all(
        uploadedFiles.slice(0, 20).map(async (f) => {
          const buf = new Uint8Array(await f.arrayBuffer());
          let bin = '';
          for (let i = 0; i < buf.length; i += 0x8000) {
            bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
          }
          const ext = normalizeExtension(f.name.split('.').pop() || '');
          return {
            inputFileName: f.name,
            sourceFormat: ext,
            base64Input: btoa(bin),
          };
        })
      );

      const isArchive = kind === 'archive';
      const targetNs = isArchive ? env.ASSET_CONTAINER : env.MEDIA_CONTAINER;
      const azurePools = resolveAzurePoolUrls(env);
      const mergePoolKey: ContainerPoolKey = isArchive ? 'asset' : 'media';
      const azureMergeUrl = azurePools.urls[mergePoolKey];
      const azureMergeConfigured = Boolean(
        azurePools.configured[mergePoolKey] && azureMergeUrl && env.MEDIA_WORKER_SECRET
      );
      if (!targetNs && !azureMergeConfigured) {
        return jsonResponse(
          { error: 'Container penggabungan (Cloudflare & Azure) belum terikat pada environment Worker ini.' },
          503,
          origin
        );
      }

      await Promise.all([hydrateWorkerFfmpegStateFromKv(env), hydrateHybridQuotaFromKv(env)]);
      const activeMergeMode = workerFfmpegState.overrideMode ?? parseFfmpegRoutingMode(env.FFMPEG_ROUTING_MODE);
      const mergeDecision = workerHybridQuotaGuard.selectHybridProvider({
        poolKey: mergePoolKey,
        cfConfigured: Boolean(targetNs),
        azureConfigured: azureMergeConfigured,
        cfHealthy: workerFfmpegState.engines.cf_container.openUntilMs <= Date.now(),
        azureHealthy: workerFfmpegState.engines.azure_worker.openUntilMs <= Date.now(),
        rotationCounter: workerFfmpegState.rotationCounter,
        modeOverride: activeMergeMode,
      });
      workerFfmpegState.rotationCounter += 1;

      const endpointPath = isArchive ? '/merge-archive' : '/merge';
      const callCfMerge = async (): Promise<Response> => {
        if (!targetNs) throw new Error('Cloudflare Container binding tidak tersedia.');
        const stub = targetNs.get(targetNs.idFromName(isArchive ? 'asset-lite-pool-1' : 'media-standard2-pool-1'));
        const containerRes = await stub.fetch(`http://container${endpointPath}`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-VZ-Internal-Container': '1',
          },
          body: JSON.stringify({
            targetFormat,
            archiveMergeMode,
            inputs: inputsPayload,
            directStreamResponse: true,
          }),
        });
        if (!containerRes.ok) {
          const errJson = (await containerRes.json().catch(() => ({}))) as { error?: string };
          throw new Error(errJson.error || `CF Container penggabungan HTTP ${containerRes.status}`);
        }
        const outHeaders = buildSecurityHeaders(origin, true);
        outHeaders.set('Content-Type', 'application/octet-stream');
        outHeaders.set('Content-Disposition', `attachment; filename="vz-merged.${targetFormat || 'bin'}"`);
        outHeaders.set('X-VZ-Hybrid-Provider', 'cf_container');
        return new Response(containerRes.body, { status: 200, headers: outHeaders });
      };

      const callAzureMerge = async (): Promise<Response> => {
        if (!azureMergeUrl || !env.MEDIA_WORKER_SECRET) {
          throw new Error('Azure Container Apps URL/Secret penggabungan belum terkonfigurasi.');
        }
        const target = new URL(endpointPath, azureMergeUrl);
        const azRes = await fetch(target.toString(), {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${env.MEDIA_WORKER_SECRET}`,
          },
          body: JSON.stringify({
            targetFormat,
            archiveMergeMode,
            inputs: inputsPayload,
            syncResponse: true,
          }),
          signal: AbortSignal.timeout(180_000),
        });
        if (!azRes.ok) {
          const errJson = (await azRes.json().catch(() => ({}))) as { error?: string };
          throw new Error(errJson.error || `Azure Container Apps penggabungan HTTP ${azRes.status}`);
        }
        const azJson = (await azRes.json().catch(() => ({}))) as { outputBase64?: string };
        if (!azJson.outputBase64) {
          throw new Error('Azure Container Apps tidak mengembalikan outputBase64.');
        }
        const bytes = base64ToBytes(azJson.outputBase64);
        const outHeaders = buildSecurityHeaders(origin, true);
        outHeaders.set('Content-Type', 'application/octet-stream');
        outHeaders.set('Content-Disposition', `attachment; filename="vz-merged.${targetFormat || 'bin'}"`);
        outHeaders.set('X-VZ-Hybrid-Provider', 'azure_worker');
        return new Response(bytes.buffer as ArrayBuffer, { status: 200, headers: outHeaders });
      };

      const primaryCall = mergeDecision.primary === 'azure_worker' ? callAzureMerge : callCfMerge;
      const fallbackCall =
        mergeDecision.fallback === 'azure_worker'
          ? callAzureMerge
          : mergeDecision.fallback === 'cf_container'
            ? callCfMerge
            : null;
      try {
        const res = await primaryCall();
        await persistWorkerCircuitToKv(env, DEFAULT_FFMPEG_CIRCUIT_COOLDOWN_SEC);
        return res;
      } catch (primaryErr) {
        if (fallbackCall) {
          try {
            const res = await fallbackCall();
            await persistWorkerCircuitToKv(env, DEFAULT_FFMPEG_CIRCUIT_COOLDOWN_SEC);
            return res;
          } catch (fallbackErr) {
            const msg = fallbackErr instanceof Error ? fallbackErr.message : 'Failover merge gagal';
            return jsonResponse({ error: msg }, 502, origin);
          }
        }
        const msg = primaryErr instanceof Error ? primaryErr.message : 'Penggabungan cloud gagal';
        return jsonResponse({ error: msg }, 502, origin);
      }
    }

    // Serve Vite SPA assets & apply Cloudflare HTMLRewriter for dynamic format-pair SEO (`/<src>-ke-<tgt>`)
    // Also enforce true HTTP 404 status on `/s/<token>` when a share link is expired or deleted!
    const sharePathToken = extractShareTokenFromPath(url.pathname);
    let sharePathStatus: number | null = null;
    let sharePageTitle: string | null = null;
    if (sharePathToken) {
      const activeShare = await resolveActiveShareRow(env, sharePathToken);
      if (!activeShare) {
        sharePathStatus = 404;
        sharePageTitle = '404 — Tautan Berbagi Kedaluwarsa atau Tidak Ditemukan · VZ Convert';
      } else {
        sharePathStatus = 200;
        sharePageTitle = `Unduh ${String(activeShare.file_name)} · Tautan Sementara 3 Jam · VZ Convert`;
      }
    }

    const seo = resolveDynamicSeoMeta(url.pathname);
    let assetResponse = await env.ASSETS.fetch(request);
    let contentType = assetResponse.headers.get('Content-Type') || '';

    // Defense-in-depth SPA fallback: if ASSETS returns 404 (or empty/non-HTML on a /s/<token> or SPA route),
    // fetch the root SPA HTML shell (`/`) so direct navigation, new tabs, and QR scans never render a blank page.
    if (
      needsSpaShellFallback({
        method: request.method,
        pathname: url.pathname,
        assetStatus: assetResponse.status,
        assetContentType: contentType,
      })
    ) {
      const spaShellReq = new Request(new URL('/', url.origin).toString(), {
        method: 'GET',
        headers: {
          Accept: 'text/html,application/xhtml+xml,*/*;q=0.8',
        },
      });
      const spaShellRes = await env.ASSETS.fetch(spaShellReq);
      if (spaShellRes.ok) {
        assetResponse = spaShellRes;
        contentType = assetResponse.headers.get('Content-Type') || '';
      }
    }

    let finalResponse = assetResponse;
    let rewroteHtml = false;

    if (contentType.toLowerCase().includes('text/html')) {
      const effectiveTitle = sharePageTitle || seo.title;
      const effectiveDesc = sharePathToken
        ? sharePathStatus === 404
          ? 'Berkas sementara telah dihapus otomatis (retensi 1–3 jam) atau tautan sudah dicabut.'
          : 'Unduh berkas hasil konversi sementara melalui VZ Convert (convert.vz.gay) · otomatis terhapus dalam 1 jam (ringan) atau 3 jam (media besar).'
        : seo.description;
      const effectiveCanonical = `https://convert.vz.gay${seo.canonicalPath === '/' ? '/' : seo.canonicalPath}`;
      const effectiveOgImg = seo.ogImageUrl;
      const HTMLRewriterCtor = (globalThis as unknown as {
        HTMLRewriter?: new () => {
          on(selector: string, handlers: Record<string, (el: { setInnerContent(s: string): void; setAttribute(k: string, v: string): void }) => void>): unknown;
          transform(res: Response): Response;
        };
      }).HTMLRewriter;
      if (HTMLRewriterCtor) {
        const rewriter = new HTMLRewriterCtor();
        rewriter.on('title', {
          element(el) {
            el.setInnerContent(effectiveTitle);
          },
        });
        rewriter.on('meta[name="description"]', {
          element(el) {
            el.setAttribute('content', effectiveDesc);
          },
        });
        rewriter.on('meta[property="og:title"]', {
          element(el) {
            el.setAttribute('content', effectiveTitle);
          },
        });
        rewriter.on('meta[property="og:description"]', {
          element(el) {
            el.setAttribute('content', effectiveDesc);
          },
        });
        rewriter.on('meta[property="og:url"]', {
          element(el) {
            el.setAttribute('content', effectiveCanonical);
          },
        });
        rewriter.on('meta[property="og:image"]', {
          element(el) {
            el.setAttribute('content', effectiveOgImg);
          },
        });
        rewriter.on('meta[property="og:image:secure_url"]', {
          element(el) {
            el.setAttribute('content', effectiveOgImg);
          },
        });
        rewriter.on('meta[name="twitter:title"]', {
          element(el) {
            el.setAttribute('content', effectiveTitle);
          },
        });
        rewriter.on('meta[name="twitter:description"]', {
          element(el) {
            el.setAttribute('content', effectiveDesc);
          },
        });
        rewriter.on('meta[name="twitter:url"]', {
          element(el) {
            el.setAttribute('content', effectiveCanonical);
          },
        });
        rewriter.on('meta[name="twitter:image"]', {
          element(el) {
            el.setAttribute('content', effectiveOgImg);
          },
        });
        rewriter.on('link[rel="canonical"]', {
          element(el) {
            el.setAttribute('href', effectiveCanonical);
          },
        });
        finalResponse = rewriter.transform(assetResponse);
        rewroteHtml = true;
      }
    }

    const securedHeaders = new Headers(finalResponse.headers);
    if (rewroteHtml) {
      securedHeaders.delete('Content-Length');
    }
    securedHeaders.set('X-Content-Type-Options', 'nosniff');
    securedHeaders.set('Referrer-Policy', 'strict-origin-when-cross-origin');
    securedHeaders.set('Permissions-Policy', 'camera=(), microphone=(self), geolocation=()');
    securedHeaders.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    securedHeaders.set('Content-Security-Policy', buildContentSecurityPolicyHeader(false));
    if (
      rewroteHtml ||
      contentType.toLowerCase().includes('text/html') ||
      url.pathname === '/sw.js' ||
      url.pathname === '/registerSW.js'
    ) {
      securedHeaders.set('Cache-Control', 'no-cache, no-store, must-revalidate');
    }
    if (sharePathToken) {
      securedHeaders.set('X-Robots-Tag', 'noindex, nofollow');
      securedHeaders.set('Cache-Control', 'no-store');
    }
    return new Response(request.method === 'HEAD' ? null : finalResponse.body, {
      status: sharePathStatus ?? finalResponse.status,
      statusText: sharePathStatus === 404 ? 'Not Found' : finalResponse.statusText,
      headers: securedHeaders,
    });
}

export default {
  async fetch(request: Request, env: CfConvertEnv): Promise<Response> {
    const url = new URL(request.url);
    const origin = request.headers.get('Origin');
    try {
      return await handleWorkerFetch(request, env, url, origin);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Internal Worker Error';
      console.error('[vzconvert fetch error]', url.pathname, msg);
      if (url.pathname.startsWith('/api/')) {
        return jsonResponse(
          {
            error: `Kendala sementara pada server cloud (${msg.slice(0, 180)}). Berkas Anda tidak rusak — silakan coba kembali.`,
          },
          500,
          origin
        );
      }
      const headers = buildSecurityHeaders(origin, false);
      headers.set('Content-Type', 'text/plain; charset=utf-8');
      return new Response(`VZ Convert temporary service error: ${msg.slice(0, 180)}`, { status: 500, headers });
    }
  },

  async queue(
    batch: {
      messages: Array<{
        body: QueueJobMessage;
        attempts?: number;
        ack(): void;
        retry(opts?: { delaySeconds?: number }): void;
      }>;
    },
    env: CfConvertEnv
  ) {
    await ensureD1Schema(env.CONVERT_DB);
    await Promise.all([hydrateWorkerFfmpegStateFromKv(env), hydrateHybridQuotaFromKv(env)]);
    const azurePools = resolveAzurePoolUrls(env);
    const mediaUrl = azurePools.urls.media;
    const defaultMode = parseFfmpegRoutingMode(env.FFMPEG_ROUTING_MODE);
    const cooldownSec = parsePositiveInt(
      env.FFMPEG_CIRCUIT_COOLDOWN_SECONDS,
      DEFAULT_FFMPEG_CIRCUIT_COOLDOWN_SEC,
      30,
      3600
    );
    const timeoutMs = parsePositiveInt(
      env.FFMPEG_REQUEST_TIMEOUT_MS,
      DEFAULT_FFMPEG_REQUEST_TIMEOUT_MS,
      1000,
      120_000
    );
    const cfConfigured = Boolean(env.MEDIA_CONTAINER);
    const azureConfigured = azurePools.configured.media;
    const maxRetentionSeconds = Math.max(300, Number(env.TEMP_RETENTION_SECONDS || DEFAULT_TEMP_RETENTION_SECONDS));
    let quotaDirty = false;

    // Process messages in parallel so all 4/4 (Office/Asset) and 2/2 (Media/Niche) slots scale concurrently!
    await Promise.allSettled(
      batch.messages.map(async (msg) => {
        const job = msg.body;
        const jobRetentionPolicy = resolveDynamicRetentionPolicy({
          sourceFormat: job.sourceFormat,
          targetFormat: job.targetFormat,
          fileName: job.inputFileName,
          sizeBytes: job.inputBytes,
          maxOverrideSeconds: maxRetentionSeconds,
        });
        const retentionSeconds = jobRetentionPolicy.retentionSeconds;
        const startedAt = Date.now();
        const poolKey = job.poolKey ?? resolvePoolKeyForJob(job.executionTier, job.sourceFormat);
        const priorityTier: JobPriorityTier = job.priorityTier === 'sso_priority' ? 'sso_priority' : 'standard';
        let leaseAcquired = false;
        let leasedPoolName: string | null = null;
        let leasedSlotIndex: number | null = null;
        let usedWarmSlot = false;
        let cfPoolFullOverflow = false;

        try {
          const poolAzureUrl = poolKey ? azurePools.urls[poolKey] : null;
          const poolAzureConfigured = Boolean(poolKey && azurePools.configured[poolKey] && poolAzureUrl && env.MEDIA_WORKER_SECRET);
          const nowMs = Date.now();
          const cfHealthy = workerFfmpegState.engines.cf_container.openUntilMs <= nowMs;
          const azHealthy = workerFfmpegState.engines.azure_worker.openUntilMs <= nowMs;

          const effectivePoolMode: FfmpegRoutingMode =
            job.ffmpegModeOverride && isValidFfmpegRoutingMode(job.ffmpegModeOverride)
              ? job.ffmpegModeOverride
              : workerFfmpegState.overrideMode ?? defaultMode;

          // Pre-check Smart Hybrid Quota Guard before acquiring a Cloudflare Container slot:
          // - Honors 50:50 Round-Robin (`auto_rotate_hybrid`) across ALL 4 pools (media, office, asset, niche)
          // - If CF is soft-capped (>=85% of VZ Convert's shared-account allowance) and Azure is configured & under cap,
          //   offload straight to Azure without consuming a CF slot!
          const preDecision = poolKey
            ? workerHybridQuotaGuard.selectHybridProvider({
                poolKey,
                cfConfigured: true,
                azureConfigured: poolAzureConfigured,
                cfHealthy,
                azureHealthy: azHealthy,
                cfPoolFull: false,
                estimatedOutputBytes: job.inputBytes ?? 0,
                rotationCounter: workerFfmpegState.rotationCounter,
                modeOverride: effectivePoolMode,
                nowMs,
              })
            : null;
          if (poolKey && poolKey !== 'media' && effectivePoolMode === 'auto_rotate_hybrid' && poolAzureConfigured) {
            workerFfmpegState.rotationCounter += 1;
          }

          const preferredLeaseProvider: ContainerSlotProvider =
            preDecision && preDecision.primary === 'azure_worker' && poolAzureConfigured
              ? 'azure'
              : 'cloudflare';

          if (poolKey) {
            const lease = await callPoolCoordinator<AcquireSlotResult>(env, '/pool/acquire', {
              jobId: job.jobId,
              poolKey,
              priorityTier,
              preferredProvider: preferredLeaseProvider,
              inputBytes: job.inputBytes ?? 0,
            });
            if (lease && !lease.acquired) {
              // All active hybrid slots (up to 8/8/4/4 when Azure active, or 4/4/2/2 CF-only) are busy: safely re-queue!
              await env.CONVERT_DB.prepare(
                'UPDATE conversion_jobs SET status = ?, assigned_slot = NULL, notes = ?, updated_at = ? WHERE id = ?'
              )
                .bind(
                  'queued',
                  `Antrean #${lease.queuePosition ?? 1} dari ${lease.totalWaitingInPool} (${poolKey.toUpperCase()} penuh) · Estimasi ~${lease.etaSeconds} dtk`,
                  new Date().toISOString(),
                  job.jobId
                )
                .run();
              msg.retry({ delaySeconds: lease.retryDelaySeconds || 5 });
              return;
            } else if (lease?.acquired && lease.poolName && lease.slotIndex) {
              leaseAcquired = true;
              leasedPoolName = lease.poolName;
              leasedSlotIndex = lease.slotIndex;
              usedWarmSlot = lease.usedWarmSlot;
              if (lease.provider === 'azure' && preferredLeaseProvider === 'cloudflare' && poolAzureConfigured) {
                // CF slots were full so the coordinator transparently leased a free Azure hybrid slot!
                cfPoolFullOverflow = true;
              }
            }
          }

          // Check if the user cancelled the job before executing inside the container
          const currentRow = await env.CONVERT_DB.prepare('SELECT status, notes FROM conversion_jobs WHERE id = ?')
            .bind(job.jobId)
            .first<{ status?: string; notes?: string }>();
          if (currentRow && currentRow.status === 'failed' && String(currentRow.notes || '').includes('Dibatalkan')) {
            msg.ack();
            return;
          }

          await env.CONVERT_DB.prepare(
            'UPDATE conversion_jobs SET status = ?, assigned_slot = ?, updated_at = ? WHERE id = ?'
          )
            .bind('processing', leasedSlotIndex, new Date().toISOString(), job.jobId)
            .run();

          // Prepare R2 input & output streaming URLs for all 4 containers (both Cloudflare Containers & Azure Container Apps).
          // Inline base64 is only used for small files (<= 16 MiB); large files (up to 768 MiB) stream directly via HMAC R2 URLs.
          let base64Input: string | undefined;
          let safeInputKey: string | null = null;
          const safeOutputKey =
            sanitizeR2ObjectKey(
              job.r2OutputKey || buildSafeTempR2OutputKey(job.jobId, job.inputFileName, job.targetFormat)
            ) || buildSafeTempR2OutputKey(job.jobId, job.inputFileName, job.targetFormat);
          job.r2OutputKey = safeOutputKey;
          let inputStreamUrl: string | undefined;
          let outputStreamUrl: string | undefined;

          if (job.r2InputKey && env.CONVERT_TEMP_R2) {
            safeInputKey = sanitizeR2ObjectKey(job.r2InputKey);
            if (safeInputKey) {
              const signedUrls = await buildSignedContainerR2StreamUrls({
                baseOrigin: env.APP_URL || 'https://convert.vz.gay',
                jobId: job.jobId,
                r2InputKey: safeInputKey,
                r2OutputKey: safeOutputKey,
                secret: resolveInternalHmacSecret(env),
              });
              inputStreamUrl = signedUrls.inputStreamUrl;
              outputStreamUrl = signedUrls.outputStreamUrl;

              const knownBytes = typeof job.inputBytes === 'number' && job.inputBytes > 0 ? job.inputBytes : 0;
              if (knownBytes > 0 && knownBytes <= MAX_CONTAINER_INLINE_BASE64_BYTES) {
                const obj = await env.CONVERT_TEMP_R2.get(safeInputKey);
                if (obj && obj.size > 0 && obj.size <= MAX_CONTAINER_INLINE_BASE64_BYTES) {
                  base64Input = bytesToBase64(new Uint8Array(await obj.arrayBuffer()));
                }
              } else if (knownBytes === 0) {
                const headMeta = env.CONVERT_TEMP_R2.head ? await env.CONVERT_TEMP_R2.head(safeInputKey) : null;
                const actualSize = headMeta?.size ?? 0;
                if (actualSize > 0 && actualSize <= MAX_CONTAINER_INLINE_BASE64_BYTES) {
                  const obj = await env.CONVERT_TEMP_R2.get(safeInputKey);
                  if (obj && obj.size > 0 && obj.size <= MAX_CONTAINER_INLINE_BASE64_BYTES) {
                    base64Input = bytesToBase64(new Uint8Array(await obj.arrayBuffer()));
                  }
                }
              }
            }
          }

          if (job.executionTier === 'azure_media_worker') {
            const requestedMode =
              job.ffmpegModeOverride && isValidFfmpegRoutingMode(job.ffmpegModeOverride)
                ? job.ffmpegModeOverride
                : workerFfmpegState.overrideMode ?? defaultMode;

            // Translate Smart Quota & Overflow decision into an effective routing mode for the circuit-breaker failover executor
            let activeMode: FfmpegRoutingMode = requestedMode;
            let decisionKind: HybridDecisionKind = 'smart_rotation';
            if (cfPoolFullOverflow && azureConfigured) {
              activeMode = 'azure_primary_cf_fallback';
              decisionKind = 'overflow_to_azure';
            } else if (preDecision?.decisionKind === 'quota_guard_shift') {
              activeMode =
                preDecision.primary === 'azure_worker'
                  ? 'azure_primary_cf_fallback'
                  : 'cf_primary_azure_fallback';
              decisionKind = 'quota_guard_shift';
            } else if (
              requestedMode === 'cf_primary_azure_fallback' &&
              azureConfigured &&
              preDecision?.primary === 'azure_worker'
            ) {
              activeMode = 'azure_primary_cf_fallback';
              decisionKind = preDecision.decisionKind;
            }

            const outcome = await executeWithHybridFfmpegFailover({
              state: workerFfmpegState,
              mode: activeMode,
              cfConfigured,
              azureConfigured,
              cooldownSeconds: cooldownSec,
              executor: async (engine) => {
                const mediaActionPath: '/transcode' | '/split' =
                  job.options?.mediaSplitEnabled === true ? '/split' : '/transcode';
                if (engine === 'azure_worker') {
                  if (!mediaUrl || !env.MEDIA_WORKER_SECRET) {
                    throw new Error('Azure MEDIA_WORKER_URL atau MEDIA_WORKER_SECRET belum terkonfigurasi.');
                  }
                  const azJson = await invokeAzurePoolEndpoint({
                    endpointUrl: mediaUrl,
                    path: mediaActionPath,
                    secret: env.MEDIA_WORKER_SECRET,
                    job,
                    base64Input,
                    inputStreamUrl,
                    outputStreamUrl,
                    appUrl: env.APP_URL,
                    timeoutMs,
                  });
                  const persisted = await persistContainerOutputToR2({
                    env,
                    job,
                    containerBody: azJson,
                    retentionSeconds,
                  });
                  return {
                    status: persisted.r2Confirmed ? ('completed' as const) : ('offloaded' as const),
                    label: `Azure FFmpeg Container (${mediaUrl.hostname})`,
                    r2OutputKey: persisted.r2OutputKey,
                    outputBytes: persisted.outputBytes,
                  };
                }

                if (!env.MEDIA_CONTAINER) {
                  throw new Error('Cloudflare MediaFfmpegContainer binding tidak tersedia.');
                }
                const mediaPoolName = resolveSafeCloudflarePoolName('media', leasedPoolName, leasedSlotIndex);
                const mediaStub = env.MEDIA_CONTAINER.get(env.MEDIA_CONTAINER.idFromName(mediaPoolName));
                const cfRes = await mediaStub.fetch(`http://container${mediaActionPath}`, {
                  method: 'POST',
                  headers: {
                    'Content-Type': 'application/json',
                    'X-VZ-Internal-Container': '1',
                    ...(env.MEDIA_WORKER_SECRET ? { Authorization: `Bearer ${env.MEDIA_WORKER_SECRET}` } : {}),
                  },
                  body: JSON.stringify({
                    ...job,
                    ...(base64Input ? { base64Input } : {}),
                    ...(inputStreamUrl ? { inputStreamUrl, presignedInputUrl: inputStreamUrl } : {}),
                    directStreamResponse: true,
                    syncResponse: true,
                  }),
                  signal: AbortSignal.timeout(Math.max(timeoutMs, 180_000)),
                });
                if (!cfRes.ok) {
                  const errBody = (await cfRes.json().catch(() => ({}))) as { error?: string };
                  throw new Error(
                    errBody.error
                      ? `CF MediaFfmpegContainer (${mediaPoolName}): ${errBody.error}`
                      : `CF MediaFfmpegContainer (${mediaPoolName}) HTTP ${cfRes.status}`
                  );
                }
                const persisted = await persistContainerResponseToR2({
                  env,
                  job,
                  response: cfRes,
                  retentionSeconds,
                });
                return {
                  status: 'completed' as const,
                  label: `Cloudflare MediaFfmpegContainer (${mediaPoolName}${usedWarmSlot ? ' · Warm Reuse' : ''})`,
                  r2OutputKey: persisted.r2OutputKey,
                  outputBytes: persisted.outputBytes,
                };
              },
            });

            await persistWorkerCircuitToKv(env, cooldownSec);

            if (!outcome.ok || !outcome.result) {
              throw new Error(outcome.error || 'Semua engine FFmpeg gagal merespons.');
            }

            const elapsedMs = Math.max(1, Date.now() - startedAt);
            workerHybridQuotaGuard.recordJobUsage({
              poolKey: 'media',
              provider: outcome.engineUsed ?? 'cf_container',
              durationMs: elapsedMs,
              outputBytes: outcome.result.outputBytes ?? job.inputBytes ?? 0,
              decisionKind,
            });
            quotaDirty = true;

            const failoverNote = outcome.didFailover
              ? ` · Auto-failover instan aktif (mode ${activeMode})`
              : ` · Smart Hybrid (${decisionKind})`;
            await env.CONVERT_DB.prepare(
              'UPDATE conversion_jobs SET status = ?, r2_output_key = COALESCE(?, r2_output_key), output_bytes = COALESCE(?, output_bytes), duration_ms = ?, notes = ?, updated_at = ? WHERE id = ?'
            )
              .bind(
                outcome.result.status,
                outcome.result.r2OutputKey,
                outcome.result.outputBytes,
                elapsedMs,
                `Diproses oleh ${outcome.result.label}${failoverNote} · Tersimpan di R2 (auto-hapus ${Math.round(retentionSeconds / 3600)} jam)`,
                new Date().toISOString(),
                job.jobId
              )
              .run();
          } else if (job.executionTier === 'cf_container' && (env.OFFICE_CONTAINER || env.ASSET_CONTAINER || poolAzureConfigured)) {
            const resolvedPoolKey: ContainerPoolKey = poolKey === 'asset' ? 'asset' : 'office';
            const useAzurePrimary = Boolean(
              poolAzureConfigured &&
                poolAzureUrl &&
                (cfPoolFullOverflow || preDecision?.primary === 'azure_worker')
            );
            const decisionKind: HybridDecisionKind = cfPoolFullOverflow
              ? 'overflow_to_azure'
              : preDecision?.decisionKind || 'cf_primary';

            let usedProvider: FfmpegEngineTarget = 'cf_container';
            let containerJson: { uploadedToR2?: boolean; outputBase64?: string; outputBytes?: number };
            let engineLabel = '';

            const runCfTier2 = async () => {
              const isAssetPool = resolvedPoolKey === 'asset';
              const targetNamespace =
                isAssetPool && env.ASSET_CONTAINER
                  ? env.ASSET_CONTAINER
                  : env.OFFICE_CONTAINER || env.ASSET_CONTAINER!;
              const poolName = resolveSafeCloudflarePoolName(
                isAssetPool ? 'asset' : 'office',
                leasedPoolName,
                leasedSlotIndex
              );
              const containerStub = targetNamespace.get(targetNamespace.idFromName(poolName));
              const containerRes = await containerStub.fetch('http://container/convert', {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/json',
                  'X-VZ-Internal-Container': '1',
                },
                body: JSON.stringify({
                  ...job,
                  ...(base64Input ? { base64Input } : {}),
                  ...(inputStreamUrl ? { inputStreamUrl, presignedInputUrl: inputStreamUrl } : {}),
                  directStreamResponse: true,
                }),
              });
              if (!containerRes.ok) {
                const errBody = (await containerRes.json().catch(() => ({}))) as { error?: string };
                throw new Error(
                  errBody.error
                    ? `CF Container (${poolName}): ${errBody.error}`
                    : `CF Container (${poolName}) HTTP ${containerRes.status}`
                );
              }
              engineLabel = `Tier 2 Cloudflare Container (${poolName}${usedWarmSlot ? ' · Warm Reuse' : ''})`;
              usedProvider = 'cf_container';
              const streamed = await persistContainerResponseToR2({
                env,
                job,
                response: containerRes,
                retentionSeconds,
              });
              return {
                uploadedToR2: streamed.r2Confirmed,
                outputBytes: streamed.outputBytes ?? undefined,
              };
            };

            if (useAzurePrimary && poolAzureUrl && env.MEDIA_WORKER_SECRET) {
              try {
                containerJson = await invokeAzurePoolEndpoint({
                  endpointUrl: poolAzureUrl,
                  path: '/convert',
                  secret: env.MEDIA_WORKER_SECRET,
                  job,
                  base64Input,
                  inputStreamUrl,
                  outputStreamUrl,
                  appUrl: env.APP_URL,
                  timeoutMs,
                });
                usedProvider = 'azure_worker';
                engineLabel = `Azure Container Apps Overflow (${poolAzureUrl.hostname} · ${decisionKind})`;
              } catch (azErr) {
                if (env.OFFICE_CONTAINER || env.ASSET_CONTAINER) {
                  containerJson = await runCfTier2();
                } else {
                  throw azErr;
                }
              }
            } else {
              try {
                containerJson = await runCfTier2();
              } catch (cfErr) {
                if (poolAzureConfigured && poolAzureUrl && env.MEDIA_WORKER_SECRET) {
                  containerJson = await invokeAzurePoolEndpoint({
                    endpointUrl: poolAzureUrl,
                    path: '/convert',
                    secret: env.MEDIA_WORKER_SECRET,
                    job,
                    base64Input,
                    inputStreamUrl,
                    outputStreamUrl,
                    appUrl: env.APP_URL,
                    timeoutMs,
                  });
                  usedProvider = 'azure_worker';
                  engineLabel = `Azure Container Apps Failover (${poolAzureUrl.hostname})`;
                } else {
                  throw cfErr;
                }
              }
            }

            const persisted = await persistContainerOutputToR2({
              env,
              job,
              containerBody: containerJson,
              retentionSeconds,
            });
            const elapsedMs = Math.max(1, Date.now() - startedAt);
            workerHybridQuotaGuard.recordJobUsage({
              poolKey: resolvedPoolKey,
              provider: usedProvider,
              durationMs: elapsedMs,
              outputBytes: persisted.outputBytes ?? job.inputBytes ?? 0,
              decisionKind,
            });
            quotaDirty = true;

            await env.CONVERT_DB.prepare(
              'UPDATE conversion_jobs SET status = ?, r2_output_key = COALESCE(?, r2_output_key), output_bytes = COALESCE(?, output_bytes), duration_ms = ?, notes = ?, updated_at = ? WHERE id = ?'
            )
              .bind(
                'completed',
                persisted.r2OutputKey,
                persisted.outputBytes,
                elapsedMs,
                `Selesai di ${engineLabel} · Tersimpan di R2 (auto-hapus ${Math.round(retentionSeconds / 3600)} jam).`,
                new Date().toISOString(),
                job.jobId
              )
              .run();
          } else if (job.executionTier === 'cf_niche_container' && (env.NICHE_CONTAINER || poolAzureConfigured)) {
            const useAzurePrimary = Boolean(
              poolAzureConfigured &&
                poolAzureUrl &&
                (cfPoolFullOverflow || preDecision?.primary === 'azure_worker')
            );
            const decisionKind: HybridDecisionKind = cfPoolFullOverflow
              ? 'overflow_to_azure'
              : preDecision?.decisionKind || 'smart_rotation';
            let usedProvider: FfmpegEngineTarget = 'cf_container';
            let nicheJson: { uploadedToR2?: boolean; outputBase64?: string; outputBytes?: number };
            let engineLabel = '';

            const runCfNiche = async () => {
              if (!env.NICHE_CONTAINER) {
                throw new Error('Cloudflare SpecializedNicheContainer tidak tersedia.');
              }
              const poolName = resolveSafeCloudflarePoolName('niche', leasedPoolName, leasedSlotIndex);
              const nicheStub = env.NICHE_CONTAINER.get(env.NICHE_CONTAINER.idFromName(poolName));
              const nicheRes = await nicheStub.fetch('http://container/convert', {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/json',
                  'X-VZ-Internal-Container': '1',
                },
                body: JSON.stringify({
                  ...job,
                  ...(base64Input ? { base64Input } : {}),
                  ...(inputStreamUrl ? { inputStreamUrl, presignedInputUrl: inputStreamUrl } : {}),
                  directStreamResponse: true,
                }),
              });
              if (!nicheRes.ok) {
                const errBody = (await nicheRes.json().catch(() => ({}))) as { error?: string };
                throw new Error(
                  errBody.error
                    ? `CF Niche Container (${poolName}): ${errBody.error}`
                    : `CF Niche Container (${poolName}) HTTP ${nicheRes.status}`
                );
              }
              usedProvider = 'cf_container';
              engineLabel = `Tier 4 SpecializedNicheContainer (${poolName}${usedWarmSlot ? ' · Warm Reuse' : ''} · sleep 45s)`;
              const streamed = await persistContainerResponseToR2({
                env,
                job,
                response: nicheRes,
                retentionSeconds,
              });
              return {
                uploadedToR2: streamed.r2Confirmed,
                outputBytes: streamed.outputBytes ?? undefined,
              };
            };

            if (useAzurePrimary && poolAzureUrl && env.MEDIA_WORKER_SECRET) {
              try {
                nicheJson = await invokeAzurePoolEndpoint({
                  endpointUrl: poolAzureUrl,
                  path: '/convert',
                  secret: env.MEDIA_WORKER_SECRET,
                  job,
                  base64Input,
                  inputStreamUrl,
                  outputStreamUrl,
                  appUrl: env.APP_URL,
                  timeoutMs,
                });
                usedProvider = 'azure_worker';
                engineLabel = `Azure Container Apps Niche (${poolAzureUrl.hostname} · ${decisionKind})`;
              } catch (azErr) {
                if (env.NICHE_CONTAINER) {
                  nicheJson = await runCfNiche();
                } else {
                  throw azErr;
                }
              }
            } else {
              try {
                nicheJson = await runCfNiche();
              } catch (cfErr) {
                if (poolAzureConfigured && poolAzureUrl && env.MEDIA_WORKER_SECRET) {
                  nicheJson = await invokeAzurePoolEndpoint({
                    endpointUrl: poolAzureUrl,
                    path: '/convert',
                    secret: env.MEDIA_WORKER_SECRET,
                    job,
                    base64Input,
                    inputStreamUrl,
                    outputStreamUrl,
                    appUrl: env.APP_URL,
                    timeoutMs,
                  });
                  usedProvider = 'azure_worker';
                  engineLabel = `Azure Container Apps Niche Failover (${poolAzureUrl.hostname})`;
                } else {
                  throw cfErr;
                }
              }
            }

            const persisted = await persistContainerOutputToR2({
              env,
              job,
              containerBody: nicheJson,
              retentionSeconds,
            });
            const elapsedMs = Math.max(1, Date.now() - startedAt);
            workerHybridQuotaGuard.recordJobUsage({
              poolKey: 'niche',
              provider: usedProvider,
              durationMs: elapsedMs,
              outputBytes: persisted.outputBytes ?? job.inputBytes ?? 0,
              decisionKind,
            });
            quotaDirty = true;

            await env.CONVERT_DB.prepare(
              'UPDATE conversion_jobs SET status = ?, r2_output_key = COALESCE(?, r2_output_key), output_bytes = COALESCE(?, output_bytes), duration_ms = ?, notes = ?, updated_at = ? WHERE id = ?'
            )
              .bind(
                'completed',
                persisted.r2OutputKey,
                persisted.outputBytes,
                elapsedMs,
                `Selesai di ${engineLabel} · Tersimpan sementara (auto-hapus ${formatRetentionDurationLabel(retentionSeconds, 'id')}).`,
                new Date().toISOString(),
                job.jobId
              )
              .run();
          }

          // Best-effort cleanup of temporary uploaded input binary once conversion succeeds
          if (safeInputKey && safeInputKey.startsWith('temp/inputs/') && env.CONVERT_TEMP_R2?.delete) {
            try {
              await env.CONVERT_TEMP_R2.delete(safeInputKey);
            } catch {
              // Cron job also cleans temp/* after retention window
            }
          }
          msg.ack();
        } catch (err) {
          const errMsg = err instanceof Error ? err.message : 'Cloud container conversion failed';
          const attempts = typeof msg.attempts === 'number' ? msg.attempts : 1;
          const shouldFail = attempts >= 2;
          try {
            await env.CONVERT_DB.prepare(
              'UPDATE conversion_jobs SET status = ?, assigned_slot = NULL, notes = ?, updated_at = ? WHERE id = ?'
            )
              .bind(
                shouldFail ? 'failed' : 'queued',
                `${shouldFail ? 'Konversi cloud gagal' : 'Percobaan ulang antrean cloud'}: ${errMsg.slice(0, 260)}`,
                new Date().toISOString(),
                job.jobId
              )
              .run();
          } catch {
            // Non-fatal DB log error
          }
          if (shouldFail) {
            msg.ack();
          } else {
            msg.retry({ delaySeconds: 5 });
          }
        } finally {
          if (poolKey && leaseAcquired) {
            await callPoolCoordinator(env, '/pool/release', {
              jobId: job.jobId,
              poolKey,
              durationMs: Math.max(500, Date.now() - startedAt),
            });
          }
        }
      })
    );

    if (quotaDirty) {
      await Promise.all([
        persistHybridQuotaToKv(env),
        persistWorkerCircuitToKv(env, cooldownSec),
      ]);
    }
  },

  /**
   * Cron Trigger (runs every 15 minutes via wrangler.toml) enforcing tiered dynamic retention
   * (1 hour for lightweight files <= 25 MB; 3 hours for heavy media/archives/RAW/CAD or > 25 MB)
   * on `vz-convert-temp` R2 bucket and D1 metadata so storage stays lean and private.
   */
  async scheduled(_controller: { cron: string; scheduledTime: number }, env: CfConvertEnv) {
    const maxRetentionSeconds = Math.max(300, Number(env.TEMP_RETENTION_SECONDS || DEFAULT_TEMP_RETENTION_SECONDS));
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const fallbackCutoffMs = nowMs - maxRetentionSeconds * 1000;
    const fallbackCutoffIso = new Date(fallbackCutoffMs).toISOString();
    const d1ExpiredKeys = new Set<string>();

    const activeInputKeysSnapshot = new Set<string>();
    if (env.CONVERT_DB) {
      await ensureD1Schema(env.CONVERT_DB);
      // 1. Collect & clear expired conversion jobs (honoring per-job 1h vs 3h `expires_at` + shared input refs)
      try {
        const expiredJobs = await env.CONVERT_DB.prepare(
          `SELECT id, r2_input_key, r2_output_key
           FROM conversion_jobs
           WHERE (r2_output_key IS NOT NULL OR r2_input_key IS NOT NULL)
             AND ((expires_at IS NOT NULL AND expires_at <= ?) OR (expires_at IS NULL AND created_at < ?))`
        )
          .bind(nowIso, fallbackCutoffIso)
          .all<{ id: string; r2_input_key?: string | null; r2_output_key?: string | null }>();
        const expiredIds = (expiredJobs.results || []).map((r) => String(r.id));
        const expiredInputCandidates = (expiredJobs.results || []).map((r) => r.r2_input_key);
        const stillActiveInputs = await findActiveSharedR2InputKeys(
          env.CONVERT_DB,
          expiredInputCandidates,
          expiredIds,
          nowIso
        );
        for (const k of stillActiveInputs) activeInputKeysSnapshot.add(k);

        for (const row of expiredJobs.results || []) {
          const deletableForRow = selectDeletableR2Keys(
            [row.r2_input_key, row.r2_output_key],
            stillActiveInputs
          );
          for (const key of deletableForRow) {
            d1ExpiredKeys.add(key);
          }
        }
      } catch {
        // Continue with UPDATE cleanup below
      }

      // 2. Collect & delete expired shared_files (honoring 1h vs 3h `expires_at`)
      try {
        const expiredShares = await env.CONVERT_DB.prepare(
          'SELECT r2_key FROM shared_files WHERE expires_at <= ?'
        )
          .bind(nowIso)
          .all<{ r2_key?: string | null }>();
        for (const row of expiredShares.results || []) {
          const safeKey = sanitizeR2ObjectKey(row.r2_key);
          if (safeKey && safeKey.startsWith('temp/')) {
            d1ExpiredKeys.add(safeKey);
          }
        }
      } catch {
        // Ignore
      }

      await env.CONVERT_DB.prepare(
        `UPDATE conversion_jobs
         SET r2_input_key = NULL, r2_output_key = NULL, updated_at = ?
         WHERE (r2_output_key IS NOT NULL OR r2_input_key IS NOT NULL)
           AND ((expires_at IS NOT NULL AND expires_at <= ?) OR (expires_at IS NULL AND created_at < ?))`
      )
        .bind(nowIso, nowIso, fallbackCutoffIso)
        .run();
      await env.CONVERT_DB.prepare('DELETE FROM shared_files WHERE expires_at <= ?')
        .bind(nowIso)
        .run();
    }

    if (env.CONVERT_TEMP_R2.delete && d1ExpiredKeys.size > 0) {
      const keysArr = Array.from(d1ExpiredKeys);
      for (let i = 0; i < keysArr.length; i += 100) {
        try {
          await env.CONVERT_TEMP_R2.delete(keysArr.slice(i, i + 100));
        } catch {
          // Continue sweeping remaining objects
        }
      }
    }

    // 3. Sweep remaining R2 temp/* objects using per-object customMetadata.expiresAt (1h vs 3h) or fallback 3h
    if (env.CONVERT_TEMP_R2.list && env.CONVERT_TEMP_R2.delete) {
      let cursor: string | undefined;
      do {
        const listed = await env.CONVERT_TEMP_R2.list({
          prefix: 'temp/',
          cursor,
          include: ['customMetadata'],
        });
        const expiredKeys = listed.objects
          .filter((obj) => {
            if (activeInputKeysSnapshot.has(obj.key)) return false;
            const metaExp = obj.customMetadata?.expiresAt;
            if (metaExp) {
              const parsedExp = Date.parse(metaExp);
              if (Number.isFinite(parsedExp)) {
                return parsedExp <= nowMs;
              }
            }
            return new Date(obj.uploaded).getTime() < fallbackCutoffMs;
          })
          .map((obj) => obj.key);
        if (expiredKeys.length > 0) {
          await env.CONVERT_TEMP_R2.delete(expiredKeys);
        }
        cursor = listed.truncated ? listed.cursor : undefined;
      } while (cursor);
    }
  },
};
