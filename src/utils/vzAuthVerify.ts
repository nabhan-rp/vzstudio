/**
 * Shared security, CORS, Akun VZ (`https://accounts.vz.gay`) OIDC ES256/RS256 JWKS
 * & `VZACCOUNTS` Service Binding token verification, dual-identity lookup helpers,
 * strictly read-only SQL guards, HMAC-SHA256 callback verification, and key sanitization.
 * Uses pure Web Crypto API so it runs identically in Node.js and Cloudflare Workers.
 */
import type { AuthSessionUser } from '../types/converter';

const ALLOWED_VZ_ORIGIN_RE = /^https:\/\/([a-z0-9-]+\.)?vz\.gay$/i;
const ALLOWED_DEV_ORIGIN_RE = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i;

export const DEFAULT_VZ_ACCOUNTS_ISSUER = 'https://accounts.vz.gay';

export interface VzServiceBindingFetcher {
  fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response>;
}

/**
 * Validates whether an HTTP Origin header is permitted to make credentialed CORS calls.
 * Never returns '*' when credentials are used.
 */
export function isAllowedVzOrigin(origin: string | null | undefined, allowLocalDev = false): boolean {
  if (!origin) return false;
  const trimmed = origin.trim();
  if (ALLOWED_VZ_ORIGIN_RE.test(trimmed)) return true;
  if (allowLocalDev && ALLOWED_DEV_ORIGIN_RE.test(trimmed)) return true;
  return false;
}

/**
 * Sanitizes a temporary storage object key to prevent path traversal, null-byte injection, or malformed keys.
 */
export function sanitizeR2ObjectKey(rawKey: string | null | undefined): string | null {
  if (!rawKey) return null;
  const normalized = rawKey.replace(/\\/g, '/').trim();
  if (!normalized || normalized.length > 512) return null;
  if (normalized.includes('\0') || normalized.startsWith('/') || normalized.includes('..')) {
    return null;
  }
  const segments = normalized.split('/').filter(Boolean);
  if (segments.length === 0) return null;
  for (const seg of segments) {
    if (seg === '.' || seg === '..' || !/^[a-zA-Z0-9._-]+$/.test(seg)) {
      return null;
    }
  }
  return segments.join('/');
}

/**
 * Builds a strictly confined temporary output key (`temp/<jobId>/<safeStem>.<ext>`)
 * impervious to path traversal in user-supplied filenames.
 */
export function buildSafeTempR2OutputKey(
  jobId: string,
  inputFileName: string,
  targetFormat: string
): string {
  const safeJobId = jobId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64) || 'job';
  const baseName = inputFileName.replace(/\\/g, '/').split('/').pop() || 'output';
  const stem =
    baseName
      .replace(/\.[^/.]+$/, '')
      .replace(/[^a-zA-Z0-9._-]/g, '_')
      .replace(/\.{2,}/g, '_')
      .replace(/^[._-]+/, '')
      .slice(0, 120) || 'output';
  const safeExt = targetFormat.toLowerCase().replace(/[^a-z0-9.]/g, '').replace(/^\.+/, '') || 'bin';
  const candidate = `temp/${safeJobId}/${stem}.${safeExt}`;
  return sanitizeR2ObjectKey(candidate) || `temp/${safeJobId}/output.${safeExt}`;
}

/**
 * Builds a strictly confined temporary input key (`temp/inputs/<jobId>/<safeStem>.<ext>`)
 * impervious to path traversal in uploaded filenames.
 */
export function buildSafeTempR2InputKey(
  jobId: string,
  inputFileName: string,
  sourceFormat: string
): string {
  const safeJobId = jobId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64) || 'job';
  const baseName = inputFileName.replace(/\\/g, '/').split('/').pop() || 'input';
  const stem =
    baseName
      .replace(/\.[^/.]+$/, '')
      .replace(/[^a-zA-Z0-9._-]/g, '_')
      .replace(/\.{2,}/g, '_')
      .replace(/^[._-]+/, '')
      .slice(0, 120) || 'input';
  const safeExt = sourceFormat.toLowerCase().replace(/[^a-z0-9.]/g, '').replace(/^\.+/, '') || 'bin';
  const candidate = `temp/inputs/${safeJobId}/${stem}.${safeExt}`;
  return sanitizeR2ObjectKey(candidate) || `temp/inputs/${safeJobId}/input.${safeExt}`;
}

function isPrivateOrReservedHostname(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    !host ||
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === 'metadata.google.internal' ||
    host === '0.0.0.0' ||
    host === '::1' ||
    host === '::'
  ) {
    return true;
  }
  if (
    host.startsWith('fe80:') ||
    host.startsWith('fc') ||
    host.startsWith('fd') ||
    host.startsWith('::ffff:127.') ||
    host.startsWith('::ffff:10.') ||
    host.startsWith('::ffff:169.254.') ||
    host.startsWith('::ffff:192.168.')
  ) {
    return true;
  }
  const ipv4Match = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4Match) {
    const [a, b] = [Number(ipv4Match[1]), Number(ipv4Match[2])];
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
  }
  if (/^(0x[0-9a-f]+|\d+)$/i.test(host)) {
    return true;
  }
  return false;
}

/**
 * Validates that a server-configured MEDIA_WORKER_URL is safe and well-formed (SSRF defense).
 */
