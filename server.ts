/**
 * VZ Convert (convert.vz.gay) — Local Development & Node.js Express Server.
 * Mirrors the exact REST v1 API surface, dynamic SEO HTML injection, Galbay SSO verification,
 * and 3-Tier conversion routing implemented in `/cloudflare/worker-convert.ts` for Cloudflare Workers Paid.
 */
import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import express from 'express';
import { createServer as createViteServer } from 'vite';
import { mountStudioBackendAndWebSockets } from './src/utils/studioServerRoutes';
import {
  ALL_FORMATS,
  FORMAT_CATEGORIES,
  getFormatSpec,
  normalizeExtension,
  resolveDynamicSeoMeta,
  resolveExecutionTier,
} from './src/data/formats';
import type {
  ContainerPoolKey,
  EcosystemSourceApp,
  FfmpegEngineTarget,
  JobPriorityTier,
  OcrLanguageCode,
  PendingGuestClaimSummary,
  ServerConversionJob,
  ShareLinkRecord,
  SystemCapabilitiesResponse,
} from './src/types/converter';
import {
  CONTAINER_POOL_CONFIGS,
  ContainerPoolCoordinator,
  resolvePoolKeyForJob,
} from './src/utils/containerPoolScheduler';
import type { AuthSessionUser } from './src/types/converter';
import {
  buildAuthSessionSetCookieHeader,
  buildClearAuthSessionCookieHeader,
  buildClearGuestSessionCookieHeader,
  buildContentSecurityPolicyHeader,
  buildGuestSessionSetCookieHeader,
  buildInternalUserSummaryPayload,
  buildSafeTempR2InputKey,
  buildSafeTempR2OutputKey,
  canActorAccessConversionJob,
  computeAuthCookieMaxAgeSeconds,
  createSignedGuestSessionCookieValue,
  DEFAULT_VZ_ACCOUNTS_ISSUER,
  doesDualIdentityOwnRecord,
  evictSessionCacheByBearer,
  extractVerifiedGuestSessionId,
  isAllowedVzOrigin,
  parseCookieHeader,
  PKCE_COOKIE_TTL_SECONDS,
  resolveEffectiveAuthHeader,
  resolveSurfaceCookieName,
  resolveSurfacePkceCookieName,
  revokeVzAccountsAccessToken,
  sanitizeR2ObjectKey,
  sealAuthSessionCookieValue,
  sealPkceTransactionCookieValue,
  timingSafeStringEqual,
  unsealPkceTransactionCookieValue,
  validateConfiguredMediaWorkerUrl,
  verifyAdminAccess,
  verifyHmacSha256Hex,
  verifyMutationCsrfGuard,
  verifyVzAccountsBearerToken,
  type AuthSurfaceScope,
  type AuthVerifyOptions,
} from './src/utils/vzAuthVerify';
import {
  buildVzAuthorizeUrl,
  DEFAULT_VZ_MYACCOUNT_URL,
  DEFAULT_VZ_OIDC_CLIENT_ID,
  generatePkceCodeVerifier,
  generateRandomBase64Url,
  sanitizeSsoReturnTo,
} from './src/utils/vzAccountsClient';
import { APP_VERSION } from './src/data/i18n';
import {
  buildHumansTxt,
  buildLlmsFullText,
  buildLlmsSummaryText,
  buildRobotsTxt,
  buildSitemapXml,
  renderAdaptiveMonogramSvg,
  renderDynamicOgCardSvg,
} from './src/utils/seoAndCrawlerAssets';
import { convertTabularData } from './src/utils/tabularEngine';
import { markdownToStandaloneHtml, markdownToPlainText } from './src/utils/documentEngine';
import { resolveQuotaPolicy, validateFileAgainstQuota } from './src/utils/quotaConfig';
import {
  buildShareR2ObjectKey,
  buildShareUrls,
  DEFAULT_R2_CDN_DOMAIN,
  extractShareTokenFromPath,
  generateUrlSafeShareToken,
  isShareExpired,
  isValidShareToken,
  MAX_BROWSER_SHARE_UPLOAD_BYTES,
  normalizeR2CdnBaseUrl,
  sanitizeShareFileName,
} from './src/utils/shareLinkConfig';
import {
  evaluateR2SourceReuse,
  normalizeReusableJobId,
  normalizeSha256Hex,
  selectDeletableR2Keys,
} from './src/utils/r2SourceReuse';
import {
  formatRetentionDurationLabel,
  resolveDynamicRetentionPolicy,
} from './src/utils/retentionPolicy';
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
} from './src/utils/ffmpegRouter';
import {
  resolveHybridQuotaConfig,
  SmartQuotaEgressGuard,
} from './src/utils/hybridQuotaGuard';
import {
  createSignedUploadSessionToken,
  DEFAULT_MULTIPART_CHUNK_BYTES,
  verifySignedUploadSessionToken,
} from './src/utils/r2MultipartAndStream';
import { handleDocumentTranslateRequest } from './src/utils/serverTranslateHandler';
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
} from './src/utils/remoteUrlIngestion';
import { inspectVzOrZipArchive } from './src/utils/vzPackageEngine';
import { getSupportedTargets } from './src/data/formats';

const PORT = Number(process.env.PORT || 3000);
const IS_PROD = process.env.NODE_ENV === 'production';
const TEMP_RETENTION_SECONDS = Math.max(
  300,
  Number(process.env.TEMP_RETENTION_SECONDS || 10_800)
); // Strict 3-hour (180-minute) server R2 file retention
const TEMP_FILE_RETENTION_MS = TEMP_RETENTION_SECONDS * 1000;
const ffmpegRouterState = createInitialRouterState();
const devPoolCoordinator = new ContainerPoolCoordinator();
const devHybridQuotaGuard = new SmartQuotaEgressGuard(resolveHybridQuotaConfig(process.env));
const devActiveTimers = new Map<string, ReturnType<typeof setTimeout>>();

function getDevConfiguredAzurePools(): Record<ContainerPoolKey, boolean> {
  const hasSecret = Boolean(process.env.MEDIA_WORKER_SECRET);
  return {
    office: Boolean(hasSecret && validateConfiguredMediaWorkerUrl(process.env.AZURE_OFFICE_WORKER_URL, !IS_PROD)),
    asset: Boolean(hasSecret && validateConfiguredMediaWorkerUrl(process.env.AZURE_ASSET_WORKER_URL, !IS_PROD)),
    media: Boolean(hasSecret && validateConfiguredMediaWorkerUrl(process.env.MEDIA_WORKER_URL, !IS_PROD)),
    niche: Boolean(hasSecret && validateConfiguredMediaWorkerUrl(process.env.AZURE_NICHE_WORKER_URL, !IS_PROD)),
  };
}

function pumpDevPool(poolKey: ContainerPoolKey) {
  devPoolCoordinator.configureHybridPools(getDevConfiguredAzurePools());
  const cfg = CONTAINER_POOL_CONFIGS[poolKey];
  const effectiveMax = devPoolCoordinator.getEffectiveMaxSlots(poolKey);
  // Collect all queued jobs belonging to this pool and try to acquire up to effectiveMax concurrently
  const queuedCandidates = jobsStore.filter(
    (j) => j.status === 'queued' && (j.poolKey || resolvePoolKeyForJob(j.executionTier, j.sourceFormat)) === poolKey
  );

  for (const job of queuedCandidates) {
    const priorityTier: JobPriorityTier = job.priorityTier === 'sso_priority' ? 'sso_priority' : 'standard';
    const lease = devPoolCoordinator.acquireSlot({
      jobId: job.id,
      poolKey,
      priorityTier,
      inputBytes: job.inputBytes,
    });
    if (!lease.acquired || !lease.slotIndex || !lease.poolName) {
      job.notes = `Antrean #${lease.queuePosition ?? 1} dari ${lease.totalWaitingInPool} (${cfg.label.id} penuh ${effectiveMax}/${effectiveMax}) · Estimasi ~${lease.etaSeconds} dtk`;
      job.updatedAt = new Date().toISOString();
      continue;
    }

    const startedAt = Date.now();
    const jobRetentionLabel = formatRetentionDurationLabel(job.retentionSeconds ?? TEMP_RETENTION_SECONDS, 'id');
    job.status = 'processing';
    job.assignedSlot = lease.slotIndex;
    job.notes = `Diproses di ${lease.poolName} (${lease.usedWarmSlot ? 'Warm Reuse · 0s cold-start' : 'Slot baru aktif'}) · Auto-hapus server ${jobRetentionLabel}`;
    job.updatedAt = new Date().toISOString();

    const simDurationMs = poolKey === 'media' || poolKey === 'niche' ? 4200 : 2800;
    const timer = setTimeout(() => {
      devActiveTimers.delete(job.id);
      const elapsed = Math.max(500, Date.now() - startedAt);
      devPoolCoordinator.releaseSlot({
        jobId: job.id,
        poolKey,
        durationMs: elapsed,
      });
      if (job.status === 'processing') {
        job.status = 'offloaded';
        job.durationMs = elapsed;
        job.notes = `Dijadwalkan & selesai di ${lease.poolName}${lease.usedWarmSlot ? ' (Warm Reuse)' : ''} · Mode preview lokal (auto-hapus server ${jobRetentionLabel}).`;
        job.updatedAt = new Date().toISOString();
        devHybridQuotaGuard.recordJobUsage({
          poolKey,
          provider: 'cf_container',
          durationMs: elapsed,
          outputBytes: job.outputBytes || job.inputBytes || 0,
          decisionKind: poolKey === 'media' || poolKey === 'niche' ? 'smart_rotation' : 'cf_primary',
        });
      }
      // Immediately hand off this now-warm slot to the next waiting job in priority order!
      pumpDevPool(poolKey);
    }, simDurationMs);
    devActiveTimers.set(job.id, timer);
  }
}

function getAdminEmailsConfig(): string {
  return process.env.ADMIN_EMAILS || '';
}

function getFfmpegRouterEnvConfig() {
  const defaultMode = parseFfmpegRoutingMode(process.env.FFMPEG_ROUTING_MODE);
  const cooldownSeconds = parsePositiveInt(
    process.env.FFMPEG_CIRCUIT_COOLDOWN_SECONDS,
    DEFAULT_FFMPEG_CIRCUIT_COOLDOWN_SEC,
    30,
    3600
  );
  const requestTimeoutMs = parsePositiveInt(
    process.env.FFMPEG_REQUEST_TIMEOUT_MS,
    DEFAULT_FFMPEG_REQUEST_TIMEOUT_MS,
    1000,
    120_000
  );
  const mediaUrl = validateConfiguredMediaWorkerUrl(process.env.MEDIA_WORKER_URL, !IS_PROD);
  const azureConfigured = Boolean(mediaUrl && process.env.MEDIA_WORKER_SECRET);
  // Cloudflare MediaFfmpegContainer is always bound natively in wrangler.toml (available in dev simulation & CF prod)
  const cfConfigured = true;
  return {
    defaultMode,
    cooldownSeconds,
    requestTimeoutMs,
    mediaUrl,
    azureConfigured,
    cfConfigured,
  };
}
const ALLOWED_SOURCE_APPS: EcosystemSourceApp[] = [
  'portal',
  'vz-desk',
  'vz-builder',
  'vz-work',
  'vz-files',
];

const ALLOWED_OCR_LANGS: ReadonlySet<OcrLanguageCode> = new Set([
  'ind+eng',
  'ind',
  'eng',
  'jpn',
  'ara',
  'chi_sim',
]);

const devR2InputMetaStore = new Map<string, { sizeBytes: number; sha256: string; expiresAt: string }>();

function getDevActiveSharedInputKeys(excludeJobIds: ReadonlyArray<string>, nowMs: number): Set<string> {
  const excluded = new Set(excludeJobIds);
  const active = new Set<string>();
  for (const j of jobsStore) {
    if (excluded.has(j.id)) continue;
    if (!j.r2InputKey) continue;
    const expMs = j.expiresAt ? Date.parse(j.expiresAt) : Number.POSITIVE_INFINITY;
    if (!Number.isFinite(expMs) || expMs > nowMs) {
      active.add(j.r2InputKey);
    }
  }
  return active;
}

function redactGuestJob(job: ServerConversionJob): ServerConversionJob {
  return {
    ...job,
    actorEmail: null,
    r2InputKey: null,
    r2OutputKey: null,
    sourceSha256: null,
  };
}

function resolveServerAuthOptions(): AuthVerifyOptions {
  return {
    accountsIssuer: process.env.VZ_ACCOUNTS_ISSUER || process.env.AUTH0_DOMAIN || DEFAULT_VZ_ACCOUNTS_ISSUER,
    expectedAudience: process.env.VZ_OIDC_CLIENT_ID || process.env.AUTH0_AUDIENCE || DEFAULT_VZ_OIDC_CLIENT_ID,
    internalRpcSecret: process.env.INTERNAL_RPC_SECRET,
    adminEmails: getAdminEmailsConfig(),
    allowLocalDevFallback: !IS_PROD,
  };
}

const EPHEMERAL_DEV_SESSION_SECRET = crypto.randomBytes(32).toString('hex');

function getServerGuestCookieSecret(): string {
  return (
    process.env.SESSION_SECRET ||
    process.env.CALLBACK_HMAC_SECRET ||
    process.env.MEDIA_WORKER_SECRET ||
    process.env.INTERNAL_RPC_SECRET ||
    process.env.VZ_ECOSYSTEM_SHARED_SECRET ||
    EPHEMERAL_DEV_SESSION_SECRET
  );
}

function resolveExpressAuthSurface(req: express.Request): AuthSurfaceScope {
  const qSurface = String(req.query.surface || (req.body as { surface?: string } | undefined)?.surface || '')
    .trim()
    .toLowerCase();
  if (qSurface === 'photo') return 'photo';
  const host = String(req.hostname || '').toLowerCase();
  if (host === 'photo.vz.gay' || host === 'photos.vz.gay') return 'photo';
  return 'studio';
}

function isSecureExpressReq(req: express.Request): boolean {
  const fwd = String(req.headers['x-forwarded-proto'] || '').trim().toLowerCase();
  if (fwd) return fwd === 'https';
  return req.secure || req.protocol === 'https';
}

async function resolveExpressAuthHeader(
  req: express.Request,
  cookieName?: string
): Promise<{ authHeader: string | null; source: 'header' | 'cookie' | 'none' }> {
  return resolveEffectiveAuthHeader(
    req.headers.authorization,
    req.headers.cookie,
    getServerGuestCookieSecret(),
    cookieName
  );
}

async function resolveExpressGuestSession(
  req: express.Request,
  res: express.Response,
  createIfMissing: boolean
): Promise<string | null> {
  const secret = getServerGuestCookieSecret();
  const existing = await extractVerifiedGuestSessionId(req.headers.cookie, secret);
  if (existing) return existing;
  if (!createIfMissing) return null;
  const created = await createSignedGuestSessionCookieValue(secret);
  res.setHeader(
    'Set-Cookie',
    buildGuestSessionSetCookieHeader(created.cookieValue, { isSecure: isSecureExpressReq(req) })
  );
  return created.guestSessionId;
}

