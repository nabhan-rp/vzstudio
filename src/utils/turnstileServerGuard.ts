/**
 * VZ Media Studio & VZ Photo — Server-Side Access-Level, Quota, IP Rate-Limit,
 * Cloudflare Service Binding Bypass & Cloudflare Turnstile (`siteverify`) Guard
 *
 * Follows:
 * - Official Cloudflare Turnstile Spin contract (`siteverify`, single-use token,
 *   `action` matching, `hostname` allowlist, fail-closed in production)
 * - `nabhan-rp/vzsupport` Turnstile Managed client key (`0x4AAAAAAGWaOorjmzmCqhEP`)
 * - `nabhan-rp/vzmail` Worker-to-Worker Service Binding bypass (cryptographic
 *   constant-time `X-VZ-Internal-Secret` — NEVER wildcard Origin/Referer bypass)
 * - Pure Web Crypto + Fetch so it runs identically in Cloudflare Workers and Express Node.js.
 */
import {
  DEFAULT_AUTH_USER_RPM_LIMIT,
  DEFAULT_DAILY_AI_QUOTA_CREDITS,
  DEFAULT_PUBLIC_IP_RPM_LIMIT,
  evaluateFeatureAccess,
  isOpenNonProductionHost,
  isProductionAccessEnforced,
  normalizeHostname,
  SMART_BURST_ESCALATION_THRESHOLD,
  STUDIO_FEATURE_POLICIES,
  VZ_DEFAULT_TURNSTILE_EXPECTED_HOSTNAMES,
  VZ_DEFAULT_TURNSTILE_SITE_KEY,
  type StudioFeatureId,
} from './accessPolicy';
import { timingSafeStringEqual } from './vzAuthVerify';

export const TURNSTILE_SITEVERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
const MAX_TURNSTILE_TOKEN_LENGTH = 2048;
const TURNSTILE_TIMEOUT_MS = 6000;

export interface TurnstileKvLike {
  get(key: string): Promise<string | null>;
  put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>;
}

export interface TurnstileSiteverifyResponse {
  success: boolean;
  challenge_ts?: string;
  hostname?: string;
  action?: string;
  cdata?: string;
  'error-codes'?: string[];
}

export interface TurnstileVerifyResult {
  ok: boolean;
  status: number;
  mode:
    | 'local_dev_bypass'
    | 'service_binding_bypass'
    | 'turnstile_verified'
    | 'not_required'
    | 'rejected';
  hostname?: string;
  action?: string;
  error?: string;
  errorCodes?: string[];
  turnstileRequired?: boolean;
}

export interface ProductionGuardEnvLike {
  TURNSTILE_SITE_KEY?: string;
  TURNSTILE_SECRET_KEY?: string;
  TURNSTILE_SECRET?: string;
  TURNSTILE_EXPECTED_HOSTNAMES?: string;
  INTERNAL_RPC_SECRET?: string;
  DAILY_AI_QUOTA_CREDITS?: string;
  PUBLIC_IP_RPM_LIMIT?: string;
  AUTH_USER_RPM_LIMIT?: string;
  STUDIO_KV?: TurnstileKvLike;
}

export function resolveTurnstileSiteKey(env?: Pick<ProductionGuardEnvLike, 'TURNSTILE_SITE_KEY'> | null): string {
  const configured = (env?.TURNSTILE_SITE_KEY || '').trim();
  return configured || VZ_DEFAULT_TURNSTILE_SITE_KEY;
}

export function resolveTurnstileSecretKey(
  env?: Pick<ProductionGuardEnvLike, 'TURNSTILE_SECRET_KEY' | 'TURNSTILE_SECRET'> | null
): string {
  return (env?.TURNSTILE_SECRET_KEY || env?.TURNSTILE_SECRET || '').trim();
}

/**
 * Verifies whether an incoming request came from a trusted Cloudflare Worker-to-Worker
 * Service Binding within the VZ ecosystem (monorepo or multi-repo such as vzbuilder / vzmail / vzmedia).
 *
 * Security rule (matching `vzmail` best practice):
 * - NEVER bypass Turnstile based solely on wildcard `Origin` / `Referer` headers.
 * - Requires a constant-time match of `X-VZ-Internal-Secret` against `INTERNAL_RPC_SECRET`
 *   (and optionally validates `X-VZ-Service-Caller` or `.internal` hostname).
 */
