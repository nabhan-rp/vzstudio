/**
 * Native OIDC 1.0 + OAuth 2.1 PKCE (S256) client for Akun VZ (`https://accounts.vz.gay`).
 * Replaces `@auth0/auth0-spa-js` with zero third-party auth SDK dependencies using Web Crypto API.
 *
 * Security guarantees:
 * - Strict PKCE S256 (`code_verifier` 64 chars -> SHA-256 base64url `code_challenge`).
 * - Single-use `state` and `nonce` verification stored briefly in `sessionStorage` and pruned immediately.
 * - Access tokens and ID tokens stay strictly in JavaScript/React memory (never persisted to localStorage).
 * - Strict open-redirect guard (`sanitizeSsoReturnTo`) and millisecond-0 URL callback parameter scrubbing.
 */

export type AuthSurfaceScope = 'studio' | 'photo';

export interface VzAccountsConfig {
  issuer: string;
  domain: string;
  clientId: string;
  canonicalOrigin: string;
  redirectUri: string;
  myAccountUrl: string;
  scope: string;
  surface?: AuthSurfaceScope;
  cookieName?: string;
}

export interface VzOidcUserProfile {
  sub: string;
  legacyAuth0Sub?: string | null;
  email?: string | null;
  email_verified?: boolean;
  vz_mail?: string | null;
  vzMail?: string | null;
  name?: string | null;
  preferred_username?: string | null;
  username?: string | null;
  given_name?: string | null;
  family_name?: string | null;
  avatarUrl?: string | null;
}

export interface VzPkceTransaction {
  state: string;
  nonce: string;
  codeVerifier: string;
  redirectUri: string;
  returnTo: string;
  surface?: AuthSurfaceScope;
  createdAt: number;
}

export const DEFAULT_VZ_ACCOUNTS_ISSUER = 'https://accounts.vz.gay';
export const DEFAULT_VZ_ACCOUNTS_DOMAIN = 'accounts.vz.gay';
export const DEFAULT_VZ_OIDC_CLIENT_ID = 'vzstudio';
export const DEFAULT_VZ_MYACCOUNT_URL = 'https://myaccount.vz.gay';
export const VZ_MYACCOUNT_URL = DEFAULT_VZ_MYACCOUNT_URL;
export const CANONICAL_STUDIO_ORIGIN = 'https://studio.vz.gay';
export const CANONICAL_PHOTO_ORIGIN = 'https://photo.vz.gay';
export const CANONICAL_CONVERT_ORIGIN = CANONICAL_STUDIO_ORIGIN;
export const VZ_AUTH_CALLBACK_PATH = '/auth/callback';

const PKCE_TX_STORAGE_PREFIX = 'vz.oidc.pkce.tx.';
const PKCE_TX_TTL_MS = 10 * 60 * 1000; // 10 minutes
const LEGACY_AUTH0_TX_PREFIX = 'a0.spajs.txs.';

function getSurfacePkcePrefix(surface: AuthSurfaceScope): string {
  return `vz.${surface}.oidc.pkce.tx.`;
}

export function resolveAuthSurfaceScope(input?: {
  hostname?: string | null;
  pathname?: string | null;
  presetHint?: string | null;
  explicitSurface?: AuthSurfaceScope;
}): AuthSurfaceScope {
  if (input?.explicitSurface === 'photo' || input?.explicitSurface === 'studio') {
    return input.explicitSurface;
  }
  const preset = (input?.presetHint || '').trim().toLowerCase();
  if (preset === 'photo') return 'photo';

  const host = (
    input?.hostname !== undefined
      ? input.hostname || ''
      : typeof window !== 'undefined'
        ? window.location?.hostname || ''
        : ''
  )
    .trim()
    .toLowerCase();

  if (host === 'photo.vz.gay' || host === 'photos.vz.gay') {
    return 'photo';
  }

  const pathname =
    input?.pathname !== undefined
      ? input.pathname || '/'
      : typeof window !== 'undefined'
        ? window.location?.pathname || '/'
        : '/';

  if (pathname === '/photo' || pathname.startsWith('/photo/')) {
    return 'photo';
  }

  return 'studio';
}