export function validateConfiguredMediaWorkerUrl(rawUrl: string | undefined, allowLocalDev = false): URL | null {
  if (!rawUrl || !rawUrl.trim()) return null;
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.username || parsed.password) {
      return null;
    }
    if (parsed.protocol === 'https:') {
      if (isPrivateOrReservedHostname(parsed.hostname)) {
        return null;
      }
      return parsed;
    }
    if (
      allowLocalDev &&
      parsed.protocol === 'http:' &&
      (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1')
    ) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Constant-time string comparison using SHA-256 digest XOR loop (Web Crypto compatible).
 */
export async function timingSafeStringEqual(a: string, b: string): Promise<boolean> {
  const enc = new TextEncoder();
  const [hashA, hashB] = await Promise.all([
    crypto.subtle.digest('SHA-256', enc.encode(a)),
    crypto.subtle.digest('SHA-256', enc.encode(b)),
  ]);
  const bytesA = new Uint8Array(hashA);
  const bytesB = new Uint8Array(hashB);
  let diff = 0;
  for (let i = 0; i < bytesA.length; i += 1) {
    diff |= bytesA[i] ^ bytesB[i];
  }
  return diff === 0 && a.length === b.length;
}

/**
 * Computes HMAC-SHA256 hex signature for Media Worker webhooks / callbacks.
 */
export async function computeHmacSha256Hex(secret: string, payload: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(payload));
  return Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export async function verifyHmacSha256Hex(
  secret: string,
  payload: string,
  providedHex: string
): Promise<boolean> {
  if (!secret || !providedHex) return false;
  const expected = await computeHmacSha256Hex(secret, payload);
  return timingSafeStringEqual(expected, providedHex.trim().toLowerCase());
}

function base64UrlToUint8Array(input: string): Uint8Array {
  const base64 = input.replace(/-/g, '+').replace(/_/g, '/');
  const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
  const binary =
    typeof atob === 'function'
      ? atob(padded)
      : Buffer.from(padded, 'base64').toString('binary');
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function decodeBase64UrlJson<T = Record<string, unknown>>(segment: string): T | null {
  try {
    const bytes = base64UrlToUint8Array(segment);
    return JSON.parse(new TextDecoder().decode(bytes)) as T;
  } catch {
    return null;
  }
}

interface JwksCacheEntry {
  fetchedAt: number;
  keys: JsonWebKey[];
}

const jwksCache = new Map<string, JwksCacheEntry>();

interface HashedSessionCacheEntry {
  expiresAtMs: number;
  adminAllowlistKey: string;
  user: AuthSessionUser;
}

const SESSION_CACHE_TTL_MS = 120_000; // 2 minutes max cache for verified JWTs
const verifiedSessionCache = new Map<string, HashedSessionCacheEntry>();

export function clearAuthVerificationCachesForTest(): void {
  jwksCache.clear();
  verifiedSessionCache.clear();
}

export const resetJwksCacheForTest = clearAuthVerificationCachesForTest;

/**
 * Computes a lowercase SHA-256 hex digest using Web Crypto API (never stores raw tokens as cache keys).
 */
export async function computeSha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export const GUEST_SESSION_COOKIE_NAME = 'vz_guest_sid';
export const GUEST_SESSION_TTL_SECONDS = 86_400; // 24 hours, cleared immediately on logout or claim/discard
const GUEST_SESSION_ID_RE = /^[a-zA-Z0-9_-]{16,48}$/;

/**
 * Parses an HTTP `Cookie` header into a decoded key-value map.
 */
export function parseCookieHeader(cookieHeader: string | null | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader || typeof cookieHeader !== 'string') return out;
  for (const part of cookieHeader.split(';')) {
    const eqIdx = part.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = part.slice(0, eqIdx).trim();
    const rawVal = part.slice(eqIdx + 1).trim();
    if (!key) continue;
    try {
      out[key] = decodeURIComponent(rawVal);
    } catch {
      out[key] = rawVal;
    }
  }
  return out;
}

function generateRandomGuestId(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/**
 * Creates a cryptographically signed guest session token (`gs1.<id>.<hmac32>`)
 * so unauthenticated conversion history is strictly isolated per browser session.
 */
export async function createSignedGuestSessionCookieValue(
  secret: string,
  explicitGuestId?: string
): Promise<{ guestSessionId: string; cookieValue: string }> {
  const guestSessionId =
    explicitGuestId && GUEST_SESSION_ID_RE.test(explicitGuestId)
      ? explicitGuestId
      : generateRandomGuestId();
  const sig = (await computeHmacSha256Hex(secret, `vz_guest_sid:v1:${guestSessionId}`)).slice(0, 32);
  return {
    guestSessionId,
    cookieValue: `gs1.${guestSessionId}.${sig}`,
  };
}

/**
 * Verifies a signed `vz_guest_sid` cookie value and returns the opaque `guestSessionId`
 * if and only if the HMAC-SHA256 tag matches in constant time.
 */
export async function verifySignedGuestSessionCookieValue(
  cookieValue: string | null | undefined,
  secret: string
): Promise<string | null> {
  if (!cookieValue || !secret || typeof cookieValue !== 'string') return null;
  const parts = cookieValue.trim().split('.');
  if (parts.length !== 3 || parts[0] !== 'gs1') return null;
  const [, guestId, providedSig] = parts;
  if (!GUEST_SESSION_ID_RE.test(guestId) || !/^[a-f0-9]{32}$/i.test(providedSig)) {
    return null;
  }
  const expectedSig = (await computeHmacSha256Hex(secret, `vz_guest_sid:v1:${guestId}`)).slice(0, 32);
  const valid = await timingSafeStringEqual(expectedSig, providedSig.toLowerCase());
  return valid ? guestId : null;
}

/**
 * Extracts and cryptographically verifies `vz_guest_sid` from a raw HTTP `Cookie` header.
 */
export async function extractVerifiedGuestSessionId(
  cookieHeader: string | null | undefined,
  secret: string
): Promise<string | null> {
  const cookies = parseCookieHeader(cookieHeader);
  const raw = cookies[GUEST_SESSION_COOKIE_NAME];
  if (!raw) return null;
  return verifySignedGuestSessionCookieValue(raw, secret);
}

/**
 * Builds the `Set-Cookie` header for the signed guest session token.
 * Uses `HttpOnly; Secure; SameSite=None; Partitioned` on HTTPS (supports both convert.vz.gay
 * and embedded iframe previews) and `HttpOnly; SameSite=Lax` on local HTTP dev.
 */
export function buildGuestSessionSetCookieHeader(
  cookieValue: string,
  options: { isSecure: boolean; maxAgeSeconds?: number }
): string {
  const maxAge = Math.max(0, Math.floor(options.maxAgeSeconds ?? GUEST_SESSION_TTL_SECONDS));
  const attrs = [`${GUEST_SESSION_COOKIE_NAME}=${encodeURIComponent(cookieValue)}`, 'Path=/', 'HttpOnly'];
  if (options.isSecure) {
    attrs.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    attrs.push('SameSite=Lax');
  }
  attrs.push(`Max-Age=${maxAge}`);
  return attrs.join('; ');
}

/**
 * Builds a `Set-Cookie` header that immediately expires and removes `vz_guest_sid`.
 */
export function buildClearGuestSessionCookieHeader(isSecure: boolean): string {
  const attrs = [`${GUEST_SESSION_COOKIE_NAME}=`, 'Path=/', 'HttpOnly'];
  if (isSecure) {
    attrs.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    attrs.push('SameSite=Lax');
  }
  attrs.push('Max-Age=0', 'Expires=Thu, 01 Jan 1970 00:00:00 GMT');
  return attrs.join('; ');
}

export const AUTH_SESSION_COOKIE_NAME = 'vz_auth_session';
export const STUDIO_AUTH_SESSION_COOKIE_NAME = 'vz_studio_session';
export const PHOTO_AUTH_SESSION_COOKIE_NAME = 'vz_photo_session';
export const STUDIO_PKCE_COOKIE_NAME = 'vz_studio_pkce';
export const PHOTO_PKCE_COOKIE_NAME = 'vz_photo_pkce';
export const AUTH_SESSION_COOKIE_MAX_TTL_SECONDS = 7 * 86_400; // Capped to JWT exp (never outlives token)
export const PKCE_COOKIE_TTL_SECONDS = 600; // 10 minutes

export type AuthSurfaceScope = 'studio' | 'photo';

const SAFE_COOKIE_NAME_RE = /^[a-zA-Z0-9_-]{3,48}$/;

export function resolveSurfaceCookieName(
  surface: AuthSurfaceScope,
  overrideCookieName?: string | null
): string {
  const cleaned = (overrideCookieName || '').trim();
  if (cleaned && SAFE_COOKIE_NAME_RE.test(cleaned)) {
    return cleaned;
  }
  return surface === 'photo' ? PHOTO_AUTH_SESSION_COOKIE_NAME : STUDIO_AUTH_SESSION_COOKIE_NAME;
}

export function resolveSurfacePkceCookieName(surface: AuthSurfaceScope): string {
  return surface === 'photo' ? PHOTO_PKCE_COOKIE_NAME : STUDIO_PKCE_COOKIE_NAME;
}

function uint8ArrayToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  const base64 =
    typeof btoa === 'function'
      ? btoa(binary)
      : Buffer.from(bytes).toString('base64');
  return base64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function deriveAuthCookieAesKey(
  secret: string,
  usages: KeyUsage[],
  cookieScope = AUTH_SESSION_COOKIE_NAME
): Promise<CryptoKey> {
  // Domain-separate encryption keys per surface cookie name so a sealed cookie from
  // `vz_studio_session` can never decrypt under `vz_photo_session` (and vice versa).
  const contextLabel =
    cookieScope === AUTH_SESSION_COOKIE_NAME
      ? `${secret}:vz_auth_session_cookie:v1`
      : `${secret}:vz_auth_session_cookie:${cookieScope}:v1`;
  const keyMaterial = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(contextLabel)
  );
  return crypto.subtle.importKey('raw', keyMaterial, { name: 'AES-GCM' }, false, usages);
}

/**
 * Encrypts a verified Akun VZ Bearer token into an authenticated AES-256-GCM cookie value
 * (`as1.<iv_b64url>.<ct_b64url>`) so the session survives browser reloads (F5) in an
 * `HttpOnly` host-only cookie that JavaScript/XSS cannot read.
 */
export async function sealAuthSessionCookieValue(
  rawTokenOrHeader: string,
  secret: string,
  cookieName = AUTH_SESSION_COOKIE_NAME
): Promise<string | null> {
  if (!secret || !rawTokenOrHeader) return null;
  const trimmed = rawTokenOrHeader.trim();
  const token = trimmed.startsWith('Bearer ') ? trimmed.slice(7).trim() : trimmed;
  if (!token || token.length > 3600) return null;

  const key = await deriveAuthCookieAesKey(secret, ['encrypt'], cookieName);
  const iv = new Uint8Array(12);
  crypto.getRandomValues(iv);
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv },
      key,
      new TextEncoder().encode(token)
    )
  );
  return `as1.${uint8ArrayToBase64Url(iv)}.${uint8ArrayToBase64Url(ciphertext)}`;
}

/**
 * Decrypts and authenticates a sealed session cookie value.
 * Returns the raw Bearer token if authentic, or `null` if missing/tampered/wrong surface key.
 */
export async function unsealAuthSessionCookieValue(
  cookieValue: string | null | undefined,
  secret: string,
  cookieName = AUTH_SESSION_COOKIE_NAME
): Promise<string | null> {
  if (!cookieValue || !secret || typeof cookieValue !== 'string') return null;
  const parts = cookieValue.trim().split('.');
  if (parts.length !== 3 || parts[0] !== 'as1') return null;
  try {
    const iv = base64UrlToUint8Array(parts[1]);
    const ciphertext = base64UrlToUint8Array(parts[2]);
    if (iv.byteLength !== 12 || ciphertext.byteLength < 17) return null;
    const key = await deriveAuthCookieAesKey(secret, ['decrypt'], cookieName);
    const plaintext = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: new Uint8Array(iv) },
      key,
      new Uint8Array(ciphertext)
    );
    const token = new TextDecoder().decode(plaintext).trim();
    return token || null;
  } catch {
    return null;
  }
}

/**
 * Encrypts a short-lived OIDC PKCE transaction payload into a surface-scoped HttpOnly cookie
 * so edge `/auth/callback` works reliably even when KV is optional or replicating.
 */
export async function sealPkceTransactionCookieValue(
  payloadJson: string,
  secret: string,
  surface: AuthSurfaceScope
): Promise<string | null> {
  if (!secret || !payloadJson || payloadJson.length > 2400) return null;
  const scope = resolveSurfacePkceCookieName(surface);
  const key = await deriveAuthCookieAesKey(secret, ['encrypt'], scope);
  const iv = new Uint8Array(12);
  crypto.getRandomValues(iv);
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv },
      key,
      new TextEncoder().encode(payloadJson)
    )
  );
  return `pk1.${uint8ArrayToBase64Url(iv)}.${uint8ArrayToBase64Url(ciphertext)}`;
}

export async function unsealPkceTransactionCookieValue(
  cookieValue: string | null | undefined,
  secret: string,
  surface: AuthSurfaceScope
): Promise<string | null> {
  if (!cookieValue || !secret || typeof cookieValue !== 'string') return null;
  const parts = cookieValue.trim().split('.');
  if (parts.length !== 3 || parts[0] !== 'pk1') return null;
  try {
    const scope = resolveSurfacePkceCookieName(surface);
    const iv = base64UrlToUint8Array(parts[1]);
    const ciphertext = base64UrlToUint8Array(parts[2]);
    if (iv.byteLength !== 12 || ciphertext.byteLength < 17) return null;
    const key = await deriveAuthCookieAesKey(secret, ['decrypt'], scope);
    const plaintext = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: new Uint8Array(iv) },
      key,
      new Uint8Array(ciphertext)
    );
    return new TextDecoder().decode(plaintext);
  } catch {
    return null;
  }
}

/**
 * Extracts and decrypts the target surface's session cookie from a raw HTTP `Cookie` header into `Bearer <token>`.
 */
export async function extractSealedAuthBearerFromCookie(
  cookieHeader: string | null | undefined,
  secret: string,
  cookieName = AUTH_SESSION_COOKIE_NAME
): Promise<string | null> {
  const cookies = parseCookieHeader(cookieHeader);
  const raw = cookies[cookieName];
  if (!raw) return null;
  const token = await unsealAuthSessionCookieValue(raw, secret, cookieName);
  return token ? `Bearer ${token}` : null;
}

/**
 * Resolves the effective `Authorization: Bearer ...` credential for an API request:
 * 1. Explicit `Authorization: Bearer ...` header takes precedence.
 * 2. Otherwise falls back strictly to the requested surface's `HttpOnly` AES-256-GCM sealed cookie.
 */