export async function isTrustedInternalServiceBindingRequest(params: {
  internalSecretHeader?: string | null;
  expectedInternalSecret?: string | null;
  serviceCallerHeader?: string | null;
  requestHostname?: string | null;
}): Promise<boolean> {
  const provided = (params.internalSecretHeader || '').trim();
  const expected = (params.expectedInternalSecret || '').trim();
  if (!provided || !expected || expected.length < 16) {
    return false;
  }
  const secretValid = await timingSafeStringEqual(provided, expected);
  if (!secretValid) return false;

  // Optional sanity check: if X-VZ-Service-Caller is provided, ensure it's a clean worker identifier
  const caller = (params.serviceCallerHeader || '').trim();
  if (caller && !/^[a-z0-9_-]{2,48}$/i.test(caller)) {
    return false;
  }
  return true;
}

function isLocalhostLike(host: string): boolean {
  return (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '::1' ||
    host.endsWith('.localhost') ||
    host === 'example.com'
  );
}

/**
 * Validates the `hostname` returned by Cloudflare Turnstile `siteverify`.
 * Per Cloudflare Turnstile Spin rules: production backends MUST NEVER accept
 * `localhost`, `127.0.0.1`, or `example.com` tokens!
 */
export function isAllowedTurnstileHostname(
  returnedHostname: string | undefined | null,
  requestHostname: string,
  expectedHostnamesCsv?: string | null
): boolean {
  const h = normalizeHostname(returnedHostname);
  const reqHost = normalizeHostname(requestHostname);
  const reqIsOpen = isOpenNonProductionHost(reqHost);

  if (!h) {
    // Reject empty hostname in production fail-closed
    return reqIsOpen;
  }
  if (!reqIsOpen && isLocalhostLike(h)) {
    return false;
  }
  if (reqIsOpen && h === 'example.com') {
    return true;
  }

  const rawCsv = (expectedHostnamesCsv || VZ_DEFAULT_TURNSTILE_EXPECTED_HOSTNAMES).trim();
  const allowed = new Set(
    rawCsv
      .split(',')
      .map((item) => normalizeHostname(item))
      .filter((item) => Boolean(item) && (reqIsOpen || !isLocalhostLike(item)))
  );

  if (allowed.size > 0 && allowed.has(h)) {
    return true;
  }
  if (h === reqHost && !isLocalhostLike(h)) {
    return true;
  }
  return false;
}

function mapTurnstileUserError(codes: string[]): string {
  if (codes.includes('timeout-or-duplicate')) {
    return 'Verifikasi keamanan kedaluwarsa atau sudah digunakan. Muat ulang verifikasi lalu coba lagi.';
  }
  if (codes.includes('invalid-input-response') || codes.includes('missing-input-response')) {
    return 'Selesaikan verifikasi keamanan terlebih dahulu sebelum melanjutkan.';
  }
  if (codes.includes('invalid-input-secret') || codes.includes('missing-input-secret')) {
    return 'Verifikasi keamanan sedang tidak tersedia sementara. Coba lagi beberapa saat.';
  }
  return 'Verifikasi keamanan gagal. Silakan muat ulang dan coba kembali.';
}

/**
 * Performs canonical Cloudflare Turnstile `siteverify` validation with:
 * - Single-use `idempotency_key`
 * - `success === true`
 * - `action` validation
 * - `hostname` allowlist validation
 * - Strict fail-closed in production if `TURNSTILE_SECRET_KEY` is missing.
 */