function normalizeIssuer(raw: string | undefined): string {
  const cleaned = (raw || DEFAULT_VZ_ACCOUNTS_ISSUER).trim().replace(/\/+$/, '');
  if (!cleaned) return DEFAULT_VZ_ACCOUNTS_ISSUER;
  if (/^https?:\/\//i.test(cleaned)) return cleaned;
  return `https://${cleaned}`;
}

export function resolveVzAccountsConfig(
  runtimeOrigin?: string,
  explicitSurface?: AuthSurfaceScope
): VzAccountsConfig {
  const metaEnv = (import.meta as unknown as { env?: Record<string, string | undefined> }).env || {};
  const issuer = normalizeIssuer(metaEnv.VITE_VZ_ACCOUNTS_ISSUER || metaEnv.VITE_AUTH0_DOMAIN);
  let domain = DEFAULT_VZ_ACCOUNTS_DOMAIN;
  try {
    domain = new URL(issuer).host;
  } catch {
    domain = DEFAULT_VZ_ACCOUNTS_DOMAIN;
  }

  let parsedHost = '';
  if (runtimeOrigin) {
    try {
      parsedHost = new URL(runtimeOrigin).hostname;
    } catch {
      parsedHost = '';
    }
  }
  const surface = resolveAuthSurfaceScope({
    hostname: parsedHost || undefined,
    explicitSurface,
  });

  const canonicalOrigin = surface === 'photo' ? CANONICAL_PHOTO_ORIGIN : CANONICAL_STUDIO_ORIGIN;
  const cookieName = surface === 'photo' ? 'vz_photo_session' : 'vz_studio_session';
  const clientId = (metaEnv.VITE_VZ_OIDC_CLIENT_ID || DEFAULT_VZ_OIDC_CLIENT_ID).trim() || DEFAULT_VZ_OIDC_CLIENT_ID;
  const origin = (
    runtimeOrigin ||
    (typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : canonicalOrigin)
  ).replace(/\/+$/, '');

  return {
    issuer,
    domain,
    clientId,
    canonicalOrigin,
    redirectUri: `${origin}${VZ_AUTH_CALLBACK_PATH}`,
    myAccountUrl: (metaEnv.VITE_VZ_MYACCOUNT_URL || DEFAULT_VZ_MYACCOUNT_URL).trim().replace(/\/+$/, ''),
    scope: 'openid profile email',
    surface,
    cookieName,
  };
}

export function base64UrlEncodeBytes(bytes: Uint8Array): string {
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

function decodeJwtPayloadUnsafe<T = Record<string, unknown>>(jwt: string): T | null {
  try {
    const parts = jwt.split('.');
    if (parts.length !== 3) return null;
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
    const binary =
      typeof atob === 'function'
        ? atob(padded)
        : Buffer.from(padded, 'base64').toString('binary');
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return JSON.parse(new TextDecoder().decode(bytes)) as T;
  } catch {
    return null;
  }
}

export function generateRandomBase64Url(byteLength = 32): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return base64UrlEncodeBytes(bytes);
}

/**
 * Generates an RFC 7636 compliant PKCE `code_verifier` (64 base64url chars from 48 random bytes).
 */
export function generatePkceCodeVerifier(): string {
  return generateRandomBase64Url(48);
}

/**
 * Derives an RFC 7636 S256 `code_challenge = BASE64URL(SHA256(ASCII(code_verifier)))`.
 */
export async function derivePkceCodeChallengeS256(codeVerifier: string): Promise<string> {
  const data = new TextEncoder().encode(codeVerifier);
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', data));
  return base64UrlEncodeBytes(digest);
}

/**
 * Builds the canonical Akun VZ OIDC Authorization Code + PKCE (S256) URL.
 */
export async function buildVzAuthorizeUrl(params: {
  config: VzAccountsConfig;
  state: string;
  nonce: string;
  codeVerifier: string;
  screenHint?: 'login' | 'signup';
}): Promise<string> {
  const codeChallenge = await derivePkceCodeChallengeS256(params.codeVerifier);
  const url = new URL(`${params.config.issuer}/oauth/authorize`);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('client_id', params.config.clientId);
  url.searchParams.set('redirect_uri', params.config.redirectUri);
  url.searchParams.set('scope', params.config.scope);
  url.searchParams.set('state', params.state);
  url.searchParams.set('nonce', params.nonce);
  url.searchParams.set('code_challenge', codeChallenge);
  url.searchParams.set('code_challenge_method', 'S256');
  if (params.screenHint === 'signup') {
    url.searchParams.set('screen_hint', 'signup');
  }
  return url.toString();
}

/**
 * Strict open-redirect guard for post-login `returnTo` paths.
 * Rejects protocol-relative URLs (`//evil.com`), external origins, `javascript:`/`data:` schemes,
 * backslash tricks (`/\evil.com`), control characters, and `/auth/callback` loops.
 */
export function sanitizeSsoReturnTo(
  rawReturnTo: string | null | undefined,
  currentOrigin = CANONICAL_CONVERT_ORIGIN
): string {
  if (!rawReturnTo || typeof rawReturnTo !== 'string') return '/';
  const trimmed = rawReturnTo.trim();
  if (!trimmed) return '/';

  if (/[\x00-\x1f\x7f\\]/.test(trimmed)) {
    return '/';
  }
  if (!trimmed.startsWith('/') || trimmed.startsWith('//')) {
    return '/';
  }

  try {
    const base = new URL(currentOrigin);
    const resolved = new URL(trimmed, base);
    if (resolved.origin !== base.origin) {
      return '/';
    }
    if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') {
      return '/';
    }
    const cleanPath = stripOidcCallbackParamsFromUrl(resolved.pathname, resolved.search, resolved.hash);
    if (cleanPath === VZ_AUTH_CALLBACK_PATH || cleanPath.startsWith(`${VZ_AUTH_CALLBACK_PATH}?`)) {
      return '/';
    }
    return cleanPath.startsWith('/') && !cleanPath.startsWith('//') ? cleanPath : '/';
  } catch {
    return '/';
  }
}

/**
 * Prunes stale OIDC PKCE transaction entries and any leftover legacy Auth0 transactions from browser storage.
 */
export function pruneStaleOidcTransactions(surface?: AuthSurfaceScope): number {
  if (typeof window === 'undefined') return 0;
  let removed = 0;

  const targetPrefixes = surface
    ? [getSurfacePkcePrefix(surface), PKCE_TX_STORAGE_PREFIX, LEGACY_AUTH0_TX_PREFIX, `_legacy_${LEGACY_AUTH0_TX_PREFIX}`]
    : [
        getSurfacePkcePrefix('studio'),
        getSurfacePkcePrefix('photo'),
        PKCE_TX_STORAGE_PREFIX,
        LEGACY_AUTH0_TX_PREFIX,
        `_legacy_${LEGACY_AUTH0_TX_PREFIX}`,
      ];

  const cleanStorage = (storage: Storage | undefined) => {
    if (!storage) return;
    try {
      const keysToDelete: string[] = [];
      for (let i = 0; i < storage.length; i += 1) {
        const key = storage.key(i);
        if (key && targetPrefixes.some((p) => key.startsWith(p))) {
          keysToDelete.push(key);
        }
      }
      for (const key of keysToDelete) {
        storage.removeItem(key);
        removed += 1;
      }
    } catch {
      // Ignore storage access errors in restricted privacy contexts
    }
  };

  cleanStorage(window.sessionStorage);
  cleanStorage(window.localStorage);

  // Clean up any leftover legacy Auth0 cookies in browsers returning from the old SDK
  if (typeof document !== 'undefined' && typeof document.cookie === 'string') {
    try {
      const cookies = document.cookie.split(';');
      for (const entry of cookies) {
        const eqIdx = entry.indexOf('=');
        const rawName = (eqIdx >= 0 ? entry.slice(0, eqIdx) : entry).trim();
        if (
          rawName.startsWith(LEGACY_AUTH0_TX_PREFIX) ||
          rawName.startsWith(`_legacy_${LEGACY_AUTH0_TX_PREFIX}`) ||
          rawName.includes('.is.authenticated')
        ) {
          document.cookie = `${rawName}=; path=/; expires=Thu, 01 Jan 1970 00:00:00 GMT`;
          removed += 1;
        }
      }
    } catch {
      // Ignore cookie access errors
    }
  }

  return removed;
}