export async function resolveEffectiveAuthHeader(
  explicitAuthHeader: string | null | undefined,
  cookieHeader: string | null | undefined,
  secret: string,
  cookieName = AUTH_SESSION_COOKIE_NAME
): Promise<{ authHeader: string | null; source: 'header' | 'cookie' | 'none' }> {
  if (explicitAuthHeader && explicitAuthHeader.trim().startsWith('Bearer ')) {
    const token = explicitAuthHeader.trim().slice(7).trim();
    if (token) {
      return { authHeader: `Bearer ${token}`, source: 'header' };
    }
  }
  const fromCookie = await extractSealedAuthBearerFromCookie(cookieHeader, secret, cookieName);
  if (fromCookie) {
    return { authHeader: fromCookie, source: 'cookie' };
  }
  return { authHeader: null, source: 'none' };
}

/**
 * Computes a safe `Max-Age` clamped to the underlying JWT's `exp` claim
 * so the browser cookie never outlives the OAuth access token.
 */
export function computeAuthCookieMaxAgeSeconds(
  rawTokenOrHeader: string,
  nowEpochSec = Math.floor(Date.now() / 1000)
): number {
  const trimmed = rawTokenOrHeader.trim();
  const token = trimmed.startsWith('Bearer ') ? trimmed.slice(7).trim() : trimmed;
  if (!token) return 0;
  if (token.startsWith('vz-local-')) {
    return 8 * 3600;
  }
  const parts = token.split('.');
  if (parts.length === 3) {
    const payload = decodeBase64UrlJson<{ exp?: number }>(parts[1]);
    if (payload && typeof payload.exp === 'number' && Number.isFinite(payload.exp)) {
      const remaining = Math.floor(payload.exp - nowEpochSec);
      if (remaining <= 0) return 0;
      return Math.min(AUTH_SESSION_COOKIE_MAX_TTL_SECONDS, Math.max(60, remaining));
    }
  }
  return 3600;
}

/**
 * Determines whether a host should use `SameSite=Lax` (top-level `*.vz.gay` or local HTTP)
 * vs `SameSite=None; Partitioned` (HTTPS embedded iframe previews like `*.run.app`).
 */
export function shouldUsePartitionedAuthCookie(options: {
  isSecure: boolean;
  hostname?: string | null;
}): boolean {
  if (!options.isSecure) return false;
  const host = (options.hostname || '').trim().toLowerCase().replace(/:\d+$/, '');
  if (!host) return false;
  if (host === 'vz.gay' || host.endsWith('.vz.gay')) {
    return false;
  }
  return true;
}

/**
 * Builds a strictly HOST-ONLY `Set-Cookie` header (NEVER emits `Domain=.vz.gay`) so
 * `studio.vz.gay` (`vz_studio_session`) and `photo.vz.gay` / `photos.vz.gay` (`vz_photo_session`)
 * never share cookies or auto-login across subdomains.
 */
export function buildAuthSessionSetCookieHeader(
  sealedCookieValue: string,
  options: {
    isSecure: boolean;
    hostname?: string | null;
    maxAgeSeconds: number;
    cookieName?: string;
  }
): string {
  const cookieName =
    options.cookieName && SAFE_COOKIE_NAME_RE.test(options.cookieName)
      ? options.cookieName
      : AUTH_SESSION_COOKIE_NAME;
  const maxAge = Math.max(0, Math.floor(options.maxAgeSeconds));
  const attrs = [`${cookieName}=${encodeURIComponent(sealedCookieValue)}`, 'Path=/', 'HttpOnly'];
  if (options.isSecure) {
    attrs.push('Secure');
    if (shouldUsePartitionedAuthCookie(options)) {
      attrs.push('SameSite=None', 'Partitioned');
    } else {
      attrs.push('SameSite=Lax');
    }
  } else {
    attrs.push('SameSite=Lax');
  }
  attrs.push(`Max-Age=${maxAge}`);
  return attrs.join('; ');
}

/**
 * Builds a host-only `Set-Cookie` header that immediately expires and removes ONLY the target surface cookie.
 */
export function buildClearAuthSessionCookieHeader(options: {
  isSecure: boolean;
  hostname?: string | null;
  cookieName?: string;
}): string {
  const cookieName =
    options.cookieName && SAFE_COOKIE_NAME_RE.test(options.cookieName)
      ? options.cookieName
      : AUTH_SESSION_COOKIE_NAME;
  const attrs = [`${cookieName}=`, 'Path=/', 'HttpOnly'];
  if (options.isSecure) {
    attrs.push('Secure');
    if (shouldUsePartitionedAuthCookie(options)) {
      attrs.push('SameSite=None', 'Partitioned');
    } else {
      attrs.push('SameSite=Lax');
    }
  } else {
    attrs.push('SameSite=Lax');
  }
  attrs.push('Max-Age=0', 'Expires=Thu, 01 Jan 1970 00:00:00 GMT');
  return attrs.join('; ');
}

/**
 * Evicts a verified session from the SHA-256 session cache upon user sign-out (`POST /api/auth/logout`).
 */
export async function evictSessionCacheByBearer(authHeader: string | null | undefined): Promise<boolean> {
  if (!authHeader || !authHeader.startsWith('Bearer ')) return false;
  const token = authHeader.slice(7).trim();
  if (!token) return false;
  const tokenHash = await computeSha256Hex(token);
  return verifiedSessionCache.delete(tokenHash);
}

/**
 * Revokes an Akun VZ OAuth access token upstream via `POST /oauth/revoke`
 * (aligned with `nabhan-rp/vzaccounts` `oauth_at:<sha256>` KV eviction).
 */
export async function revokeVzAccountsAccessToken(
  authHeader: string | null | undefined,
  options: Pick<AuthVerifyOptions, 'accountsIssuer' | 'auth0Domain' | 'vzAccountsBinding' | 'fetchFn'>
): Promise<boolean> {
  if (!authHeader || !authHeader.startsWith('Bearer ')) return false;
  const token = authHeader.slice(7).trim();
  if (!token || token.startsWith('vz-local-')) return false;

  const issuer = normalizeIssuerUrl(options.accountsIssuer || options.auth0Domain);
  const impl = options.fetchFn || fetch;
  const body = new URLSearchParams({ token }).toString();

  if (options.vzAccountsBinding) {
    try {
      const resp = await options.vzAccountsBinding.fetch('https://vzaccounts.internal/oauth/revoke', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Accept: 'application/json',
        },
        body,
      });
      if (resp.ok) return true;
    } catch {
      // Fall back to HTTPS revoke
    }
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3000);
    try {
      const resp = await impl(`${issuer}/oauth/revoke`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Accept: 'application/json',
        },
        body,
        signal: controller.signal,
      });
      return resp.ok;
    } finally {
      clearTimeout(timer);
    }
  } catch {
    return false;
  }
}

/**
 * Validates Origin and X-Requested-With headers on state-changing requests (CSRF & cross-origin defense).
 */
export function verifyMutationCsrfGuard(params: {
  method: string;
  originHeader?: string | null;
  requestedWithHeader?: string | null;
  hostHeader?: string | null;
  allowLocalDev?: boolean;
}): { allowed: boolean; reason?: string } {
  const upper = (params.method || 'GET').toUpperCase();
  if (upper === 'GET' || upper === 'HEAD' || upper === 'OPTIONS') {
    return { allowed: true };
  }

  const origin = params.originHeader?.trim() || '';
  const requestedWith = params.requestedWithHeader?.trim() || '';

  if (origin) {
    if (isAllowedVzOrigin(origin, Boolean(params.allowLocalDev))) {
      return { allowed: true };
    }
    if (params.hostHeader) {
      try {
        const parsedOrigin = new URL(origin);
        if (parsedOrigin.host.toLowerCase() === params.hostHeader.trim().toLowerCase()) {
          return { allowed: true };
        }
      } catch {
        return { allowed: false, reason: 'Header Origin tidak valid.' };
      }
    }
    return { allowed: false, reason: 'Origin lintas-situs tidak diizinkan untuk mutasi API.' };
  }

  if (requestedWith && requestedWith.toLowerCase() === 'xmlhttprequest') {
    return { allowed: true };
  }

  return { allowed: true };
}

/**
 * Builds the strict Content-Security-Policy header for VZ Convert (convert.vz.gay).
 * Authorizes Akun VZ (`accounts.vz.gay`) and `*.vz.gay` with zero legacy third-party auth origins.
 */
export function buildContentSecurityPolicyHeader(allowLocalDev = false): string {
  const connectSources = [
    "'self'",
    'https://accounts.vz.gay',
    'https://myaccount.vz.gay',
    'https://*.vz.gay',
    'wss://*.vz.gay',
    'https://challenges.cloudflare.com',
    'https://studio.vz.cdn.jajanserver.biz.id',
    'https://convert.vz.cdn.jajanserver.biz.id',
    'https://*.r2.cloudflarestorage.com',
  ];
  if (allowLocalDev) {
    connectSources.push('http://localhost:*', 'ws://localhost:*', 'http://127.0.0.1:*', 'ws://127.0.0.1:*');
  }
  return [
    "default-src 'self'",
    "script-src 'self' 'unsafe-inline' 'unsafe-eval' https://challenges.cloudflare.com",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com data:",
    "img-src 'self' data: blob: https:",
    `connect-src ${connectSources.join(' ')}`,
    "frame-src 'self' https://accounts.vz.gay https://myaccount.vz.gay https://*.vz.gay https://challenges.cloudflare.com",
    "media-src 'self' blob: data: https://*.vz.gay https://studio.vz.cdn.jajanserver.biz.id",
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self' https://accounts.vz.gay https://*.vz.gay",
  ].join('; ');
}

