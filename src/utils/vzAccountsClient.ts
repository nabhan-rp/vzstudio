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

export interface VzAccountsConfig {
  issuer: string;
  domain: string;
  clientId: string;
  canonicalOrigin: string;
  redirectUri: string;
  myAccountUrl: string;
  scope: string;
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
}

export interface VzPkceTransaction {
  state: string;
  nonce: string;
  codeVerifier: string;
  redirectUri: string;
  returnTo: string;
  createdAt: number;
}

export const DEFAULT_VZ_ACCOUNTS_ISSUER = 'https://accounts.vz.gay';
export const DEFAULT_VZ_ACCOUNTS_DOMAIN = 'accounts.vz.gay';
export const DEFAULT_VZ_OIDC_CLIENT_ID = 'vzconvert';
export const DEFAULT_VZ_MYACCOUNT_URL = 'https://myaccount.vz.gay';
export const VZ_MYACCOUNT_URL = DEFAULT_VZ_MYACCOUNT_URL;
export const CANONICAL_CONVERT_ORIGIN = 'https://convert.vz.gay';
export const VZ_AUTH_CALLBACK_PATH = '/auth/callback';

const PKCE_TX_STORAGE_PREFIX = 'vz.oidc.pkce.tx.';
const PKCE_TX_TTL_MS = 10 * 60 * 1000; // 10 minutes
const LEGACY_AUTH0_TX_PREFIX = 'a0.spajs.txs.';