function savePkceTransaction(tx: VzPkceTransaction, surface: AuthSurfaceScope = 'studio'): void {
  if (typeof window === 'undefined' || !window.sessionStorage) return;
  try {
    window.sessionStorage.setItem(`${getSurfacePkcePrefix(surface)}${tx.state}`, JSON.stringify({ ...tx, surface }));
  } catch {
    // Ignore restricted sessionStorage errors
  }
}

function consumePkceTransaction(state: string, surface: AuthSurfaceScope = 'studio'): VzPkceTransaction | null {
  if (typeof window === 'undefined' || !window.sessionStorage) return null;
  const candidateKeys = [`${getSurfacePkcePrefix(surface)}${state}`, `${PKCE_TX_STORAGE_PREFIX}${state}`];
  for (const key of candidateKeys) {
    try {
      const raw = window.sessionStorage.getItem(key);
      if (!raw) continue;
      window.sessionStorage.removeItem(key);
      const parsed = JSON.parse(raw) as VzPkceTransaction;
      if (
        !parsed ||
        parsed.state !== state ||
        !parsed.codeVerifier ||
        typeof parsed.createdAt !== 'number' ||
        Date.now() - parsed.createdAt > PKCE_TX_TTL_MS
      ) {
        return null;
      }
      return parsed;
    } catch {
      return null;
    }
  }
  return null;
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label = 'Operasi Akun VZ melampaui batas waktu'): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(label));
    }, timeoutMs);
    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

export function isLocalPreviewHostAllowed(options?: {
  hostname?: string;
  isProd?: boolean;
}): boolean {
  const metaEnv = (import.meta as unknown as { env?: { PROD?: boolean } }).env;
  const isProd = options?.isProd !== undefined ? options.isProd : Boolean(metaEnv?.PROD);
  if (isProd) {
    return false;
  }

  const rawHost =
    options?.hostname !== undefined
      ? options.hostname
      : typeof window !== 'undefined' && window.location?.hostname
        ? window.location.hostname
        : '';

  const normalized = rawHost.trim().toLowerCase();
  return normalized === 'localhost' || normalized === '127.0.0.1' || normalized === '[::1]' || normalized === '::1';
}

export function hasOidcCallbackParams(search: string): {
  hasError: boolean;
  errorDescription: string | null;
  hasCodeAndState: boolean;
  hasOrphanCode: boolean;
  hasAnyCallbackParam: boolean;
  code: string | null;
  state: string | null;
} {
  const query = search.startsWith('?') ? search.slice(1) : search;
  const params = new URLSearchParams(query);
  const error = params.get('error') || params.get('auth_error');
  const errorDesc = params.get('error_description') || params.get('auth_error_description');
  const code = params.get('code');
  const state = params.get('state');
  const hasError = Boolean(error);
  const hasCodeAndState = Boolean(code && state);
  const hasOrphanCode = Boolean((code && !state) || (!code && state));

  return {
    hasError,
    errorDescription: hasError ? errorDesc || error || 'Gagal memproses callback Akun VZ.' : null,
    hasCodeAndState,
    hasOrphanCode,
    hasAnyCallbackParam: hasError || hasCodeAndState || hasOrphanCode,
    code,
    state,
  };
}

/**
 * Pure helper that strips OIDC OAuth callback parameters (`code`, `state`, `error`,
 * `error_description`, `auth_error`, `auth_error_description`, `session_state`) from a URL
 * while preserving unrelated query params and hash.
 */
export function stripOidcCallbackParamsFromUrl(
  pathname: string,
  search: string,
  hash = ''
): string {
  const query = search.startsWith('?') ? search.slice(1) : search;
  const params = new URLSearchParams(query);
  for (const key of [
    'code',
    'state',
    'error',
    'error_description',
    'auth_error',
    'auth_error_description',
    'session_state',
  ]) {
    params.delete(key);
  }
  const remaining = params.toString();
  const basePath = pathname === VZ_AUTH_CALLBACK_PATH ? '/' : pathname || '/';
  return `${basePath}${remaining ? `?${remaining}` : ''}${hash || ''}`;
}

export interface VzAccountsInitResult {
  isAuthenticated: boolean;
  user: VzOidcUserProfile | null;
  accessToken: string | null;
  idToken: string | null;
  error: string | null;
  /**
   * True ONLY when the current URL explicitly carried an OIDC redirect callback error
   * (`?error=...` or failed `code`/`state` exchange). Background init never auto-opens the modal.
   */
  isCallbackError: boolean;
  cleanedUrl?: string | null;
  surface?: AuthSurfaceScope;
}

export interface VzAccountsInitRuntimeDeps {
  getLocation?: () => { pathname: string; search: string; hash: string; origin: string };
  replaceUrl?: (nextUrl: string) => void;
  consumeTransaction?: (state: string) => VzPkceTransaction | null;
  fetchFn?: typeof fetch;
  config?: VzAccountsConfig;
  surface?: AuthSurfaceScope;
}