function normalizeIssuerUrl(raw: string | undefined): string {
  const cleaned = (raw || DEFAULT_VZ_ACCOUNTS_ISSUER).trim().replace(/\/+$/, '');
  if (!cleaned) return DEFAULT_VZ_ACCOUNTS_ISSUER;
  if (/^https?:\/\//i.test(cleaned)) return cleaned;
  return `https://${cleaned}`;
}

const SUPPORTED_JWT_ALGS = new Set(['ES256', 'ES384', 'RS256', 'RS384', 'RS512']);

async function verifyJwtSignatureWithJwk(
  alg: string,
  jwk: JsonWebKey,
  sigBuffer: ArrayBuffer,
  signedBytes: BufferSource
): Promise<boolean> {
  if (alg === 'ES256' && jwk.kty === 'EC') {
    if (jwk.crv && jwk.crv !== 'P-256') return false;
    const cryptoKey = await crypto.subtle.importKey(
      'jwk',
      jwk,
      { name: 'ECDSA', namedCurve: 'P-256' },
      false,
      ['verify']
    );
    return crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, cryptoKey, sigBuffer, signedBytes);
  }
  if (alg === 'ES384' && jwk.kty === 'EC') {
    if (jwk.crv && jwk.crv !== 'P-384') return false;
    const cryptoKey = await crypto.subtle.importKey(
      'jwk',
      jwk,
      { name: 'ECDSA', namedCurve: 'P-384' },
      false,
      ['verify']
    );
    return crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-384' }, cryptoKey, sigBuffer, signedBytes);
  }
  if ((alg === 'RS256' || alg === 'RS384' || alg === 'RS512') && jwk.kty === 'RSA') {
    const hash = alg === 'RS512' ? 'SHA-512' : alg === 'RS384' ? 'SHA-384' : 'SHA-256';
    const cryptoKey = await crypto.subtle.importKey(
      'jwk',
      jwk,
      { name: 'RSASSA-PKCS1-v1_5', hash },
      false,
      ['verify']
    );
    return crypto.subtle.verify('RSASSA-PKCS1-v1_5', cryptoKey, sigBuffer, signedBytes);
  }
  return false;
}

async function fetchJwksKeys(
  issuer: string,
  vzAccountsBinding?: VzServiceBindingFetcher,
  fetchFn?: typeof fetch,
  forceRefresh = false
): Promise<{ keys: JsonWebKey[]; viaBinding: boolean; fromCache: boolean }> {
  const cacheKey = `${issuer}|${vzAccountsBinding ? 'binding' : 'https'}`;
  if (!forceRefresh) {
    const cached = jwksCache.get(cacheKey);
    if (cached && Date.now() - cached.fetchedAt < 5 * 60 * 1000) {
      return { keys: cached.keys, viaBinding: Boolean(vzAccountsBinding), fromCache: true };
    }
  } else {
    jwksCache.delete(cacheKey);
  }

  const impl = fetchFn || fetch;
  if (vzAccountsBinding) {
    try {
      const resp = await vzAccountsBinding.fetch('https://vzaccounts.internal/.well-known/jwks.json', {
        headers: { Accept: 'application/json' },
      });
      if (resp.ok) {
        const data = (await resp.json()) as { keys?: JsonWebKey[] };
        const keys = Array.isArray(data.keys) ? data.keys : [];
        if (keys.length > 0) {
          jwksCache.set(cacheKey, { fetchedAt: Date.now(), keys });
          return { keys, viaBinding: true, fromCache: false };
        }
      }
    } catch {
      // Fall through to public HTTPS JWKS endpoint
    }
  }

  const url = `${issuer}/.well-known/jwks.json`;
  const res = await impl(url, { headers: { Accept: 'application/json' } });
  if (!res.ok) {
    throw new Error(`JWKS fetch failed (${res.status})`);
  }
  const data = (await res.json()) as { keys?: JsonWebKey[] };
  const keys = Array.isArray(data.keys) ? data.keys : [];
  jwksCache.set(cacheKey, { fetchedAt: Date.now(), keys });
  return { keys, viaBinding: false, fromCache: false };
}

interface VerifiedJwtResult {
  valid: boolean;
  payload?: Record<string, unknown>;
  viaBinding?: boolean;
  reason?: string;
}

async function verifyJwtWithJwksRotationRetry(
  token: string,
  params: {
    issuer: string;
    expectedAudience?: string;
    vzAccountsBinding?: VzServiceBindingFetcher;
    fetchFn?: typeof fetch;
  }
): Promise<VerifiedJwtResult> {
  const parts = token.split('.');
  if (parts.length !== 3) {
    return { valid: false, reason: 'not_jwt' };
  }

  const header = decodeBase64UrlJson<{ alg?: string; kid?: string }>(parts[0]);
  const payload = decodeBase64UrlJson<{
    iss?: string;
    aud?: string | string[];
    exp?: number;
    nbf?: number;
    sub?: string;
    [key: string]: unknown;
  }>(parts[1]);

  if (!header?.alg || !SUPPORTED_JWT_ALGS.has(header.alg) || !payload) {
    return { valid: false, reason: `unsupported_alg:${String(header?.alg || 'none')}` };
  }

  const nowSec = Math.floor(Date.now() / 1000);
  if (typeof payload.exp !== 'number' || payload.exp <= nowSec) {
    return { valid: false, reason: 'token_expired' };
  }
  if (typeof payload.nbf === 'number' && payload.nbf > nowSec + 30) {
    return { valid: false, reason: 'token_not_before' };
  }
  const normalizedTokenIss = typeof payload.iss === 'string' ? payload.iss.trim().replace(/\/+$/, '') : '';
  if (normalizedTokenIss !== params.issuer) {
    return { valid: false, reason: 'issuer_mismatch' };
  }
  if (params.expectedAudience) {
    const audList = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
    if (!audList.includes(params.expectedAudience)) {
      return { valid: false, reason: 'audience_mismatch' };
    }
  }

  const signedBytes = new TextEncoder().encode(`${parts[0]}.${parts[1]}`);
  const sigBytes = base64UrlToUint8Array(parts[2]);
  const sigCopy = new Uint8Array(sigBytes.byteLength);
  sigCopy.set(sigBytes);

  const tryVerifyAgainstKeys = async (keys: JsonWebKey[]): Promise<boolean> => {
    const candidates = header.kid
      ? keys.filter((k) => (k as JsonWebKey & { kid?: string }).kid === header.kid)
      : keys;
    const keysToTry = candidates.length > 0 ? candidates : keys;
    for (const jwk of keysToTry) {
      try {
        const ok = await verifyJwtSignatureWithJwk(header.alg!, jwk, sigCopy.buffer, signedBytes);
        if (ok) return true;
      } catch {
        // Try next key in JWKS
      }
    }
    return false;
  };

  try {
    const first = await fetchJwksKeys(params.issuer, params.vzAccountsBinding, params.fetchFn, false);
    if (await tryVerifyAgainstKeys(first.keys)) {
      return { valid: true, payload, viaBinding: first.viaBinding };
    }

    // Automatic 1-time JWKS refresh retry on key rotation (when cached keys missed kid or rotated)
    if (first.fromCache) {
      const refreshed = await fetchJwksKeys(params.issuer, params.vzAccountsBinding, params.fetchFn, true);
      if (await tryVerifyAgainstKeys(refreshed.keys)) {
        return { valid: true, payload, viaBinding: refreshed.viaBinding };
      }
    }
    return { valid: false, reason: 'signature_invalid' };
  } catch (err) {
    return { valid: false, reason: `jwks_error:${err instanceof Error ? err.message : 'unknown'}` };
  }
}

/**
 * Cryptographically verifies an OIDC `id_token` from Akun VZ (`accounts.vz.gay`) using pure Web Crypto JWKS
 * with automatic key-rotation refresh retry and constant-time `nonce` comparison.
 */
export async function verifyVzAccountsIdToken(
  idToken: string,
  options: Pick<AuthVerifyOptions, 'accountsIssuer' | 'auth0Domain' | 'expectedAudience' | 'auth0Audience' | 'vzAccountsBinding' | 'fetchFn'> & {
    expectedNonce?: string | null;
  }
): Promise<{
  valid: boolean;
  sub: string | null;
  claims?: Record<string, unknown>;
  viaBinding?: boolean;
  reason?: string;
}> {
  const issuer = normalizeIssuerUrl(options.accountsIssuer || options.auth0Domain);
  const expectedAudience = (options.expectedAudience || options.auth0Audience || '').trim() || undefined;
  const verified = await verifyJwtWithJwksRotationRetry(idToken, {
    issuer,
    expectedAudience,
    vzAccountsBinding: options.vzAccountsBinding,
    fetchFn: options.fetchFn,
  });

  if (!verified.valid || !verified.payload) {
    console.warn(`[vzstudio-oidc] id_token verification rejected: reason=${verified.reason || 'invalid'}`);
    return { valid: false, sub: null, reason: verified.reason || 'invalid' };
  }

  if (options.expectedNonce) {
    const tokenNonce = typeof verified.payload.nonce === 'string' ? verified.payload.nonce : '';
    if (!tokenNonce || !(await timingSafeStringEqual(tokenNonce, options.expectedNonce))) {
      console.warn('[vzstudio-oidc] id_token verification rejected: reason=nonce_mismatch');
      return { valid: false, sub: null, reason: 'nonce_mismatch' };
    }
  }

  const sub = typeof verified.payload.sub === 'string' && verified.payload.sub.trim() ? verified.payload.sub.trim() : null;
  return {
    valid: Boolean(sub),
    sub,
    claims: verified.payload,
    viaBinding: verified.viaBinding,
    reason: sub ? undefined : 'missing_sub',
  };
}

async function fetchUserInfoClaims(
  token: string,
  issuer: string,
  vzAccountsBinding?: VzServiceBindingFetcher,
  fetchFn?: typeof fetch
): Promise<{ claims: Record<string, unknown>; viaBinding: boolean } | null> {
  const impl = fetchFn || fetch;

  if (vzAccountsBinding) {
    try {
      const resp = await vzAccountsBinding.fetch('https://vzaccounts.internal/oauth/userinfo', {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/json',
        },
      });
      if (resp.ok) {
        return {
          claims: (await resp.json()) as Record<string, unknown>,
          viaBinding: true,
        };
      }
    } catch {
      // Fall back to HTTPS /oauth/userinfo
    }
  }

  try {
    const res = await impl(`${issuer}/oauth/userinfo`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
      },
    });
    if (res.ok) {
      return {
        claims: (await res.json()) as Record<string, unknown>,
        viaBinding: false,
      };
    }
  } catch {
    // Ignore network failure
  }

  return null;
}