export async function verifyCloudflareTurnstileToken(params: {
  token?: string | null;
  requestHostname: string;
  clientIp?: string | null;
  expectedAction?: string | null;
  env?: ProductionGuardEnvLike | null;
  explicitMode?: 'auto' | 'production' | 'open';
  fetchFn?: typeof fetch;
}): Promise<TurnstileVerifyResult> {
  const enforced = isProductionAccessEnforced(params.requestHostname, params.explicitMode);
  const secretKey = resolveTurnstileSecretKey(params.env);
  const token = (params.token || '').trim();

  if (!enforced) {
    return {
      ok: true,
      status: 200,
      mode: 'local_dev_bypass',
    };
  }

  if (!secretKey) {
    return {
      ok: false,
      status: 503,
      mode: 'rejected',
      error: 'Layanan verifikasi keamanan produksi belum aktif. Hubungi pengelola layanan.',
      errorCodes: ['missing-input-secret'],
      turnstileRequired: true,
    };
  }

  if (!token) {
    return {
      ok: false,
      status: 403,
      mode: 'rejected',
      error: 'Selesaikan verifikasi keamanan terlebih dahulu sebelum melanjutkan.',
      errorCodes: ['missing-input-response'],
      turnstileRequired: true,
    };
  }

  if (token.length > MAX_TURNSTILE_TOKEN_LENGTH) {
    return {
      ok: false,
      status: 400,
      mode: 'rejected',
      error: 'Format verifikasi keamanan tidak valid.',
      errorCodes: ['invalid-input-response'],
      turnstileRequired: true,
    };
  }

  const body = new URLSearchParams();
  body.set('secret', secretKey);
  body.set('response', token);
  const ip = (params.clientIp || '').trim();
  if (ip) {
    body.set('remoteip', ip);
  }
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    body.set('idempotency_key', crypto.randomUUID());
  }

  const impl = params.fetchFn || fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TURNSTILE_TIMEOUT_MS);

  try {
    const resp = await impl(TURNSTILE_SITEVERIFY_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
      signal: controller.signal,
    });

    if (!resp.ok) {
      return {
        ok: false,
        status: 503,
        mode: 'rejected',
        error: 'Layanan verifikasi keamanan sedang sibuk. Silakan coba lagi.',
        errorCodes: [`http-${resp.status}`],
        turnstileRequired: true,
      };
    }

    const outcome = (await resp.json()) as TurnstileSiteverifyResponse;
    if (!outcome || outcome.success !== true) {
      const codes = Array.isArray(outcome?.['error-codes'])
        ? outcome['error-codes'].map(String)
        : ['verification-failed'];
      return {
        ok: false,
        status: 403,
        mode: 'rejected',
        error: mapTurnstileUserError(codes),
        errorCodes: codes,
        turnstileRequired: true,
      };
    }

    if (params.expectedAction && outcome.action && outcome.action !== params.expectedAction) {
      return {
        ok: false,
        status: 403,
        mode: 'rejected',
        error: 'Verifikasi keamanan tidak sesuai dengan aksi yang diminta. Muat ulang dan coba lagi.',
        errorCodes: ['action-mismatch'],
        turnstileRequired: true,
      };
    }

    if (
      !isAllowedTurnstileHostname(
        outcome.hostname,
        params.requestHostname,
        params.env?.TURNSTILE_EXPECTED_HOSTNAMES
      )
    ) {
      return {
        ok: false,
        status: 403,
        mode: 'rejected',
        error: 'Verifikasi keamanan tidak cocok dengan domain layanan ini.',
        errorCodes: ['hostname-mismatch'],
        turnstileRequired: true,
      };
    }

    return {
      ok: true,
      status: 200,
      mode: 'turnstile_verified',
      hostname: outcome.hostname,
      action: outcome.action,
    };
  } catch {
    return {
      ok: false,
      status: 503,
      mode: 'rejected',
      error: 'Tidak dapat menghubungi layanan verifikasi keamanan. Silakan coba lagi.',
      errorCodes: ['siteverify-network-error'],
      turnstileRequired: true,
    };
  } finally {
    clearTimeout(timer);
  }
}

// ── Sliding-Window IP Rate Limit + Per-Account Daily AI Quota & Smart Burst Detection ──

interface WindowBucket {
  timestamps: number[];
}

interface DailyQuotaBucket {
  dayKey: string;
  usedCredits: number;
}

export class SlidingRateAndQuotaTracker {
  private readonly ipWindows = new Map<string, WindowBucket>();
  private readonly userWindows = new Map<string, WindowBucket>();
  private readonly userDailyQuota = new Map<string, DailyQuotaBucket>();
  private readonly windowMs: number;

  constructor(windowMs = 60_000) {
    this.windowMs = windowMs;
  }

  private getUtcDayKey(nowMs: number): string {
    return new Date(nowMs).toISOString().slice(0, 10);
  }