interface InMemoryVzSession {
  user: VzOidcUserProfile;
  accessToken: string;
  idToken: string | null;
}

const inMemorySessions: Record<AuthSurfaceScope, InMemoryVzSession | null> = {
  studio: null,
  photo: null,
};
const inFlightInitPromises: Partial<Record<AuthSurfaceScope, Promise<VzAccountsInitResult>>> = {};
let lastConsumedCallbackKey: string | null = null;

export function getInMemoryAccessToken(surface?: AuthSurfaceScope): string | null {
  const resolved = resolveAuthSurfaceScope({ explicitSurface: surface });
  return inMemorySessions[resolved]?.accessToken || null;
}

export function resetVzAccountsInitForTest(): void {
  inMemorySessions.studio = null;
  inMemorySessions.photo = null;
  delete inFlightInitPromises.studio;
  delete inFlightInitPromises.photo;
  lastConsumedCallbackKey = null;
}

export function shouldAutoOpenAuthModal(
  result: Pick<VzAccountsInitResult, 'error' | 'isCallbackError'>
): boolean {
  return Boolean(result.error && result.isCallbackError);
}

/**
 * Restores an authenticated session from the Worker's surface-isolated HttpOnly cookie
 * (`vz_studio_session` on Studio vs `vz_photo_session` on Photo) verified via ES256 JWKS.
 */
export async function fetchServerAuthSession(
  surface: AuthSurfaceScope,
  fetchFn?: typeof fetch
): Promise<{
  isAuthenticated: boolean;
  isAdmin: boolean;
  user: VzOidcUserProfile | null;
}> {
  const impl = fetchFn || fetch;
  try {
    const resp = await withTimeout(
      impl(`/api/auth/session?surface=${encodeURIComponent(surface)}`, {
        method: 'GET',
        credentials: 'same-origin',
        headers: { Accept: 'application/json' },
      }),
      6000,
      'Pemeriksaan sesi Akun VZ melampaui batas waktu.'
    );
    if (!resp.ok) {
      return { isAuthenticated: false, isAdmin: false, user: null };
    }
    const data = (await resp.json()) as {
      isAuthenticated?: boolean;
      isAdmin?: boolean;
      sub?: string | null;
      legacyAuth0Sub?: string | null;
      email?: string | null;
      emailVerified?: boolean;
      vzMail?: string | null;
      username?: string | null;
      name?: string | null;
      avatarUrl?: string | null;
    };
    if (!data.isAuthenticated || !data.sub) {
      return { isAuthenticated: false, isAdmin: false, user: null };
    }
    return {
      isAuthenticated: true,
      isAdmin: Boolean(data.isAdmin),
      user: {
        sub: data.sub,
        legacyAuth0Sub: data.legacyAuth0Sub || null,
        email: data.email || null,
        email_verified: data.emailVerified !== false,
        vz_mail: data.vzMail || null,
        vzMail: data.vzMail || null,
        username: data.username || null,
        preferred_username: data.username || null,
        name: data.name || data.username || data.email || 'Pengguna Akun VZ',
        avatarUrl: data.avatarUrl || null,
      },
    };
  } catch {
    return { isAuthenticated: false, isAdmin: false, user: null };
  }
}

/**
 * Initializes Akun VZ OIDC PKCE client on mount for the requested surface (`studio` or `photo`):
 * 1. Synchronously scrubs `?code=&state=`, `?error=`, `?auth_error=`, or `/auth/callback` on millisecond 0.
 * 2. Exchanges authorization code + PKCE `code_verifier` via same-origin Worker `/api/auth/exchange`
 *    (which calls `env.VZACCOUNTS` Service Binding -> zero Error 1042!) or injected `fetchFn` in unit tests.
 * 3. Restores existing authenticated session strictly from this surface's HttpOnly host-only cookie
 *    (`vz_studio_session` vs `vz_photo_session`) via `GET /api/auth/session?surface=...` — never auto-logins across subdomains!
 */