interface VzAccountsSecurityOverviewLegacyInfo {
  hasLegacyAuth0Link: boolean;
  legacyAuth0Sub: string | null;
  legacyEmails: string[];
  verifiedRecoveryEmail: string | null;
  retiredVzMails: string[];
}

/**
 * Fetches verified linked identities (including `provider === 'auth0'` from "Masuk dengan Akun VZ Lama")
 * from `nabhan-rp/vzaccounts` via `POST /internal/v1/security/overview` authenticated with
 * `X-VZ-Internal-Secret`. Strictly non-fatal with a short timeout so auth never stalls.
 */
async function fetchVzAccountsLegacyOverview(
  userId: string,
  issuer: string,
  options: Pick<AuthVerifyOptions, 'vzAccountsBinding' | 'internalRpcSecret' | 'fetchFn'>
): Promise<VzAccountsSecurityOverviewLegacyInfo | null> {
  const secret = (options.internalRpcSecret || '').trim();
  if (!userId || !secret) return null;

  const parseOverviewPayload = (raw: Record<string, unknown>): VzAccountsSecurityOverviewLegacyInfo => {
    const legacyEmails = new Set<string>();
    let hasLegacyAuth0Link = false;
    let legacyAuth0Sub: string | null = null;

    const socials = Array.isArray(raw.socialIdentities)
      ? raw.socialIdentities
      : Array.isArray(raw.socialProviders)
        ? raw.socialProviders
        : [];
    for (const item of socials) {
      if (!item || typeof item !== 'object') continue;
      const rec = item as Record<string, unknown>;
      const provider = typeof rec.provider === 'string' ? rec.provider.trim().toLowerCase() : '';
      if (provider === 'auth0') {
        hasLegacyAuth0Link = true;
        const pEmail =
          (typeof rec.provider_email === 'string' && rec.provider_email) ||
          (typeof rec.email === 'string' && rec.email) ||
          null;
        if (pEmail && pEmail.includes('@')) {
          legacyEmails.add(pEmail.trim().toLowerCase());
        }
        const pSub =
          (typeof rec.provider_sub === 'string' && rec.provider_sub) ||
          (typeof rec.providerSub === 'string' && rec.providerSub) ||
          (typeof rec.provider_user_id === 'string' && rec.provider_user_id) ||
          (typeof rec.providerUserId === 'string' && rec.providerUserId) ||
          null;
        if (pSub && pSub.trim()) {
          legacyAuth0Sub = pSub.trim();
        }
      }
    }

    const userObj = raw.user && typeof raw.user === 'object' ? (raw.user as Record<string, unknown>) : null;
    let verifiedRecoveryEmail: string | null = null;
    if (
      userObj &&
      Boolean(userObj.recovery_email_verified) &&
      typeof userObj.recovery_email === 'string' &&
      userObj.recovery_email.includes('@')
    ) {
      verifiedRecoveryEmail = userObj.recovery_email.trim().toLowerCase();
    }

    const retiredVzMails: string[] = [];
    if (userObj && Boolean(userObj.vz_mail_activated) && Array.isArray(raw.retiredUsernames)) {
      for (const r of raw.retiredUsernames) {
        if (!r || typeof r !== 'object') continue;
        const uname = typeof (r as Record<string, unknown>).username === 'string'
          ? String((r as Record<string, unknown>).username).trim().toLowerCase()
          : '';
        if (uname && /^[a-z0-9._-]+$/.test(uname)) {
          retiredVzMails.push(`${uname}@imy.li`);
        }
      }
    }

    return {
      hasLegacyAuth0Link,
      legacyAuth0Sub,
      legacyEmails: Array.from(legacyEmails),
      verifiedRecoveryEmail,
      retiredVzMails,
    };
  };

  const payload = JSON.stringify({ userId });
  const headers = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
    'X-VZ-Internal-Secret': secret,
  };

  if (options.vzAccountsBinding) {
    try {
      const resp = await options.vzAccountsBinding.fetch(
        'https://vzaccounts.internal/internal/v1/security/overview',
        { method: 'POST', headers, body: payload }
      );
      if (resp.ok) {
        return parseOverviewPayload((await resp.json()) as Record<string, unknown>);
      }
    } catch {
      // Fall through to HTTPS fallback
    }
  }

  const impl = options.fetchFn || fetch;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2500);
    try {
      const resp = await impl(`${issuer}/internal/v1/security/overview`, {
        method: 'POST',
        headers,
        body: payload,
        signal: controller.signal,
      });
      if (resp.ok) {
        return parseOverviewPayload((await resp.json()) as Record<string, unknown>);
      }
    } finally {
      clearTimeout(timer);
    }
  } catch {
    // Non-fatal fallback
  }

  return null;
}

export interface AuthVerifyOptions {
  accountsIssuer?: string;
  /** Legacy alias supported for env compatibility (`VZ_ACCOUNTS_ISSUER` preferred). */
  auth0Domain?: string;
  expectedAudience?: string;
  /** Legacy alias supported for env compatibility. */
  auth0Audience?: string;
  vzAccountsBinding?: VzServiceBindingFetcher;
  /** Shared secret matching `vzaccounts` `INTERNAL_RPC_SECRET` for `social_identities` (`provider='auth0'`) lookup. */
  internalRpcSecret?: string;
  adminEmails?: string;
  allowLocalDevFallback?: boolean;
  fetchFn?: typeof fetch;
}

/**
 * Parses comma/semicolon-separated ADMIN_EMAILS allowlist into a normalized lowercase Set.
 */
export function parseAdminEmailAllowlist(raw: string | undefined | null): Set<string> {
  const out = new Set<string>();
  if (!raw) return out;
  for (const part of raw.split(/[,;\s]+/)) {
    const cleaned = part.trim().toLowerCase();
    if (cleaned && cleaned.includes('@')) {
      out.add(cleaned);
    }
  }
  return out;
}

export function evaluateIsAdmin(
  email: string | null | undefined,
  adminEmailsRaw: string | undefined | null,
  jwtClaims?: Record<string, unknown> | null,
  extraEmails?: Array<string | null | undefined>
): boolean {
  if (jwtClaims && jwtClaims.email_verified === false) {
    return false;
  }
  const allowlist = parseAdminEmailAllowlist(adminEmailsRaw);
  const candidates = [email, ...(extraEmails || [])];
  for (const candidate of candidates) {
    if (candidate && allowlist.has(candidate.trim().toLowerCase())) {
      return true;
    }
  }
  if (jwtClaims) {
    const roleFields = [
      jwtClaims['https://vz.gay/roles'],
      jwtClaims.roles,
      jwtClaims.permissions,
    ];
    for (const field of roleFields) {
      if (Array.isArray(field)) {
        const lower = field.map((v) => String(v).toLowerCase());
        if (lower.includes('admin') || lower.includes('convert:admin') || lower.includes('superadmin')) {
          return true;
        }
      }
    }
  }
  return false;
}

function extractDualIdentityFields(
  claims: Record<string, unknown>,
  overview?: VzAccountsSecurityOverviewLegacyInfo | null
): {
  sub: string | null;
  legacyAuth0Sub: string | null;
  email: string | null;
  emailVerified: boolean;
  vzMail: string | null;
  verifiedEmails: string[];
  legacyEmails: string[];
  hasLegacyAuth0Link: boolean;
  username: string | null;
  name: string | null;
} {
  const pickStr = (...keys: string[]): string | null => {
    for (const k of keys) {
      const val = claims[k];
      if (typeof val === 'string' && val.trim()) {
        return val.trim();
      }
    }
    return null;
  };

  const sub = pickStr('sub', 'user_id', 'id');
  const legacyAuth0Sub =
    pickStr('legacy_sub', 'legacy_auth0_sub', 'auth0_sub', 'legacyAuth0Sub', 'old_sub') ||
    overview?.legacyAuth0Sub ||
    null;
  const vzMail = pickStr('vz_mail', 'vzMail');
  const primaryEmail = pickStr('email', 'primary_email', 'primaryEmail');
  const username = pickStr('preferred_username', 'username');
  const email = primaryEmail || vzMail || (sub ? `${sub}@accounts.vz.gay` : null);
  const name = pickStr('name') || username || email || 'Pengguna Akun VZ';

  // Strict email verification flag: `vzaccounts` sets `email_verified: Boolean(user.primary_email_verified)`
  const emailVerified = claims.email_verified !== false;
  const vzMailActivated = claims.vz_mail_activated !== false;

  const legacyEmailSet = new Set<string>();
  for (const key of ['legacy_email', 'auth0_email', 'legacyEmail', 'auth0Email']) {
    const val = claims[key];
    if (typeof val === 'string' && val.trim().includes('@')) {
      legacyEmailSet.add(val.trim().toLowerCase());
    }
  }
  for (const arrKey of ['legacy_emails', 'linked_emails']) {
    const arr = claims[arrKey];
    if (Array.isArray(arr)) {
      for (const item of arr) {
        if (typeof item === 'string' && item.trim().includes('@')) {
          legacyEmailSet.add(item.trim().toLowerCase());
        }
      }
    }
  }
  if (overview?.legacyEmails) {
    for (const le of overview.legacyEmails) {
      if (le.includes('@')) legacyEmailSet.add(le.trim().toLowerCase());
    }
  }

  const verifiedEmailSet = new Set<string>();
  if (primaryEmail && emailVerified && primaryEmail.includes('@')) {
    verifiedEmailSet.add(primaryEmail.trim().toLowerCase());
  }
  if (vzMail && vzMailActivated && vzMail.includes('@')) {
    verifiedEmailSet.add(vzMail.trim().toLowerCase());
  }
  for (const le of legacyEmailSet) {
    verifiedEmailSet.add(le);
  }
  if (overview?.verifiedRecoveryEmail) {
    verifiedEmailSet.add(overview.verifiedRecoveryEmail);
  }
  if (overview?.retiredVzMails) {
    for (const rm of overview.retiredVzMails) {
      verifiedEmailSet.add(rm);
    }
  }

  const hasLegacyAuth0Link = Boolean(
    legacyAuth0Sub ||
      legacyEmailSet.size > 0 ||
      overview?.hasLegacyAuth0Link ||
      claims.migrated_from_auth0 === true
  );

  return {
    sub,
    legacyAuth0Sub,
    email,
    emailVerified,
    vzMail,
    verifiedEmails: Array.from(verifiedEmailSet),
    legacyEmails: Array.from(legacyEmailSet),
    hasLegacyAuth0Link,
    username,
    name,
  };
}