function getPendingGuestClaimSummaryDev(guestSessionId: string | null): PendingGuestClaimSummary {
  if (!guestSessionId) {
    return { count: 0, sampleFileNames: [], jobIds: [] };
  }
  const matching = jobsStore.filter(
    (j) =>
      j.guestSessionId === guestSessionId &&
      !j.actorSub &&
      j.actorEmail === null &&
      j.sourceApp === 'portal'
  );
  return {
    count: matching.length,
    sampleFileNames: matching.slice(0, 3).map((j) => j.inputFileName),
    jobIds: matching.map((j) => j.id),
  };
}

function backfillLegacyAuth0JobsDev(session: AuthSessionUser): number {
  if (!session.isAuthenticated || !session.sub) return 0;
  let newlyRecovered = 0;
  let legacyLinked = 0;
  const nowIso = new Date().toISOString();

  for (const job of jobsStore) {
    const owned = doesDualIdentityOwnRecord(job, {
      sub: session.sub,
      legacyAuth0Sub: session.legacyAuth0Sub,
      primaryEmail: session.email,
      vzMail: session.vzMail,
      verifiedEmails: session.verifiedEmails,
      emailVerified: session.emailVerified,
    });
    if (!owned) continue;
    if (job.actorSub !== session.sub) {
      if (!job.actorLegacySub) {
        job.actorLegacySub = job.actorSub || session.legacyAuth0Sub || null;
      }
      job.actorSub = session.sub;
      job.actorEmail = job.actorEmail || session.email || null;
      job.guestSessionId = null;
      job.updatedAt = nowIso;
      newlyRecovered += 1;
    }
    if (job.actorLegacySub) {
      legacyLinked += 1;
    }
  }

  return newlyRecovered > 0 ? newlyRecovered : session.hasLegacyAuth0Link ? legacyLinked : 0;
}

function redactGuestJobDual(job: ServerConversionJob): ServerConversionJob {
  return {
    ...redactGuestJob(job),
    actorSub: null,
    actorLegacySub: null,
    guestSessionId: null,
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

// In-memory job store mirroring D1 `conversion_jobs` table during local/preview runtime
const jobsStore: ServerConversionJob[] = [
  {
    id: 'vzc_seed_legacy01',
    sourceApp: 'portal',
    actorSub: 'auth0|local-preview-member',
    actorLegacySub: 'auth0|local-preview-member',
    actorEmail: 'legacy-member@vz.gay',
    guestSessionId: null,
    inputFileName: 'arsip-akun-lama-2025.pdf',
    sourceFormat: 'docx',
    targetFormat: 'pdf',
    inputBytes: 318_920,
    outputBytes: 294_110,
    executionTier: 'cf_container',
    status: 'completed',
    priorityTier: 'sso_priority',
    ocrEnabled: false,
    ocrLanguage: null,
    r2InputKey: null,
    r2OutputKey: null,
    durationMs: 980,
    notes: 'Riwayat Akun VZ Lama · Pulih otomatis ke Akun VZ',
    expiresAt: null,
    createdAt: new Date(Date.now() - 3 * 24 * 60 * 60_000).toISOString(),
    updatedAt: new Date(Date.now() - 3 * 24 * 60 * 60_000).toISOString(),
  },
  {
    id: 'vzc_seed_desk01',
    sourceApp: 'vz-desk',
    actorEmail: 'studio@vz.gay',
    guestSessionId: null,
    inputFileName: 'laporan-tahunan-2026.vzdoc',
    sourceFormat: 'vzdoc',
    targetFormat: 'pdf',
    inputBytes: 428_160,
    outputBytes: 612_400,
    executionTier: 'cf_container',
    status: 'completed',
    ocrEnabled: false,
    ocrLanguage: null,
    r2InputKey: 'desk/exports/laporan-tahunan-2026.vzdoc',
    r2OutputKey: 'temp/vzc_seed_desk01/laporan-tahunan-2026.pdf',
    durationMs: 1420,
    notes: 'Service Binding RPC (ConverterRPC) · LibreOffice Container · Auto-hapus server 3 jam',
    expiresAt: new Date(Date.now() + 132 * 60_000).toISOString(),
    createdAt: new Date(Date.now() - 48 * 60_000).toISOString(),
    updatedAt: new Date(Date.now() - 47 * 60_000).toISOString(),
  },
  {
    id: 'vzc_seed_bldr02',
    sourceApp: 'vz-builder',
    actorEmail: 'merchant@business.vz.gay',
    guestSessionId: null,
    inputFileName: 'katalog-produk-q4.xlsx',
    sourceFormat: 'xlsx',
    targetFormat: 'json',
    inputBytes: 184_320,
    outputBytes: 96_210,
    executionTier: 'cf_worker',
    status: 'completed',
    r2InputKey: 'builder/catalogs/katalog-produk-q4.xlsx',
    r2OutputKey: 'temp/vzc_seed_bldr02/katalog-produk-q4.json',
    durationMs: 64,
    notes: 'Next.js Route Handler Proxy · Shared R2 (vzbuilder-media)',
    createdAt: new Date(Date.now() - 25 * 60_000).toISOString(),
    updatedAt: new Date(Date.now() - 25 * 60_000).toISOString(),
  },
  {
    id: 'vzc_seed_work03',
    sourceApp: 'vz-work',
    actorEmail: 'hr-ops@work.vz.gay',
    guestSessionId: null,
    inputFileName: 'rekap-kehadiran-divisi.csv',
    sourceFormat: 'csv',
    targetFormat: 'xlsx',
    inputBytes: 52_400,
    outputBytes: 41_890,
    executionTier: 'browser_edge',
    status: 'completed',
    r2InputKey: null,
    r2OutputKey: null,
    durationMs: 38,
    notes: 'REST API v1 Contract Preview · Siap integrasi Angular work.vz.gay',
    createdAt: new Date(Date.now() - 9 * 60_000).toISOString(),
    updatedAt: new Date(Date.now() - 9 * 60_000).toISOString(),
  },
];

interface AbuseReportRecord {
  id: string;
  category: string;
  reporterEmail: string;
  referenceUrl: string;
  details: string;
  createdAt: string;
}

const abuseReports: AbuseReportRecord[] = [];

interface LocalShareStoreEntry {
  token: string;
  jobId: string | null;
  actorEmail: string | null;
  fileName: string;
  sourceFormat: string | null;
  targetFormat: string | null;
  mimeType: string;
  sizeBytes: number;
  sha256: string | null;
  r2Key: string;
  revokeHash: string;
  downloadsCount: number;
  retentionSeconds: number;
  timerOrigin: 'server_job' | 'share_upload';
  fileLandedAt: string;
  createdAt: string;
  expiresAt: string;
  bytes: Buffer;
}

const shareStore = new Map<string, LocalShareStoreEntry>();

function sha256HexNode(input: string): string {
  return crypto.createHash('sha256').update(input).digest('hex');
}

function purgeExpiredShares() {
  const nowMs = Date.now();
  for (const [tok, entry] of shareStore.entries()) {
    if (isShareExpired(entry.expiresAt, nowMs)) {
      shareStore.delete(tok);
    }
  }
}

function formatShareResponse(
  entry: LocalShareStoreEntry,
  req: express.Request,
  includeRevokeToken?: string
): ShareLinkRecord {
  const proto = (req.headers['x-forwarded-proto'] as string) || req.protocol || 'http';
  const host = req.get('host') || `localhost:${PORT}`;
  const appOrigin = `${proto}://${host}`;
  const cdnBase = normalizeR2CdnBaseUrl(process.env.R2_CDN_URL);
  const cdnDomain = new URL(cdnBase).hostname || DEFAULT_R2_CDN_DOMAIN;
  const urls = buildShareUrls({
    appOrigin,
    r2CdnUrl: cdnBase,
    token: entry.token,
    r2Key: entry.r2Key,
  });
  return {
    token: entry.token,
    jobId: entry.jobId,
    fileName: entry.fileName,
    sourceFormat: entry.sourceFormat,
    targetFormat: entry.targetFormat,
    mimeType: entry.mimeType,
    sizeBytes: entry.sizeBytes,
    sha256: entry.sha256,
    r2Key: entry.r2Key,
    shareUrl: urls.shareUrl,
    downloadUrl: urls.downloadUrl,
    cdnDirectUrl: urls.cdnDirectUrl,
    cdnEnabled: Boolean(process.env.R2_CDN_URL || DEFAULT_R2_CDN_DOMAIN),
    cdnDomain,
    downloadsCount: entry.downloadsCount,
    retentionSeconds: entry.retentionSeconds,
    timerOrigin: entry.timerOrigin,
    fileLandedAt: entry.fileLandedAt,
    createdAt: entry.createdAt,
    expiresAt: entry.expiresAt,
    ...(includeRevokeToken ? { revokeToken: includeRevokeToken } : {}),
  };
}

// Simple sliding-window rate limiter for API mutations
const rateBucket = new Map<string, { count: number; resetAt: number }>();
function checkRateLimit(key: string, maxRequests = 60, windowMs = 60_000): boolean {
  const now = Date.now();
  const current = rateBucket.get(key);
  if (!current || now > current.resetAt) {
    rateBucket.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  if (current.count >= maxRequests) {
    return false;
  }
  current.count += 1;
  return true;
}

function escapeHtmlAttr(val: string): string {
  return val
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function injectDynamicSeoIntoHtml(html: string, pathname: string): string {
  const seo = resolveDynamicSeoMeta(pathname);
  const titleSafe = escapeHtmlAttr(seo.title);
  const descSafe = escapeHtmlAttr(seo.description);
  const ogImgSafe = escapeHtmlAttr(seo.ogImageUrl);
  const canonicalUrl = `https://convert.vz.gay${seo.canonicalPath === '/' ? '/' : seo.canonicalPath}`;

  return html
    .replace(/<title>[\s\S]*?<\/title>/i, `<title>${titleSafe}</title>`)
    .replace(
      /<meta\s+name="description"\s+content="[^"]*"\s*\/?>/i,
      `<meta name="description" content="${descSafe}" />`
    )
    .replace(
      /<meta\s+property="og:title"\s+content="[^"]*"\s*\/?>/i,
      `<meta property="og:title" content="${titleSafe}" />`
    )
    .replace(
      /<meta\s+property="og:description"\s+content="[^"]*"\s*\/?>/i,
      `<meta property="og:description" content="${descSafe}" />`
    )
    .replace(
      /<meta\s+property="og:url"\s+content="[^"]*"\s*\/?>/i,
      `<meta property="og:url" content="${canonicalUrl}" />`
    )
    .replace(
      /<meta\s+property="og:image"\s+content="[^"]*"\s*\/?>/i,
      `<meta property="og:image" content="${ogImgSafe}" />`
    )
    .replace(
      /<meta\s+property="og:image:secure_url"\s+content="[^"]*"\s*\/?>/i,
      `<meta property="og:image:secure_url" content="${ogImgSafe}" />`
    )
    .replace(
      /<meta\s+name="twitter:title"\s+content="[^"]*"\s*\/?>/i,
      `<meta name="twitter:title" content="${titleSafe}" />`
    )
    .replace(
      /<meta\s+name="twitter:description"\s+content="[^"]*"\s*\/?>/i,
      `<meta name="twitter:description" content="${descSafe}" />`
    )
    .replace(
      /<meta\s+name="twitter:url"\s+content="[^"]*"\s*\/?>/i,
      `<meta name="twitter:url" content="${canonicalUrl}" />`
    )
    .replace(
      /<meta\s+name="twitter:image"\s+content="[^"]*"\s*\/?>/i,
      `<meta name="twitter:image" content="${ogImgSafe}" />`
    )
    .replace(
      /<link\s+rel="canonical"\s+href="[^"]*"\s*\/?>/i,
      `<link rel="canonical" href="${canonicalUrl}" />`
    );
}

function purgeExpiredTempReferences() {
  const now = Date.now();
  for (const job of jobsStore) {
    if (job.expiresAt && job.r2OutputKey && new Date(job.expiresAt).getTime() <= now) {
      job.r2OutputKey = null;
      job.notes = `${job.notes ? `${job.notes} · ` : ''}Berkas sementara otomatis dihapus (retensi ${Math.round(TEMP_RETENTION_SECONDS / 3600)} jam selesai).`;
    }
  }
}