  private pruneAndCount(map: Map<string, WindowBucket>, key: string, nowMs: number, record: boolean): number {
    const cutoff = nowMs - this.windowMs;
    const entry = map.get(key) || { timestamps: [] };
    entry.timestamps = entry.timestamps.filter((ts) => ts > cutoff);
    if (record) {
      entry.timestamps.push(nowMs);
    }
    if (entry.timestamps.length > 0) {
      map.set(key, entry);
    } else {
      map.delete(key);
    }
    // Keep memory bounded in long-lived instances
    if (map.size > 4000) {
      const oldestKey = map.keys().next().value;
      if (oldestKey) map.delete(oldestKey);
    }
    return entry.timestamps.length;
  }

  recordIpRequest(ipKey: string, nowMs = Date.now()): number {
    return this.pruneAndCount(this.ipWindows, ipKey || 'unknown', nowMs, true);
  }

  peekIpBurst(ipKey: string, nowMs = Date.now()): number {
    return this.pruneAndCount(this.ipWindows, ipKey || 'unknown', nowMs, false);
  }

  recordUserRequest(userSub: string, nowMs = Date.now()): number {
    return this.pruneAndCount(this.userWindows, userSub, nowMs, true);
  }

  peekUserBurst(userSub: string, nowMs = Date.now()): number {
    return this.pruneAndCount(this.userWindows, userSub, nowMs, false);
  }

  consumeDailyAiQuota(
    userSub: string,
    weight: number,
    dailyLimit = DEFAULT_DAILY_AI_QUOTA_CREDITS,
    nowMs = Date.now()
  ): { allowed: boolean; used: number; remaining: number; limit: number } {
    if (weight <= 0) {
      const current = this.getDailyAiQuota(userSub, dailyLimit, nowMs);
      return { allowed: true, ...current };
    }
    const dayKey = this.getUtcDayKey(nowMs);
    const existing = this.userDailyQuota.get(userSub);
    const usedSoFar = existing && existing.dayKey === dayKey ? existing.usedCredits : 0;
    if (usedSoFar + weight > dailyLimit) {
      return {
        allowed: false,
        used: usedSoFar,
        remaining: Math.max(0, dailyLimit - usedSoFar),
        limit: dailyLimit,
      };
    }
    const nextUsed = usedSoFar + weight;
    this.userDailyQuota.set(userSub, { dayKey, usedCredits: nextUsed });
    return {
      allowed: true,
      used: nextUsed,
      remaining: Math.max(0, dailyLimit - nextUsed),
      limit: dailyLimit,
    };
  }

  getDailyAiQuota(
    userSub: string,
    dailyLimit = DEFAULT_DAILY_AI_QUOTA_CREDITS,
    nowMs = Date.now()
  ): { used: number; remaining: number; limit: number } {
    const dayKey = this.getUtcDayKey(nowMs);
    const existing = this.userDailyQuota.get(userSub);
    const used = existing && existing.dayKey === dayKey ? existing.usedCredits : 0;
    return {
      used,
      remaining: Math.max(0, dailyLimit - used),
      limit: dailyLimit,
    };
  }

  resetForTest(): void {
    this.ipWindows.clear();
    this.userWindows.clear();
    this.userDailyQuota.clear();
  }
}

export const sharedServerRateQuotaTracker = new SlidingRateAndQuotaTracker(60_000);

export interface ProductionApiGuardInput {
  featureId: StudioFeatureId;
  requestHostname: string;
  explicitMode?: 'auto' | 'production' | 'open';
  clientIp?: string | null;
  isAuthenticated: boolean;
  isAdmin?: boolean;
  userSub?: string | null;
  turnstileToken?: string | null;
  internalSecretHeader?: string | null;
  serviceCallerHeader?: string | null;
  env?: ProductionGuardEnvLike | null;
  tracker?: SlidingRateAndQuotaTracker;
  fetchFn?: typeof fetch;
  nowMs?: number;
}

export interface ProductionApiGuardResult {
  allowed: boolean;
  status: number;
  mode:
    | 'open_non_production'
    | 'service_binding_bypass'
    | 'public_allowed'
    | 'authenticated_allowed'
    | 'turnstile_verified'
    | 'login_required'
    | 'admin_required'
    | 'rate_limited'
    | 'quota_exceeded'
    | 'turnstile_required';
  error?: string;
  loginRequired?: boolean;
  turnstileRequired?: boolean;
  turnstileAction?: string;
  escalatedByBurst?: boolean;
  quotaRemaining?: number;
  quotaLimit?: number;
}