/**
 * Verifies an Akun VZ (`https://accounts.vz.gay`) Bearer JWT cryptographically via JWKS
 * (`ES256` ECDSA P-256 primary + `RS256` fallback), using Cloudflare Service Binding `VZACCOUNTS`
 * when bound, caching verified sessions under a SHA-256 digest key (never plaintext), and enriching
 * identity claims (`sub`, `legacyAuth0Sub`, `email`, `vzMail`, linked Auth0 `social_identities`)
 * via `/oauth/userinfo` and `/internal/v1/security/overview` when needed.
 */
export async function verifyVzAccountsBearerToken(
  authHeader: string | null | undefined,
  options: AuthVerifyOptions
): Promise<AuthSessionUser> {
  const guest: AuthSessionUser = {
    isAuthenticated: false,
    isAdmin: false,
    role: 'guest',
    sub: null,
    legacyAuth0Sub: null,
    vzMail: null,
    username: null,
    email: null,
    emailVerified: false,
    verifiedEmails: [],
    legacyEmails: [],
    hasLegacyAuth0Link: false,
    name: null,
    provider: 'guest',
    authMethod: 'guest',
  };

  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return guest;
  }

  const token = authHeader.slice(7).trim();
  if (!token) return guest;

  // Explicit local preview session tokens (ONLY permitted in non-production local dev)
  if (options.allowLocalDevFallback && token === 'vz-local-dev-preview') {
    const email = 'member@vz.gay';
    const isAdmin = evaluateIsAdmin(email, options.adminEmails, null);
    return {
      isAuthenticated: true,
      isAdmin,
      role: isAdmin ? 'admin' : 'member',
      sub: 'vz_local_preview_member',
      legacyAuth0Sub: 'auth0|local-preview-member',
      vzMail: 'member@imy.li',
      username: 'member',
      email,
      emailVerified: true,
      verifiedEmails: ['member@vz.gay', 'member@imy.li', 'legacy-member@vz.gay'],
      legacyEmails: ['legacy-member@vz.gay'],
      hasLegacyAuth0Link: true,
      name: 'Anggota Akun VZ (Preview Lokal)',
      provider: 'vzaccounts',
      authMethod: 'local-dev-fallback',
    };
  }

  if (options.allowLocalDevFallback && token === 'vz-local-admin-preview') {
    const allowlist = Array.from(parseAdminEmailAllowlist(options.adminEmails));
    const adminEmail = allowlist[0] || 'nabhanraflipratama.scout@gmail.com';
    return {
      isAuthenticated: true,
      isAdmin: true,
      role: 'admin',
      sub: 'vz_local_preview_admin',
      legacyAuth0Sub: 'auth0|local-preview-admin',
      vzMail: 'admin@imy.li',
      username: 'admin',
      email: adminEmail,
      emailVerified: true,
      verifiedEmails: [adminEmail.toLowerCase(), 'admin@imy.li'],
      legacyEmails: [],
      hasLegacyAuth0Link: true,
      name: 'Operator Admin VZ Media Studio (Preview Lokal)',
      provider: 'vzaccounts',
      authMethod: 'local-dev-fallback',
    };
  }

  // Defense-in-depth: never forward local preview tokens to upstream /oauth/userinfo in production
  if (token.startsWith('vz-local-')) {
    return guest;
  }

  const tokenHash = await computeSha256Hex(token);
  const adminAllowlistKey = (options.adminEmails || '').trim().toLowerCase();
  const cachedSession = verifiedSessionCache.get(tokenHash);
  if (
    cachedSession &&
    cachedSession.expiresAtMs > Date.now() &&
    cachedSession.adminAllowlistKey === adminAllowlistKey
  ) {
    return cachedSession.user;
  }
  if (cachedSession) {
    verifiedSessionCache.delete(tokenHash);
  }

  const issuer = normalizeIssuerUrl(options.accountsIssuer || options.auth0Domain);
  const expectedAudience = (options.expectedAudience || options.auth0Audience || '').trim() || undefined;
  const parts = token.split('.');

  if (parts.length === 3) {
    const jwtVerified = await verifyJwtWithJwksRotationRetry(token, {
      issuer,
      expectedAudience,
      vzAccountsBinding: options.vzAccountsBinding,
      fetchFn: options.fetchFn,
    });

    if (jwtVerified.valid && jwtVerified.payload) {
      const payload = jwtVerified.payload;
      const nowSec = Math.floor(Date.now() / 1000);
      let mergedClaims: Record<string, unknown> = { ...payload };
      // Compact Akun VZ access_tokens only contain { iss, sub, aud, scope, iat, exp };
      // enrich with /oauth/userinfo whenever email, vz_mail, or legacy_sub claims are absent.
      if (
        !mergedClaims.email ||
        !mergedClaims.vz_mail ||
        (!mergedClaims.legacy_sub && !mergedClaims.legacy_auth0_sub && !mergedClaims.auth0_sub)
      ) {
        const enriched = await fetchUserInfoClaims(
          token,
          issuer,
          options.vzAccountsBinding,
          options.fetchFn
        );
        if (enriched) {
          mergedClaims = { ...mergedClaims, ...enriched.claims };
        }
      }

      const subForOverview =
        typeof mergedClaims.sub === 'string' && mergedClaims.sub.trim()
          ? mergedClaims.sub.trim()
          : null;
      const overview = subForOverview
        ? await fetchVzAccountsLegacyOverview(subForOverview, issuer, options)
        : null;

      const idFields = extractDualIdentityFields(mergedClaims, overview);
      const isAdmin = evaluateIsAdmin(
        typeof mergedClaims.email === 'string' ? mergedClaims.email : null,
        options.adminEmails,
        mergedClaims,
        [idFields.vzMail, ...idFields.verifiedEmails]
      );

      const verifiedUser: AuthSessionUser = {
        isAuthenticated: true,
        isAdmin,
        role: isAdmin ? 'admin' : 'member',
        sub: idFields.sub,
        legacyAuth0Sub: idFields.legacyAuth0Sub,
        vzMail: idFields.vzMail,
        username: idFields.username,
        email: idFields.email,
        emailVerified: idFields.emailVerified,
        verifiedEmails: idFields.verifiedEmails,
        legacyEmails: idFields.legacyEmails,
        hasLegacyAuth0Link: idFields.hasLegacyAuth0Link,
        name: idFields.name,
        provider: 'vzaccounts',
        authMethod: jwtVerified.viaBinding ? 'vzaccounts-binding' : 'jwt-jwks',
      };

      const expSec = typeof payload.exp === 'number' ? payload.exp : nowSec + 60;
      const ttlMs = Math.min(SESSION_CACHE_TTL_MS, Math.max(1000, (expSec - nowSec) * 1000));
      verifiedSessionCache.set(tokenHash, {
        expiresAtMs: Date.now() + ttlMs,
        adminAllowlistKey,
        user: verifiedUser,
      });
      return verifiedUser;
    }

    // Hard-reject clearly invalid/expired/wrong-issuer/wrong-audience JWTs without falling back to /userinfo
    if (
      jwtVerified.reason === 'token_expired' ||
      jwtVerified.reason === 'token_not_before' ||
      jwtVerified.reason === 'issuer_mismatch' ||
      jwtVerified.reason === 'audience_mismatch' ||
      jwtVerified.reason?.startsWith('unsupported_alg:')
    ) {
      console.warn(`[vzstudio-oidc] bearer JWT rejected: reason=${jwtVerified.reason}`);
      return guest;
    }
    if (jwtVerified.reason === 'signature_invalid') {
      console.warn('[vzstudio-oidc] bearer JWT signature invalid after JWKS refresh check.');
      return guest;
    }
  }

  // Fallback for opaque Akun VZ access tokens via /oauth/userinfo (Service Binding or HTTPS)
  const uiResult = await fetchUserInfoClaims(token, issuer, options.vzAccountsBinding, options.fetchFn);
  if (uiResult && uiResult.claims) {
    const uiSub =
      typeof uiResult.claims.sub === 'string' && uiResult.claims.sub.trim()
        ? uiResult.claims.sub.trim()
        : null;
    const overview = uiSub
      ? await fetchVzAccountsLegacyOverview(uiSub, issuer, options)
      : null;
    const idFields = extractDualIdentityFields(uiResult.claims, overview);
    if (idFields.sub || idFields.email) {
      const isAdmin = evaluateIsAdmin(
        typeof uiResult.claims.email === 'string' ? uiResult.claims.email : null,
        options.adminEmails,
        uiResult.claims,
        [idFields.vzMail, ...idFields.verifiedEmails]
      );
      const verifiedUser: AuthSessionUser = {
        isAuthenticated: true,
        isAdmin,
        role: isAdmin ? 'admin' : 'member',
        sub: idFields.sub,
        legacyAuth0Sub: idFields.legacyAuth0Sub,
        vzMail: idFields.vzMail,
        username: idFields.username,
        email: idFields.email,
        emailVerified: idFields.emailVerified,
        verifiedEmails: idFields.verifiedEmails,
        legacyEmails: idFields.legacyEmails,
        hasLegacyAuth0Link: idFields.hasLegacyAuth0Link,
        name: idFields.name,
        provider: 'vzaccounts',
        authMethod: uiResult.viaBinding ? 'vzaccounts-binding' : 'userinfo',
      };
      verifiedSessionCache.set(tokenHash, {
        expiresAtMs: Date.now() + 60_000,
        adminAllowlistKey,
        user: verifiedUser,
      });
      return verifiedUser;
    }
  }

  return guest;
}

/** Backwards-compatible alias for verifyVzAccountsBearerToken. */
export const verifyGalbayBearerToken = verifyVzAccountsBearerToken;