export async function initVzAccountsClient(
  deps?: VzAccountsInitRuntimeDeps,
  explicitSurface?: AuthSurfaceScope
): Promise<VzAccountsInitResult> {
  if (!deps && typeof window === 'undefined') {
    return {
      isAuthenticated: false,
      user: null,
      accessToken: null,
      idToken: null,
      error: null,
      isCallbackError: false,
    };
  }

  const surface: AuthSurfaceScope =
    explicitSurface ||
    deps?.surface ||
    deps?.config?.surface ||
    resolveAuthSurfaceScope();

  if (inFlightInitPromises[surface] && !deps) {
    return inFlightInitPromises[surface]!;
  }

  const run = async (): Promise<VzAccountsInitResult> => {
    const loc = deps?.getLocation
      ? deps.getLocation()
      : {
          pathname: window.location.pathname,
          search: window.location.search,
          hash: window.location.hash,
          origin: window.location.origin,
        };

    const cfg = deps?.config || resolveVzAccountsConfig(loc.origin, surface);
    const fetchImpl = deps?.fetchFn || fetch;

    const replaceUrl =
      deps?.replaceUrl ||
      ((nextUrl: string) => {
        if (typeof window !== 'undefined' && window.history?.replaceState) {
          window.history.replaceState({}, document.title, nextUrl);
        }
      });

    const cb = hasOidcCallbackParams(loc.search);
    const defaultCleanedUrl = cb.hasAnyCallbackParam || loc.pathname === VZ_AUTH_CALLBACK_PATH
      ? stripOidcCallbackParamsFromUrl(loc.pathname, loc.search, loc.hash)
      : null;

    let finalCleanedUrl = defaultCleanedUrl;
    let urlCleaned = false;
    let handlingExplicitCallback = false;

    const ensureUrlCleaned = (targetUrl?: string | null) => {
      const next = targetUrl || finalCleanedUrl;
      if (next && (!urlCleaned || (targetUrl && targetUrl !== finalCleanedUrl))) {
        finalCleanedUrl = next;
        urlCleaned = true;
        try {
          replaceUrl(next);
        } catch {
          // Ignore restricted history contexts
        }
      }
    };

    // Synchronously scrub ?code=&state=, ?error=, or /auth/callback on millisecond 0
    if (cb.hasAnyCallbackParam || loc.pathname === VZ_AUTH_CALLBACK_PATH) {
      ensureUrlCleaned(defaultCleanedUrl);
    }

    try {
      if (cb.hasError) {
        pruneStaleOidcTransactions(surface);
        return {
          isAuthenticated: false,
          user: null,
          accessToken: null,
          idToken: null,
          error: cb.errorDescription,
          isCallbackError: true,
          cleanedUrl: finalCleanedUrl,
          surface,
        };
      }

      if (cb.hasOrphanCode) {
        pruneStaleOidcTransactions(surface);
        const existing = inMemorySessions[surface];
        return {
          isAuthenticated: Boolean(existing),
          user: existing?.user || null,
          accessToken: existing?.accessToken || null,
          idToken: existing?.idToken || null,
          error: null,
          isCallbackError: false,
          cleanedUrl: finalCleanedUrl,
          surface,
        };
      }

      if (cb.hasCodeAndState && cb.code && cb.state) {
        const callbackKey = `${surface}:${loc.pathname}${loc.search}`;
        if (lastConsumedCallbackKey === callbackKey) {
          const existing = inMemorySessions[surface];
          return {
            isAuthenticated: Boolean(existing),
            user: existing?.user || null,
            accessToken: existing?.accessToken || null,
            idToken: existing?.idToken || null,
            error: null,
            isCallbackError: false,
            cleanedUrl: finalCleanedUrl,
            surface,
          };
        }

        lastConsumedCallbackKey = callbackKey;
        handlingExplicitCallback = true;

        const tx = deps?.consumeTransaction
          ? deps.consumeTransaction(cb.state)
          : consumePkceTransaction(cb.state, surface);

        if (!tx) {
          pruneStaleOidcTransactions(surface);
          throw new Error('state_mismatch: Sesi masuk Akun VZ sudah kedaluwarsa atau dibuka di tab lain.');
        }

        const safeReturnTo = sanitizeSsoReturnTo(tx.returnTo, loc.origin);
        if (safeReturnTo && safeReturnTo !== finalCleanedUrl) {
          ensureUrlCleaned(safeReturnTo);
        }

        // In browser runtime (no unit-test mock fetchFn), exchange via same-origin Worker `/api/auth/exchange`
        // so the Worker talks to `env.VZACCOUNTS` Service Binding (zero Error 1042) & sets the surface HttpOnly cookie!
        if (!deps?.fetchFn && typeof window !== 'undefined') {
          const exchangeResp = await withTimeout(
            fetchImpl('/api/auth/exchange', {
              method: 'POST',
              credentials: 'same-origin',
              headers: {
                'Content-Type': 'application/json',
                Accept: 'application/json',
                'X-Requested-With': 'XMLHttpRequest',
              },
              body: JSON.stringify({
                code: cb.code,
                codeVerifier: tx.codeVerifier,
                redirectUri: tx.redirectUri || cfg.redirectUri,
                nonce: tx.nonce,
                surface,
              }),
            }),
            10_000,
            'Pertukaran token Akun VZ melampaui batas waktu.'
          );

          if (!exchangeResp.ok) {
            let detail = `Gagal memverifikasi sesi Akun VZ (HTTP ${exchangeResp.status})`;
            try {
              const errJson = (await exchangeResp.json()) as { error?: string; error_description?: string };
              if (errJson.error_description || errJson.error) {
                detail = errJson.error_description || errJson.error || detail;
              }
            } catch {
              // Keep HTTP status fallback
            }
            throw new Error(detail);
          }

          const exchanged = (await exchangeResp.json()) as {
            ok?: boolean;
            user?: VzOidcUserProfile;
          };
          if (!exchanged.ok || !exchanged.user?.sub) {
            throw new Error('Identitas pengguna tidak ditemukan pada respons verifikasi Akun VZ.');
          }
          inMemorySessions[surface] = {
            user: exchanged.user,
            accessToken: '',
            idToken: null,
          };
          handlingExplicitCallback = false;
          return {
            isAuthenticated: true,
            user: exchanged.user,
            accessToken: null,
            idToken: null,
            error: null,
            isCallbackError: false,
            cleanedUrl: urlCleaned ? finalCleanedUrl : null,
            surface,
          };
        }

        const formBody = new URLSearchParams({
          grant_type: 'authorization_code',
          code: cb.code,
          client_id: cfg.clientId,
          redirect_uri: tx.redirectUri || cfg.redirectUri,
          code_verifier: tx.codeVerifier,
        });

        const tokenResp = await withTimeout(
          fetchImpl(`${cfg.issuer}/oauth/token`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/x-www-form-urlencoded',
              Accept: 'application/json',
            },
            body: formBody.toString(),
          }),
          10_000,
          'Pertukaran token Akun VZ melampaui batas waktu.'
        );

        if (!tokenResp.ok) {
          let detail = `Token endpoint mengembalikan HTTP ${tokenResp.status}`;
          try {
            const errJson = (await tokenResp.json()) as { error?: string; error_description?: string };
            if (errJson.error_description || errJson.error) {
              detail = errJson.error_description || errJson.error || detail;
            }
          } catch {
            // Keep HTTP status fallback
          }
          throw new Error(detail);
        }

        const tokenData = (await tokenResp.json()) as {
          access_token?: string;
          id_token?: string;
          token_type?: string;
          expires_in?: number;
        };

        const accessToken = tokenData.access_token || null;
        const idToken = tokenData.id_token || null;
        if (!accessToken && !idToken) {
          throw new Error('Respons token Akun VZ tidak menyertakan access_token atau id_token.');
        }

        const idClaims = idToken ? decodeJwtPayloadUnsafe<Record<string, unknown>>(idToken) : null;
        if (idClaims && tx.nonce && typeof idClaims.nonce === 'string' && idClaims.nonce !== tx.nonce) {
          throw new Error('nonce_mismatch: Token identitas tidak cocok dengan sesi login.');
        }

        // Enrich profile via /oauth/userinfo when available (supports legacy_sub & vz_mail)
        let userInfoClaims: Record<string, unknown> | null = null;
        if (accessToken) {
          try {
            const uiResp = await withTimeout(
              fetchImpl(`${cfg.issuer}/oauth/userinfo`, {
                method: 'GET',
                headers: {
                  Authorization: `Bearer ${accessToken}`,
                  Accept: 'application/json',
                },
              }),
              4500,
              'UserInfo timeout'
            );
            if (uiResp.ok) {
              userInfoClaims = (await uiResp.json()) as Record<string, unknown>;
            }
          } catch {
            // Fall back cleanly to id_token claims
          }
        }

        const merged = { ...(idClaims || {}), ...(userInfoClaims || {}) };
        const sub = typeof merged.sub === 'string' && merged.sub.trim() ? merged.sub.trim() : null;
        if (!sub) {
          throw new Error('Identitas pengguna (sub) tidak ditemukan pada respons Akun VZ.');
        }

        const legacySub =
          (typeof merged.legacy_sub === 'string' && merged.legacy_sub) ||
          (typeof merged.legacy_auth0_sub === 'string' && merged.legacy_auth0_sub) ||
          (typeof merged.legacyAuth0Sub === 'string' && merged.legacyAuth0Sub) ||
          null;

        const vzMail =
          (typeof merged.vz_mail === 'string' && merged.vz_mail) ||
          (typeof merged.vzMail === 'string' && merged.vzMail) ||
          null;

        const email =
          (typeof merged.email === 'string' && merged.email) ||
          vzMail ||
          null;

        const preferredUsername =
          (typeof merged.preferred_username === 'string' && merged.preferred_username) ||
          (typeof merged.username === 'string' && merged.username) ||
          null;

        const user: VzOidcUserProfile = {
          sub,
          legacyAuth0Sub: legacySub,
          email,
          email_verified: merged.email_verified !== false,
          vz_mail: vzMail,
          vzMail,
          name:
            (typeof merged.name === 'string' && merged.name) ||
            preferredUsername ||
            email ||
            'Pengguna Akun VZ',
          preferred_username: preferredUsername,
          username: preferredUsername,
        };

        const primaryBearer = accessToken || idToken!;
        inMemorySessions[surface] = {
          user,
          accessToken: primaryBearer,
          idToken,
        };
        handlingExplicitCallback = false;

        return {
          isAuthenticated: true,
          user,
          accessToken: primaryBearer,
          idToken,
          error: null,
          isCallbackError: false,
          cleanedUrl: urlCleaned ? finalCleanedUrl : null,
          surface,
        };
      }

      const existing = inMemorySessions[surface];
      if (existing) {
        return {
          isAuthenticated: true,
          user: existing.user,
          accessToken: existing.accessToken || null,
          idToken: existing.idToken,
          error: null,
          isCallbackError: false,
          cleanedUrl: urlCleaned ? finalCleanedUrl : null,
          surface,
        };
      }

      // Restore authenticated session strictly from this surface's HttpOnly cookie (`vz_studio_session` vs `vz_photo_session`)
      if (!deps && typeof window !== 'undefined') {
        const serverSession = await fetchServerAuthSession(surface, fetchImpl);
        if (serverSession.isAuthenticated && serverSession.user) {
          inMemorySessions[surface] = {
            user: serverSession.user,
            accessToken: '',
            idToken: null,
          };
          return {
            isAuthenticated: true,
            user: serverSession.user,
            accessToken: null,
            idToken: null,
            error: null,
            isCallbackError: false,
            cleanedUrl: urlCleaned ? finalCleanedUrl : null,
            surface,
          };
        }
      }

      return {
        isAuthenticated: false,
        user: null,
        accessToken: null,
        idToken: null,
        error: null,
        isCallbackError: false,
        cleanedUrl: urlCleaned ? finalCleanedUrl : null,
        surface,
      };
    } catch (err) {
      ensureUrlCleaned();
      const rawMsg = err instanceof Error ? err.message : 'Gagal menginisialisasi sesi Akun VZ.';
      const friendlyMsg = /state_mismatch|nonce_mismatch|invalid state|missing transaction/i.test(rawMsg)
        ? 'Sesi callback Akun VZ sudah kedaluwarsa atau terbuka di tab lain. Silakan klik Masuk kembali.'
        : rawMsg;
      return {
        isAuthenticated: false,
        user: null,
        accessToken: null,
        idToken: null,
        error: friendlyMsg,
        isCallbackError: handlingExplicitCallback,
        cleanedUrl: urlCleaned ? finalCleanedUrl : null,
        surface,
      };
    } finally {
      ensureUrlCleaned();
    }
  };

  if (deps) {
    return run();
  }

  const p = run().finally(() => {
    delete inFlightInitPromises[surface];
  });
  inFlightInitPromises[surface] = p;
  return p;
}