/**
 * Full server-side enforcement combining:
 * 1. Cross-Worker Cloudflare Service Binding bypass (`X-VZ-Internal-Secret`)
 * 2. Local / Sandbox / Preview open bypass (never blocks without OIDC/Turnstile)
 * 3. Access-Level enforcement (Login Akun VZ / Admin check in production)
 * 4. IP sliding-window anti-spam rate limiting + Per-Account daily AI quota
 * 5. Smart Detection burst escalation + Official Cloudflare Turnstile `siteverify`
 */
export async function enforceProductionApiGuard(
  input: ProductionApiGuardInput
): Promise<ProductionApiGuardResult> {
  const tracker = input.tracker || sharedServerRateQuotaTracker;
  const nowMs = input.nowMs ?? Date.now();
  const policy = STUDIO_FEATURE_POLICIES[input.featureId];

  // 1. Trusted Worker-to-Worker Service Binding bypass
  const isInternalBinding = await isTrustedInternalServiceBindingRequest({
    internalSecretHeader: input.internalSecretHeader,
    expectedInternalSecret: input.env?.INTERNAL_RPC_SECRET,
    serviceCallerHeader: input.serviceCallerHeader,
    requestHostname: input.requestHostname,
  });
  if (isInternalBinding) {
    return {
      allowed: true,
      status: 200,
      mode: 'service_binding_bypass',
    };
  }

  // 2. Non-production (local / sandbox / preview) stays open
  if (!isProductionAccessEnforced(input.requestHostname, input.explicitMode)) {
    return {
      allowed: true,
      status: 200,
      mode: 'open_non_production',
    };
  }

  // 3. Evaluate Access Level (Login / Admin)
  const ipKey = (input.clientIp || 'anonymous').trim();
  const actorBurst = input.isAuthenticated && input.userSub
    ? tracker.peekUserBurst(input.userSub, nowMs)
    : tracker.peekIpBurst(ipKey, nowMs);

  const decision = evaluateFeatureAccess({
    featureId: input.featureId,
    hostname: input.requestHostname,
    explicitMode: input.explicitMode,
    isAuthenticated: input.isAuthenticated,
    isAdmin: input.isAdmin,
    isOnline: true,
    hasRecentTurnstilePass: false,
    recentRequestBurstCount: actorBurst,
    isInternalServiceBinding: false,
  });

  if (!decision.allowed) {
    if (decision.requiresAdmin) {
      return {
        allowed: false,
        status: 403,
        mode: 'admin_required',
        error: 'Akses ini hanya tersedia untuk administrator.',
      };
    }
    return {
      allowed: false,
      status: 401,
      mode: 'login_required',
      loginRequired: true,
      error: 'Masuk dengan Akun VZ terlebih dahulu untuk menggunakan fitur ini.',
    };
  }

  // 4. Sliding-window IP & User Rate Limits (anti-spam)
  const publicRpmLimit = Math.max(
    5,
    Number(input.env?.PUBLIC_IP_RPM_LIMIT || DEFAULT_PUBLIC_IP_RPM_LIMIT)
  );
  const authRpmLimit = Math.max(
    10,
    Number(input.env?.AUTH_USER_RPM_LIMIT || DEFAULT_AUTH_USER_RPM_LIMIT)
  );

  const ipCount = tracker.recordIpRequest(ipKey, nowMs);
  if (!input.isAuthenticated && ipCount > publicRpmLimit) {
    return {
      allowed: false,
      status: 429,
      mode: 'rate_limited',
      error: 'Terlalu banyak permintaan dalam waktu singkat. Mohon tunggu sebentar lalu coba lagi.',
    };
  }

  let userBurstCount = ipCount;
  if (input.isAuthenticated && input.userSub) {
    userBurstCount = tracker.recordUserRequest(input.userSub, nowMs);
    if (userBurstCount > authRpmLimit) {
      return {
        allowed: false,
        status: 429,
        mode: 'rate_limited',
        error: 'Aktivitas akun sangat padat. Mohon jeda beberapa detik sebelum mencoba lagi.',
      };
    }
  }

  // 5. Smart Routing & Smart Detection for Cloudflare Turnstile
  const escalatedByBurst = userBurstCount >= SMART_BURST_ESCALATION_THRESHOLD;
  const requiresTurnstileNow =
    decision.turnstilePrompt === 'managed_explicit' ||
    escalatedByBurst ||
    (decision.turnstilePrompt === 'managed_auto' && !input.isAuthenticated);

  const suppliedToken = (input.turnstileToken || '').trim();
  const mustVerifyTurnstile = requiresTurnstileNow || Boolean(suppliedToken);

  if (mustVerifyTurnstile) {
    const verify = await verifyCloudflareTurnstileToken({
      token: suppliedToken,
      requestHostname: input.requestHostname,
      clientIp: input.clientIp,
      expectedAction: policy.turnstileAction,
      env: input.env,
      explicitMode: input.explicitMode,
      fetchFn: input.fetchFn,
    });

    if (!verify.ok) {
      return {
        allowed: false,
        status: verify.status,
        mode: 'turnstile_required',
        error: verify.error,
        turnstileRequired: true,
        turnstileAction: policy.turnstileAction,
        escalatedByBurst,
      };
    }
  }

  // 6. Per-Account Daily AI Quota Check (only after auth & Turnstile pass so failed bots don't burn quota)
  let quotaRemaining: number | undefined;
  let quotaLimit: number | undefined;
  if (policy.aiQuotaWeight > 0 && input.isAuthenticated && input.userSub) {
    const dailyLimit = Math.max(
      10,
      Number(input.env?.DAILY_AI_QUOTA_CREDITS || DEFAULT_DAILY_AI_QUOTA_CREDITS)
    );
    const quota = tracker.consumeDailyAiQuota(input.userSub, policy.aiQuotaWeight, dailyLimit, nowMs);
    quotaRemaining = quota.remaining;
    quotaLimit = quota.limit;
    if (!quota.allowed) {
      return {
        allowed: false,
        status: 429,
        mode: 'quota_exceeded',
        error: 'Kuota harian pemrosesan suara untuk akun Anda telah tercapai. Kuota diperbarui kembali besok.',
        quotaRemaining: 0,
        quotaLimit: quota.limit,
      };
    }
  }

  return {
    allowed: true,
    status: 200,
    mode: mustVerifyTurnstile
      ? 'turnstile_verified'
      : input.isAuthenticated
        ? 'authenticated_allowed'
        : 'public_allowed',
    turnstileAction: policy.turnstileAction,
    escalatedByBurst,
    quotaRemaining,
    quotaLimit,
  };
}