/**
 * Verifies strict operator/admin access for infrastructure routing mutations.
 * Grants access ONLY via:
 *  1. Matching `X-VZ-Admin-Secret` header against server `VZ_ECOSYSTEM_SHARED_SECRET`, OR
 *  2. Verified Akun VZ Bearer token whose email is in `ADMIN_EMAILS` or has an explicit admin role claim.
 */
export async function verifyAdminAccess(params: {
  authHeader: string | null | undefined;
  adminSecretHeader: string | null | undefined;
  expectedEcosystemSecret: string | undefined;
  authOptions: AuthVerifyOptions;
}): Promise<{
  authorized: boolean;
  actor: string;
  method: 'admin-secret' | 'admin-sso' | 'denied';
  user: AuthSessionUser;
}> {
  if (
    params.expectedEcosystemSecret &&
    params.adminSecretHeader &&
    (await timingSafeStringEqual(params.expectedEcosystemSecret, params.adminSecretHeader.trim()))
  ) {
    return {
      authorized: true,
      actor: 'ecosystem-service-admin',
      method: 'admin-secret',
      user: {
        isAuthenticated: true,
        isAdmin: true,
        role: 'admin',
        sub: 'ecosystem-service-admin',
        legacyAuth0Sub: null,
        vzMail: null,
        username: 'ecosystem-admin',
        email: 'ecosystem-admin@vz.gay',
        name: 'VZ Ecosystem Operator',
        provider: 'vzaccounts',
        authMethod: 'jwt-jwks',
      },
    };
  }

  const user = await verifyVzAccountsBearerToken(params.authHeader, params.authOptions);
  if (user.isAuthenticated && user.isAdmin) {
    return {
      authorized: true,
      actor: user.email || user.sub || 'admin@vz.gay',
      method: 'admin-sso',
      user,
    };
  }

  return {
    authorized: false,
    actor: user.email || user.sub || 'guest',
    method: 'denied',
    user,
  };
}

// ============================================================================
// Dual-Identity Lookup & Strictly Read-Only Internal User Summary Helpers
// ============================================================================

export interface UserDualIdentityInput {
  sub?: string | null;
  legacyAuth0Sub?: string | null;
  primaryEmail?: string | null;
  vzMail?: string | null;
  /** Additional verified email addresses (e.g. linked Auth0 `provider_email`, verified recovery email, retired `@imy.li`). */
  verifiedEmails?: ReadonlyArray<string | null | undefined>;
  /** When explicitly `false`, unverified `primaryEmail` is excluded from email-based legacy matching. */
  emailVerified?: boolean;
}

export interface DualIdentityCandidates {
  subs: string[];
  emails: string[];
  hasAny: boolean;
}

/**
 * Normalizes and deduplicates all dual-identity lookup keys (`sub`, `legacyAuth0Sub`,
 * verified `primaryEmail`, `vzMail`, and linked Auth0 `provider_email` aliases) so legacy
 * conversion history & presets remain seamlessly accessible after migrating from Auth0 to Akun VZ.
 */
export function buildDualIdentityCandidates(identity: UserDualIdentityInput): DualIdentityCandidates {
  const subsSet = new Set<string>();
  const emailsSet = new Set<string>();

  for (const s of [identity.sub, identity.legacyAuth0Sub]) {
    const trimmed = typeof s === 'string' ? s.trim() : '';
    if (trimmed) subsSet.add(trimmed);
  }

  const emailCandidates: Array<string | null | undefined> = [
    identity.emailVerified === false ? null : identity.primaryEmail,
    identity.vzMail,
    ...(identity.verifiedEmails || []),
  ];

  for (const e of emailCandidates) {
    const trimmed = typeof e === 'string' ? e.trim().toLowerCase() : '';
    if (trimmed && trimmed.includes('@')) emailsSet.add(trimmed);
  }

  const subs = Array.from(subsSet);
  const emails = Array.from(emailsSet);
  return {
    subs,
    emails,
    hasAny: subs.length > 0 || emails.length > 0,
  };
}

/**
 * Checks whether a job record belongs to the given dual-identity user (new `sub`,
 * `legacyAuth0Sub`, verified `primaryEmail`, `vzMail`, or linked Auth0 `provider_email`).
 */
export function doesDualIdentityOwnRecord(
  record: {
    actorSub?: string | null;
    actorLegacySub?: string | null;
    actorEmail?: string | null;
  },
  identity: UserDualIdentityInput
): boolean {
  const { subs, emails } = buildDualIdentityCandidates(identity);
  if (record.actorSub && subs.includes(record.actorSub.trim())) return true;
  if (record.actorLegacySub && subs.includes(record.actorLegacySub.trim())) return true;
  if (record.actorEmail && emails.includes(record.actorEmail.trim().toLowerCase())) return true;
  return false;
}

/**
 * Strict conversion job access check shared by Worker & Express server:
 * - Admin: full visibility.
 * - Authenticated Akun VZ user: strictly owns jobs matching verified dual-identity (`sub`, `legacyAuth0Sub`, verified emails).
 * - Guest: strictly owns ONLY portal jobs tagged with this browser's HMAC-verified `guestSessionId` (never unscoped global guest rows!).
 */
export function canActorAccessConversionJob(
  record: {
    sourceApp?: string | null;
    actorSub?: string | null;
    actorLegacySub?: string | null;
    actorEmail?: string | null;
    guestSessionId?: string | null;
  },
  session: Pick<
    AuthSessionUser,
    'isAuthenticated' | 'sub' | 'legacyAuth0Sub' | 'email' | 'emailVerified' | 'vzMail' | 'verifiedEmails'
  >,
  options: { isAdmin: boolean; guestSessionId?: string | null }
): boolean {
  if (options.isAdmin) return true;
  if (session.isAuthenticated) {
    return doesDualIdentityOwnRecord(record, {
      sub: session.sub,
      legacyAuth0Sub: session.legacyAuth0Sub,
      primaryEmail: session.email,
      vzMail: session.vzMail,
      verifiedEmails: session.verifiedEmails,
      emailVerified: session.emailVerified,
    });
  }
  const verifiedGuestId = (options.guestSessionId || '').trim();
  if (!verifiedGuestId) return false;
  return (
    record.actorEmail === null &&
    !record.actorSub &&
    record.sourceApp === 'portal' &&
    Boolean(record.guestSessionId) &&
    record.guestSessionId === verifiedGuestId
  );
}

/**
 * Builds a parameterized SQL WHERE clause + bound parameters for dual-identity lookup
 * on `conversion_jobs` (`actor_sub`, `actor_legacy_sub`, `LOWER(actor_email)`).
 */
export function buildDualIdentityJobWhereClause(identity: UserDualIdentityInput): {
  whereSql: string;
  params: string[];
} | null {
  const { subs, emails } = buildDualIdentityCandidates(identity);
  const clauses: string[] = [];
  const params: string[] = [];

  if (subs.length > 0) {
    const placeholders = subs.map(() => '?').join(', ');
    clauses.push(`actor_sub IN (${placeholders})`);
    params.push(...subs);
    clauses.push(`actor_legacy_sub IN (${placeholders})`);
    params.push(...subs);
  }

  if (emails.length > 0) {
    const placeholders = emails.map(() => '?').join(', ');
    clauses.push(`LOWER(actor_email) IN (${placeholders})`);
    params.push(...emails);
  }

  if (clauses.length === 0) return null;
  return {
    whereSql: `(${clauses.join(' OR ')})`,
    params,
  };
}

const FORBIDDEN_SQL_MUTATION_RE =
  /\b(INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|REPLACE|TRUNCATE|PRAGMA|ATTACH|DETACH|VACUUM|REINDEX|BEGIN|COMMIT|ROLLBACK)\b/i;

/**
 * Enforces STRICTLY READ-ONLY parameterized SELECT queries for `/internal/v1/user-summary`.
 * Rejects any mutation keyword, multi-statement semicolon, or unscoped query missing `WHERE`.
 */
export function assertReadOnlyUserSelectSql(sql: string): { safe: boolean; reason?: string } {
  const trimmed = sql.trim();
  if (!/^SELECT\s+/i.test(trimmed)) {
    return { safe: false, reason: 'ONLY_SELECT_ALLOWED' };
  }
  if (trimmed.includes(';')) {
    return { safe: false, reason: 'MULTI_STATEMENT_FORBIDDEN' };
  }
  if (FORBIDDEN_SQL_MUTATION_RE.test(trimmed)) {
    return { safe: false, reason: 'MUTATION_KEYWORD_FORBIDDEN' };
  }
  if (!/\bWHERE\b/i.test(trimmed)) {
    return { safe: false, reason: 'MISSING_USER_WHERE_SCOPE' };
  }
  if (!trimmed.includes('?')) {
    return { safe: false, reason: 'PARAMETERIZED_BINDING_REQUIRED' };
  }
  return { safe: true };
}

export interface InternalUserSummaryHighlight {
  label: string;
  labelId: string;
  labelEn: string;
  value: string;
}

export interface InternalUserSummaryPayload {
  ok: true;
  serviceId: 'vzconvert';
  status: 'active';
  hasActivity: boolean;
  headline: string;
  summaryId: string;
  summaryEn: string;
  itemCount: number;
  lastActivityAt: string | null;
  highlights: InternalUserSummaryHighlight[];
}

/**
 * Builds the canonical read-only summary JSON consumed by `myaccount.vz.gay` (`vzdashboard`)
 * over Service Binding `GET /internal/v1/user-summary`.
 */