export async function loginWithVzAccountsRedirect(options?: {
  screenHint?: 'login' | 'signup';
  returnTo?: string;
  surface?: AuthSurfaceScope;
}): Promise<void> {
  if (typeof window === 'undefined') return;
  const surface = options?.surface || resolveAuthSurfaceScope();
  pruneStaleOidcTransactions(surface);

  const safeReturnTo = sanitizeSsoReturnTo(
    options?.returnTo || `${window.location.pathname}${window.location.search}${window.location.hash}`,
    window.location.origin
  );

  // Primary production path: ask our own Cloudflare Worker / Express server to mint the PKCE S256
  // transaction in KV + sealed HttpOnly PKCE cookie so `/auth/callback` runs 100% over Service Binding
  // `env.VZACCOUNTS` (zero Cloudflare Error 1042, zero tokens in browser storage).
  try {
    const loginApiUrl = new URL('/api/auth/login-url', window.location.origin);
    loginApiUrl.searchParams.set('surface', surface);
    loginApiUrl.searchParams.set('return_to', safeReturnTo);
    if (options?.screenHint) {
      loginApiUrl.searchParams.set('screen_hint', options.screenHint);
    }
    const resp = await withTimeout(
      fetch(loginApiUrl.toString(), {
        method: 'GET',
        credentials: 'same-origin',
        headers: { Accept: 'application/json' },
      }),
      6000,
      'Gagal menyiapkan sesi masuk Akun VZ.'
    );
    if (resp.ok) {
      const data = (await resp.json()) as { ok?: boolean; authorizeUrl?: string };
      if (data.ok && data.authorizeUrl && data.authorizeUrl.startsWith('https://')) {
        window.location.assign(data.authorizeUrl);
        return;
      }
    }
  } catch {
    // Fall through to client-initiated PKCE with `/api/auth/exchange`
  }

  const cfg = resolveVzAccountsConfig(window.location.origin, surface);
  const state = generateRandomBase64Url(24);
  const nonce = generateRandomBase64Url(24);
  const codeVerifier = generatePkceCodeVerifier();

  savePkceTransaction(
    {
      state,
      nonce,
      codeVerifier,
      redirectUri: cfg.redirectUri,
      returnTo: safeReturnTo,
      surface,
      createdAt: Date.now(),
    },
    surface
  );

  const authorizeUrl = await buildVzAuthorizeUrl({
    config: cfg,
    state,
    nonce,
    codeVerifier,
    screenHint: options?.screenHint,
  });

  window.location.assign(authorizeUrl);
}