function normalizeIssuer(raw: string | undefined): string {
  const cleaned = (raw || DEFAULT_VZ_ACCOUNTS_ISSUER).trim().replace(/\/+$/, '');
  if (!cleaned) return DEFAULT_VZ_ACCOUNTS_ISSUER;
  if (/^https?:\/\//i.test(cleaned)) return cleaned;
  return `https://${cleaned}`;
}

export function resolveVzAccountsConfig(runtimeOrigin?: string): VzAccountsConfig {
  const metaEnv = (import.meta as unknown as { env?: Record<string, string | undefined> }).env || {};
  const issuer = normalizeIssuer(metaEnv.VITE_VZ_ACCOUNTS_ISSUER || metaEnv.VITE_AUTH0_DOMAIN);
  let domain = DEFAULT_VZ_ACCOUNTS_DOMAIN;
  try {
    domain = new URL(issuer).host;
  } catch {
    domain = DEFAULT_VZ_ACCOUNTS_DOMAIN;
  }

  const clientId = (metaEnv.VITE_VZ_OIDC_CLIENT_ID || DEFAULT_VZ_OIDC_CLIENT_ID).trim() || DEFAULT_VZ_OIDC_CLIENT_ID;
  const origin = (
    runtimeOrigin ||
    (typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : CANONICAL_CONVERT_ORIGIN)
  ).replace(/\/+$/, '');

  return {
    issuer,
    domain,
    clientId,
    canonicalOrigin: CANONICAL_CONVERT_ORIGIN,
    redirectUri: `${origin}${VZ_AUTH_CALLBACK_PATH}`,
    myAccountUrl: (metaEnv.VITE_VZ_MYACCOUNT_URL || DEFAULT_VZ_MYACCOUNT_URL).trim().replace(/\/+$/, ''),
    scope: 'openid profile email',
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
export function pruneStaleOidcTransactions(): number {
  if (typeof window === 'undefined') return 0;
  let removed = 0;

  const cleanStorage = (storage: Storage | undefined) => {
    if (!storage) return;
    try {
      const keysToDelete: string[] = [];
      for (let i = 0; i < storage.length; i += 1) {
        const key = storage.key(i);
        if (
          key &&
          (key.startsWith(PKCE_TX_STORAGE_PREFIX) ||
            key.startsWith(LEGACY_AUTH0_TX_PREFIX) ||
            key.startsWith(`_legacy_${LEGACY_AUTH0_TX_PREFIX}`))
        ) {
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

function savePkceTransaction(tx: VzPkceTransaction): void {
  if (typeof window === 'undefined' || !window.sessionStorage) return;
  try {
    window.sessionStorage.setItem(`${PKCE_TX_STORAGE_PREFIX}${tx.state}`, JSON.stringify(tx));
  } catch {
    // Ignore restricted sessionStorage errors
  }
}

function consumePkceTransaction(state: string): VzPkceTransaction | null {
  if (typeof window === 'undefined' || !window.sessionStorage) return null;
  const key = `${PKCE_TX_STORAGE_PREFIX}${state}`;
  try {
    const raw = window.sessionStorage.getItem(key);
    window.sessionStorage.removeItem(key);
    if (!raw) return null;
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
  const error = params.get('error');
  const errorDesc = params.get('error_description');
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
 * `error_description`, `session_state`) from a URL while preserving unrelated query params and hash.
 */
export function stripOidcCallbackParamsFromUrl(
  pathname: string,
  search: string,
  hash = ''
): string {
  const query = search.startsWith('?') ? search.slice(1) : search;
  const params = new URLSearchParams(query);
  for (const key of ['code', 'state', 'error', 'error_description', 'session_state']) {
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
}

export interface VzAccountsInitRuntimeDeps {
  getLocation?: () => { pathname: string; search: string; hash: string; origin: string };
  replaceUrl?: (nextUrl: string) => void;
  consumeTransaction?: (state: string) => VzPkceTransaction | null;
  fetchFn?: typeof fetch;
  config?: VzAccountsConfig;
}

let inMemorySession: {
  user: VzOidcUserProfile;
  accessToken: string;
  idToken: string | null;
} | null = null;
let inFlightInitPromise: Promise<VzAccountsInitResult> | null = null;
let lastConsumedCallbackKey: string | null = null;

export function resetVzAccountsInitForTest(): void {
  inMemorySession = null;
  inFlightInitPromise = null;
  lastConsumedCallbackKey = null;
}

export function shouldAutoOpenAuthModal(
  result: Pick<VzAccountsInitResult, 'error' | 'isCallbackError'>
): boolean {
  return Boolean(result.error && result.isCallbackError);
}

/**
 * Initializes Akun VZ OIDC PKCE client on mount:
 * 1. Synchronously scrubs `?code=&state=`, `?error=`, or orphan `?code=` on millisecond 0.
 * 2. Exchanges authorization code + PKCE `code_verifier` at `https://accounts.vz.gay/oauth/token`
 *    with a single-flight lock so React StrictMode never replays single-use codes.
 * 3. Validates `state` and `id_token` `nonce`, extracts dual-identity profile (`sub`, `legacyAuth0Sub`,
 *    `email`, `vz_mail`), and keeps tokens strictly in JS memory.
 */
export async function initVzAccountsClient(
  deps?: VzAccountsInitRuntimeDeps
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

  if (inFlightInitPromise && !deps) {
    return inFlightInitPromise;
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

    const cfg = deps?.config || resolveVzAccountsConfig(loc.origin);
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
        pruneStaleOidcTransactions();
        return {
          isAuthenticated: false,
          user: null,
          accessToken: null,
          idToken: null,
          error: cb.errorDescription,
          isCallbackError: true,
          cleanedUrl: finalCleanedUrl,
        };
      }

      if (cb.hasOrphanCode) {
        pruneStaleOidcTransactions();
        return {
          isAuthenticated: Boolean(inMemorySession),
          user: inMemorySession?.user || null,
          accessToken: inMemorySession?.accessToken || null,
          idToken: inMemorySession?.idToken || null,
          error: null,
          isCallbackError: false,
          cleanedUrl: finalCleanedUrl,
        };
      }

      if (cb.hasCodeAndState && cb.code && cb.state) {
        const callbackKey = `${loc.pathname}${loc.search}`;
        if (lastConsumedCallbackKey === callbackKey) {
          return {
            isAuthenticated: Boolean(inMemorySession),
            user: inMemorySession?.user || null,
            accessToken: inMemorySession?.accessToken || null,
            idToken: inMemorySession?.idToken || null,
            error: null,
            isCallbackError: false,
            cleanedUrl: finalCleanedUrl,
          };
        }

        lastConsumedCallbackKey = callbackKey;
        handlingExplicitCallback = true;

        const tx = deps?.consumeTransaction
          ? deps.consumeTransaction(cb.state)
          : consumePkceTransaction(cb.state);

        if (!tx) {
          pruneStaleOidcTransactions();
          throw new Error('state_mismatch: Sesi masuk Akun VZ sudah kedaluwarsa atau dibuka di tab lain.');
        }

        const safeReturnTo = sanitizeSsoReturnTo(tx.returnTo, loc.origin);
        if (safeReturnTo && safeReturnTo !== finalCleanedUrl) {
          ensureUrlCleaned(safeReturnTo);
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

        // Prefer id_token for stateless ES256 JWKS verification when access_token is minimal, or keep both
        const primaryBearer = accessToken || idToken!;
        inMemorySession = {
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
        };
      }

      if (inMemorySession) {
        return {
          isAuthenticated: true,
          user: inMemorySession.user,
          accessToken: inMemorySession.accessToken,
          idToken: inMemorySession.idToken,
          error: null,
          isCallbackError: false,
          cleanedUrl: urlCleaned ? finalCleanedUrl : null,
        };
      }

      return {
        isAuthenticated: false,
        user: null,
        accessToken: null,
        idToken: null,
        error: null,
        isCallbackError: false,
        cleanedUrl: urlCleaned ? finalCleanedUrl : null,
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
      };
    } finally {
      ensureUrlCleaned();
    }
  };

  if (deps) {
    return run();
  }

  inFlightInitPromise = run().finally(() => {
    inFlightInitPromise = null;
  });
  return inFlightInitPromise;
}

export async function loginWithVzAccountsRedirect(options?: {
  screenHint?: 'login' | 'signup';
  returnTo?: string;
}): Promise<void> {
  if (typeof window === 'undefined') return;
  pruneStaleOidcTransactions();

  const cfg = resolveVzAccountsConfig(window.location.origin);
  const state = generateRandomBase64Url(24);
  const nonce = generateRandomBase64Url(24);
  const codeVerifier = generatePkceCodeVerifier();
  const safeReturnTo = sanitizeSsoReturnTo(
    options?.returnTo || `${window.location.pathname}${window.location.search}${window.location.hash}`,
    window.location.origin
  );

  savePkceTransaction({
    state,
    nonce,
    codeVerifier,
    redirectUri: cfg.redirectUri,
    returnTo: safeReturnTo,
    createdAt: Date.now(),
  });

  const authorizeUrl = await buildVzAuthorizeUrl({
    config: cfg,
    state,
    nonce,
    codeVerifier,
    screenHint: options?.screenHint,
  });

  window.location.assign(authorizeUrl);
}

export async function logoutFromVzAccounts(): Promise<void> {
  if (typeof window === 'undefined') return;
  inMemorySession = null;
  pruneStaleOidcTransactions();
  const cfg = resolveVzAccountsConfig(window.location.origin);
  const logoutUrl = new URL(`${cfg.issuer}/oauth/logout`);
  logoutUrl.searchParams.set('client_id', cfg.clientId);
  logoutUrl.searchParams.set('post_logout_redirect_uri', window.location.origin);
  window.location.assign(logoutUrl.toString());
}

/**
 * Computes a deterministic FNV-1a 32-bit integrity checksum for non-sensitive client preferences
 * stored in localStorage (`vz_theme`, `vz_lang`) so tampered storage values are rejected.
 * Note: Akun VZ Bearer tokens are NEVER stored in localStorage (kept strictly in React memory).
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
  at: number;
}

const AUTH_SYNC_CHANNEL_NAME = 'vzconvert_auth_sync_v1';
const AUTH_SYNC_STORAGE_KEY = 'vz_auth_sync_signal';
const LAST_ACTIVE_SUB_SESSION_KEY = 'vz_last_active_sub';

/**
 * Tracks the last authenticated `sub` in `sessionStorage` so switching accounts
 * in the same browser immediately detects a subject change and triggers a full wipe.
 */
export function readLastActiveAccountSub(): string | null {
  if (typeof window === 'undefined' || !window.sessionStorage) return null;
  try {
    return window.sessionStorage.getItem(LAST_ACTIVE_SUB_SESSION_KEY) || null;
  } catch {
    return null;
  }
}

export function writeLastActiveAccountSub(sub: string | null): void {
  if (typeof window === 'undefined' || !window.sessionStorage) return;
  try {
    if (sub && sub.trim()) {
      window.sessionStorage.setItem(LAST_ACTIVE_SUB_SESSION_KEY, sub.trim());
    } else {
      window.sessionStorage.removeItem(LAST_ACTIVE_SUB_SESSION_KEY);
    }
  } catch {
    // Ignore restricted sessionStorage errors
  }
}

/**
 * Scrubs all volatile session data (PKCE transactions, active subject marker,
 * and temporary preview caches) while preserving non-sensitive theme/language prefs.
 */
export function clearVolatileAuthSessionStorage(): void {
  pruneStaleOidcTransactions();
  writeLastActiveAccountSub(null);
  if (typeof window === 'undefined' || !window.sessionStorage) return;
  try {
    const keysToDelete: string[] = [];
    for (let i = 0; i < window.sessionStorage.length; i += 1) {
      const k = window.sessionStorage.key(i);
      if (k && (k.startsWith('vz_') || k.startsWith('vz.'))) {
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
 * Broadcasts a logout or account-switch event across all open tabs on the same origin
 * so other open VZ Convert tabs immediately wipe history, queue, previews, and tokens.
 */
export function broadcastAuthSyncEvent(type: AuthSyncEventKind, nextSub: string | null = null): void {
  if (typeof window === 'undefined') return;
  const msg: AuthSyncBroadcastMessage = { type, nextSub, at: Date.now() };
  try {
    if (typeof BroadcastChannel !== 'undefined') {
      const ch = new BroadcastChannel(AUTH_SYNC_CHANNEL_NAME);
      ch.postMessage(msg);
      ch.close();
    }
  } catch {
    // Ignore unsupported BroadcastChannel contexts
  }
  try {
    window.localStorage?.setItem(AUTH_SYNC_STORAGE_KEY, JSON.stringify(msg));
    window.localStorage?.removeItem(AUTH_SYNC_STORAGE_KEY);
  } catch {
    // Ignore restricted localStorage contexts
  }
}

/**
 * Subscribes to cross-tab logout & account-switch events. Returns an unsubscribe cleanup fn.
 */
export function subscribeAuthSyncEvents(
  onEvent: (msg: AuthSyncBroadcastMessage) => void
): () => void {
  if (typeof window === 'undefined') return () => {};
  let channel: BroadcastChannel | null = null;
  try {
    if (typeof BroadcastChannel !== 'undefined') {
      channel = new BroadcastChannel(AUTH_SYNC_CHANNEL_NAME);
      channel.onmessage = (ev) => {
        const data = ev.data as Partial<AuthSyncBroadcastMessage> | null;
        if (data && (data.type === 'logout' || data.type === 'account_switch')) {
          onEvent({
            type: data.type,
            nextSub: typeof data.nextSub === 'string' ? data.nextSub : null,
            at: typeof data.at === 'number' ? data.at : Date.now(),
          });
        }
      };
    }
  } catch {
    channel = null;
  }

  const handleStorage = (ev: StorageEvent) => {
    if (ev.key !== AUTH_SYNC_STORAGE_KEY || !ev.newValue) return;
    try {
      const parsed = JSON.parse(ev.newValue) as Partial<AuthSyncBroadcastMessage>;
      if (parsed && (parsed.type === 'logout' || parsed.type === 'account_switch')) {
        onEvent({
          type: parsed.type,
          nextSub: typeof parsed.nextSub === 'string' ? parsed.nextSub : null,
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