/**
 * Extracts a Cloudflare Turnstile token from standard HTTP headers or parsed JSON body.
 */
export function extractTurnstileTokenFromRequest(
  headers: { get?(name: string): string | null } | Record<string, string | string[] | undefined>,
  body?: Record<string, unknown> | null
): string | null {
  let fromHeader: string | null = null;
  if (typeof (headers as { get?: unknown }).get === 'function') {
    const h = headers as { get(name: string): string | null };
    fromHeader = h.get('X-Turnstile-Token') || h.get('cf-turnstile-response') || null;
  } else {
    const rec = headers as Record<string, string | string[] | undefined>;
    const raw = rec['x-turnstile-token'] || rec['X-Turnstile-Token'] || rec['cf-turnstile-response'];
    fromHeader = Array.isArray(raw) ? raw[0] || null : raw || null;
  }
  if (fromHeader && fromHeader.trim()) {
    return fromHeader.trim();
  }
  if (body && typeof body === 'object') {
    const candidate =
      body.turnstileToken ?? body['cf-turnstile-response'] ?? body.cfTurnstileResponse;
    if (typeof candidate === 'string' && candidate.trim()) {
      return candidate.trim();
    }
  }
  return null;
}

/**
 * Extracts client IP safely from Cloudflare (`CF-Connecting-IP`) or reverse-proxy headers.
 */
export function extractClientIpFromHeaders(
  headers: { get?(name: string): string | null } | Record<string, string | string[] | undefined>
): string {
  const read = (name: string): string => {
    if (typeof (headers as { get?: unknown }).get === 'function') {
      return ((headers as { get(n: string): string | null }).get(name) || '').trim();
    }
    const rec = headers as Record<string, string | string[] | undefined>;
    const val = rec[name] ?? rec[name.toLowerCase()];
    return (Array.isArray(val) ? val[0] : val || '').trim();
  };
  const cfIp = read('CF-Connecting-IP');
  if (cfIp) return cfIp;
  const xff = read('X-Forwarded-For');
  if (xff) return xff.split(',')[0].trim();
  return 'unknown';
}