/**
 * Signs out ONLY the active surface (`studio` OR `photo`), clearing its isolated host-only cookie
 * (`vz_studio_session` vs `vz_photo_session`) and revoking the token via Worker Service Binding.
 * Does NOT force global logout across unrelated subdomains unless `globalLogout: true` is passed.
 */
export async function logoutFromVzAccounts(options?: {
  surface?: AuthSurfaceScope;
  globalLogout?: boolean;
}): Promise<void> {
  if (typeof window === 'undefined') return;
  const surface = options?.surface || resolveAuthSurfaceScope();
  inMemorySessions[surface] = null;
  pruneStaleOidcTransactions(surface);
  clearVolatileAuthSessionStorage(surface);
  broadcastAuthSyncEvent('logout', null, surface);

  try {
    await withTimeout(
      fetch(`/api/auth/logout?surface=${encodeURIComponent(surface)}`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'XMLHttpRequest',
        },
        body: JSON.stringify({ surface }),
      }),
      5000,
      'Logout timeout'
    );
  } catch {
    // Non-fatal: local state is already cleared
  }

  if (options?.globalLogout) {
    const cfg = resolveVzAccountsConfig(window.location.origin, surface);
    const logoutUrl = new URL(`${cfg.issuer}/oauth/logout`);
    logoutUrl.searchParams.set('client_id', cfg.clientId);
    logoutUrl.searchParams.set('post_logout_redirect_uri', window.location.origin);
    window.location.assign(logoutUrl.toString());
  }
}

/**
 * Computes a deterministic FNV-1a 32-bit integrity checksum for non-sensitive client preferences
 * stored in localStorage (`vz_theme`, `vz_lang`) so tampered storage values are rejected.
 * Note: Akun VZ Bearer tokens are NEVER stored in localStorage (kept strictly in HttpOnly cookies / memory).
 */
export function computeStorageChecksum(key: string, value: string): string {
  const payload = `vzconvert:v1:${key}:${value}`;
  let hash = 0x811c9dc5;
  for (let i = 0; i < payload.length; i += 1) {
    hash ^= payload.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

export function writeVerifiedLocalStorage(key: string, value: string): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    const checksum = computeStorageChecksum(key, value);
    window.localStorage.setItem(key, value);
    window.localStorage.setItem(`${key}__sig`, checksum);
  } catch {
    // Ignore storage quota errors
  }
}

export function readVerifiedLocalStorage<T extends string>(
  key: string,
  allowedValues: readonly T[],
  fallback: T
): T {
  if (typeof window === 'undefined' || !window.localStorage) return fallback;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw || !allowedValues.includes(raw as T)) {
      return fallback;
    }
    const storedSig = window.localStorage.getItem(`${key}__sig`);
    const expectedSig = computeStorageChecksum(key, raw);
    if (storedSig && storedSig !== expectedSig) {
      writeVerifiedLocalStorage(key, fallback);
      return fallback;
    }
    if (!storedSig) {
      writeVerifiedLocalStorage(key, raw);
    }
    return raw as T;
  } catch {
    return fallback;
  }
}

export type AuthSyncEventKind = 'logout' | 'account_switch';

export interface AuthSyncBroadcastMessage {
  type: AuthSyncEventKind;
  nextSub: string | null;
  surface?: AuthSurfaceScope;
  at: number;
}

function getAuthSyncChannelName(surface: AuthSurfaceScope): string {
  return surface === 'photo' ? 'vzphoto_auth_sync_v1' : 'vzstudio_auth_sync_v1';
}