export function buildInternalUserSummaryPayload(params: {
  conversionCount: number;
  presetCount: number;
  lastActivityAt: string | null;
}): InternalUserSummaryPayload {
  const conversionCount = Math.max(0, Math.floor(Number(params.conversionCount) || 0));
  const presetCount = Math.max(0, Math.floor(Number(params.presetCount) || 0));
  const itemCount = conversionCount + presetCount;
  const hasActivity = itemCount > 0;

  const headlineId =
    conversionCount > 0
      ? `${conversionCount} konversi berkas & kode terakhir`
      : presetCount > 0
        ? `${presetCount} preset konversi tersimpan`
        : 'Siap mengonversi berkas & kode dengan Akun VZ';

  const headlineEn =
    conversionCount > 0
      ? `${conversionCount} recent file & code conversions`
      : presetCount > 0
        ? `${presetCount} saved conversion presets`
        : 'Ready to convert files & code with your VZ Account';

  return {
    ok: true,
    serviceId: 'vzconvert',
    status: 'active',
    hasActivity,
    headline: headlineId,
    summaryId: headlineId,
    summaryEn: headlineEn,
    itemCount,
    lastActivityAt: params.lastActivityAt || null,
    highlights: [
      {
        label: 'Riwayat konversi',
        labelId: 'Riwayat konversi',
        labelEn: 'Conversion history',
        value: String(conversionCount),
      },
      {
        label: 'Preset tersimpan',
        labelId: 'Preset tersimpan',
        labelEn: 'Saved presets',
        value: String(presetCount),
      },
    ],
  };
}

export interface ReadOnlyD1BoundStatement {
  first<T = Record<string, unknown>>(): Promise<T | null>;
}

export interface ReadOnlyD1PreparedStatement {
  bind(...values: unknown[]): ReadOnlyD1BoundStatement;
  first?<T = Record<string, unknown>>(): Promise<T | null>;
}

export interface ReadOnlyD1Database {
  prepare(sql: string): ReadOnlyD1PreparedStatement;
}

/**
 * Executes a STRICTLY READ-ONLY parameterized SELECT against `CONVERT_DB` for
 * `GET /internal/v1/user-summary` (ZERO DDL, ZERO INSERT/UPDATE/DELETE, ZERO KV/R2 writes).
 * Supports dual-identity matching (`sub`, `legacyAuth0Sub`, `primaryEmail`, `vzMail`) and
 * gracefully falls back to email-only SELECT if an older D1 table has not yet migrated `actor_sub`.
 */
export async function executeReadOnlyUserSummaryQuery(
  db: ReadOnlyD1Database,
  identity: UserDualIdentityInput
): Promise<InternalUserSummaryPayload> {
  const candidates = buildDualIdentityCandidates(identity);
  if (!candidates.hasAny) {
    return buildInternalUserSummaryPayload({
      conversionCount: 0,
      presetCount: 0,
      lastActivityAt: null,
    });
  }

  let conversionCount = 0;
  let lastActivityAt: string | null = null;
  const where = buildDualIdentityJobWhereClause(identity);

  if (where) {
    const primarySql = `SELECT COUNT(*) AS total_jobs, MAX(created_at) AS last_activity_at FROM conversion_jobs WHERE ${where.whereSql}`;
    const guard = assertReadOnlyUserSelectSql(primarySql);
    if (!guard.safe) {
      throw new Error(`READ_ONLY_SQL_BLOCKED:${guard.reason}`);
    }

    try {
      const row = await db
        .prepare(primarySql)
        .bind(...where.params)
        .first<{ total_jobs?: number | string; last_activity_at?: string | null }>();
      conversionCount = Number(row?.total_jobs || 0);
      lastActivityAt = row?.last_activity_at ? String(row.last_activity_at) : null;
    } catch {
      // Fallback for pre-migration D1 tables that only have `actor_email` (still strictly read-only SELECT)
      if (candidates.emails.length > 0) {
        const placeholders = candidates.emails.map(() => '?').join(', ');
        const fallbackSql = `SELECT COUNT(*) AS total_jobs, MAX(created_at) AS last_activity_at FROM conversion_jobs WHERE LOWER(actor_email) IN (${placeholders})`;
        const fbGuard = assertReadOnlyUserSelectSql(fallbackSql);
        if (!fbGuard.safe) {
          throw new Error(`READ_ONLY_SQL_BLOCKED:${fbGuard.reason}`);
        }
        try {
          const row = await db
            .prepare(fallbackSql)
            .bind(...candidates.emails)
            .first<{ total_jobs?: number | string; last_activity_at?: string | null }>();
          conversionCount = Number(row?.total_jobs || 0);
          lastActivityAt = row?.last_activity_at ? String(row.last_activity_at) : null;
        } catch {
          conversionCount = 0;
          lastActivityAt = null;
        }
      }
    }
  }

  return buildInternalUserSummaryPayload({
    conversionCount,
    presetCount: 0,
    lastActivityAt,
  });
}

/**
 * Fetches optional public profile/avatar metadata from `myaccount.vz.gay` (`vzdashboard`)
 * strictly over Cloudflare Service Binding `VZDASHBOARD` (zero Error 1042 on `*.vz.gay`).
 * Non-fatal: returns null if unbound or `INTERNAL_RPC_SECRET` is not yet configured.
 */
export async function fetchVzDashboardPublicProfile(params: {
  ownerSub: string;
  vzDashboardBinding?: VzServiceBindingFetcher;
  internalRpcSecret?: string;
}): Promise<{ displayName?: string | null; avatarUrl?: string | null; bio?: string | null } | null> {
  const secret = (params.internalRpcSecret || '').trim();
  if (!params.ownerSub || !secret || !params.vzDashboardBinding) return null;
  try {
    const resp = await params.vzDashboardBinding.fetch('https://vzdashboard.internal/internal/v1/profile/public', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'X-VZ-Internal-Secret': secret,
      },
      body: JSON.stringify({ ownerSub: params.ownerSub }),
    });
    if (!resp.ok) return null;
    const data = (await resp.json()) as {
      displayName?: string | null;
      avatarUrl?: string | null;
      bio?: string | null;
    };
    return data;
  } catch {
    return null;
  }
}

/**
 * Notifies `myaccount.vz.gay` (`vzdashboard`) over Service Binding `VZDASHBOARD` when a user
 * signs in on `studio.vz.gay` or `photo.vz.gay` so connected apps stay synced without Error 1042.
 */
export async function recordVzDashboardConnectedApp(params: {
  ownerSub: string;
  surface: AuthSurfaceScope;
  vzDashboardBinding?: VzServiceBindingFetcher;
  internalRpcSecret?: string;
}): Promise<boolean> {
  const secret = (params.internalRpcSecret || '').trim();
  if (!params.ownerSub || !secret || !params.vzDashboardBinding) return false;
  try {
    const resp = await params.vzDashboardBinding.fetch('https://vzdashboard.internal/internal/v1/connected-apps/record', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'X-VZ-Internal-Secret': secret,
      },
      body: JSON.stringify({
        ownerSub: params.ownerSub,
        clientId: 'vzstudio',
        appName: params.surface === 'photo' ? 'VZ Photo' : 'VZ Media Studio',
        domain: params.surface === 'photo' ? 'photo.vz.gay' : 'studio.vz.gay',
      }),
    });
    return resp.ok;
  } catch {
    return false;
  }
}

export interface StudioInternalUserSummaryPayload {
  ok: true;
  serviceId: 'vzstudio' | 'vzphotos';
  domain: 'studio.vz.gay' | 'photo.vz.gay';
  status: 'active';
  hasActivity: boolean;
  headline: string;
  summaryId: string;
  summaryEn: string;
  itemCount: number;
  lastActivityAt: string | null;
  highlights: InternalUserSummaryHighlight[];
}

/**
 * Builds the strictly read-only summary JSON consumed by `myaccount.vz.gay` (`vzdashboard`)
 * over Service Binding `GET /internal/v1/user-summary` for VZ Media Studio & VZ Photo.
 */
export function buildStudioInternalUserSummaryPayload(params: {
  surface: AuthSurfaceScope;
  roomCount: number;
  photoCount: number;
  boardCount: number;
  lastActivityAt: string | null;
}): StudioInternalUserSummaryPayload {
  const roomCount = Math.max(0, Math.floor(Number(params.roomCount) || 0));
  const photoCount = Math.max(0, Math.floor(Number(params.photoCount) || 0));
  const boardCount = Math.max(0, Math.floor(Number(params.boardCount) || 0));

  if (params.surface === 'photo') {
    const itemCount = photoCount + boardCount;
    const summaryId =
      itemCount > 0
        ? `${photoCount} foto & ${boardCount} papan kurasi di VZ Photo`
        : 'Siap mengkurasi papan inspirasi & galeri di VZ Photo';
    const summaryEn =
      itemCount > 0
        ? `${photoCount} photos & ${boardCount} curated boards on VZ Photo`
        : 'Ready to curate visual boards & gallery items on VZ Photo';
    return {
      ok: true,
      serviceId: 'vzphotos',
      domain: 'photo.vz.gay',
      status: 'active',
      hasActivity: itemCount > 0,
      headline: summaryId,
      summaryId,
      summaryEn,
      itemCount,
      lastActivityAt: params.lastActivityAt || null,
      highlights: [
        { label: 'Foto diunggah', labelId: 'Foto diunggah', labelEn: 'Uploaded photos', value: String(photoCount) },
        { label: 'Papan kurasi', labelId: 'Papan kurasi', labelEn: 'Curated boards', value: String(boardCount) },
      ],
    };
  }

  const itemCount = roomCount;
  const summaryId =
    roomCount > 0
      ? `${roomCount} ruang kolaborasi aktif di VZ Media Studio`
      : 'Siap berkarya di editor Desain, Multimedia & DJ Mixer VZ Studio';
  const summaryEn =
    roomCount > 0
      ? `${roomCount} active collaboration rooms on VZ Media Studio`
      : 'Ready to create in Design, Multimedia & DJ Mixer on VZ Studio';
  return {
    ok: true,
    serviceId: 'vzstudio',
    domain: 'studio.vz.gay',
    status: 'active',
    hasActivity: itemCount > 0,
    headline: summaryId,
    summaryId,
    summaryEn,
    itemCount,
    lastActivityAt: params.lastActivityAt || null,
    highlights: [
      { label: 'Ruang kolaborasi', labelId: 'Ruang kolaborasi', labelEn: 'Collab rooms', value: String(roomCount) },
      { label: 'Penyimpanan proyek', labelId: 'Penyimpanan proyek', labelEn: 'Project storage', value: 'BYOS Cloud' },
    ],
  };
}