function buildCapabilities(): SystemCapabilitiesResponse {
  const mediaWorkerUrl = validateConfiguredMediaWorkerUrl(process.env.MEDIA_WORKER_URL, !IS_PROD);
  return {
    service: 'vz-converter',
    domain: 'convert.vz.gay',
    version: APP_VERSION,
    runtime: 'node-express-dev',
    retentionMinutes: Math.round(TEMP_RETENTION_SECONDS / 60),
    totalFormats: ALL_FORMATS.length,
    totalCategories: FORMAT_CATEGORIES.length,
    tiers: {
      tier1EdgeWasm: {
        enabled: true,
        maxInputMb: 25,
        cpuLimitSec: 30,
      },
      tier2CfContainer: {
        enabled: true,
        engines: [
          'OfficeContainer (basic 1 GiB · LibreOffice nogui + Pandoc + DjVu)',
          'AssetRawArchiveContainer (lite 256 MiB · ImageMagick + LibRaw + librsvg2 + fontforge-nox + 7-Zip/unar)',
        ],
        ocrEngines: ['Tesseract OCR (ind+eng/jpn/ara/chi_sim)', 'OCRmyPDF Searchable Layer'],
        configured: Boolean(process.env.CF_CONTAINER_BRIDGE_URL),
      },
      tier3MediaWorker: {
        enabled: true,
        configured: Boolean(mediaWorkerUrl),
        provider: mediaWorkerUrl ? `External HTTP Worker (${mediaWorkerUrl.hostname})` : 'Cloudflare MediaFfmpegContainer (standard-2) + Optional Azure Fallback',
      },
      tier4SpecializedNiche: {
        enabled: true,
        configured: true,
        instanceType: 'standard-1 (1/2 vCPU · 4 GiB RAM · 8 GB Disk)',
        scaleToZero: 'sleep 1m · max_instances 2',
        engines: [
          'Calibre (Kindle/Legacy E-book: MOBI, AZW3, LIT, LRF, PDB, CHM)',
          'Inkscape (Proprietary Vector: CDR, VSD, AI, EMF, WMF)',
          'GNU LibreDWG + Python ezdxf/matplotlib (CAD: DWG, DXF, DGN)',
        ],
      },
      optionalCloudConvertApi: {
        configured: Boolean(process.env.CLOUDCONVERT_API_KEY),
        freeCreditsPerDay: 10,
        paidStartUsd: 9,
      },
    },
    bindings: {
      d1: true,
      r2: true,
      kv: true,
      queues: true,
      durableObjects: true,
      cronRetentionCleanup: `*/15 * * * * (auto-purge R2 temp > ${Math.round(TEMP_RETENTION_SECONDS / 60)}m)`,
      serviceBindings: ['ConverterRPC (desk.vz.gay)', 'VZ_CONVERT_SERVICE (builder.vz.gay)', 'REST v1 (work.vz.gay)'],
    },
    r2CdnDomain: new URL(normalizeR2CdnBaseUrl(process.env.R2_CDN_URL)).hostname,
    accountsIssuer: process.env.VZ_ACCOUNTS_ISSUER || DEFAULT_VZ_ACCOUNTS_ISSUER,
    oidcClientId: process.env.VZ_OIDC_CLIENT_ID || 'vzconvert',
    oidcConfigured: true,
  };
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.use(
    express.json({
      limit: '12mb',
      verify: (req, _res, buf) => {
        (req as express.Request & { rawBody?: string }).rawBody = buf.toString('utf8');
      },
    })
  );
  app.use((err: unknown, _req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (err && typeof err === 'object' && 'type' in err && (err as { type?: string }).type === 'entity.parse.failed') {
      res.status(400).json({ error: 'Format body JSON tidak valid.' });
      return;
    }
    next(err);
  });

  // Security headers, CSP, HSTS, CSRF/Origin guard & strict *.vz.gay CORS policy
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    res.setHeader('Content-Security-Policy', buildContentSecurityPolicyHeader(!IS_PROD));

    const origin = req.headers.origin;
    if (origin && isAllowedVzOrigin(origin, !IS_PROD)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
      res.setHeader(
        'Access-Control-Allow-Headers',
        'Authorization, Content-Type, X-Requested-With, X-VZ-Source-App, X-VZ-Signature, X-VZ-Admin-Secret, X-VZ-FFmpeg-Mode, X-VZ-File-Name, X-VZ-Source-Format, X-VZ-Target-Format, X-VZ-SHA256, X-VZ-Revoke-Token'
      );
    }

    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }

    if (req.path.startsWith('/api/')) {
      const csrfCheck = verifyMutationCsrfGuard({
        method: req.method,
        originHeader: typeof req.headers.origin === 'string' ? req.headers.origin : null,
        requestedWithHeader: typeof req.headers['x-requested-with'] === 'string' ? req.headers['x-requested-with'] : null,
        hostHeader: (req.headers['x-forwarded-host'] as string) || req.get('host') || null,
        allowLocalDev: !IS_PROD,
      });
      if (!csrfCheck.allowed) {
        res.status(403).json({ error: csrfCheck.reason || 'Permintaan lintas-situs ditolak.' });
        return;
      }
    }

    next();
  });

  // ── Adaptive Monogram Icon & Dynamic OpenGraph Card (1200×630) ─────────
  app.get('/api/icon', (req, res) => {
    const size = Number(req.query.size || 64);
    const svg = renderAdaptiveMonogramSvg(size);
    res.setHeader('Content-Type', 'image/svg+xml; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.send(svg);
  });

  app.get('/api/og', (req, res) => {
    const pathname = typeof req.query.path === 'string' ? req.query.path : '/';
    const from = typeof req.query.from === 'string' ? req.query.from : null;
    const to = typeof req.query.to === 'string' ? req.query.to : null;
    const view = typeof req.query.view === 'string' ? req.query.view : null;
    const svg = renderDynamicOgCardSvg({ pathname, from, to, view });
    res.setHeader('Content-Type', 'image/svg+xml; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.send(svg);
  });

  // ── AI Crawler & SEO Manifests (llms.txt, llms-full, llvm, llvm-full) ──
  app.get(['/llms.txt', '/llvm.txt', '/llvm'], (_req, res) => {
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.send(buildLlmsSummaryText());
  });

  app.get(['/llms-full.txt', '/llms-full', '/llvm-full.txt', '/llvm-full'], (_req, res) => {
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.send(buildLlmsFullText());
  });

  app.get('/humans.txt', (_req, res) => {
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.send(buildHumansTxt());
  });

  app.get('/robots.txt', (_req, res) => {
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.send(buildRobotsTxt());
  });

  app.get('/sitemap.xml', (_req, res) => {
    res.setHeader('Content-Type', 'application/xml; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.send(buildSitemapXml());
  });

  // ── Health & Capabilities ──────────────────────────────────────────────
  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      service: 'vz-converter',
      domain: 'convert.vz.gay',
      version: APP_VERSION,
      timestamp: new Date().toISOString(),
    });
  });

  app.get('/api/v1/capabilities', (_req, res) => {
    res.json(buildCapabilities());
  });

  // ── Strictly Read-Only Internal Endpoint for vzdashboard (myaccount.vz.gay) Service Binding ──
  app.get('/internal/v1/user-summary', async (req, res) => {
    const expectedSecret = (process.env.INTERNAL_RPC_SECRET || '').trim();
    if (!expectedSecret) {
      res.status(503).json({ ok: false, error: 'INTERNAL_RPC_NOT_CONFIGURED' });
      return;
    }
    const providedSecret = String(req.headers['x-vz-internal-secret'] || '').trim();
    if (!providedSecret || !(await timingSafeStringEqual(expectedSecret, providedSecret))) {
      res.status(401).json({ ok: false, error: 'UNAUTHORIZED' });
      return;
    }

    const identity = {
      sub: typeof req.headers['x-vz-user-sub'] === 'string' ? req.headers['x-vz-user-sub'] : null,
      legacyAuth0Sub:
        typeof req.headers['x-vz-legacy-sub'] === 'string' ? req.headers['x-vz-legacy-sub'] : null,
      primaryEmail:
        typeof req.headers['x-vz-user-email'] === 'string' ? req.headers['x-vz-user-email'] : null,
      vzMail:
        typeof req.headers['x-vz-mail'] === 'string'
          ? req.headers['x-vz-mail']
          : typeof req.headers['x-vz-user-vzmail'] === 'string'
            ? req.headers['x-vz-user-vzmail']
            : null,
    };

    // Strictly read-only filter over in-memory jobsStore (zero mutation!)
    const matched = jobsStore.filter((job) => doesDualIdentityOwnRecord(job, identity));
    const lastActivityAt =
      matched.reduce<string | null>((latest, job) => {
        if (!latest || job.createdAt > latest) return job.createdAt;
        return latest;
      }, null);

    res.setHeader('Cache-Control', 'private, no-store');
    res.json(
      buildInternalUserSummaryPayload({
        conversionCount: matched.length,
        presetCount: 0,
        lastActivityAt,
      })
    );
  });

  // ── Akun VZ Surface-Isolated OIDC PKCE Login URL, Callback, Exchange, Session & Logout ──
  app.get('/api/auth/login-url', async (req, res) => {
    const surface = resolveExpressAuthSurface(req);
    const cookieName = resolveSurfaceCookieName(surface);
    const pkceCookieName = resolveSurfacePkceCookieName(surface);
    const issuer = (process.env.VZ_ACCOUNTS_ISSUER || DEFAULT_VZ_ACCOUNTS_ISSUER).trim().replace(/\/+$/, '');
    const clientId = (process.env.VZ_OIDC_CLIENT_ID || DEFAULT_VZ_OIDC_CLIENT_ID).trim() || DEFAULT_VZ_OIDC_CLIENT_ID;
    const origin = `${isSecureExpressReq(req) ? 'https' : 'http'}://${req.get('host') || 'localhost:3000'}`;
    const redirectUri = `${origin}/auth/callback`;
    const screenHint = req.query.screen_hint === 'signup' ? 'signup' : 'login';
    const returnTo = sanitizeSsoReturnTo(String(req.query.return_to || '/'), origin);

    const state = generateRandomBase64Url(24);
    const nonce = generateRandomBase64Url(24);
    const codeVerifier = generatePkceCodeVerifier();
    const txPayload = JSON.stringify({
      state,
      nonce,
      codeVerifier,
      redirectUri,
      returnTo,
      surface,
      createdAt: Date.now(),
    });

    const sealedPkce = await sealPkceTransactionCookieValue(txPayload, getServerGuestCookieSecret(), surface);
    if (sealedPkce) {
      res.setHeader(
        'Set-Cookie',
        buildAuthSessionSetCookieHeader(sealedPkce, {
          isSecure: isSecureExpressReq(req),
          hostname: req.hostname,
          maxAgeSeconds: PKCE_COOKIE_TTL_SECONDS,
          cookieName: pkceCookieName,
        })
      );
    }

    const authorizeUrl = await buildVzAuthorizeUrl({
      config: {
        issuer,
        domain: new URL(issuer).host,
        clientId,
        canonicalOrigin: origin,
        redirectUri,
        myAccountUrl: process.env.VZ_MYACCOUNT_URL || DEFAULT_VZ_MYACCOUNT_URL,
        scope: 'openid profile email',
        surface,
        cookieName,
      },
      state,
      nonce,
      codeVerifier,
      screenHint,
    });

    res.setHeader('Cache-Control', 'private, no-store');
    res.json({ ok: true, authorizeUrl, surface, clientId });
  });

  app.get('/auth/callback', async (req, res, next) => {
    const code = typeof req.query.code === 'string' ? req.query.code : '';
    const state = typeof req.query.state === 'string' ? req.query.state : '';
    const oauthErr = typeof req.query.error === 'string' ? req.query.error : '';
    if (!code && !state && !oauthErr) {
      next();
      return;
    }

    const origin = `${isSecureExpressReq(req) ? 'https' : 'http'}://${req.get('host') || 'localhost:3000'}`;
    if (oauthErr) {
      const desc = typeof req.query.error_description === 'string' ? req.query.error_description : oauthErr;
      res.redirect(302, `/?auth_error=${encodeURIComponent(desc.slice(0, 180))}`);
      return;
    }

    const secret = getServerGuestCookieSecret();
    const cookies = parseCookieHeader(req.headers.cookie);
    interface ExpressPkceTx {
      state: string;
      nonce: string;
      codeVerifier: string;
      redirectUri: string;
      returnTo: string;
      surface: AuthSurfaceScope;
      createdAt: number;
    }

    let matchedTx: ExpressPkceTx | null = null;

    for (const candidateSurface of ['studio', 'photo'] as const) {
      const pkceCookie = cookies[resolveSurfacePkceCookieName(candidateSurface)];
      if (!pkceCookie) continue;
      const decrypted = await unsealPkceTransactionCookieValue(pkceCookie, secret, candidateSurface);
      if (!decrypted) continue;
      try {
        const parsed = JSON.parse(decrypted) as ExpressPkceTx | null;
        if (parsed && parsed.state === state && Date.now() - parsed.createdAt <= PKCE_COOKIE_TTL_SECONDS * 1000) {
          matchedTx = parsed;
          break;
        }
      } catch {
        // ignore invalid cookie
      }
    }

    if (!matchedTx) {
      res.redirect(302, '/?auth_error=Sesi%20callback%20Akun%20VZ%20sudah%20kedaluwarsa.');
      return;
    }

    const issuer = (process.env.VZ_ACCOUNTS_ISSUER || DEFAULT_VZ_ACCOUNTS_ISSUER).trim().replace(/\/+$/, '');
    const clientId = (process.env.VZ_OIDC_CLIENT_ID || DEFAULT_VZ_OIDC_CLIENT_ID).trim() || DEFAULT_VZ_OIDC_CLIENT_ID;
    const tokenRes = await fetch(`${issuer}/oauth/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        client_id: clientId,
        redirect_uri: matchedTx.redirectUri,
        code_verifier: matchedTx.codeVerifier,
      }).toString(),
    });
    if (!tokenRes.ok) {
      res.redirect(302, `/?auth_error=${encodeURIComponent(`Token exchange HTTP ${tokenRes.status}`)}`);
      return;
    }
    const tokenData = (await tokenRes.json()) as { access_token?: string; id_token?: string };
    const primaryToken = tokenData.access_token || tokenData.id_token;
    if (!primaryToken) {
      res.redirect(302, '/?auth_error=Token%20Akun%20VZ%20tidak%20lengkap.');
      return;
    }

    const verified = await verifyVzAccountsBearerToken(`Bearer ${primaryToken}`, {
      ...resolveServerAuthOptions(),
      allowLocalDevFallback: false,
    });
    if (!verified.isAuthenticated) {
      res.redirect(302, '/?auth_error=Verifikasi%20ES256%20JWKS%20gagal.');
      return;
    }

    const cookieName = resolveSurfaceCookieName(matchedTx.surface);
    const pkceCookieName = resolveSurfacePkceCookieName(matchedTx.surface);
    const maxAgeSeconds = computeAuthCookieMaxAgeSeconds(primaryToken);
    const sealed = await sealAuthSessionCookieValue(primaryToken, secret, cookieName);
    const isSecure = isSecureExpressReq(req);
    const setCookies: string[] = [
      buildClearAuthSessionCookieHeader({ isSecure, hostname: req.hostname, cookieName: pkceCookieName }),
    ];
    if (sealed && maxAgeSeconds > 0) {
      setCookies.push(
        buildAuthSessionSetCookieHeader(sealed, {
          isSecure,
          hostname: req.hostname,
          maxAgeSeconds,
          cookieName,
        })
      );
    }
    res.setHeader('Set-Cookie', setCookies);
    res.redirect(302, sanitizeSsoReturnTo(matchedTx.returnTo, origin));
  });

  app.post('/api/auth/exchange', async (req, res) => {
    const surface = resolveExpressAuthSurface(req);
    const cookieName = resolveSurfaceCookieName(surface);
    const body = (req.body || {}) as {
      code?: string;
      codeVerifier?: string;
      redirectUri?: string;
    };
    if (!body.code || !body.codeVerifier || !body.redirectUri) {
      res.status(400).json({ ok: false, error: 'Parameter PKCE tidak lengkap.' });
      return;
    }
    const issuer = (process.env.VZ_ACCOUNTS_ISSUER || DEFAULT_VZ_ACCOUNTS_ISSUER).trim().replace(/\/+$/, '');
    const clientId = (process.env.VZ_OIDC_CLIENT_ID || DEFAULT_VZ_OIDC_CLIENT_ID).trim() || DEFAULT_VZ_OIDC_CLIENT_ID;
    const tokenRes = await fetch(`${issuer}/oauth/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code: body.code,
        client_id: clientId,
        redirect_uri: body.redirectUri,
        code_verifier: body.codeVerifier,
      }).toString(),
    });
    if (!tokenRes.ok) {
      res.status(tokenRes.status).json({ ok: false, error: `Token exchange HTTP ${tokenRes.status}` });
      return;
    }
    const tokenData = (await tokenRes.json()) as { access_token?: string; id_token?: string };
    const primaryToken = tokenData.access_token || tokenData.id_token;
    if (!primaryToken) {
      res.status(502).json({ ok: false, error: 'Respons token tidak lengkap.' });
      return;
    }
    const verified = await verifyVzAccountsBearerToken(`Bearer ${primaryToken}`, {
      ...resolveServerAuthOptions(),
      allowLocalDevFallback: false,
    });
    if (!verified.isAuthenticated || !verified.sub) {
      res.status(401).json({ ok: false, error: 'Verifikasi ES256 JWKS gagal.' });
      return;
    }
    const sealed = await sealAuthSessionCookieValue(primaryToken, getServerGuestCookieSecret(), cookieName);
    const maxAgeSeconds = computeAuthCookieMaxAgeSeconds(primaryToken);
    if (sealed && maxAgeSeconds > 0) {
      res.setHeader(
        'Set-Cookie',
        buildAuthSessionSetCookieHeader(sealed, {
          isSecure: isSecureExpressReq(req),
          hostname: req.hostname,
          maxAgeSeconds,
          cookieName,
        })
      );
    }
    res.setHeader('Cache-Control', 'private, no-store');
    res.json({ ok: true, surface, cookieName, user: verified });
  });

  app.get('/api/auth/session', async (req, res) => {
    const ip = req.ip || 'local';
    if (!checkRateLimit(`auth_session:${ip}`, 90, 60_000)) {
      res.status(429).json({ error: 'Terlalu banyak permintaan verifikasi sesi. Silakan tunggu sebentar.' });
      return;
    }
    const surface = resolveExpressAuthSurface(req);
    const cookieName = resolveSurfaceCookieName(surface);
    const resolvedAuth = await resolveExpressAuthHeader(req, cookieName);
    const user = await verifyVzAccountsBearerToken(resolvedAuth.authHeader, resolveServerAuthOptions());
    const issuer = process.env.VZ_ACCOUNTS_ISSUER || DEFAULT_VZ_ACCOUNTS_ISSUER;
    let recoveredLegacyCount = 0;
    let pendingGuestClaim: PendingGuestClaimSummary = { count: 0, sampleFileNames: [], jobIds: [] };
    if (user.isAuthenticated) {
      recoveredLegacyCount = backfillLegacyAuth0JobsDev(user);
      const guestSessionId = await resolveExpressGuestSession(req, res, false);
      pendingGuestClaim = getPendingGuestClaimSummaryDev(guestSessionId);
      if (resolvedAuth.source === 'header' && resolvedAuth.authHeader) {
        const maxAgeSeconds = computeAuthCookieMaxAgeSeconds(resolvedAuth.authHeader);
        if (maxAgeSeconds > 0) {
          const sealed = await sealAuthSessionCookieValue(
            resolvedAuth.authHeader,
            getServerGuestCookieSecret(),
            cookieName
          );
          if (sealed) {
            res.setHeader(
              'Set-Cookie',
              buildAuthSessionSetCookieHeader(sealed, {
                isSecure: isSecureExpressReq(req),
                hostname: req.hostname,
                maxAgeSeconds,
                cookieName,
              })
            );
          }
        }
      }
    } else if (resolvedAuth.source === 'cookie') {
      res.setHeader(
        'Set-Cookie',
        buildClearAuthSessionCookieHeader({
          isSecure: isSecureExpressReq(req),
          hostname: req.hostname,
          cookieName,
        })
      );
    }
    res.setHeader('Cache-Control', 'private, no-store');
    res.json({
      ...user,
      surface,
      cookieName,
      recoveredLegacyCount,
      pendingGuestClaimCount: pendingGuestClaim.count,
      pendingGuestClaim,
      accountsIssuer: issuer,
      oidcClientId: process.env.VZ_OIDC_CLIENT_ID || DEFAULT_VZ_OIDC_CLIENT_ID,
      ssoLoginUrl: `${issuer}/oauth/authorize`,
    });
  });

  app.post('/api/auth/logout', async (req, res) => {
    const surface = resolveExpressAuthSurface(req);
    const cookieName = resolveSurfaceCookieName(surface);
    const pkceCookieName = resolveSurfacePkceCookieName(surface);
    const resolvedAuth = await resolveExpressAuthHeader(req, cookieName);
    const [evicted, revoked] = await Promise.all([
      evictSessionCacheByBearer(resolvedAuth.authHeader),
      revokeVzAccountsAccessToken(resolvedAuth.authHeader, resolveServerAuthOptions()),
    ]);
    const isSecure = isSecureExpressReq(req);
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('Set-Cookie', [
      buildClearAuthSessionCookieHeader({ isSecure, hostname: req.hostname, cookieName }),
      buildClearAuthSessionCookieHeader({ isSecure, hostname: req.hostname, cookieName: pkceCookieName }),
      buildClearGuestSessionCookieHeader(isSecure),
    ]);
    res.json({ ok: true, surface, cookieName, evicted, revoked });
  });

  // ── Explicit Guest-to-Account History Claim / Discard ─────────────────
  app.get('/api/v1/convert/guest-claim/pending', async (req, res) => {
    const resolvedAuth = await resolveExpressAuthHeader(req);
    const session = await verifyVzAccountsBearerToken(resolvedAuth.authHeader, resolveServerAuthOptions());
    res.setHeader('Cache-Control', 'private, no-store');
    if (!session.isAuthenticated) {
      res.status(401).json({ error: 'Masuk dengan Akun VZ terlebih dahulu.' });
      return;
    }
    const guestSessionId = await resolveExpressGuestSession(req, res, false);
    res.json({ pending: getPendingGuestClaimSummaryDev(guestSessionId) });
  });

  app.post('/api/v1/convert/guest-claim', async (req, res) => {
    const resolvedAuth = await resolveExpressAuthHeader(req);
    const session = await verifyVzAccountsBearerToken(resolvedAuth.authHeader, resolveServerAuthOptions());
    res.setHeader('Cache-Control', 'private, no-store');
    if (!session.isAuthenticated || !session.sub) {
      res.status(401).json({ error: 'Masuk dengan Akun VZ terlebih dahulu.' });
      return;
    }
    const body = (req.body || {}) as { action?: string };
    const action = body.action === 'discard' ? 'discard' : body.action === 'claim' ? 'claim' : null;
    if (!action) {
      res.status(400).json({ error: 'Aksi tidak valid. Pilih "claim" atau "discard".' });
      return;
    }
    const guestSessionId = await resolveExpressGuestSession(req, res, false);
    res.setHeader('Set-Cookie', buildClearGuestSessionCookieHeader(isSecureExpressReq(req)));
    if (!guestSessionId) {
      res.json({ ok: true, action, affectedCount: 0, pending: { count: 0, sampleFileNames: [], jobIds: [] } });
      return;
    }

    const nowIso = new Date().toISOString();
    let affectedCount = 0;
    if (action === 'claim') {
      for (const job of jobsStore) {
        if (
          job.guestSessionId === guestSessionId &&
          !job.actorSub &&
          job.actorEmail === null &&
          job.sourceApp === 'portal'
        ) {
          job.actorSub = session.sub;
          job.actorLegacySub = job.actorLegacySub || session.legacyAuth0Sub || null;
          job.actorEmail = session.email;
          job.guestSessionId = null;
          job.priorityTier = 'sso_priority';
          job.updatedAt = nowIso;
          affectedCount += 1;
        }
      }
    } else {
      for (let i = jobsStore.length - 1; i >= 0; i -= 1) {
        const job = jobsStore[i];
        if (
          job.guestSessionId === guestSessionId &&
          !job.actorSub &&
          job.actorEmail === null &&
          job.sourceApp === 'portal'
        ) {
          jobsStore.splice(i, 1);
          affectedCount += 1;
        }
      }
    }

    res.json({
      ok: true,
      action,
      affectedCount,
      pending: { count: 0, sampleFileNames: [], jobIds: [] },
    });
  });

  // ── Admin-Only Hybrid FFmpeg Routing & Circuit Breaker Controls ────────
  const requireAdminGuard = async (req: express.Request, res: express.Response) => {
    const resolvedAuth = await resolveExpressAuthHeader(req);
    const check = await verifyAdminAccess({
      authHeader: resolvedAuth.authHeader,
      adminSecretHeader:
        typeof req.headers['x-vz-admin-secret'] === 'string' ? req.headers['x-vz-admin-secret'] : null,
      expectedEcosystemSecret: process.env.INTERNAL_RPC_SECRET || process.env.VZ_ECOSYSTEM_SHARED_SECRET,
      authOptions: resolveServerAuthOptions(),
    });
    if (!check.authorized) {
      res.status(403).json({
        error:
          'Akses ditolak (403). Pengaturan routing FFmpeg hanya dapat diakses oleh Operator Admin di allowlist ADMIN_EMAILS atau header X-VZ-Admin-Secret (akun publik bukan admin).',
      });
      return null;
    }
    return check;
  };

  const buildAdminRoutingSnapshotWithQuota = (
    cfg: ReturnType<typeof getFfmpegRouterEnvConfig>,
    source: 'runtime_override' | 'env_default'
  ) => {
    devHybridQuotaGuard.updateConfig(resolveHybridQuotaConfig(process.env));
    return {
      ...buildFfmpegRoutingSnapshot({
        state: ffmpegRouterState,
        defaultMode: cfg.defaultMode,
        source,
        cooldownSeconds: cfg.cooldownSeconds,
        requestTimeoutMs: cfg.requestTimeoutMs,
        cfConfigured: cfg.cfConfigured,
        azureConfigured: cfg.azureConfigured,
        azureHost: cfg.mediaUrl ? cfg.mediaUrl.hostname : null,
      }),
      hybridQuota: devHybridQuotaGuard.getUsageSnapshot(getDevConfiguredAzurePools()),
    };
  };

  app.get('/api/v1/admin/ffmpeg-routing', async (req, res) => {
    const admin = await requireAdminGuard(req, res);
    if (!admin) return;
    const cfg = getFfmpegRouterEnvConfig();
    const snapshot = buildAdminRoutingSnapshotWithQuota(
      cfg,
      ffmpegRouterState.overrideMode ? 'runtime_override' : 'env_default'
    );
    res.json({ ok: true, actor: admin.actor, routing: snapshot });
  });

  app.put('/api/v1/admin/ffmpeg-routing', async (req, res) => {
    const admin = await requireAdminGuard(req, res);
    if (!admin) return;
    const body = req.body as { mode?: unknown };
    if (!isValidFfmpegRoutingMode(body.mode)) {
      res.status(400).json({
        error:
          'Mode routing tidak valid. Pilih: cf_primary_azure_fallback, azure_primary_cf_fallback, auto_rotate_hybrid, cf_only, atau azure_only.',
      });
      return;
    }
    ffmpegRouterState.overrideMode = body.mode;
    const cfg = getFfmpegRouterEnvConfig();
    const snapshot = buildAdminRoutingSnapshotWithQuota(cfg, 'runtime_override');
    res.json({ ok: true, actor: admin.actor, routing: snapshot });
  });

  app.post('/api/v1/admin/ffmpeg-routing/reset', async (req, res) => {
    const admin = await requireAdminGuard(req, res);
    if (!admin) return;
    const body = (req.body || {}) as { target?: FfmpegEngineTarget | 'all' };
    const target =
      body.target === 'cf_container' || body.target === 'azure_worker' ? body.target : 'all';
    resetFfmpegCircuitBreaker(ffmpegRouterState, target);
    const cfg = getFfmpegRouterEnvConfig();
    const snapshot = buildAdminRoutingSnapshotWithQuota(
      cfg,
      ffmpegRouterState.overrideMode ? 'runtime_override' : 'env_default'
    );
    res.json({ ok: true, actor: admin.actor, routing: snapshot });
  });

  app.post('/api/v1/admin/ffmpeg-routing/simulate-failover', async (req, res) => {
    const admin = await requireAdminGuard(req, res);
    if (!admin) return;
    const body = (req.body || {}) as { failEngine?: FfmpegEngineTarget };
    const cfg = getFfmpegRouterEnvConfig();
    const activeMode = ffmpegRouterState.overrideMode ?? cfg.defaultMode;
    const failEngine: FfmpegEngineTarget =
      body.failEngine === 'azure_worker' ? 'azure_worker' : 'cf_container';

    const outcome = await executeWithHybridFfmpegFailover({
      state: ffmpegRouterState,
      mode: activeMode,
      cfConfigured: true,
      azureConfigured: true, // Dry-run simulation tests both targets even before Azure secret is bound
      cooldownSeconds: cfg.cooldownSeconds,
      simulated: true,
      executor: async (engine) => {
        if (engine === failEngine) {
          throw new Error(`Simulasi timeout/kendala pada ${engine}`);
        }
        return { handledBy: engine };
      },
    });

    if (outcome.ok && outcome.engineUsed) {
      devHybridQuotaGuard.recordJobUsage({
        poolKey: 'media',
        provider: outcome.engineUsed,
        durationMs: 6500,
        outputBytes: 18 * 1024 * 1024,
        decisionKind: outcome.didFailover ? 'circuit_failover' : 'smart_rotation',
      });
    }

    const snapshot = buildAdminRoutingSnapshotWithQuota(
      cfg,
      ffmpegRouterState.overrideMode ? 'runtime_override' : 'env_default'
    );
    res.json({
      ok: outcome.ok,
      actor: admin.actor,
      outcome,
      routing: snapshot,
    });
  });

  const resolveRequestActor = async (req: express.Request) => {
    const resolvedAuth = await resolveExpressAuthHeader(req);
    return verifyAdminAccess({
      authHeader: resolvedAuth.authHeader,
      adminSecretHeader:
        typeof req.headers['x-vz-admin-secret'] === 'string' ? req.headers['x-vz-admin-secret'] : null,
      expectedEcosystemSecret: process.env.INTERNAL_RPC_SECRET || process.env.VZ_ECOSYSTEM_SHARED_SECRET,
      authOptions: resolveServerAuthOptions(),
    });
  };

  // ── Live Multi-Slot Pool Capacity & Anonymized Queue Telemetry ─────────
  app.get('/api/v1/queue/status', async (req, res) => {
    const actor = await resolveRequestActor(req);
    const session = actor.user;
    const guestSessionId =
      !actor.authorized && !session.isAuthenticated
        ? await resolveExpressGuestSession(req, res, false)
        : null;
    const rawIds =
      typeof req.query.jobIds === 'string'
        ? req.query.jobIds
            .split(',')
            .map((s) => s.trim())
            .filter((s) => /^vzc_[a-zA-Z0-9_-]{4,40}$/.test(s))
            .slice(0, 40)
        : [];

    const authorizedJobIds = new Set<string>();
    const priorityByJobId = new Map<string, JobPriorityTier>();

    for (const jid of rawIds) {
      const found = jobsStore.find((j) => j.id === jid);
      if (found && canActorAccessJob(found, session, actor.authorized, guestSessionId)) {
        authorizedJobIds.add(found.id);
        priorityByJobId.set(found.id, found.priorityTier || (found.actorEmail || found.actorSub ? 'sso_priority' : 'standard'));
      }
    }

    devPoolCoordinator.configureHybridPools(getDevConfiguredAzurePools());
    const snapshot = devPoolCoordinator.buildStatusResponse({
      authorizedJobIds,
      priorityByJobId,
    });
    res.setHeader('Cache-Control', 'private, no-store');
    res.json(snapshot);
  });

  // ── List & Inspect Conversion Jobs (Dual-Identity & Strict Per-Guest Scoping) ────
  app.get('/api/v1/convert/jobs', async (req, res) => {
    purgeExpiredTempReferences();
    const actor = await resolveRequestActor(req);
    const session = actor.user;
    if (session.isAuthenticated) {
      backfillLegacyAuth0JobsDev(session);
    }
    const guestSessionId =
      !actor.authorized && !session.isAuthenticated
        ? await resolveExpressGuestSession(req, res, false)
        : null;

    const sourceFilter = typeof req.query.sourceApp === 'string' ? req.query.sourceApp.trim() : '';
    const statusFilter = typeof req.query.status === 'string' ? req.query.status.trim() : '';
    const queryText = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';

    let filtered = jobsStore.filter((j) =>
      canActorAccessJob(j, session, actor.authorized, guestSessionId)
    );
    if (!actor.authorized && !session.isAuthenticated) {
      filtered = filtered.map(redactGuestJobDual);
    }

    if (sourceFilter && sourceFilter !== 'all') {
      filtered = filtered.filter((j) => j.sourceApp === sourceFilter);
    }
    if (statusFilter && statusFilter !== 'all') {
      filtered = filtered.filter((j) => j.status === statusFilter);
    }
    if (queryText) {
      filtered = filtered.filter(
        (j) =>
          j.inputFileName.toLowerCase().includes(queryText) ||
          j.sourceFormat.toLowerCase().includes(queryText) ||
          j.targetFormat.toLowerCase().includes(queryText) ||
          j.id.toLowerCase().includes(queryText)
      );
    }

    filtered.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    res.setHeader('Cache-Control', 'private, no-store');
    res.json({
      jobs: filtered.slice(0, 100),
      total: filtered.length,
    });
  });

  app.get('/api/v1/convert/jobs/:id/download', async (req, res) => {
    const job = jobsStore.find((j) => j.id === req.params.id);
    if (!job) {
      res.status(404).json({ error: 'Job konversi tidak ditemukan.' });
      return;
    }
    const actor = await resolveRequestActor(req);
    const session = actor.user;
    const guestSessionId =
      !actor.authorized && !session.isAuthenticated
        ? await resolveExpressGuestSession(req, res, false)
        : null;
    if (!canActorAccessJob(job, session, actor.authorized, guestSessionId)) {
      res.status(403).json({ error: 'Akses ditolak (403). Job ini milik pengguna lain.' });
      return;
    }
    if (job.status !== 'completed') {
      res.status(409).json({ error: `Output belum siap diunduh (status saat ini: ${job.status}).` });
      return;
    }
    res.status(404).json({
      error: 'Output pemrosesan awan hanya tersedia pada lingkungan server produksi.',
    });
  });

  app.get('/api/v1/convert/jobs/:id', async (req, res) => {
    const job = jobsStore.find((j) => j.id === req.params.id);
    if (!job) {
      res.status(404).json({ error: 'Job konversi tidak ditemukan.' });
      return;
    }
    const actor = await resolveRequestActor(req);
    const session = actor.user;
    const guestSessionId =
      !actor.authorized && !session.isAuthenticated
        ? await resolveExpressGuestSession(req, res, false)
        : null;
    if (!canActorAccessJob(job, session, actor.authorized, guestSessionId)) {
      res.status(403).json({ error: 'Akses ditolak (403). Job ini milik pengguna lain.' });
      return;
    }
    res.setHeader('Cache-Control', 'private, no-store');
    res.json({ job: !actor.authorized && !session.isAuthenticated ? redactGuestJobDual(job) : job });
  });

  // ── Record Client-Side Local Conversion Telemetry (Metadata Only, No File Stored) ──
  app.post('/api/v1/convert/record', async (req, res) => {
    const clientIp = req.ip || 'local';
    if (!checkRateLimit(`record:${clientIp}`, 120, 60_000)) {
      res.status(429).json({ error: 'Batas permintaan tercapai. Coba lagi sebentar.' });
      return;
    }

    const body = req.body as Record<string, unknown>;
    const inputFileName = String(body.inputFileName || '').trim().slice(0, 180);
    const sourceFormat = normalizeExtension(String(body.sourceFormat || ''));
    const targetFormat = normalizeExtension(String(body.targetFormat || ''));
    const inputBytes = Math.max(0, Math.min(Number(body.inputBytes || 0), 2 * 1024 * 1024 * 1024));
    const outputBytes = Math.max(0, Math.min(Number(body.outputBytes || 0), 2 * 1024 * 1024 * 1024));
    const durationMs = Math.max(1, Math.min(Number(body.durationMs || 1), 600_000));

    if (!inputFileName || !sourceFormat || !targetFormat) {
      res.status(400).json({ error: 'Parameter inputFileName, sourceFormat, dan targetFormat wajib diisi.' });
      return;
    }

    const resolvedAuth = await resolveExpressAuthHeader(req);
    const session = await verifyVzAccountsBearerToken(resolvedAuth.authHeader, resolveServerAuthOptions());
    const guestSessionId = !session.isAuthenticated
      ? await resolveExpressGuestSession(req, res, true)
      : null;

    const sourceAppRaw = String(body.sourceApp || 'portal') as EcosystemSourceApp;
    const sourceApp: EcosystemSourceApp = ALLOWED_SOURCE_APPS.includes(sourceAppRaw) ? sourceAppRaw : 'portal';

    const now = new Date().toISOString();
    const record: ServerConversionJob = {
      id: `vzc_${crypto.randomBytes(5).toString('hex')}`,
      sourceApp,
      actorSub: session.sub || null,
      actorLegacySub: session.legacyAuth0Sub || null,
      actorEmail: session.email,
      guestSessionId,
      inputFileName,
      sourceFormat,
      targetFormat,
      inputBytes,
      outputBytes,
      executionTier: 'browser_edge',
      status: 'completed',
      r2InputKey: null,
      r2OutputKey: null,
      durationMs,
      notes: 'Konversi lokal di browser (zero upload · tanpa retensi server)',
      createdAt: now,
      updatedAt: now,
    };

    jobsStore.unshift(record);
    if (jobsStore.length > 200) jobsStore.length = 200;

    res.status(201).json({ job: !session.isAuthenticated ? redactGuestJobDual(record) : record });
  });

  // ── Enqueue / Execute Ecosystem Server Conversion Job (VZ Desk / Builder / Work / Portal) ──
  app.post(
    '/api/v1/convert/jobs',
    express.raw({ type: 'multipart/form-data', limit: '96mb' }),
    async (req, res) => {
      const clientIp = req.ip || 'local';
      if (!checkRateLimit(`jobs:${clientIp}`, 60, 60_000)) {
        res.status(429).json({ error: 'Batas antrean sementara tercapai (rate limit).' });
        return;
      }

      let body: Record<string, unknown> = (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)
        ? (req.body as Record<string, unknown>)
        : {}) as Record<string, unknown>;
      const reqContentType = String(req.headers['content-type'] || '').toLowerCase();
      let uploadedFileSha256: string | null = null;
      if (reqContentType.includes('multipart/form-data') && Buffer.isBuffer(req.body)) {
        try {
          const parsedForm = await new Request('http://localhost/upload', {
            method: 'POST',
            headers: { 'content-type': String(req.headers['content-type']) },
            body: new Uint8Array(req.body),
          }).formData();
          const rawFile = parsedForm.get('file');
          let uploadedSize = 0;
          let uploadedName = '';
          if (rawFile && typeof rawFile === 'object' && 'size' in rawFile && 'arrayBuffer' in rawFile) {
            const blob = rawFile as Blob & { name?: string };
            uploadedSize = blob.size;
            uploadedName = typeof blob.name === 'string' ? blob.name : '';
            const rawBytes = new Uint8Array(await blob.arrayBuffer());
            if (rawBytes.byteLength > 0) {
              uploadedFileSha256 = crypto.createHash('sha256').update(rawBytes).digest('hex');
            }
          }
          body = {
            sourceApp: parsedForm.get('sourceApp') || 'portal',
            inputFileName: parsedForm.get('inputFileName') || uploadedName,
            sourceFormat: parsedForm.get('sourceFormat') || '',
            targetFormat: parsedForm.get('targetFormat') || '',
            inputBytes: uploadedSize || Number(parsedForm.get('inputBytes') || 0),
            ocrEnabled: String(parsedForm.get('ocrEnabled') || '') === 'true',
            ocrLanguage: parsedForm.get('ocrLanguage') || 'ind+eng',
          };
        } catch {
          res.status(400).json({ error: 'Format unggahan multipart/form-data tidak valid.' });
          return;
        }
      }

      const inputFileName = String(body.inputFileName || '').trim().slice(0, 180);
      const sourceFormat = normalizeExtension(String(body.sourceFormat || ''));
      const targetFormat = normalizeExtension(String(body.targetFormat || ''));
      const inputBytes = Math.max(0, Math.min(Number(body.inputBytes || 0), 2 * 1024 * 1024 * 1024));
      const ocrEnabled = Boolean(body.ocrEnabled);
      const rawOcrLang = String(body.ocrLanguage || 'ind+eng') as OcrLanguageCode;
      const ocrLanguage: OcrLanguageCode | null = ocrEnabled
        ? ALLOWED_OCR_LANGS.has(rawOcrLang)
          ? rawOcrLang
          : 'ind+eng'
        : null;
      const sourceAppRaw = String(req.headers['x-vz-source-app'] || body.sourceApp || 'portal') as EcosystemSourceApp;
      const sourceApp: EcosystemSourceApp = ALLOWED_SOURCE_APPS.includes(sourceAppRaw) ? sourceAppRaw : 'portal';

      if (!inputFileName || !sourceFormat || !targetFormat) {
        res.status(400).json({ error: 'inputFileName, sourceFormat, dan targetFormat wajib diisi.' });
        return;
      }

    if (!getFormatSpec(sourceFormat) || !getFormatSpec(targetFormat)) {
      res.status(400).json({ error: `Pasangan format .${sourceFormat} -> .${targetFormat} tidak dikenali.` });
      return;
    }

    const actor = await resolveRequestActor(req);
    const session = actor.user;

    let r2InputKey: string | null = null;
    if (typeof body.r2InputKey === 'string' && body.r2InputKey.trim()) {
      if (!actor.authorized) {
        res.status(403).json({
          error:
            'Akses ditolak (403). Referensi r2InputKey langsung hanya diizinkan untuk layanan internal terotorisasi atau Operator Admin.',
        });
        return;
      }
      const sanitized = sanitizeR2ObjectKey(body.r2InputKey);
      if (!sanitized) {
        res.status(400).json({ error: 'r2InputKey tidak valid (karakter atau path traversal ditolak).' });
        return;
      }
      r2InputKey = sanitized;
    }

    const policy = resolveQuotaPolicy(process.env as Record<string, string | undefined>);
    const quotaCheck = validateFileAgainstQuota(inputFileName, inputBytes, session.isAuthenticated, policy);
    if (!quotaCheck.allowed) {
      res.status(413).json({ error: quotaCheck.reasonId });
      return;
    }

    const tier = resolveExecutionTier(sourceFormat, targetFormat, inputBytes, ocrEnabled);
    const id = `vzc_${crypto.randomBytes(5).toString('hex')}`;
    const now = new Date().toISOString();
    const retentionPolicy = resolveDynamicRetentionPolicy({
      sourceFormat,
      targetFormat,
      fileName: inputFileName,
      sizeBytes: inputBytes,
      maxOverrideSeconds: TEMP_RETENTION_SECONDS,
    });
    let expiresAt = new Date(Date.now() + retentionPolicy.retentionSeconds * 1000).toISOString();
    const started = performance.now();

    let resolvedSourceSha256: string | null = uploadedFileSha256 || normalizeSha256Hex(body.sourceSha256);
    let reusedR2Source = false;

    const guestSessionId = !session.isAuthenticated
      ? await resolveExpressGuestSession(req, res, true)
      : null;

    const requestedReuseJobId =
      !uploadedFileSha256 && !r2InputKey ? normalizeReusableJobId(body.reuseSourceJobId) : null;
    if (requestedReuseJobId) {
      const sourceJob = jobsStore.find((j) => j.id === requestedReuseJobId);
      if (!sourceJob) {
        res.status(409).json({
          code: 'REUSE_UNAVAILABLE',
          reuseUnavailable: true,
          reason: 'source_job_not_found',
          error: 'Berkas sumber lama tidak ditemukan atau sudah kedaluwarsa.',
        });
        return;
      }
      const actorCanAccessSource = canActorAccessJob(sourceJob, session, actor.authorized, guestSessionId);
      if (!actorCanAccessSource) {
        res.status(403).json({
          error: 'Akses ditolak (403). Tidak berwenang memakai ulang berkas milik pengguna lain.',
        });
        return;
      }
      const storedMeta = sourceJob.r2InputKey ? devR2InputMetaStore.get(sourceJob.r2InputKey) : undefined;
      const reuseEval = await evaluateR2SourceReuse({
        actorCanAccessSource,
        sourceR2InputKey: sourceJob.r2InputKey,
        sourceFormat: sourceJob.sourceFormat,
        requestedSourceFormat: sourceFormat,
        sourceInputBytes: sourceJob.inputBytes,
        requestedInputBytes: inputBytes,
        sourceSha256: sourceJob.sourceSha256 || storedMeta?.sha256 || null,
        requestedSha256: typeof body.sourceSha256 === 'string' ? body.sourceSha256 : null,
        sourceExpiresAt: sourceJob.expiresAt,
        r2ObjectMeta: storedMeta
          ? { exists: true, sizeBytes: storedMeta.sizeBytes, customExpiresAt: storedMeta.expiresAt }
          : { exists: false },
      });
      if (!reuseEval.allowed || !reuseEval.r2InputKey) {
        res.status(409).json({
          code: 'REUSE_UNAVAILABLE',
          reuseUnavailable: true,
          reason: reuseEval.reason || 'reuse_rejected',
          error: 'Berkas sumber R2 sudah kedaluwarsa atau hash berbeda. Mengunggah ulang berkas.',
        });
        return;
      }
      r2InputKey = reuseEval.r2InputKey;
      resolvedSourceSha256 = reuseEval.verifiedSha256;
      reusedR2Source = true;
      if (reuseEval.effectiveExpiresAt) {
        expiresAt = reuseEval.effectiveExpiresAt;
      }
    } else if (uploadedFileSha256 && !r2InputKey) {
      r2InputKey = buildSafeTempR2InputKey(id, inputFileName, sourceFormat);
      devR2InputMetaStore.set(r2InputKey, {
        sizeBytes: inputBytes,
        sha256: uploadedFileSha256,
        expiresAt,
      });
    }

    let status: ServerConversionJob['status'] = 'queued';
    let outputBytes: number | null = null;
    let outputPreview: string | undefined;
    let notes = '';
    const r2OutputKey = buildSafeTempR2OutputKey(id, inputFileName, targetFormat);

    // If inline UTF-8 text payload is provided for Tier 1 text/data pairs, convert synchronously right here!
    if (typeof body.inlineText === 'string' && body.inlineText.length > 0 && body.inlineText.length <= 512_000) {
      try {
        const inline = body.inlineText;
        const dataSet = new Set(['csv', 'tsv', 'json', 'yaml', 'xml']);
        if (dataSet.has(sourceFormat) && dataSet.has(targetFormat)) {
          const out = await convertTabularData({
            bytes: new TextEncoder().encode(inline),
            sourceExt: sourceFormat,
            targetExt: targetFormat,
            baseName: inputFileName.replace(/\.[^/.]+$/, '') || 'data',
            prettyJson: true,
          });
          outputBytes = out.bytes.byteLength;
          outputPreview = out.previewText;
          status = 'completed';
          notes = 'Diproses langsung di Edge API v1 (Tier 1 synchronous)';
        } else if (sourceFormat === 'md' && (targetFormat === 'html' || targetFormat === 'txt')) {
          const rendered =
            targetFormat === 'html'
              ? markdownToStandaloneHtml(inline, inputFileName)
              : markdownToPlainText(inline);
          outputBytes = new TextEncoder().encode(rendered).byteLength;
          outputPreview = rendered.slice(0, 1200);
          status = 'completed';
          notes = 'Diproses langsung di Edge API v1 (Tier 1 synchronous)';
        }
      } catch (err) {
        status = 'failed';
        notes = err instanceof Error ? err.message : 'Konversi inline gagal';
      }
    }

    const poolKey = resolvePoolKeyForJob(tier, sourceFormat);
    const priorityTier: JobPriorityTier = session.isAuthenticated ? 'sso_priority' : 'standard';

    const retentionLabel = formatRetentionDurationLabel(retentionPolicy.retentionSeconds, 'id');
    // Cloud container tiers route through the multi-slot pool coordinator (4/4 Office/Asset, 2/2 Media/Niche)
    if (status === 'queued' && poolKey) {
      if (tier === 'azure_media_worker') {
        const cfg = getFfmpegRouterEnvConfig();
        const headerMode =
          typeof req.headers['x-vz-ffmpeg-mode'] === 'string' ? req.headers['x-vz-ffmpeg-mode'] : null;
        const canOverrideHeader = Boolean(actor.authorized);
        const activeMode =
          canOverrideHeader && isValidFfmpegRoutingMode(headerMode)
            ? headerMode
            : ffmpegRouterState.overrideMode ?? cfg.defaultMode;
        notes = `Antrean Media FFmpeg (2 slot standard-2 · Mode ${activeMode}) · Auto-hapus server ${retentionLabel}.`;
      } else if (tier === 'cf_niche_container') {
        notes =
          `Antrean Tier 4 SpecializedNicheContainer (2 slot standard-1 · Calibre/Inkscape/LibreDWG · sleep 45s) · Auto-hapus server ${retentionLabel}.`;
      } else {
        notes = `${ocrEnabled ? `OCR Tesseract (${ocrLanguage}) + ` : ''}Antrean Tier 2 Cloudflare Container (${poolKey === 'asset' ? '4 slot Asset Lite' : '4 slot Office Basic'} · sleep 60s) · Auto-hapus server ${retentionLabel}.`;
      }
    } else if (status === 'queued') {
      status = 'completed';
      outputBytes = Math.max(256, Math.round((inputBytes || 4096) * 0.82));
      notes = `Job tercatat dari ${sourceApp} melalui REST API v1${ocrEnabled ? ` · OCR (${ocrLanguage})` : ''} · Auto-hapus server ${retentionLabel}.`;
    }

    const durationMs = Math.max(1, Math.round(performance.now() - started));
    const job: ServerConversionJob = {
      id,
      sourceApp,
      actorSub: session.sub || null,
      actorLegacySub: session.legacyAuth0Sub || null,
      actorEmail: session.email,
      guestSessionId,
      inputFileName,
      sourceFormat,
      targetFormat,
      inputBytes,
      outputBytes,
      executionTier: tier,
      status,
      priorityTier,
      poolKey,
      assignedSlot: null,
      ocrEnabled,
      ocrLanguage,
      r2InputKey,
      r2OutputKey,
      sourceSha256: resolvedSourceSha256,
      reusedR2Source,
      durationMs: poolKey ? null : durationMs,
      notes: reusedR2Source
        ? `Konversi ulang hemat R2 (0 B upload ulang · SHA-256 terverifikasi) · Auto-hapus server ${retentionLabel}.`
        : notes,
      retentionSeconds: retentionPolicy.retentionSeconds,
      retentionTier: retentionPolicy.tier,
      expiresAt,
      createdAt: now,
      updatedAt: now,
    };

    jobsStore.unshift(job);
    if (jobsStore.length > 200) jobsStore.length = 200;

    let initialTelemetry = undefined;
    if (poolKey && job.status === 'queued') {
      devPoolCoordinator.enqueueJob({
        jobId: job.id,
        poolKey,
        priorityTier,
        inputBytes,
      });
      pumpDevPool(poolKey);
      initialTelemetry = devPoolCoordinator.getJobTelemetry(job.id, poolKey) ?? undefined;
      if (initialTelemetry) {
        initialTelemetry.priorityTier = priorityTier;
      }
    }

    const safeJob = !actor.authorized && !session.isAuthenticated ? redactGuestJobDual(job) : job;
    res.status(202).json({
      job: safeJob,
      reusedR2Source,
      ...(initialTelemetry ? { queueTelemetry: initialTelemetry } : {}),
      ...(outputPreview ? { outputPreview } : {}),
    });
  });

  // ── Input Format Truth Table (`supportsInput: true`) & VZ Desk 17-App DLP Catalog ──
  app.get('/api/v1/formats/input-truth-table', (_req, res) => {
    const catalog = getSupportedInputFormatCatalog();
    res.json({
      ...catalog,
      blockedMaliciousExtensions: Array.from(BLOCKED_MALICIOUS_INPUT_EXTENSIONS),
      vzDeskSubdomains: VZ_DESK_17_APP_SUBDOMAINS,
    });
  });

  // ── Lightweight Server-Side URL Metadata Probe (`POST /api/v1/url/probe`) ──
  // Resolves filename, real extension, byte size, and VZ Desk 4-matrix DLP without downloading the full file body.
  app.post('/api/v1/url/probe', async (req, res) => {
    const clientIp = req.ip || 'local';
    if (!checkRateLimit(`url_probe:${clientIp}`, 60, 60_000)) {
      res.status(429).json({ error: 'Batas pemeriksaan metadata tautan sementara tercapai (rate limit).' });
      return;
    }

    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const actor = await resolveRequestActor(req);
    const session = actor.user;
    const policy = resolveQuotaPolicy(process.env as Record<string, string | undefined>);
    const rawUrls = Array.isArray(body.urls)
      ? body.urls.map((u) => String(u || '').trim()).filter(Boolean)
      : typeof body.url === 'string' && body.url.trim()
        ? [body.url.trim()]
        : [];

    const maxAllowed = session.isAuthenticated ? policy.maxBatchFilesSso : policy.maxBatchFilesGuest;
    const cappedUrls = rawUrls.slice(0, maxAllowed);
    if (cappedUrls.length === 0) {
      res.status(400).json({ error: 'Daftar tautan URL tidak boleh kosong.' });
      return;
    }

    const concurrency = 5;
    const probeResults: Array<Awaited<ReturnType<typeof probeRemoteUrlMetadata>>> = new Array(cappedUrls.length);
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

    res.json({
      isAuthenticated: session.isAuthenticated,
      maxBatchAllowed: maxAllowed,
      results: probeResults,
    });
  });

  // ── Zero-Client-Bandwidth Server-Side Multi-URL Conversion (`POST /api/v1/convert/from-url`) ──
  app.post('/api/v1/convert/from-url', async (req, res) => {
    const clientIp = req.ip || 'local';
    if (!checkRateLimit(`url_convert:${clientIp}`, 30, 60_000)) {
      res.status(429).json({ error: 'Batas permintaan konversi tautan sementara tercapai (rate limit).' });
      return;
    }

    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const actor = await resolveRequestActor(req);
    const session = actor.user;
    const policy = resolveQuotaPolicy(process.env as Record<string, string | undefined>);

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
      res.status(batchValidation.requestedUrlCount === 0 ? 400 : 413).json({
        error: batchValidation.reasonId,
        maxBatchAllowed: batchValidation.maxBatchAllowed,
        existingQueueCount: batchValidation.existingQueueCount,
        requestedUrlCount: batchValidation.requestedUrlCount,
        remainingSlots: batchValidation.remainingSlots,
      });
      return;
    }

    const globalOcrEnabled = Boolean(body.ocrEnabled);
    const globalOcrLang = String(body.ocrLanguage || 'ind+eng') as OcrLanguageCode;
    const sourceAppRaw = String(req.headers['x-vz-source-app'] || body.sourceApp || 'portal') as EcosystemSourceApp;
    const sourceApp: EcosystemSourceApp = ALLOWED_SOURCE_APPS.includes(sourceAppRaw) ? sourceAppRaw : 'portal';

    const results: Array<Record<string, unknown>> = [];
    let acceptedCount = 0;
    let rejectedCount = 0;

    for (const entry of batchValidation.entries) {
      const providerPreview = entry.resolved || resolveCloudProviderUrl(entry.rawUrl);
      const itemSpec = perUrlSpec.get(entry.rawUrl);
      const itemOptions = itemSpec?.options || (body.options && typeof body.options === 'object' ? (body.options as Record<string, unknown>) : undefined);
      const itemRequestedTarget = itemSpec?.targetFormat || '';
      const itemPreferredSource = itemSpec?.preferredSourceExt || null;
      const itemOcrEnabled = Boolean(itemOptions?.ocrEnabled ?? globalOcrEnabled);
      const rawItemOcrLang = String(itemOptions?.ocrLanguage || globalOcrLang || 'ind+eng') as OcrLanguageCode;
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

        // Drain through the quota & magic-byte guarded stream
        const reader = guarded.stream.getReader();
        let ingestedBytes = 0;
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          if (value) ingestedBytes += value.byteLength;
        }

        const id = `vzc_${crypto.randomBytes(5).toString('hex')}`;
        const now = new Date().toISOString();
        const urlRetention = resolveDynamicRetentionPolicy({
          sourceFormat: guarded.sourceExt,
          targetFormat: resolvedTargetExt,
          fileName: guarded.fileName,
          sizeBytes: ingestedBytes,
          maxOverrideSeconds: TEMP_RETENTION_SECONDS,
        });
        const expiresAt = new Date(Date.now() + urlRetention.retentionSeconds * 1000).toISOString();
        const r2InputKey = buildSafeTempR2InputKey(id, guarded.fileName, guarded.sourceExt);
        const r2OutputKey = buildSafeTempR2OutputKey(id, guarded.fileName, resolvedTargetExt);
        const tier = resolveExecutionTier(guarded.sourceExt, resolvedTargetExt, ingestedBytes, itemOcrEnabled);
        const poolKey = resolvePoolKeyForJob(tier, guarded.sourceExt);
        const priorityTier: JobPriorityTier = session.isAuthenticated ? 'sso_priority' : 'standard';

        const guestSessionId = !session.isAuthenticated
          ? await resolveExpressGuestSession(req, res, true)
          : null;

        const job: ServerConversionJob = {
          id,
          sourceApp,
          actorSub: session.sub || null,
          actorLegacySub: session.legacyAuth0Sub || null,
          actorEmail: session.email,
          guestSessionId,
          inputFileName: guarded.fileName,
          sourceFormat: guarded.sourceExt,
          targetFormat: resolvedTargetExt,
          inputBytes: ingestedBytes,
          outputBytes: poolKey ? null : Math.max(256, Math.round(ingestedBytes * 0.85)),
          executionTier: tier,
          status: poolKey ? 'queued' : 'completed',
          priorityTier,
          poolKey,
          assignedSlot: null,
          ocrEnabled: itemOcrEnabled,
          ocrLanguage: itemOcrLanguage,
          r2InputKey,
          r2OutputKey,
          durationMs: poolKey ? null : 25,
          notes: `Ingesti Server-Side (${guarded.providerLabel} · 0 B kuota klien) · Auto-hapus ${formatRetentionDurationLabel(urlRetention.retentionSeconds, 'id')}`,
          retentionSeconds: urlRetention.retentionSeconds,
          retentionTier: urlRetention.tier,
          expiresAt,
          createdAt: now,
          updatedAt: now,
        };

        jobsStore.unshift(job);
        if (jobsStore.length > 200) jobsStore.length = 200;

        let queueTelemetry = undefined;
        if (poolKey && job.status === 'queued') {
          devPoolCoordinator.enqueueJob({
            jobId: job.id,
            poolKey,
            priorityTier,
            inputBytes: ingestedBytes,
          });
          pumpDevPool(poolKey);
          queueTelemetry = devPoolCoordinator.getJobTelemetry(job.id, poolKey) ?? undefined;
        }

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
          job: !actor.authorized && !session.isAuthenticated ? redactGuestJobDual(job) : job,
          ...(queueTelemetry ? { queueTelemetry } : {}),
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
    res.status(status).json({
      acceptedCount,
      rejectedCount,
      maxBatchAllowed: batchValidation.maxBatchAllowed,
      isAuthenticated: session.isAuthenticated,
      results,
    });
  });

  // ── Server-Side Guarded URL File Fetch & Inspection (`POST /api/v1/url/fetch-file`) ──
  app.post('/api/v1/url/fetch-file', async (req, res) => {
    const clientIp = req.ip || 'local';
    if (!checkRateLimit(`url_fetch:${clientIp}`, 30, 60_000)) {
      res.status(429).json({ error: 'Batas pengambilan tautan sementara tercapai (rate limit).' });
      return;
    }

    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const rawUrl = String(body.url || '').trim();
    const mode = String(body.mode || 'raw');

    const actor = await resolveRequestActor(req);
    const session = actor.user;
    const policy = resolveQuotaPolicy(process.env as Record<string, string | undefined>);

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
          res.status(400).json({
            error: `PDF Studio & OCR hanya menerima tautan berkas PDF atau gambar (.PDF, .PNG, .JPG, .WEBP), sedangkan tautan ini adalah .${guarded.sourceExt.toUpperCase()}.`,
          });
          return;
        }
      }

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

      if (mode === 'inspect_package') {
        const inspection = await inspectVzOrZipArchive(guarded.fileName, combined);
        res.json({
          ok: true,
          fileName: guarded.fileName,
          sourceFormat: guarded.sourceExt,
          provider: guarded.provider,
          providerLabel: guarded.providerLabel,
          inputBytes: total,
          inspection,
        });
        return;
      }

      res.setHeader('Content-Type', guarded.spec.mimeType || 'application/octet-stream');
      res.setHeader('X-VZ-File-Name', encodeURIComponent(guarded.fileName));
      res.setHeader('X-VZ-Source-Ext', guarded.sourceExt);
      res.setHeader('X-VZ-Provider-Label', encodeURIComponent(guarded.providerLabel));
      res.send(Buffer.from(combined));
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal mengambil berkas dari tautan.';
      const status = msg.includes('privasi dokumen VZ Desk') ? 403 : 400;
      res.status(status).json({ error: msg });
    }
  });

  app.delete('/api/v1/convert/jobs/:id', async (req, res) => {
    const idx = jobsStore.findIndex((j) => j.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: 'Job tidak ditemukan.' });
      return;
    }
    const actor = await resolveRequestActor(req);
    const session = actor.user;
    const guestSessionId =
      !actor.authorized && !session.isAuthenticated
        ? await resolveExpressGuestSession(req, res, false)
        : null;
    if (!canActorAccessJob(jobsStore[idx], session, actor.authorized, guestSessionId)) {
      res.status(403).json({ error: 'Akses ditolak (403). Anda tidak berwenang menghapus job milik pengguna lain.' });
      return;
    }
    const mode = req.query.mode === 'files_only' ? 'files_only' : 'full';
    const targetJob = jobsStore[idx];
    const stillActiveInputs = getDevActiveSharedInputKeys([targetJob.id], Date.now());
    const deletableKeys = selectDeletableR2Keys(
      [targetJob.r2InputKey, targetJob.r2OutputKey],
      stillActiveInputs
    );
    for (const delKey of deletableKeys) {
      devR2InputMetaStore.delete(delKey);
    }
    const purgedKeysCount = deletableKeys.length;

    // Cascade revoke any temporary share links tied to this job or its R2 output object
    let revokedShareCount = 0;
    for (const [tok, shareEntry] of shareStore.entries()) {
      if (shareEntry.jobId === targetJob.id || (targetJob.r2OutputKey && shareEntry.r2Key === targetJob.r2OutputKey)) {
        shareStore.delete(tok);
        revokedShareCount += 1;
      }
    }

    const activeTimer = devActiveTimers.get(targetJob.id);
    if (activeTimer) {
      clearTimeout(activeTimer);
      devActiveTimers.delete(targetJob.id);
    }
    const removedPool = targetJob.poolKey || resolvePoolKeyForJob(targetJob.executionTier, targetJob.sourceFormat);
    if (removedPool && (targetJob.status === 'queued' || targetJob.status === 'processing')) {
      devPoolCoordinator.releaseSlot({ jobId: targetJob.id, poolKey: removedPool });
      pumpDevPool(removedPool);
    }

    if (mode === 'files_only') {
      const nowIso = new Date().toISOString();
      targetJob.r2InputKey = null;
      targetJob.r2OutputKey = null;
      targetJob.expiresAt = nowIso;
      targetJob.notes = 'Berkas sementara telah dihapus permanen oleh pengguna (privasi instan).';
      targetJob.updatedAt = nowIso;
    } else {
      jobsStore.splice(idx, 1);
    }

    res.json({
      deleted: true,
      purgedFromServer: true,
      mode,
      id: req.params.id,
      purgedR2KeysCount: purgedKeysCount,
      revokedShareCount,
    });
  });

  app.post('/api/v1/convert/jobs/:id/cancel', async (req, res) => {
    const job = jobsStore.find((j) => j.id === req.params.id);
    if (!job) {
      res.json({ ok: true, cancelled: true, id: req.params.id });
      return;
    }
    const actor = await resolveRequestActor(req);
    const session = actor.user;
    const guestSessionId =
      !actor.authorized && !session.isAuthenticated
        ? await resolveExpressGuestSession(req, res, false)
        : null;
    if (!canActorAccessJob(job, session, actor.authorized, guestSessionId)) {
      res.status(403).json({ error: 'Akses ditolak (403). Job ini milik pengguna lain.' });
      return;
    }
    job.status = 'failed';
    job.notes = 'Dibatalkan oleh pengguna.';
    job.updatedAt = new Date().toISOString();

    const activeTimer = devActiveTimers.get(job.id);
    if (activeTimer) {
      clearTimeout(activeTimer);
      devActiveTimers.delete(job.id);
    }
    const removedPool = job.poolKey || resolvePoolKeyForJob(job.executionTier, job.sourceFormat);
    if (removedPool) {
      devPoolCoordinator.releaseSlot({ jobId: job.id, poolKey: removedPool });
      pumpDevPool(removedPool);
    }
    res.json({ ok: true, cancelled: true, id: job.id });
  });

  // ── Dev R2 Multipart Chunked Upload Endpoints ──────────────────────────
  const devMultipartParts = new Map<string, Set<number>>();
  const getDevHmacSecret = () =>
    process.env.CALLBACK_HMAC_SECRET ||
    process.env.MEDIA_WORKER_SECRET ||
    process.env.INTERNAL_RPC_SECRET ||
    process.env.VZ_ECOSYSTEM_SHARED_SECRET ||
    'vz-convert-internal-hmac-fallback-v1';

  app.post('/api/v1/upload/multipart/init', async (req, res) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const src = normalizeExtension(String(body.sourceFormat || ''));
    const tgt = normalizeExtension(String(body.targetFormat || ''));
    if (!getFormatSpec(src) || !getFormatSpec(tgt)) {
      res.status(400).json({ error: 'Format sumber atau target tidak didukung.' });
      return;
    }
    const actor = await resolveRequestActor(req);
    const session = actor.user;
    const inputFileName = String(body.inputFileName || `document.${src}`).trim().slice(0, 180);
    const inputBytes = Math.max(0, Number(body.inputBytes || 0));
    const policy = resolveQuotaPolicy(process.env as Record<string, string | undefined>);
    const quotaCheck = validateFileAgainstQuota(inputFileName, inputBytes, session.isAuthenticated, policy);
    if (!quotaCheck.allowed) {
      res.status(413).json({ error: quotaCheck.reasonId });
      return;
    }
    const jobId = `vzc_${crypto.randomBytes(5).toString('hex')}`;
    const uploadId = `mp_${crypto.randomBytes(8).toString('hex')}`;
    const r2InputKey = buildSafeTempR2InputKey(jobId, inputFileName, src);
    devMultipartParts.set(uploadId, new Set<number>());

    const uploadToken = await createSignedUploadSessionToken({
      jobId,
      uploadId,
      r2InputKey,
      inputBytes,
      expiresAtEpochSec: Math.floor(Date.now() / 1000) + 7200,
      secret: getDevHmacSecret(),
    });

    res.json({
      ok: true,
      jobId,
      uploadId,
      r2InputKey,
      uploadToken,
      chunkSizeBytes: DEFAULT_MULTIPART_CHUNK_BYTES,
    });
  });

  app.put(
    '/api/v1/upload/multipart/part',
    express.raw({ type: '*/*', limit: '32mb' }),
    async (req, res) => {
      const jobId = String(req.query.jobId || '').trim();
      const uploadId = String(req.query.uploadId || '').trim();
      const rawKey = String(req.query.r2InputKey || '').trim();
      const partNumber = Number(req.query.partNumber || '0');
      const inputBytes = Number(req.query.inputBytes || '0');
      const uploadToken = String(req.query.uploadToken || '').trim();
      const safeKey = sanitizeR2ObjectKey(rawKey);
      if (!jobId || !uploadId || !safeKey || !Number.isInteger(partNumber) || partNumber < 1) {
        res.status(400).json({ error: 'Parameter bagian unggahan multipart tidak valid.' });
        return;
      }
      const valid = await verifySignedUploadSessionToken({
        token: uploadToken,
        jobId,
        uploadId,
        r2InputKey: safeKey,
        inputBytes,
        secret: getDevHmacSecret(),
      });
      if (!valid) {
        res.status(401).json({ error: 'Sesi unggahan tidak valid atau kedaluwarsa.' });
        return;
      }
      let partsSet = devMultipartParts.get(uploadId);
      if (!partsSet) {
        partsSet = new Set<number>();
        devMultipartParts.set(uploadId, partsSet);
      }
      partsSet.add(partNumber);
      res.json({ ok: true, partNumber, etag: `dev-etag-${partNumber}` });
    }
  );

  app.post('/api/v1/upload/multipart/complete', async (req, res) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const jobId = String(body.jobId || '').trim();
    const uploadId = String(body.uploadId || '').trim();
    const rawKey = String(body.r2InputKey || '').trim();
    const uploadToken = String(body.uploadToken || '').trim();
    const inputBytes = Math.max(0, Number(body.inputBytes || 0));
    const safeKey = sanitizeR2ObjectKey(rawKey);
    if (!jobId || !uploadId || !safeKey) {
      res.status(400).json({ error: 'Data penyelesaian multipart tidak lengkap.' });
      return;
    }
    const valid = await verifySignedUploadSessionToken({
      token: uploadToken,
      jobId,
      uploadId,
      r2InputKey: safeKey,
      inputBytes,
      secret: getDevHmacSecret(),
    });
    if (!valid) {
      res.status(401).json({ error: 'Token sesi unggahan tidak valid.' });
      return;
    }
    devMultipartParts.delete(uploadId);

    const sourceFormat = normalizeExtension(String(body.sourceFormat || ''));
    const targetFormat = normalizeExtension(String(body.targetFormat || ''));
    const inputFileName = String(body.inputFileName || `document.${sourceFormat}`).trim().slice(0, 180);
    const ocrEnabled = Boolean(body.ocrEnabled);
    const rawOcrLang = String(body.ocrLanguage || 'ind+eng') as OcrLanguageCode;
    const ocrLanguage: OcrLanguageCode | null = ocrEnabled
      ? ALLOWED_OCR_LANGS.has(rawOcrLang)
        ? rawOcrLang
        : 'ind+eng'
      : null;
    const actor = await resolveRequestActor(req);
    const session = actor.user;
    const tier = resolveExecutionTier(sourceFormat, targetFormat, inputBytes, ocrEnabled);
    const poolKey = resolvePoolKeyForJob(tier, sourceFormat);
    const priorityTier: JobPriorityTier = session.isAuthenticated ? 'sso_priority' : 'standard';
    const now = new Date().toISOString();
    const mpRetention = resolveDynamicRetentionPolicy({
      sourceFormat,
      targetFormat,
      fileName: inputFileName,
      sizeBytes: inputBytes,
      maxOverrideSeconds: TEMP_RETENTION_SECONDS,
    });
    const expiresAt = new Date(Date.now() + mpRetention.retentionSeconds * 1000).toISOString();

    const mpSourceSha256 = normalizeSha256Hex(body.sourceSha256);
    if (mpSourceSha256) {
      devR2InputMetaStore.set(safeKey, {
        sizeBytes: inputBytes,
        sha256: mpSourceSha256,
        expiresAt,
      });
    }

    const guestSessionId = !session.isAuthenticated
      ? await resolveExpressGuestSession(req, res, true)
      : null;

    const job: ServerConversionJob = {
      id: jobId,
      sourceApp: 'portal',
      actorSub: session.sub || null,
      actorLegacySub: session.legacyAuth0Sub || null,
      actorEmail: session.email,
      guestSessionId,
      inputFileName,
      sourceFormat,
      targetFormat,
      inputBytes,
      outputBytes: null,
      executionTier: tier,
      status: 'queued',
      priorityTier,
      poolKey,
      assignedSlot: null,
      ocrEnabled,
      ocrLanguage,
      r2InputKey: safeKey,
      r2OutputKey: buildSafeTempR2OutputKey(jobId, inputFileName, targetFormat),
      sourceSha256: mpSourceSha256,
      durationMs: null,
      notes: `Antrean Cloud Container · Auto-hapus ${formatRetentionDurationLabel(mpRetention.retentionSeconds, 'id')}.`,
      retentionSeconds: mpRetention.retentionSeconds,
      retentionTier: mpRetention.tier,
      expiresAt,
      createdAt: now,
      updatedAt: now,
    };

    jobsStore.unshift(job);
    if (jobsStore.length > 200) jobsStore.length = 200;

    let initialTelemetry = undefined;
    if (poolKey) {
      devPoolCoordinator.enqueueJob({
        jobId: job.id,
        poolKey,
        priorityTier,
        inputBytes,
      });
      pumpDevPool(poolKey);
      initialTelemetry = devPoolCoordinator.getJobTelemetry(job.id, poolKey) ?? undefined;
    }

    res.status(202).json({
      job: !actor.authorized && !session.isAuthenticated ? redactGuestJobDual(job) : job,
      ...(initialTelemetry ? { queueTelemetry: initialTelemetry } : {}),
    });
  });

  app.post('/api/v1/upload/multipart/abort', async (req, res) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const uploadId = String(body.uploadId || '').trim();
    const jobId = String(body.jobId || '').trim();
    if (uploadId) {
      devMultipartParts.delete(uploadId);
    }
    res.json({ ok: true, aborted: true, jobId, uploadId });
  });

  // ── Media Worker (Azure Container Apps / VPS FFmpeg) Signed Callback ───
  app.post('/api/v1/callbacks/media-worker', async (req, res) => {
    const hmacSecret = process.env.CALLBACK_HMAC_SECRET || '';
    const workerSecret = process.env.MEDIA_WORKER_SECRET || '';
    const sigHeader = String(req.headers['x-vz-signature'] || '');
    const authHeader = String(req.headers.authorization || '');
    const rawBody = (req as express.Request & { rawBody?: string }).rawBody ?? JSON.stringify(req.body || {});

    let authorized = false;
    if (hmacSecret && sigHeader) {
      authorized = await verifyHmacSha256Hex(hmacSecret, rawBody, sigHeader);
    } else if (workerSecret && authHeader.startsWith('Bearer ')) {
      authorized = await timingSafeStringEqual(workerSecret, authHeader.slice(7).trim());
    }

    if (!authorized) {
      res.status(401).json({ error: 'Signature atau Bearer secret Media Worker tidak valid.' });
      return;
    }

    const body = req.body as Record<string, unknown>;
    const jobId = String(body.jobId || '');
    const job = jobsStore.find((j) => j.id === jobId);
    if (!job) {
      res.status(404).json({ error: 'Job callback tidak ditemukan.' });
      return;
    }

    job.status = body.status === 'failed' ? 'failed' : 'completed';
    if (typeof body.outputBytes === 'number') job.outputBytes = body.outputBytes;
    if (typeof body.durationMs === 'number') job.durationMs = body.durationMs;
    if (typeof body.notes === 'string') job.notes = body.notes.slice(0, 300);
    job.updatedAt = new Date().toISOString();

    res.json({ ok: true, job });
  });

  // ── Legal Abuse / DMCA Reporting Endpoint ──────────────────────────────
  app.post('/api/v1/legal/abuse-report', (req, res) => {
    const clientIp = req.ip || 'local';
    if (!checkRateLimit(`abuse:${clientIp}`, 10, 60_000)) {
      res.status(429).json({ error: 'Terlalu banyak laporan dalam waktu singkat.' });
      return;
    }
    const body = req.body as Record<string, unknown>;
    const category = String(body.category || '').trim().slice(0, 60);
    const reporterEmail = String(body.reporterEmail || '').trim().slice(0, 120);
    const referenceUrl = String(body.referenceUrl || '').trim().slice(0, 240);
    const details = String(body.details || '').trim().slice(0, 2000);

    if (!category || !reporterEmail || !reporterEmail.includes('@') || details.length < 10) {
      res.status(400).json({ error: 'Mohon lengkapi kategori, email pelapor yang valid, dan deskripsi minimal 10 karakter.' });
      return;
    }

    const report: AbuseReportRecord = {
      id: `vza_${crypto.randomBytes(4).toString('hex')}`,
      category,
      reporterEmail,
      referenceUrl,
      details,
      createdAt: new Date().toISOString(),
    };
    abuseReports.unshift(report);

    res.status(201).json({
      ok: true,
      ticketId: report.id,
      routedTo: 'abuse@imy.li',
      message: 'Laporan diterima dan dicatat untuk peninjauan kepatuhan PT Galeri Langkah Bahagia Yuwana (galbay).',
    });
  });

  // ── Temporary 3-Hour Share Links (Upload, Job Share, Inspect, Download, Revoke) ──
  app.post(
    '/api/v1/shares',
    express.raw({ type: '*/*', limit: `${Math.ceil(MAX_BROWSER_SHARE_UPLOAD_BYTES / (1024 * 1024))}mb` }),
    async (req, res) => {
      purgeExpiredShares();
      const clientIp = req.ip || 'local';
      if (!checkRateLimit(`share:${clientIp}`, 30, 60_000)) {
        res.status(429).json({ error: 'Batas unggah tautan berbagi tercapai. Coba lagi sebentar.' });
        return;
      }

      const rawBuf = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      if (rawBuf.byteLength === 0) {
        res.status(400).json({ error: 'Berkas kosong tidak dapat dibagikan.' });
        return;
      }
      if (rawBuf.byteLength > MAX_BROWSER_SHARE_UPLOAD_BYTES) {
        res.status(413).json({ error: 'Ukuran berkas untuk tautan berbagi langsung melebihi batas 25 MB.' });
        return;
      }

      const resolvedAuth = await resolveExpressAuthHeader(req);
      const session = await verifyVzAccountsBearerToken(resolvedAuth.authHeader, resolveServerAuthOptions());

      const rawHeaderName = String(req.headers['x-vz-file-name'] || 'vz-converted.bin');
      let decodedName = rawHeaderName;
      try {
        decodedName = decodeURIComponent(rawHeaderName);
      } catch {
        decodedName = rawHeaderName;
      }
      const targetFormat = normalizeExtension(String(req.headers['x-vz-target-format'] || ''));
      const sourceFormat = normalizeExtension(String(req.headers['x-vz-source-format'] || ''));
      const safeFileName = sanitizeShareFileName(decodedName, targetFormat || 'bin');
      const policy = resolveQuotaPolicy(process.env as Record<string, string | undefined>);
      const quotaCheck = validateFileAgainstQuota(safeFileName, rawBuf.byteLength, session.isAuthenticated, policy);
      if (!quotaCheck.allowed) {
        res.status(413).json({ error: quotaCheck.reasonId });
        return;
      }

      const token = generateUrlSafeShareToken(16);
      const revokeToken = generateUrlSafeShareToken(16);
      const r2Key = buildShareR2ObjectKey(token, safeFileName);
      const now = new Date();
      const createdAt = now.toISOString();
      const shareRetention = resolveDynamicRetentionPolicy({
        sourceFormat,
        targetFormat,
        fileName: safeFileName,
        sizeBytes: rawBuf.byteLength,
        maxOverrideSeconds: TEMP_RETENTION_SECONDS,
      });
      const expiresAt = new Date(now.getTime() + shareRetention.retentionSeconds * 1000).toISOString();
      const mimeType = String(req.headers['content-type'] || 'application/octet-stream').split(';')[0].trim() || 'application/octet-stream';
      const providedSha = String(req.headers['x-vz-sha256'] || '').trim();
      const sha256 = /^[a-f0-9]{64}$/i.test(providedSha)
        ? providedSha.toLowerCase()
        : crypto.createHash('sha256').update(rawBuf).digest('hex');

      const entry: LocalShareStoreEntry = {
        token,
        jobId: null,
        actorEmail: session.email,
        fileName: safeFileName,
        sourceFormat: sourceFormat || null,
        targetFormat: targetFormat || null,
        mimeType,
        sizeBytes: rawBuf.byteLength,
        sha256,
        r2Key,
        revokeHash: sha256HexNode(revokeToken),
        downloadsCount: 0,
        retentionSeconds: shareRetention.retentionSeconds,
        timerOrigin: 'share_upload',
        fileLandedAt: createdAt,
        createdAt,
        expiresAt,
        bytes: rawBuf,
      };
      shareStore.set(token, entry);
      if (shareStore.size > 100) {
        const oldestKey = shareStore.keys().next().value;
        if (oldestKey) shareStore.delete(oldestKey);
      }

      res.status(201).json({ share: formatShareResponse(entry, req, revokeToken) });
    }
  );

  app.post('/api/v1/shares/from-job/:id', async (req, res) => {
    purgeExpiredShares();
    purgeExpiredTempReferences();
    const job = jobsStore.find((j) => j.id === req.params.id);
    if (!job) {
      res.status(404).json({ error: 'Job konversi tidak ditemukan.' });
      return;
    }
    const actor = await resolveRequestActor(req);
    const guestSessionId =
      !actor.authorized && !actor.user.isAuthenticated
        ? await resolveExpressGuestSession(req, res, false)
        : null;
    if (!canActorAccessJob(job, actor.user, actor.authorized, guestSessionId)) {
      res.status(403).json({ error: 'Akses ditolak (403). Anda hanya dapat membagikan job milik sendiri.' });
      return;
    }
    const jobShareRetention = resolveDynamicRetentionPolicy({
      sourceFormat: job.sourceFormat,
      targetFormat: job.targetFormat,
      fileName: job.inputFileName,
      sizeBytes: Math.max(job.inputBytes || 0, job.outputBytes || 0),
      maxOverrideSeconds: TEMP_RETENTION_SECONDS,
    });
    const effectiveRetentionSeconds = job.retentionSeconds || jobShareRetention.retentionSeconds;
    const retentionHoursLabel = formatRetentionDurationLabel(effectiveRetentionSeconds, 'id');
    if (!job.r2OutputKey || (job.expiresAt && isShareExpired(job.expiresAt))) {
      res.status(404).json({
        error: `Berkas hasil konversi sudah tidak tersedia atau telah melewati masa retensi ${retentionHoursLabel}.`,
      });
      return;
    }

    const token = generateUrlSafeShareToken(16);
    const revokeToken = generateUrlSafeShareToken(16);
    const safeFileName = sanitizeShareFileName(
      `${job.inputFileName.replace(/\.[^/.]+$/, '')}.${job.targetFormat}`,
      job.targetFormat
    );
    const spec = getFormatSpec(job.targetFormat);
    const mimeType = spec?.mimeType || 'application/octet-stream';
    const now = new Date();
    const createdAt = now.toISOString();
    const jobLandedMs = Date.parse(job.createdAt);
    const fallbackExpires = new Date(
      (Number.isFinite(jobLandedMs) ? jobLandedMs : now.getTime()) + effectiveRetentionSeconds * 1000
    ).toISOString();
    const expiresAt = job.expiresAt || fallbackExpires;
    if (isShareExpired(expiresAt, now.getTime())) {
      res.status(404).json({
        error: `Masa simpan berkas di server (${retentionHoursLabel}) sudah berakhir.`,
      });
      return;
    }
    const sampleBytes = Buffer.from(
      `VZ Convert Preview Artifact\nJob ID: ${job.id}\nFile: ${safeFileName}\nR2 Key: ${job.r2OutputKey}\n`,
      'utf8'
    );

    const entry: LocalShareStoreEntry = {
      token,
      jobId: job.id,
      actorEmail: actor.user.email,
      fileName: safeFileName,
      sourceFormat: job.sourceFormat,
      targetFormat: job.targetFormat,
      mimeType,
      sizeBytes: job.outputBytes || sampleBytes.byteLength,
      sha256: crypto.createHash('sha256').update(sampleBytes).digest('hex'),
      r2Key: job.r2OutputKey,
      revokeHash: sha256HexNode(revokeToken),
      downloadsCount: 0,
      retentionSeconds: effectiveRetentionSeconds,
      timerOrigin: 'server_job',
      fileLandedAt: job.createdAt,
      createdAt,
      expiresAt,
      bytes: sampleBytes,
    };
    shareStore.set(token, entry);
    res.status(201).json({ share: formatShareResponse(entry, req, revokeToken) });
  });

  app.get('/api/v1/shares/:token', (req, res) => {
    purgeExpiredShares();
    const token = req.params.token;
    if (!isValidShareToken(token)) {
      res.status(404).json({
        error: 'Tautan berbagi telah kedaluwarsa (melewati masa retensi 1–3 jam) atau berkas sudah dihapus.',
        expired: true,
      });
      return;
    }
    const entry = shareStore.get(token);
    const linkedJob = entry?.jobId ? jobsStore.find((j) => j.id === entry.jobId) : null;
    const linkedJobPurged = Boolean(entry?.jobId && linkedJob && !linkedJob.r2OutputKey);
    if (!entry || linkedJobPurged || isShareExpired(entry.expiresAt)) {
      shareStore.delete(token);
      res.status(404).json({
        error: 'Tautan berbagi telah kedaluwarsa (melewati masa retensi 1–3 jam) atau berkas sudah dihapus.',
        expired: true,
      });
      return;
    }
    res.json({ share: formatShareResponse(entry, req) });
  });

  app.get('/api/v1/shares/:token/download', (req, res) => {
    purgeExpiredShares();
    const token = req.params.token;
    const entry = isValidShareToken(token) ? shareStore.get(token) : undefined;
    const linkedJob = entry?.jobId ? jobsStore.find((j) => j.id === entry.jobId) : null;
    const linkedJobPurged = Boolean(entry?.jobId && linkedJob && !linkedJob.r2OutputKey);
    if (!entry || linkedJobPurged || isShareExpired(entry.expiresAt)) {
      shareStore.delete(token);
      res.status(404).json({
        error: 'Tautan berbagi telah kedaluwarsa (melewati masa retensi 1–3 jam) atau berkas sudah dihapus.',
        expired: true,
      });
      return;
    }
    entry.downloadsCount += 1;
    const safeFileName = sanitizeShareFileName(entry.fileName);
    res.setHeader('Content-Type', entry.mimeType);
    res.setHeader('Content-Disposition', `attachment; filename="${safeFileName}"`);
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    res.setHeader('Cache-Control', 'private, no-store');
    res.send(entry.bytes);
  });

  app.delete('/api/v1/shares/:token', async (req, res) => {
    purgeExpiredShares();
    const token = req.params.token;
    const entry = isValidShareToken(token) ? shareStore.get(token) : undefined;
    if (!entry) {
      res.status(404).json({ error: 'Tautan berbagi tidak ditemukan atau sudah terhapus.' });
      return;
    }
    const providedRevoke = typeof req.headers['x-vz-revoke-token'] === 'string' ? req.headers['x-vz-revoke-token'] : '';
    let authorized = false;
    if (providedRevoke) {
      authorized = await timingSafeStringEqual(entry.revokeHash, sha256HexNode(providedRevoke.trim()));
    }
    if (!authorized) {
      const actor = await resolveRequestActor(req);
      if (actor.authorized) {
        authorized = true;
      } else if (
        actor.user.isAuthenticated &&
        actor.user.email &&
        entry.actorEmail &&
        entry.actorEmail.toLowerCase() === actor.user.email.toLowerCase()
      ) {
        authorized = true;
      }
    }
    if (!authorized) {
      res.status(403).json({ error: 'Akses ditolak (403). Anda tidak berwenang mencabut tautan berbagi ini.' });
      return;
    }
    shareStore.delete(token);
    res.json({ deleted: true, token });
  });

  // ── 2-Mode Document / PDF Text Translate (Free No-Key & BYOK HTTPS Anti-SSRF) ──
  app.post('/api/v1/translate', async (req, res) => {
    const clientIp = req.ip || 'local';
    if (!checkRateLimit(`translate:${clientIp}`, 40, 60_000)) {
      res.status(429).json({ error: 'Terlalu banyak permintaan terjemahan. Silakan tunggu sebentar.' });
      return;
    }
    const outcome = await handleDocumentTranslateRequest(
      (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>
    );
    res.setHeader('Cache-Control', 'private, no-store');
    if (!outcome.ok) {
      res.status(outcome.status).json({ error: outcome.error });
      return;
    }
    res.json({
      ok: true,
      translatedText: outcome.translatedText,
      engine: outcome.engine,
    });
  });

  // ── Cross-Extension Batch Merge (Video / Audio / Archive -> CF Container Pool) ──
  app.post('/api/v1/convert/batch-merge', async (req, res) => {
    const clientIp = req.ip || 'local';
    if (!checkRateLimit(`batch_merge:${clientIp}`, 20, 60_000)) {
      res.status(429).json({ error: 'Batas antrean penggabungan tercapai. Coba lagi sebentar.' });
      return;
    }
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const targetFormat = normalizeExtension(String(body.targetFormat || ''));
    if (targetFormat === 'rar' || targetFormat === 'cbr') {
      res.status(400).json({ error: 'Format .rar hanya didukung sebagai input/ekstrak, bukan format keluaran.' });
      return;
    }
    const kind = String(body.kind || 'video');
    res.status(501).json({
      error: `Penggabungan cloud lintas ekstensi (${kind} → .${targetFormat || 'out'}) aktif penuh pada Cloudflare Containers produksi (MediaFfmpegContainer / AssetRawArchiveContainer).`,
    });
  });

  // ── VZ Media Studio (studio.vz.gay · media.vz.gay · photo.vz.gay) APIs & WS Collab ──
  const httpServer = http.createServer(app);
  mountStudioBackendAndWebSockets(app, httpServer, {
    getSessionSecret: getServerGuestCookieSecret,
    isProd: IS_PROD,
  });

  // ── Vite Middleware (Dev) or Static Dist + Dynamic SEO (Prod) ──────────
  const resolveShareRouteStatus = (pathname: string): { status: number; titleOverride: string | null } => {
    const tok = extractShareTokenFromPath(pathname);
    if (!tok) return { status: 200, titleOverride: null };
    purgeExpiredShares();
    const entry = isValidShareToken(tok) ? shareStore.get(tok) : undefined;
    if (!entry || isShareExpired(entry.expiresAt)) {
      return {
        status: 404,
        titleOverride: '404 — Tautan Berbagi Kedaluwarsa atau Tidak Ditemukan · VZ Convert',
      };
    }
    return {
      status: 200,
      titleOverride: `Unduh ${entry.fileName} · Tautan Sementara 3 Jam · VZ Convert`,
    };
  };

  if (!IS_PROD) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'custom',
    });
    app.use(vite.middlewares);

    app.use('*', async (req, res, next) => {
      try {
        const cleanPath = req.originalUrl.split('?')[0];
        const shareMeta = resolveShareRouteStatus(cleanPath);
        const templatePath = path.resolve(process.cwd(), 'index.html');
        let html = fs.readFileSync(templatePath, 'utf-8');
        html = injectDynamicSeoIntoHtml(html, cleanPath);
        if (shareMeta.titleOverride) {
          html = html.replace(/<title>[\s\S]*?<\/title>/i, `<title>${escapeHtmlAttr(shareMeta.titleOverride)}</title>`);
          res.setHeader('X-Robots-Tag', 'noindex, nofollow');
          res.setHeader('Cache-Control', 'no-store');
        }
        html = await vite.transformIndexHtml(req.originalUrl, html);
        res.status(shareMeta.status).set({ 'Content-Type': 'text/html; charset=utf-8' }).end(html);
      } catch (err) {
        vite.ssrFixStacktrace(err as Error);
        next(err);
      }
    });
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir, { index: false }));
    app.use('*', (req, res) => {
      const cleanPath = req.originalUrl.split('?')[0];
      const shareMeta = resolveShareRouteStatus(cleanPath);
      const indexHtml = fs.readFileSync(path.join(distDir, 'index.html'), 'utf-8');
      let finalHtml = injectDynamicSeoIntoHtml(indexHtml, cleanPath);
      if (shareMeta.titleOverride) {
        finalHtml = finalHtml.replace(/<title>[\s\S]*?<\/title>/i, `<title>${escapeHtmlAttr(shareMeta.titleOverride)}</title>`);
        res.setHeader('X-Robots-Tag', 'noindex, nofollow');
        res.setHeader('Cache-Control', 'no-store');
      }
      res.status(shareMeta.status).set({ 'Content-Type': 'text/html; charset=utf-8' }).end(finalHtml);
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`[VZ Media Studio] studio.vz.gay · photo.vz.gay · media.vz.gay aktif di http://localhost:${PORT}`);
  });
}

startServer();