function getAuthSyncStorageKey(surface: AuthSurfaceScope): string {
  return surface === 'photo' ? 'vz_photo_auth_sync_signal' : 'vz_studio_auth_sync_signal';
}

function getLastActiveSubKey(surface: AuthSurfaceScope): string {
  return surface === 'photo' ? 'vz_photo_last_active_sub' : 'vz_studio_last_active_sub';
}

/**
 * Tracks the last authenticated `sub` per surface in `sessionStorage` so switching accounts
 * on `studio.vz.gay` or `photo.vz.gay` stays strictly isolated per surface.
 */
export function readLastActiveAccountSub(surface: AuthSurfaceScope = 'studio'): string | null {
  if (typeof window === 'undefined' || !window.sessionStorage) return null;
  try {
    return window.sessionStorage.getItem(getLastActiveSubKey(surface)) || null;
  } catch {
    return null;
  }
}

export function writeLastActiveAccountSub(
  sub: string | null,
  surface: AuthSurfaceScope = 'studio'
): void {
  if (typeof window === 'undefined' || !window.sessionStorage) return;
  const key = getLastActiveSubKey(surface);
  try {
    if (sub && sub.trim()) {
      window.sessionStorage.setItem(key, sub.trim());
    } else {
      window.sessionStorage.removeItem(key);
    }
  } catch {
    // Ignore restricted sessionStorage errors
  }
}

/**
 * Scrubs volatile session data for the target surface (or both if omitted)
 * while preserving non-sensitive theme/language prefs and keeping other surfaces isolated.
 */
export function clearVolatileAuthSessionStorage(surface?: AuthSurfaceScope): void {
  pruneStaleOidcTransactions(surface);
  if (surface) {
    writeLastActiveAccountSub(null, surface);
  } else {
    writeLastActiveAccountSub(null, 'studio');
    writeLastActiveAccountSub(null, 'photo');
  }
  if (typeof window === 'undefined' || !window.sessionStorage) return;
  try {
    const keysToDelete: string[] = [];
    const surfacePrefixDot = surface ? `vz.${surface}.` : null;
    const surfacePrefixUnder = surface ? `vz_${surface}_` : null;
    for (let i = 0; i < window.sessionStorage.length; i += 1) {
      const k = window.sessionStorage.key(i);
      if (!k) continue;
      if (surface) {
        if (
          (surfacePrefixDot && k.startsWith(surfacePrefixDot)) ||
          (surfacePrefixUnder && k.startsWith(surfacePrefixUnder))
        ) {
          keysToDelete.push(k);
        }
      } else if (k.startsWith('vz_') || k.startsWith('vz.')) {
        keysToDelete.push(k);
      }
    }
    for (const k of keysToDelete) {
      window.sessionStorage.removeItem(k);
    }
  } catch {
    // Ignore restricted sessionStorage errors
  }
}

/**
 * Broadcasts a logout or account-switch event strictly within the same surface (`studio` OR `photo`).
 */
export function broadcastAuthSyncEvent(
  type: AuthSyncEventKind,
  nextSub: string | null = null,
  surface: AuthSurfaceScope = 'studio'
): void {
  if (typeof window === 'undefined') return;
  const msg: AuthSyncBroadcastMessage = { type, nextSub, surface, at: Date.now() };
  try {
    if (typeof BroadcastChannel !== 'undefined') {
      const ch = new BroadcastChannel(getAuthSyncChannelName(surface));
      ch.postMessage(msg);
      ch.close();
    }
  } catch {
    // Ignore unsupported BroadcastChannel contexts
  }
  try {
    const storageKey = getAuthSyncStorageKey(surface);
    window.localStorage?.setItem(storageKey, JSON.stringify(msg));
    window.localStorage?.removeItem(storageKey);
  } catch {
    // Ignore restricted localStorage contexts
  }
}

/**
 * Subscribes to cross-tab logout & account-switch events strictly for the active surface.
 */
export function subscribeAuthSyncEvents(
  onEvent: (msg: AuthSyncBroadcastMessage) => void,
  surface: AuthSurfaceScope = 'studio'
): () => void {
  if (typeof window === 'undefined') return () => {};
  const channelName = getAuthSyncChannelName(surface);
  const storageKey = getAuthSyncStorageKey(surface);
  let channel: BroadcastChannel | null = null;
  try {
    if (typeof BroadcastChannel !== 'undefined') {
      channel = new BroadcastChannel(channelName);
      channel.onmessage = (ev) => {
        const data = ev.data as Partial<AuthSyncBroadcastMessage> | null;
        if (data && (data.type === 'logout' || data.type === 'account_switch')) {
          onEvent({
            type: data.type,
            nextSub: typeof data.nextSub === 'string' ? data.nextSub : null,
            surface,
            at: typeof data.at === 'number' ? data.at : Date.now(),
          });
        }
      };
    }
  } catch {
    channel = null;
  }

  const handleStorage = (ev: StorageEvent) => {
    if (ev.key !== storageKey || !ev.newValue) return;
    try {
      const parsed = JSON.parse(ev.newValue) as Partial<AuthSyncBroadcastMessage>;
      if (parsed && (parsed.type === 'logout' || parsed.type === 'account_switch')) {
        onEvent({
          type: parsed.type,
          nextSub: typeof parsed.nextSub === 'string' ? parsed.nextSub : null,
          surface,
          at: typeof parsed.at === 'number' ? parsed.at : Date.now(),
        });
      }
    } catch {
      // Ignore malformed storage payload
    }
  };

  window.addEventListener('storage', handleStorage);
  return () => {
    window.removeEventListener('storage', handleStorage);
    try {
      channel?.close();
    } catch {
      // Ignore
    }
  };
}

