/**
 * Shared Cloudflare Worker Runtime for VZ Media Studio Monorepo (6 Workers)
 * - Injects deterministic UI Preset (`studio-hub` | `multimedia` | `design` | `mixer` | `photo` | `media`)
 * - Production Akun VZ OIDC PKCE (S256) + ES256 JWKS verification strictly over Service Bindings
 *   (`VZACCOUNTS` & `VZDASHBOARD`) to eliminate Cloudflare same-zone Error 1042 completely
 * - Strict host-only cookie & session isolation between `studio.vz.gay` (`vz_studio_session`)
 *   and `photo.vz.gay` / `photos.vz.gay` (`vz_photo_session`) — ZERO cross-subdomain auto-login
 * - Strictly read-only `GET /internal/v1/user-summary` for `myaccount.vz.gay` (`vzdashboard`)
 * - Hosts `StudioCollabRoomDO` Durable Object for live multi-user collaboration
 * - Serves headless `media.vz.gay/*` temp object preview & `video.vz.gay` PeerTube-serverless handoff API
 */
import { buildVzVideoHandoffManifest } from '../../src/utils/studioEngines';
import {
  buildVzStudioCloudEnvelope,
  computeStudioPayloadFingerprint,
  MAX_AUTOSAVE_REVISIONS_RETAINED,
  normalizeAutosaveKind,
  normalizeAutosaveSlug,
  validateStudioAutosavePayload,
} from '../../src/utils/studioAutosaveEngine';
import type {
  StudioAutosaveEnvelope,
  StudioAutosaveRevisionSummary,
} from '../../src/types/studio';
import {
  buildStudioRobotsTxt,
  buildStudioSitemapXml,
  injectStudioSeoHtml,
} from '../../src/utils/byosDocsSeoAndGenerator';
import {
  EnhancedStudioCollabRoomDO,
  handleWorkerCollabRoutes,
} from './studioCollabWorker';
import {
  ensureDomainShardSchema,
  ensureStudioShardSchema,
  resolvePhotoDbPair,
  resolveStudioDbPair,
  type D1ShardBindingsEnv,
  type R2BucketLike,
} from './d1ShardRouter';
import {
  commitCowRevisionToStore,
  getCowRevisionsAndStats,
  reconstructCowRevisionFromStore,
} from './cowD1R2Store';
import { handleWorkerPhotoRoutes } from './studioPhotoWorker';
import { handleWorkerVoiceRoutes, type WorkersAiBindingLike } from './studioVoiceWorker';
import {
  assertReadOnlyUserSelectSql,
  buildAuthSessionSetCookieHeader,
  buildClearAuthSessionCookieHeader,
  buildContentSecurityPolicyHeader,
  buildDualIdentityCandidates,
  buildStudioInternalUserSummaryPayload,
  computeAuthCookieMaxAgeSeconds,
  DEFAULT_VZ_ACCOUNTS_ISSUER,
  evictSessionCacheByBearer,
  fetchVzDashboardPublicProfile,
  parseCookieHeader,
  PKCE_COOKIE_TTL_SECONDS,
  recordVzDashboardConnectedApp,
  resolveEffectiveAuthHeader,
  resolveSurfaceCookieName,
  resolveSurfacePkceCookieName,
  revokeVzAccountsAccessToken,
  sealAuthSessionCookieValue,
  sealPkceTransactionCookieValue,
  timingSafeStringEqual,
  unsealPkceTransactionCookieValue,
  verifyMutationCsrfGuard,
  verifyVzAccountsBearerToken,
  verifyVzAccountsIdToken,
  type AuthSurfaceScope,
  type VzServiceBindingFetcher,
} from '../../src/utils/vzAuthVerify';
import {
  buildVzAuthorizeUrl,
  DEFAULT_VZ_MYACCOUNT_URL,
  DEFAULT_VZ_OIDC_CLIENT_ID,
  generatePkceCodeVerifier,
  generateRandomBase64Url,
  sanitizeSsoReturnTo,
} from '../../src/utils/vzAccountsClient';

import {
  isProductionAccessEnforced,
} from '../../src/utils/accessPolicy';
import {
  enforceProductionApiGuard,
  extractClientIpFromHeaders,
  extractTurnstileTokenFromRequest,
  resolveTurnstileSiteKey,
  sharedServerRateQuotaTracker,
  type ProductionGuardEnvLike,
} from '../../src/utils/turnstileServerGuard';

export interface StudioWorkerEnv extends D1ShardBindingsEnv, ProductionGuardEnvLike {
  ASSETS?: { fetch(req: Request): Promise<Response> };
  STUDIO_KV?: {
    get(key: string): Promise<string | null>;
    put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>;
    delete?(key: string): Promise<void>;
  };
  MEDIA_TEMP_R2?: R2BucketLike;
  STUDIO_COLLAB_DO?: {
    idFromName(name: string): unknown;
    get(id: unknown): { fetch(req: Request): Promise<Response> };
  };
  /** Cloudflare Service Binding to `vzaccounts` (accounts.vz.gay) — prevents Error 1042 */
  VZACCOUNTS?: VzServiceBindingFetcher;
  /** Cloudflare Service Binding to `vzdashboard` (myaccount.vz.gay) — prevents Error 1042 */
  VZDASHBOARD?: VzServiceBindingFetcher;
  /** Cloudflare Service Binding to `vzmedia` (media.vz.gay) */
  VZMEDIA?: VzServiceBindingFetcher;
  /** Cross-worker monorepo Service Bindings (bypass Turnstile safely via internal RPC) */
  VZSTUDIO?: VzServiceBindingFetcher;
  VZMULTIMEDIA?: VzServiceBindingFetcher;
  VZDESIGN?: VzServiceBindingFetcher;
  VZMIXER?: VzServiceBindingFetcher;
  VZPHOTOS?: VzServiceBindingFetcher;
  APP_URL?: string;
  VZ_ACCOUNTS_ISSUER?: string;
  VZ_OIDC_CLIENT_ID?: string;
  VZACCOUNTS_CLIENT_SECRET?: string;
  VZ_MYACCOUNT_URL?: string;
  AUTH_SURFACE?: string;
  AUTH_COOKIE_NAME?: string;
  ADMIN_EMAILS?: string;
  SESSION_SECRET?: string;
  INTERNAL_RPC_SECRET?: string;
  /** Cloudflare Workers AI Binding (`[ai] binding = "AI"`) for Whisper STT, Llama CC & Aura/MeloTTS */
  AI?: WorkersAiBindingLike;
  AZURE_SPEECH_KEY?: string;
  AZURE_SPEECH_REGION?: string;
  GEMINI_API_KEY?: string;
  MEDIA_WORKER_URL?: string;
  MEDIA_WORKER_SECRET?: string;
  TEMP_RETENTION_SECONDS?: string;
  R2_CDN_URL?: string;
}

export type WorkerPresetMode = 'studio-hub' | 'multimedia' | 'design' | 'mixer' | 'photo' | 'media';

interface StoredEdgePkceTx {
  state: string;
  nonce: string;
  codeVerifier: string;
  redirectUri: string;
  returnTo: string;
  surface: AuthSurfaceScope;
  createdAt: number;
}

const ALLOWED_PROD_REDIRECT_ORIGINS = new Set([
  'https://studio.vz.gay',
  'https://studios.vz.gay',
  'https://photo.vz.gay',
  'https://photos.vz.gay',
  'https://media.vz.gay',
]);

function resolveWorkerAuthSurface(
  request: Request,
  env: StudioWorkerEnv,
  preset: WorkerPresetMode
): AuthSurfaceScope {
  if (preset === 'photo' || env.AUTH_SURFACE?.trim().toLowerCase() === 'photo') {
    return 'photo';
  }
  const url = new URL(request.url);
  const host = url.hostname.toLowerCase();
  if (host === 'photo.vz.gay' || host === 'photos.vz.gay') {
    return 'photo';
  }
  const explicit = url.searchParams.get('surface')?.trim().toLowerCase();
  if (explicit === 'photo' && (host === 'localhost' || host === '127.0.0.1' || host.endsWith('.workers.dev'))) {
    return 'photo';
  }
  return 'studio';
}

function getWorkerSessionSecret(env: StudioWorkerEnv): string | null {
  const secret = (env.SESSION_SECRET || env.INTERNAL_RPC_SECRET || '').trim();
  return secret.length >= 16 ? secret : null;
}

function getWorkerIssuer(env: StudioWorkerEnv): string {
  return (env.VZ_ACCOUNTS_ISSUER || DEFAULT_VZ_ACCOUNTS_ISSUER).trim().replace(/\/+$/, '');
}

function getWorkerClientId(env: StudioWorkerEnv): string {
  return (env.VZ_OIDC_CLIENT_ID || DEFAULT_VZ_OIDC_CLIENT_ID).trim() || DEFAULT_VZ_OIDC_CLIENT_ID;
}

function resolveAllowedRedirectUri(request: Request, requestedRedirectUri?: string | null): string | null {
  const reqUrl = new URL(request.url);
  const defaultOrigin = reqUrl.origin;
  const candidate = (requestedRedirectUri || `${defaultOrigin}/auth/callback`).trim();
  try {
    const parsed = new URL(candidate);
    if (parsed.pathname !== '/auth/callback') return null;
    if (ALLOWED_PROD_REDIRECT_ORIGINS.has(parsed.origin)) {
      return parsed.toString();
    }
    if (parsed.origin === defaultOrigin && (parsed.hostname.endsWith('.workers.dev') || parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1')) {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

function decodeJwtPayloadRaw(jwt: string): Record<string, unknown> | null {
  try {
    const parts = jwt.split('.');
    if (parts.length !== 3) return null;
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
    const bin = atob(padded);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
    return JSON.parse(new TextDecoder().decode(bytes)) as Record<string, unknown>;
  } catch {
    return null;
  }
}

/**
 * Exchanges an OAuth 2.1 authorization code + PKCE `code_verifier` at `accounts.vz.gay/oauth/token`
 * strictly prioritizing Cloudflare Service Binding `env.VZACCOUNTS` to eliminate Error 1042.
 */
async function exchangeAuthCodeViaVzAccounts(params: {
  env: StudioWorkerEnv;
  code: string;
  codeVerifier: string;
  redirectUri: string;
  expectedNonce?: string | null;
}): Promise<{
  ok: true;
  accessToken: string | null;
  idToken: string | null;
  primaryToken: string;
  viaBinding: boolean;
} | {
  ok: false;
  status: number;
  error: string;
  viaBinding: boolean;
}> {
  const issuer = getWorkerIssuer(params.env);
  const clientId = getWorkerClientId(params.env);
  const formParams = new URLSearchParams({
    grant_type: 'authorization_code',
    code: params.code,
    client_id: clientId,
    redirect_uri: params.redirectUri,
    code_verifier: params.codeVerifier,
  });
  const optionalClientSecret = (params.env.VZACCOUNTS_CLIENT_SECRET || '').trim();
  if (optionalClientSecret) {
    formParams.set('client_secret', optionalClientSecret);
  }
  const formBody = formParams.toString();

  const tokenReqInit: RequestInit = {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
    },
    body: formBody,
  };

  let tokenRes: Response;
  let viaBinding = false;

  if (params.env.VZACCOUNTS) {
    try {
      tokenRes = await params.env.VZACCOUNTS.fetch('https://vzaccounts.internal/oauth/token', tokenReqInit);
      viaBinding = true;
    } catch (bindingErr) {
      console.error('[vzstudio-oidc] VZACCOUNTS binding fetch failed, retrying HTTPS:', String(bindingErr));
      tokenRes = await fetch(`${issuer}/oauth/token`, tokenReqInit);
      viaBinding = false;
    }
  } else {
    tokenRes = await fetch(`${issuer}/oauth/token`, tokenReqInit);
    viaBinding = false;
  }

  if (!tokenRes.ok) {
    let errText = `Token endpoint HTTP ${tokenRes.status}`;
    try {
      const errJson = (await tokenRes.json()) as { error?: string; error_description?: string };
      if (errJson.error_description || errJson.error) {
        errText = errJson.error_description || errJson.error || errText;
      }
    } catch {
      // keep status fallback
    }
    console.error(
      `[vzstudio-oidc] token exchange failed: status=${tokenRes.status} viaBinding=${viaBinding} detail=${errText.slice(0, 180)}`
    );
    return { ok: false, status: tokenRes.status >= 400 ? tokenRes.status : 502, error: errText, viaBinding };
  }

  const tokenData = (await tokenRes.json()) as {
    access_token?: string;
    id_token?: string;
  };
  const accessToken = tokenData.access_token || null;
  const idToken = tokenData.id_token || null;
  const primaryToken = accessToken || idToken;
  if (!primaryToken) {
    return { ok: false, status: 502, error: 'Respons token Akun VZ tidak lengkap.', viaBinding };
  }

  if (idToken) {
    const idCheck = await verifyVzAccountsIdToken(idToken, {
      accountsIssuer: issuer,
      expectedAudience: clientId,
      vzAccountsBinding: params.env.VZACCOUNTS,
      expectedNonce: params.expectedNonce || null,
    });
    if (!idCheck.valid) {
      return {
        ok: false,
        status: idCheck.reason === 'nonce_mismatch' ? 400 : 401,
        error:
          idCheck.reason === 'nonce_mismatch'
            ? 'nonce_mismatch: Token identitas tidak cocok.'
            : `Verifikasi tanda tangan id_token Akun VZ gagal (${idCheck.reason || 'invalid'}).`,
        viaBinding,
      };
    }
  }

  return { ok: true, accessToken, idToken, primaryToken, viaBinding };
}

/**
 * Handles all production authentication & cross-worker internal RPC routes:
 * - `GET /api/auth/login-url` (mints surface-scoped PKCE S256 transaction in KV + HttpOnly cookie)
 * - `GET /auth/callback` (exchanges code via `env.VZACCOUNTS`, verifies ES256 JWKS, sets host-only surface cookie)
 * - `POST /api/auth/exchange` (CSRF-guarded SPA fallback code exchange via `env.VZACCOUNTS` + ES256 JWKS)
 * - `GET /api/auth/session` (reads ONLY the active surface cookie `vz_studio_session` vs `vz_photo_session`)
 * - `POST /api/auth/logout` (CSRF-guarded isolated logout clearing ONLY the active surface cookie)
 * - `GET /internal/v1/user-summary` (read-only parameterized summary for `vzdashboard` Service Binding)
 */
export async function handleWorkerAuthAndInternalRoutes(
  request: Request,
  env: StudioWorkerEnv,
  preset: WorkerPresetMode
): Promise<Response | null> {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, '') || '/';
  const isSecure = url.protocol === 'https:';
  const surface = resolveWorkerAuthSurface(request, env, preset);
  const cookieName = resolveSurfaceCookieName(surface, env.AUTH_COOKIE_NAME);
  const pkceCookieName = resolveSurfacePkceCookieName(surface);
  const issuer = getWorkerIssuer(env);
  const clientId = getWorkerClientId(env);

  // ── 1. Strictly Read-Only Internal RPC for `myaccount.vz.gay` (`vzdashboard`)
  if (path === '/internal/v1/user-summary' && request.method === 'GET') {
    const expectedSecret = (env.INTERNAL_RPC_SECRET || '').trim();
    if (!expectedSecret) {
      return Response.json({ ok: false, error: 'INTERNAL_RPC_NOT_CONFIGURED' }, { status: 503 });
    }
    const providedSecret = (request.headers.get('X-VZ-Internal-Secret') || '').trim();
    if (!providedSecret || !(await timingSafeStringEqual(expectedSecret, providedSecret))) {
      return Response.json({ ok: false, error: 'UNAUTHORIZED' }, { status: 401 });
    }

    const requestedService = (url.searchParams.get('serviceId') || '').trim().toLowerCase();
    const targetSurface: AuthSurfaceScope =
      requestedService === 'vzphotos' || requestedService === 'photo' || surface === 'photo'
        ? 'photo'
        : 'studio';

    const identity = {
      sub: request.headers.get('X-VZ-User-Sub'),
      legacyAuth0Sub: request.headers.get('X-VZ-Legacy-Sub'),
      primaryEmail: request.headers.get('X-VZ-User-Email'),
      vzMail: request.headers.get('X-VZ-Mail') || request.headers.get('X-VZ-User-VzMail'),
    };
    const candidates = buildDualIdentityCandidates(identity);

    let roomCount = 0;
    let photoCount = 0;
    let boardCount = 0;
    let lastActivityAt: string | null = null;

    if (candidates.hasAny) {
      const ownerKeys = Array.from(new Set([...candidates.subs, ...candidates.emails]));
      if (ownerKeys.length > 0) {
        const placeholders = ownerKeys.map(() => '?').join(', ');
        if (targetSurface === 'photo') {
          const photoPair = resolvePhotoDbPair(env, 'public');
          const boardPair = resolvePhotoDbPair(env, 'boards');
          const pDb = photoPair.primary || photoPair.fallback;
          const bDb = boardPair.primary || boardPair.fallback;
          const photoSql = `SELECT COUNT(*) AS cnt, MAX(created_at) AS last_at FROM photo_items WHERE owner_sub IN (${placeholders})`;
          const boardSql = `SELECT COUNT(*) AS cnt, MAX(updated_at) AS last_at FROM photo_boards WHERE owner_sub IN (${placeholders})`;
          if (pDb && assertReadOnlyUserSelectSql(photoSql).safe) {
            await ensureDomainShardSchema(pDb, 'photo');
            try {
              const pRow = await pDb.prepare(photoSql).bind(...ownerKeys).first<{ cnt?: number; last_at?: string | null }>();
              photoCount = Number(pRow?.cnt || 0);
              lastActivityAt = pRow?.last_at ? String(pRow.last_at) : null;
            } catch {
              photoCount = 0;
            }
          }
          if (bDb && assertReadOnlyUserSelectSql(boardSql).safe) {
            await ensureDomainShardSchema(bDb, 'photo');
            try {
              const bRow = await bDb.prepare(boardSql).bind(...ownerKeys).first<{ cnt?: number; last_at?: string | null }>();
              boardCount = Number(bRow?.cnt || 0);
              if (bRow?.last_at && (!lastActivityAt || String(bRow.last_at) > lastActivityAt)) {
                lastActivityAt = String(bRow.last_at);
              }
            } catch {
              boardCount = 0;
            }
          }
        } else {
          const studioPair = resolveStudioDbPair(env, 'collab');
          const sDb = studioPair.primary || studioPair.fallback;
          const roomSql = `SELECT COUNT(*) AS cnt, MAX(updated_at) AS last_at FROM collab_rooms WHERE owner_sub IN (${placeholders})`;
          if (sDb && assertReadOnlyUserSelectSql(roomSql).safe) {
            await ensureDomainShardSchema(sDb, 'studio');
            try {
              const rRow = await sDb.prepare(roomSql).bind(...ownerKeys).first<{ cnt?: number; last_at?: string | null }>();
              roomCount = Number(rRow?.cnt || 0);
              lastActivityAt = rRow?.last_at ? String(rRow.last_at) : null;
            } catch {
              roomCount = 0;
            }
          }
        }
      }
    }

    return Response.json(
      buildStudioInternalUserSummaryPayload({
        surface: targetSurface,
        roomCount,
        photoCount,
        boardCount,
        lastActivityAt,
      }),
      { headers: { 'Cache-Control': 'private, no-store' } }
    );
  }

  // ── 2. Mint Server-Side PKCE S256 Authorize URL (`GET /api/auth/login-url`)
  if (path === '/api/auth/login-url' && request.method === 'GET') {
    const redirectUri = resolveAllowedRedirectUri(request);
    if (!redirectUri) {
      return Response.json({ ok: false, error: 'Redirect URI origin tidak diizinkan.' }, { status: 400 });
    }
    const screenHint = url.searchParams.get('screen_hint') === 'signup' ? 'signup' : 'login';
    const returnTo = sanitizeSsoReturnTo(url.searchParams.get('return_to') || '/', url.origin);
    const state = generateRandomBase64Url(24);
    const nonce = generateRandomBase64Url(24);
    const codeVerifier = generatePkceCodeVerifier();

    const tx: StoredEdgePkceTx = {
      state,
      nonce,
      codeVerifier,
      redirectUri,
      returnTo,
      surface,
      createdAt: Date.now(),
    };

    if (env.STUDIO_KV) {
      await env.STUDIO_KV.put(`vz_pkce:${surface}:${state}`, JSON.stringify(tx), {
        expirationTtl: PKCE_COOKIE_TTL_SECONDS,
      }).catch(() => {});
    }

    const headers = new Headers({
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'private, no-store',
    });

    const sessionSecret = getWorkerSessionSecret(env);
    if (sessionSecret) {
      const sealedPkce = await sealPkceTransactionCookieValue(JSON.stringify(tx), sessionSecret, surface);
      if (sealedPkce) {
        headers.append(
          'Set-Cookie',
          buildAuthSessionSetCookieHeader(sealedPkce, {
            isSecure,
            hostname: url.hostname,
            maxAgeSeconds: PKCE_COOKIE_TTL_SECONDS,
            cookieName: pkceCookieName,
          })
        );
      }
    }

    const authorizeUrl = await buildVzAuthorizeUrl({
      config: {
        issuer,
        domain: new URL(issuer).host,
        clientId,
        canonicalOrigin: url.origin,
        redirectUri,
        myAccountUrl: (env.VZ_MYACCOUNT_URL || DEFAULT_VZ_MYACCOUNT_URL).trim(),
        scope: 'openid profile email',
        surface,
        cookieName,
      },
      state,
      nonce,
      codeVerifier,
      screenHint,
    });

    return new Response(
      JSON.stringify({
        ok: true,
        authorizeUrl,
        surface,
        clientId,
      }),
      { status: 200, headers }
    );
  }

  // ── 3. Edge OIDC Callback (`GET /auth/callback`) — ZERO Error 1042 via `VZACCOUNTS`
  if (path === '/auth/callback' && request.method === 'GET') {
    const code = url.searchParams.get('code');
    const state = url.searchParams.get('state');
    const oauthErr = url.searchParams.get('error');
    const oauthErrDesc = url.searchParams.get('error_description');

    const redirectWithError = (errMsg: string) => {
      const target = new URL('/', url.origin);
      target.searchParams.set('auth_error', errMsg.slice(0, 180));
      const h = new Headers({ Location: target.toString(), 'Cache-Control': 'no-store' });
      h.append(
        'Set-Cookie',
        buildClearAuthSessionCookieHeader({ isSecure, hostname: url.hostname, cookieName: pkceCookieName })
      );
      return new Response(null, { status: 302, headers: h });
    };

    if (oauthErr) {
      return redirectWithError(oauthErrDesc || oauthErr);
    }

    if (!code || !state) {
      // No valid OIDC query params — let SPA or home handle cleanly
      return Response.redirect(new URL('/', url.origin).toString(), 302);
    }

    const sessionSecret = getWorkerSessionSecret(env);
    let tx: StoredEdgePkceTx | null = null;

    if (env.STUDIO_KV) {
      const rawKv = await env.STUDIO_KV.get(`vz_pkce:${surface}:${state}`).catch(() => null);
      if (rawKv) {
        try {
          tx = JSON.parse(rawKv) as StoredEdgePkceTx;
        } catch {
          tx = null;
        }
        await env.STUDIO_KV.delete?.(`vz_pkce:${surface}:${state}`).catch(() => {});
      }
    }

    if (!tx && sessionSecret) {
      const cookies = parseCookieHeader(request.headers.get('Cookie'));
      const rawPkceCookie = cookies[pkceCookieName];
      if (rawPkceCookie) {
        const decrypted = await unsealPkceTransactionCookieValue(rawPkceCookie, sessionSecret, surface);
        if (decrypted) {
          try {
            const parsed = JSON.parse(decrypted) as StoredEdgePkceTx;
            if (parsed.state === state && Date.now() - parsed.createdAt <= PKCE_COOKIE_TTL_SECONDS * 1000) {
              tx = parsed;
            }
          } catch {
            tx = null;
          }
        }
      }
    }

    if (!tx || tx.state !== state || !tx.codeVerifier || tx.surface !== surface) {
      return redirectWithError('Sesi callback Akun VZ sudah kedaluwarsa atau tidak cocok. Silakan coba masuk kembali.');
    }

    const exchanged = await exchangeAuthCodeViaVzAccounts({
      env,
      code,
      codeVerifier: tx.codeVerifier,
      redirectUri: tx.redirectUri,
      expectedNonce: tx.nonce,
    });

    if (!exchanged.ok) {
      return redirectWithError(`Verifikasi kode Akun VZ gagal: ${exchanged.error}`);
    }

    // Cryptographically verify ES256 JWT signature via `env.VZACCOUNTS` JWKS (STRICTLY NO MOCK IN PROD)
    const verifiedUser = await verifyVzAccountsBearerToken(`Bearer ${exchanged.primaryToken}`, {
      accountsIssuer: issuer,
      expectedAudience: clientId,
      vzAccountsBinding: env.VZACCOUNTS,
      internalRpcSecret: env.INTERNAL_RPC_SECRET,
      adminEmails: env.ADMIN_EMAILS,
      allowLocalDevFallback: false,
    });

    if (!verifiedUser.isAuthenticated || !verifiedUser.sub) {
      return redirectWithError('Verifikasi tanda tangan JWKS Akun VZ gagal.');
    }

    if (exchanged.idToken && exchanged.accessToken) {
      const idClaims = decodeJwtPayloadRaw(exchanged.idToken);
      const idSub = typeof idClaims?.sub === 'string' ? idClaims.sub.trim() : '';
      if (idSub && idSub !== verifiedUser.sub) {
        return redirectWithError('Identitas sub pada access_token dan id_token tidak cocok.');
      }
    }

    // Non-fatal: notify vzdashboard over Service Binding so myaccount.vz.gay sees this connected app
    await recordVzDashboardConnectedApp({
      ownerSub: verifiedUser.sub,
      surface,
      vzDashboardBinding: env.VZDASHBOARD,
      internalRpcSecret: env.INTERNAL_RPC_SECRET,
    }).catch(() => false);

    if (!sessionSecret) {
      return redirectWithError('SESSION_SECRET belum dikonfigurasi pada Worker ini.');
    }

    const maxAgeSeconds = computeAuthCookieMaxAgeSeconds(exchanged.primaryToken);
    const sealedCookie = await sealAuthSessionCookieValue(exchanged.primaryToken, sessionSecret, cookieName);
    if (!sealedCookie || maxAgeSeconds <= 0) {
      return redirectWithError('Gagal menyegel cookie sesi Akun VZ.');
    }

    const safeReturn = sanitizeSsoReturnTo(tx.returnTo, url.origin);
    const redirectHeaders = new Headers({
      Location: new URL(safeReturn, url.origin).toString(),
      'Cache-Control': 'private, no-store',
    });
    // Host-only cookie (`vz_studio_session` on studio.vz.gay OR `vz_photo_session` on photo.vz.gay) — ZERO Domain=.vz.gay!
    redirectHeaders.append(
      'Set-Cookie',
      buildAuthSessionSetCookieHeader(sealedCookie, {
        isSecure,
        hostname: url.hostname,
        maxAgeSeconds,
        cookieName,
      })
    );
    redirectHeaders.append(
      'Set-Cookie',
      buildClearAuthSessionCookieHeader({ isSecure, hostname: url.hostname, cookieName: pkceCookieName })
    );

    return new Response(null, { status: 302, headers: redirectHeaders });
  }

  // ── 4. SPA Fallback Code Exchange (`POST /api/auth/exchange`) via `VZACCOUNTS`
  if (path === '/api/auth/exchange' && request.method === 'POST') {
    const csrf = verifyMutationCsrfGuard({
      method: request.method,
      originHeader: request.headers.get('Origin'),
      requestedWithHeader: request.headers.get('X-Requested-With'),
      hostHeader: request.headers.get('Host'),
      allowLocalDev: false,
    });
    if (!csrf.allowed) {
      return Response.json({ ok: false, error: csrf.reason || 'CSRF check failed' }, { status: 403 });
    }

    const sessionSecret = getWorkerSessionSecret(env);
    if (!sessionSecret) {
      return Response.json({ ok: false, error: 'SESSION_SECRET belum dikonfigurasi pada Worker.' }, { status: 503 });
    }

    const body = (await request.json().catch(() => null)) as {
      code?: string;
      codeVerifier?: string;
      redirectUri?: string;
      nonce?: string;
    } | null;

    const validRedirect = resolveAllowedRedirectUri(request, body?.redirectUri);
    if (!body?.code || !body?.codeVerifier || !validRedirect) {
      return Response.json({ ok: false, error: 'Parameter PKCE tidak lengkap atau redirectUri tidak valid.' }, { status: 400 });
    }

    const exchanged = await exchangeAuthCodeViaVzAccounts({
      env,
      code: body.code,
      codeVerifier: body.codeVerifier,
      redirectUri: validRedirect,
      expectedNonce: body.nonce || null,
    });
    if (!exchanged.ok) {
      return Response.json({ ok: false, error: exchanged.error }, { status: exchanged.status });
    }

    const verifiedUser = await verifyVzAccountsBearerToken(`Bearer ${exchanged.primaryToken}`, {
      accountsIssuer: issuer,
      expectedAudience: clientId,
      vzAccountsBinding: env.VZACCOUNTS,
      internalRpcSecret: env.INTERNAL_RPC_SECRET,
      adminEmails: env.ADMIN_EMAILS,
      allowLocalDevFallback: false,
    });
    if (!verifiedUser.isAuthenticated || !verifiedUser.sub) {
      return Response.json({ ok: false, error: 'Verifikasi JWKS Akun VZ gagal.' }, { status: 401 });
    }

    if (exchanged.idToken && exchanged.accessToken) {
      const idClaims = decodeJwtPayloadRaw(exchanged.idToken);
      const idSub = typeof idClaims?.sub === 'string' ? idClaims.sub.trim() : '';
      if (idSub && idSub !== verifiedUser.sub) {
        return Response.json({ ok: false, error: 'Identitas sub pada token tidak konsisten.' }, { status: 401 });
      }
    }

    const [dashboardProfile] = await Promise.all([
      fetchVzDashboardPublicProfile({
        ownerSub: verifiedUser.sub,
        vzDashboardBinding: env.VZDASHBOARD,
        internalRpcSecret: env.INTERNAL_RPC_SECRET,
      }),
      recordVzDashboardConnectedApp({
        ownerSub: verifiedUser.sub,
        surface,
        vzDashboardBinding: env.VZDASHBOARD,
        internalRpcSecret: env.INTERNAL_RPC_SECRET,
      }),
    ]);

    const maxAgeSeconds = computeAuthCookieMaxAgeSeconds(exchanged.primaryToken);
    const sealedCookie = await sealAuthSessionCookieValue(exchanged.primaryToken, sessionSecret, cookieName);
    if (!sealedCookie || maxAgeSeconds <= 0) {
      return Response.json({ ok: false, error: 'Gagal menyimpan sesi terenkripsi.' }, { status: 500 });
    }

    const headers = new Headers({
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'private, no-store',
    });
    headers.append(
      'Set-Cookie',
      buildAuthSessionSetCookieHeader(sealedCookie, {
        isSecure,
        hostname: url.hostname,
        maxAgeSeconds,
        cookieName,
      })
    );

    return new Response(
      JSON.stringify({
        ok: true,
        surface,
        cookieName,
        viaServiceBinding: exchanged.viaBinding,
        user: {
          sub: verifiedUser.sub,
          legacyAuth0Sub: verifiedUser.legacyAuth0Sub || null,
          email: verifiedUser.email,
          email_verified: verifiedUser.emailVerified !== false,
          vzMail: verifiedUser.vzMail || null,
          username: verifiedUser.username || null,
          name: dashboardProfile?.displayName || verifiedUser.name,
          avatarUrl: dashboardProfile?.avatarUrl || null,
        },
      }),
      { status: 200, headers }
    );
  }

  // ── 5. Session Introspection (`GET /api/auth/session`) — Isolated per Surface Cookie
  if (path === '/api/auth/session' && request.method === 'GET') {
    const sessionSecret = getWorkerSessionSecret(env);
    const resolvedAuth = sessionSecret
      ? await resolveEffectiveAuthHeader(
          request.headers.get('Authorization'),
          request.headers.get('Cookie'),
          sessionSecret,
          cookieName
        )
      : { authHeader: request.headers.get('Authorization'), source: 'header' as const };

    const user = await verifyVzAccountsBearerToken(resolvedAuth.authHeader, {
      accountsIssuer: issuer,
      expectedAudience: clientId,
      vzAccountsBinding: env.VZACCOUNTS,
      internalRpcSecret: env.INTERNAL_RPC_SECRET,
      adminEmails: env.ADMIN_EMAILS,
      allowLocalDevFallback: false,
    });

    const headers = new Headers({
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'private, no-store',
    });

    let avatarUrl: string | null = null;
    let displayName = user.name;

    if (user.isAuthenticated && user.sub) {
      const profile = await fetchVzDashboardPublicProfile({
        ownerSub: user.sub,
        vzDashboardBinding: env.VZDASHBOARD,
        internalRpcSecret: env.INTERNAL_RPC_SECRET,
      });
      if (profile?.avatarUrl) avatarUrl = profile.avatarUrl;
      if (profile?.displayName) displayName = profile.displayName;
    } else if (resolvedAuth.source === 'cookie') {
      headers.append(
        'Set-Cookie',
        buildClearAuthSessionCookieHeader({ isSecure, hostname: url.hostname, cookieName })
      );
    }

    return new Response(
      JSON.stringify({
        ...user,
        name: displayName,
        avatarUrl,
        surface,
        cookieName,
        accountsIssuer: issuer,
        oidcClientId: clientId,
        viaServiceBinding: Boolean(env.VZACCOUNTS),
      }),
      { status: 200, headers }
    );
  }

  // ── 6. Surface-Isolated Sign Out (`POST /api/auth/logout`)
  if (path === '/api/auth/logout' && request.method === 'POST') {
    const csrf = verifyMutationCsrfGuard({
      method: request.method,
      originHeader: request.headers.get('Origin'),
      requestedWithHeader: request.headers.get('X-Requested-With'),
      hostHeader: request.headers.get('Host'),
      allowLocalDev: false,
    });
    if (!csrf.allowed) {
      return Response.json({ ok: false, error: csrf.reason || 'CSRF check failed' }, { status: 403 });
    }

    const sessionSecret = getWorkerSessionSecret(env);
    const resolvedAuth = sessionSecret
      ? await resolveEffectiveAuthHeader(
          request.headers.get('Authorization'),
          request.headers.get('Cookie'),
          sessionSecret,
          cookieName
        )
      : { authHeader: request.headers.get('Authorization'), source: 'header' as const };

    const [evicted, revoked] = await Promise.all([
      evictSessionCacheByBearer(resolvedAuth.authHeader),
      revokeVzAccountsAccessToken(resolvedAuth.authHeader, {
        accountsIssuer: issuer,
        vzAccountsBinding: env.VZACCOUNTS,
      }),
    ]);

    const headers = new Headers({
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'private, no-store',
    });
    // Clears ONLY the active surface cookie (`vz_studio_session` OR `vz_photo_session`)
    headers.append(
      'Set-Cookie',
      buildClearAuthSessionCookieHeader({ isSecure, hostname: url.hostname, cookieName })
    );
    headers.append(
      'Set-Cookie',
      buildClearAuthSessionCookieHeader({ isSecure, hostname: url.hostname, cookieName: pkceCookieName })
    );

    return new Response(JSON.stringify({ ok: true, surface, cookieName, evicted, revoked }), {
      status: 200,
      headers,
    });
  }

  return null;
}

/**
 * Durable Object providing WebSocket Hibernation real-time collaboration
 * for VZ Studio (Design, Multimedia, Mixer) and VZ Photo Boards
 * with ticket-verified roles, live cursors, soft object locks, playback sync, & comments.
 */
export class StudioCollabRoomDO extends EnhancedStudioCollabRoomDO {}

function isSafeToken(token: string): boolean {
  return /^[a-zA-Z0-9_-]{6,64}$/.test(token);
}

/**
 * Handles headless `media.vz.gay/*` routes (No UI — strictly media preview, temp object delivery,
 * and `video.vz.gay` PeerTube-serverless handoff contracts).
 */
export async function handleHeadlessMediaRequest(
  request: Request,
  env: StudioWorkerEnv
): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, '') || '/';

  if (path === '/internal/v1/user-summary') {
    const authRes = await handleWorkerAuthAndInternalRoutes(request, env, 'media');
    if (authRes) return authRes;
  }

  if (path === '/' || path === '/health') {
    return Response.json(
      {
        service: 'vzmedia',
        domain: 'media.vz.gay',
        ui: false,
        note: 'Headless temporary media preview & handoff gateway (distinct from cdn.vz.gay).',
        bindings: {
          vzAccounts: Boolean(env.VZACCOUNTS),
          vzDashboard: Boolean(env.VZDASHBOARD),
        },
        endpoints: [
          'GET /p/:token',
          'GET /o/:token',
          'POST /api/v1/media/temp-upload',
          'GET /api/v1/video/capabilities',
          'POST /api/v1/video/handoff',
        ],
      },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  }

  // Headless preview / temporary object delivery (1h–3h TTL, NOT CDN)
  const previewMatch = path.match(/^\/(?:p|o)\/([a-zA-Z0-9_-]{6,64})$/);
  if (previewMatch && request.method === 'GET') {
    const token = previewMatch[1];
    if (!env.MEDIA_TEMP_R2) {
      return Response.json({ ok: false, error: 'Temporary media store unavailable' }, { status: 503 });
    }
    const obj = await env.MEDIA_TEMP_R2.get(`temp/${token}`);
    if (!obj) {
      return Response.json({ ok: false, error: 'Temporary media expired or not found' }, { status: 404 });
    }
    return new Response(obj.body, {
      headers: {
        'Content-Type': obj.httpMetadata?.contentType || 'application/octet-stream',
        'Cache-Control': 'private, max-age=300',
        'X-VZ-Media-Retention': 'ephemeral-3h',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  }

  // Upcoming video.vz.gay (PeerTube Serverless) readiness API
  if (path === '/api/v1/video/capabilities' && request.method === 'GET') {
    return Response.json({
      ok: true,
      service: 'vzvideo',
      domain: 'video.vz.gay',
      status: 'coming_soon_api_ready',
      architecture: 'peertube-serverless-edge',
      supportedStorages: ['r2-byos', 'nostr-blossom', 'ipfs', 'odysee-lbry', 'hls-custom'],
      protocols: ['ActivityPub', 'Nostr NIP-71', 'Blossom NIP-96', 'HLS'],
    });
  }

  if (path === '/api/v1/video/handoff' && request.method === 'POST') {
    const rawBody = (await request.json().catch(() => null)) as
      | (Parameters<typeof buildVzVideoHandoffManifest>[0] & Record<string, unknown>)
      | null;
    const sessionSecret = getWorkerSessionSecret(env);
    let isAuthenticated = false;
    let isAdmin = false;
    let userSub: string | null = null;
    if (sessionSecret) {
      const cookieName = resolveSurfaceCookieName('studio', env.AUTH_COOKIE_NAME);
      const resolvedAuth = await resolveEffectiveAuthHeader(
        request.headers.get('Authorization'),
        request.headers.get('Cookie'),
        sessionSecret,
        cookieName
      );
      if (resolvedAuth.authHeader) {
        const user = await verifyVzAccountsBearerToken(resolvedAuth.authHeader, {
          accountsIssuer: getWorkerIssuer(env),
          expectedAudience: getWorkerClientId(env),
          vzAccountsBinding: env.VZACCOUNTS,
          internalRpcSecret: env.INTERNAL_RPC_SECRET,
          adminEmails: env.ADMIN_EMAILS,
          allowLocalDevFallback: false,
        });
        isAuthenticated = user.isAuthenticated;
        isAdmin = Boolean(user.isAdmin);
        userSub = user.sub || null;
      }
    }
    const guard = await enforceProductionApiGuard({
      featureId: 'video_handoff',
      requestHostname: url.hostname,
      clientIp: extractClientIpFromHeaders(request.headers),
      isAuthenticated,
      isAdmin,
      userSub,
      turnstileToken: extractTurnstileTokenFromRequest(request.headers, rawBody),
      internalSecretHeader: request.headers.get('X-VZ-Internal-Secret'),
      serviceCallerHeader: request.headers.get('X-VZ-Service-Caller'),
      env,
    });
    if (!guard.allowed) {
      return Response.json(
        {
          ok: false,
          error: guard.error,
          loginRequired: Boolean(guard.loginRequired),
          turnstileRequired: Boolean(guard.turnstileRequired),
          turnstileAction: guard.turnstileAction,
        },
        { status: guard.status }
      );
    }

    const body = rawBody;
    if (!body || !body.title || !body.sourceProjectSlug) {
      return Response.json({ ok: false, error: 'title and sourceProjectSlug are required' }, { status: 400 });
    }
    const manifest = buildVzVideoHandoffManifest(body);
    const mediaShard = resolveStudioDbPair(env, 'media');
    const mediaDb = mediaShard.primary || mediaShard.fallback;
    if (mediaDb) {
      await ensureStudioShardSchema(mediaDb);
      await mediaDb.prepare(
        `INSERT INTO video_handoff_jobs
          (handoff_id, source_project_slug, title, description, storage_backend, storage_target_uri, media_preview_url, nip71_event_json, status, expires_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'prepared', ?, ?)`
      )
        .bind(
          manifest.handoffId,
          body.sourceProjectSlug,
          body.title,
          body.description || '',
          body.storageBackend,
          body.storageTargetUri || null,
          body.mediaPreviewUrl || null,
          JSON.stringify(manifest.nip71EventDraft),
          manifest.expiresAt,
          new Date().toISOString()
        )
        .run();
    }
    return Response.json(manifest, { status: 201 });
  }

  if (path === '/api/v1/media/temp-upload' && request.method === 'POST') {
    const sessionSecret = getWorkerSessionSecret(env);
    let isAuthenticated = false;
    let isAdmin = false;
    let userSub: string | null = null;
    if (sessionSecret) {
      const cookieName = resolveSurfaceCookieName('studio', env.AUTH_COOKIE_NAME);
      const resolvedAuth = await resolveEffectiveAuthHeader(
        request.headers.get('Authorization'),
        request.headers.get('Cookie'),
        sessionSecret,
        cookieName
      );
      if (resolvedAuth.authHeader) {
        const user = await verifyVzAccountsBearerToken(resolvedAuth.authHeader, {
          accountsIssuer: getWorkerIssuer(env),
          expectedAudience: getWorkerClientId(env),
          vzAccountsBinding: env.VZACCOUNTS,
          internalRpcSecret: env.INTERNAL_RPC_SECRET,
          adminEmails: env.ADMIN_EMAILS,
          allowLocalDevFallback: false,
        });
        isAuthenticated = user.isAuthenticated;
        isAdmin = Boolean(user.isAdmin);
        userSub = user.sub || null;
      }
    }
    const guard = await enforceProductionApiGuard({
      featureId: 'media_temp_upload',
      requestHostname: url.hostname,
      clientIp: extractClientIpFromHeaders(request.headers),
      isAuthenticated,
      isAdmin,
      userSub,
      turnstileToken: extractTurnstileTokenFromRequest(request.headers, null),
      internalSecretHeader: request.headers.get('X-VZ-Internal-Secret'),
      serviceCallerHeader: request.headers.get('X-VZ-Service-Caller'),
      env,
    });
    if (!guard.allowed) {
      return Response.json(
        {
          ok: false,
          error: guard.error,
          loginRequired: Boolean(guard.loginRequired),
          turnstileRequired: Boolean(guard.turnstileRequired),
          turnstileAction: guard.turnstileAction,
        },
        { status: guard.status }
      );
    }

    if (!env.MEDIA_TEMP_R2) {
      return Response.json({ ok: false, error: 'Temporary media bucket unavailable' }, { status: 503 });
    }
    const MAX_TEMP_UPLOAD_BYTES = 25 * 1024 * 1024;
    const contentType = request.headers.get('Content-Type') || 'application/octet-stream';
    const rawContentLength = request.headers.get('Content-Length');
    const parsedLength = rawContentLength !== null ? Number.parseInt(rawContentLength, 10) : Number.NaN;

    if (Number.isFinite(parsedLength) && (parsedLength <= 0 || parsedLength > MAX_TEMP_UPLOAD_BYTES)) {
      return Response.json({ ok: false, error: 'Payload must be between 1 byte and 25 MB' }, { status: 413 });
    }

    const token = crypto.randomUUID().replace(/-/g, '').slice(0, 18);
    if (!isSafeToken(token)) {
      return Response.json({ ok: false, error: 'Token generation failed' }, { status: 500 });
    }

    // Zero-copy streaming upload directly to R2 when Content-Length is known & valid (avoids 128 MB Worker RAM spikes)
    if (request.body && Number.isFinite(parsedLength) && parsedLength > 0 && parsedLength <= MAX_TEMP_UPLOAD_BYTES) {
      await env.MEDIA_TEMP_R2.put(`temp/${token}`, request.body, {
        httpMetadata: { contentType },
      });
    } else if (request.body) {
      // Bounded chunk reader fallback for chunked uploads without Content-Length
      const reader = request.body.getReader();
      const chunks: Uint8Array[] = [];
      let totalBytes = 0;
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (!value || value.byteLength === 0) continue;
          totalBytes += value.byteLength;
          if (totalBytes > MAX_TEMP_UPLOAD_BYTES) {
            await reader.cancel().catch(() => {});
            return Response.json({ ok: false, error: 'Payload must be between 1 byte and 25 MB' }, { status: 413 });
          }
          chunks.push(value);
        }
      } finally {
        reader.releaseLock();
      }
      if (totalBytes === 0) {
        return Response.json({ ok: false, error: 'Payload must be between 1 byte and 25 MB' }, { status: 413 });
      }
      const combined = new Uint8Array(totalBytes);
      let offset = 0;
      for (const chunk of chunks) {
        combined.set(chunk, offset);
        offset += chunk.byteLength;
      }
      await env.MEDIA_TEMP_R2.put(`temp/${token}`, combined, {
        httpMetadata: { contentType },
      });
    } else {
      return Response.json({ ok: false, error: 'Payload must be between 1 byte and 25 MB' }, { status: 413 });
    }

    const ttlSec = Math.max(300, Number(env.TEMP_RETENTION_SECONDS || 10800));
    const r2CdnBase = (env.R2_CDN_URL || 'https://studio.vz.cdn.jajanserver.biz.id').replace(/\/+$/, '');
    return Response.json(
      {
        ok: true,
        token,
        previewUrl: `https://media.vz.gay/p/${token}`,
        directUrl: `https://media.vz.gay/o/${token}`,
        r2CdnUrl: `${r2CdnBase}/temp/${token}`,
        expiresAt: new Date(Date.now() + ttlSec * 1000).toISOString(),
      },
      { status: 201 }
    );
  }

  return Response.json({ ok: false, error: 'Not found on media.vz.gay' }, { status: 404 });
}

/**
 * Shared SPA + API request handler for the 5 UI-bearing Cloudflare Workers.
 * - Handles OIDC PKCE (`S256`) + ES256 JWKS auth over `VZACCOUNTS` & `VZDASHBOARD` Service Bindings
 * - Enforces separate host-only cookies (`vz_studio_session` vs `vz_photo_session`) with zero auto-login
 * - Injects `<meta name="vz-ui-preset" content="...">` so each worker renders its dedicated preset immediately.
 */
export async function handleStudioWorkerFetch(
  request: Request,
  env: StudioWorkerEnv,
  preset: WorkerPresetMode
): Promise<Response> {
  if (preset === 'media') {
    return handleHeadlessMediaRequest(request, env);
  }

  // Handle OIDC PKCE login/callback/session/logout & internal user-summary RPC first
  const authOrInternalResp = await handleWorkerAuthAndInternalRoutes(request, env, preset);
  if (authOrInternalResp) {
    return authOrInternalResp;
  }

  // Real-time collaboration RBAC REST APIs & ticket-authenticated Durable Object WebSocket upgrade
  const collabResp = await handleWorkerCollabRoutes(request, env);
  if (collabResp) {
    return collabResp;
  }

  // Cloud `.vzstudio` CoW Autosave & Snapshot History APIs (Studio D1 / Shards + R2 Cold Gzip Archive)
  const autosaveResp = await handleWorkerStudioAutosaveRoutes(request, env, preset);
  if (autosaveResp) {
    return autosaveResp;
  }

  // Multi-Language Voice (STT, Subtitle/CC, Translation, TTS & Burn-In) Edge APIs
  const voiceResp = await handleWorkerVoiceRoutes(request, env);
  if (voiceResp) {
    return voiceResp;
  }

  // VZ Photo (`photo.vz.gay`) Gallery, Boards & Photo CoW Versioning APIs (`PHOTOS_DB`)
  if (preset === 'photo' || new URL(request.url).pathname.startsWith('/api/v1/photos')) {
    const photoResp = await handleWorkerPhotoRoutes(request, env);
    if (photoResp) {
      return photoResp;
    }
  }

  const url = new URL(request.url);

  // Public lightweight access policy probe (never exposes secrets or internals)
  if (request.method === 'GET' && url.pathname === '/api/v1/access/policy') {
    const enforced = isProductionAccessEnforced(url.hostname);
    const surface = resolveWorkerAuthSurface(request, env, preset);
    const sessionSecret = getWorkerSessionSecret(env);
    let isAuthenticated = false;
    let userSub: string | null = null;
    if (sessionSecret) {
      const cookieName = resolveSurfaceCookieName(surface, env.AUTH_COOKIE_NAME);
      const eff = await resolveEffectiveAuthHeader(
        request.headers.get('Authorization'),
        request.headers.get('Cookie'),
        sessionSecret,
        cookieName
      );
      if (eff.authHeader) {
        const verified = await verifyVzAccountsBearerToken(eff.authHeader, {
          accountsIssuer: getWorkerIssuer(env),
          expectedAudience: getWorkerClientId(env),
          vzAccountsBinding: env.VZACCOUNTS,
          internalRpcSecret: env.INTERNAL_RPC_SECRET,
          adminEmails: env.ADMIN_EMAILS,
          allowLocalDevFallback: false,
        });
        isAuthenticated = verified.isAuthenticated;
        userSub = verified.sub || null;
      }
    }
    const dailyLimit = Math.max(10, Number(env.DAILY_AI_QUOTA_CREDITS || 120));
    const quota = userSub ? sharedServerRateQuotaTracker.getDailyAiQuota(userSub, dailyLimit) : null;
    return Response.json(
      {
        ok: true,
        enforced,
        turnstileSiteKey: resolveTurnstileSiteKey(env),
        isAuthenticated,
        quotaRemaining: quota?.remaining ?? null,
        quotaLimit: quota?.limit ?? null,
      },
      { headers: { 'Cache-Control': 'private, no-store' } }
    );
  }

  // Serve fresh studio.vz.gay crawler manifests directly at the edge
  if (preset !== 'photo' && request.method === 'GET' && url.pathname === '/sitemap.xml') {
    return new Response(buildStudioSitemapXml(), {
      headers: {
        'Content-Type': 'application/xml; charset=utf-8',
        'Cache-Control': 'public, max-age=3600',
      },
    });
  }
  if (preset !== 'photo' && request.method === 'GET' && url.pathname === '/robots.txt') {
    return new Response(buildStudioRobotsTxt(), {
      headers: {
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'public, max-age=3600',
      },
    });
  }

  // Forward headless media/video APIs via Service Binding to `vzmedia`
  // Only internal trusted calls initiated by this Worker (not arbitrary unauthenticated public requests)
  // attach the verified service caller header; client auth & Turnstile headers pass through transparently.
  if (
    (url.pathname.startsWith('/api/v1/media/') || url.pathname.startsWith('/api/v1/video/')) &&
    env.VZMEDIA
  ) {
    return env.VZMEDIA.fetch(request);
  }

  // Serve SPA asset from Cloudflare Workers Assets binding with per-route SEO + preset meta injection
  if (env.ASSETS) {
    const assetRes = await env.ASSETS.fetch(request);
    const contentType = assetRes.headers.get('Content-Type') || '';
    if (contentType.includes('text/html')) {
      const rawHtml = await assetRes.text();
      const seoHtml = preset !== 'photo' ? injectStudioSeoHtml(rawHtml, url.pathname, 'id') : rawHtml;
      const injected = seoHtml.replace(
        '</head>',
        `<meta name="vz-ui-preset" content="${preset}" /></head>`
      );
      const headers = new Headers(assetRes.headers);
      headers.set('Cache-Control', 'no-cache, no-store, must-revalidate');
      headers.set('Content-Security-Policy', buildContentSecurityPolicyHeader(false));
      headers.set('X-Content-Type-Options', 'nosniff');
      headers.set('Permissions-Policy', 'camera=(), microphone=(self), geolocation=()');
      return new Response(injected, { status: assetRes.status, headers });
    }
    return assetRes;
  }

  return Response.json({ ok: true, workerPreset: preset, path: url.pathname });
}

/**
 * Handles `.vzstudio` Cloud Autosave & Revision History endpoints at the Cloudflare Edge:
 * - `GET  /api/v1/studio/projects/:kind/:slug/autosave`
 * - `PUT  /api/v1/studio/projects/:kind/:slug/autosave`
 * - `GET  /api/v1/studio/projects/:kind/:slug/autosave/revisions/:rev`
 * Uses strictly parameterized D1 SQL (`STUDIO_DB`) with KV fallback (`STUDIO_KV`).
 */
async function handleWorkerStudioAutosaveRoutes(
  request: Request,
  env: StudioWorkerEnv,
  preset: WorkerPresetMode
): Promise<Response | null> {
  if (preset === 'photo' || preset === 'media') return null;

  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, '');
  const revMatch = path.match(/^\/api\/v1\/studio\/projects\/([^/]+)\/([^/]+)\/autosave\/revisions\/(\d+)$/);
  const baseMatch = !revMatch
    ? path.match(/^\/api\/v1\/studio\/projects\/([^/]+)\/([^/]+)\/autosave$/)
    : null;

  if (!revMatch && !baseMatch) return null;

  const rawKind = decodeURIComponent((revMatch || baseMatch)![1]);
  const rawSlug = decodeURIComponent((revMatch || baseMatch)![2]);
  const kind = normalizeAutosaveKind(rawKind);
  if (!kind) {
    return Response.json({ ok: false, error: 'Jenis studio tidak valid.' }, { status: 400 });
  }
  const slug = normalizeAutosaveSlug(rawSlug);
  const projectKey = `${kind}:${slug}`;
  const kvKey = `vzstudio_autosave:${projectKey}`;
  const privateHeaders = { 'Cache-Control': 'private, no-store' };

  const autosaveShard = resolveStudioDbPair(env, 'autosave');
  const domainFallbackShard = resolveStudioDbPair(env, kind);
  const effectiveShard = autosaveShard.isDedicatedShard
    ? autosaveShard
    : domainFallbackShard.primary
      ? domainFallbackShard
      : autosaveShard;

  // ── GET specific historical revision (Reconstructs transparently across Hot D1 & R2 Gzip Cold Archive) ──
  if (revMatch && request.method === 'GET') {
    const revNum = Number.parseInt(revMatch[3], 10);
    if (!Number.isFinite(revNum) || revNum < 1) {
      return Response.json({ ok: false, error: 'Nomor revisi tidak valid.' }, { status: 400, headers: privateHeaders });
    }
    if (effectiveShard.primary || effectiveShard.fallback) {
      try {
        const rec = await reconstructCowRevisionFromStore<Record<string, unknown>>({
          shard: effectiveShard,
          domain: 'studio',
          r2: env.MEDIA_TEMP_R2,
          entityKey: projectKey,
          targetRevision: revNum,
        });
        if (rec) {
          const headDb = effectiveShard.primary || effectiveShard.fallback;
          const headRow = headDb
            ? await headDb
                .prepare(`SELECT title FROM studio_project_autosaves WHERE project_key = ? LIMIT 1`)
                .bind(projectKey)
                .first<{ title?: string }>()
            : null;
          const envelope = buildVzStudioCloudEnvelope({
            studioKind: kind,
            projectSlug: slug,
            title: String(headRow?.title || slug),
            revision: rec.revisionRow.revision,
            payloadHash: rec.revisionRow.baseBlobHash,
            sizeBytes: rec.revisionRow.logicalFullBytes,
            savedAt: rec.revisionRow.createdAt,
            actorName: rec.revisionRow.actorName,
            state: rec.payload,
          });
          return Response.json({ ok: true, envelope }, { headers: privateHeaders });
        }
      } catch {
        // fallback to KV below
      }
    }
    if (env.STUDIO_KV) {
      const rawRev = await env.STUDIO_KV.get(`${kvKey}:rev:${revNum}`).catch(() => null);
      if (rawRev) {
        return Response.json(
          { ok: true, envelope: JSON.parse(rawRev) as StudioAutosaveEnvelope },
          { headers: privateHeaders }
        );
      }
    }
    return Response.json({ ok: false, error: 'Revisi snapshot tidak ditemukan.' }, { status: 404, headers: privateHeaders });
  }

  // ── GET latest autosave + CoW revision list & space savings ──
  if (baseMatch && request.method === 'GET') {
    if (effectiveShard.primary || effectiveShard.fallback) {
      try {
        const probeDbs = [effectiveShard.primary, effectiveShard.fallback].filter(
          (d): d is NonNullable<typeof effectiveShard.primary> => Boolean(d)
        );
        for (const db of probeDbs) {
          await ensureStudioShardSchema(db);
          const mainRow = await db
            .prepare(`SELECT payload_json FROM studio_project_autosaves WHERE project_key = ? LIMIT 1`)
            .bind(projectKey)
            .first<{ payload_json?: string }>();
          if (mainRow?.payload_json) {
            const cowMeta = await getCowRevisionsAndStats({
              shard: effectiveShard,
              domain: 'studio',
              entityKey: projectKey,
              limit: 40,
            });
            return Response.json(
              {
                ok: true,
                found: true,
                envelope: JSON.parse(mainRow.payload_json) as StudioAutosaveEnvelope,
                revisions: cowMeta.revisions,
                storageStats: cowMeta.storageStats,
              },
              { headers: privateHeaders }
            );
          }
        }
      } catch {
        // fallback to KV
      }
    }

    if (env.STUDIO_KV) {
      const raw = await env.STUDIO_KV.get(kvKey).catch(() => null);
      if (raw) {
        try {
          const parsed = JSON.parse(raw) as {
            envelope: StudioAutosaveEnvelope;
            revisions: StudioAutosaveRevisionSummary[];
          };
          return Response.json(
            { ok: true, found: true, envelope: parsed.envelope, revisions: parsed.revisions || [] },
            { headers: privateHeaders }
          );
        } catch {
          // fall through
        }
      }
    }

    return Response.json(
      { ok: true, found: false, envelope: null, revisions: [] },
      { headers: privateHeaders }
    );
  }

  // ── PUT save new `.vzstudio` CoW revision (D1 hot window 15 + R2 Gzip cold archive) ──
  if (baseMatch && request.method === 'PUT') {
    const csrf = verifyMutationCsrfGuard({
      method: request.method,
      originHeader: request.headers.get('Origin'),
      requestedWithHeader: request.headers.get('X-Requested-With'),
      hostHeader: request.headers.get('Host'),
      allowLocalDev: false,
    });
    if (!csrf.allowed) {
      return Response.json({ ok: false, error: csrf.reason || 'CSRF check failed' }, { status: 403, headers: privateHeaders });
    }

    const body = (await request.json().catch(() => null)) as {
      title?: string;
      state?: Record<string, unknown>;
      summaryNote?: string;
      isNamedSnapshot?: boolean;
      actorName?: string;
    } | null;

    const validation = validateStudioAutosavePayload(kind, body?.state);
    if (!validation.valid || !body?.state) {
      return Response.json(
        { ok: false, error: validation.reason || 'Payload proyek tidak valid.' },
        { status: 400, headers: privateHeaders }
      );
    }

    let actorSub: string | null = null;
    let actorIsAdmin = false;
    let resolvedActorName = String(body.actorName || 'Kreator VZ').trim().slice(0, 64) || 'Kreator VZ';
    const sessionSecret = getWorkerSessionSecret(env);
    if (sessionSecret) {
      const cookieName = resolveSurfaceCookieName('studio', env.AUTH_COOKIE_NAME);
      const resolvedAuth = await resolveEffectiveAuthHeader(
        request.headers.get('Authorization'),
        request.headers.get('Cookie'),
        sessionSecret,
        cookieName
      );
      if (resolvedAuth.authHeader) {
        const user = await verifyVzAccountsBearerToken(resolvedAuth.authHeader, {
          accountsIssuer: getWorkerIssuer(env),
          expectedAudience: getWorkerClientId(env),
          vzAccountsBinding: env.VZACCOUNTS,
          internalRpcSecret: env.INTERNAL_RPC_SECRET,
          adminEmails: env.ADMIN_EMAILS,
          allowLocalDevFallback: false,
        });
        if (user.isAuthenticated && user.sub) {
          actorSub = user.sub;
          actorIsAdmin = Boolean(user.isAdmin);
          if (user.name) resolvedActorName = user.name.slice(0, 64);
        }
      }
    }

    const autosaveGuard = await enforceProductionApiGuard({
      featureId: 'cloud_autosave',
      requestHostname: url.hostname,
      clientIp: extractClientIpFromHeaders(request.headers),
      isAuthenticated: Boolean(actorSub),
      isAdmin: actorIsAdmin,
      userSub: actorSub,
      turnstileToken: extractTurnstileTokenFromRequest(request.headers, body as Record<string, unknown>),
      internalSecretHeader: request.headers.get('X-VZ-Internal-Secret'),
      serviceCallerHeader: request.headers.get('X-VZ-Service-Caller'),
      env,
    });
    if (!autosaveGuard.allowed) {
      return Response.json(
        {
          ok: false,
          error: autosaveGuard.error,
          loginRequired: Boolean(autosaveGuard.loginRequired),
          turnstileRequired: Boolean(autosaveGuard.turnstileRequired),
          turnstileAction: autosaveGuard.turnstileAction,
        },
        { status: autosaveGuard.status, headers: privateHeaders }
      );
    }

    const isNamed = Boolean(body.isNamedSnapshot);
    const title = String(body.title || slug).trim().slice(0, 120) || slug;
    const summaryNote = String(body.summaryNote || '').trim().slice(0, 96) || (isNamed ? 'Snapshot Manual' : 'Autosave');
    const isRestore = summaryNote.toLowerCase().startsWith('pulihkan');
    const nowIso = new Date().toISOString();

    if (effectiveShard.primary) {
      try {
        const committed = await commitCowRevisionToStore({
          shard: effectiveShard,
          domain: 'studio',
          r2: env.MEDIA_TEMP_R2,
          entityKey: projectKey,
          entityKind: kind,
          payload: body.state,
          actorSub,
          actorName: resolvedActorName,
          summaryNote,
          isNamedSnapshot: isNamed,
          isRestore,
          nowIso,
        });

        if (committed) {
          const revRow = committed.revisionRow;
          const envelope = buildVzStudioCloudEnvelope({
            studioKind: kind,
            projectSlug: slug,
            title,
            revision: revRow.revision,
            payloadHash: revRow.baseBlobHash,
            sizeBytes: revRow.logicalFullBytes || validation.sizeBytes,
            savedAt: revRow.createdAt,
            actorName: resolvedActorName,
            state: body.state,
          });
          const envelopeJson = JSON.stringify(envelope);

          await effectiveShard.primary
            .prepare(
              `INSERT INTO studio_project_autosaves
                (project_key, studio_kind, project_slug, title, format_version, revision, master_id, latest_rev_id, payload_hash, size_bytes, payload_json, actor_sub, actor_name, updated_at, created_at)
               VALUES (?, ?, ?, ?, 'vzstudio/v1', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
               ON CONFLICT(project_key) DO UPDATE SET
                title = excluded.title,
                revision = excluded.revision,
                master_id = excluded.master_id,
                latest_rev_id = excluded.latest_rev_id,
                payload_hash = excluded.payload_hash,
                size_bytes = excluded.size_bytes,
                payload_json = excluded.payload_json,
                actor_sub = excluded.actor_sub,
                actor_name = excluded.actor_name,
                updated_at = excluded.updated_at`
            )
            .bind(
              projectKey,
              kind,
              slug,
              title,
              revRow.revision,
              revRow.masterId,
              revRow.revId,
              revRow.baseBlobHash,
              revRow.logicalFullBytes || validation.sizeBytes,
              envelopeJson,
              actorSub,
              resolvedActorName,
              nowIso,
              nowIso
            )
            .run();

          return Response.json(
            {
              ok: true,
              deduped: committed.deduped,
              coalesced: committed.coalesced,
              revision: revRow.revision,
              payloadHash: revRow.baseBlobHash,
              sizeBytes: revRow.logicalFullBytes || validation.sizeBytes,
              savedAt: revRow.createdAt,
              revisions: committed.revisions,
              storageStats: committed.storageStats,
            },
            { headers: privateHeaders }
          );
        }
      } catch {
        // fall through to KV backup if D1 unavailable
      }
    }

    const payloadHash = computeStudioPayloadFingerprint(body.state);

    if (env.STUDIO_KV) {
      let prevRev = 0;
      let prevRevisions: StudioAutosaveRevisionSummary[] = [];
      const existingRaw = await env.STUDIO_KV.get(kvKey).catch(() => null);
      if (existingRaw) {
        try {
          const parsed = JSON.parse(existingRaw) as {
            envelope: StudioAutosaveEnvelope;
            revisions: StudioAutosaveRevisionSummary[];
          };
          prevRev = parsed.envelope?.revision || 0;
          prevRevisions = parsed.revisions || [];
          if (!isNamed && parsed.envelope?.payloadHash === payloadHash) {
            return Response.json(
              {
                ok: true,
                deduped: true,
                revision: prevRev,
                payloadHash,
                sizeBytes: parsed.envelope.sizeBytes,
                savedAt: parsed.envelope.savedAt,
                revisions: prevRevisions,
              },
              { headers: privateHeaders }
            );
          }
        } catch {
          // ignore corrupt KV
        }
      }
      const nextRevision = prevRev + 1;
      const envelope = buildVzStudioCloudEnvelope({
        studioKind: kind,
        projectSlug: slug,
        title,
        revision: nextRevision,
        payloadHash,
        sizeBytes: validation.sizeBytes,
        savedAt: nowIso,
        actorName: resolvedActorName,
        state: body.state,
      });
      const summary: StudioAutosaveRevisionSummary = {
        revision: nextRevision,
        payloadHash,
        sizeBytes: validation.sizeBytes,
        summaryNote,
        isNamedSnapshot: isNamed,
        actorName: resolvedActorName,
        savedAt: nowIso,
      };
      const nextRevisions = [summary, ...prevRevisions].slice(0, MAX_AUTOSAVE_REVISIONS_RETAINED);
      await Promise.all([
        env.STUDIO_KV.put(kvKey, JSON.stringify({ envelope, revisions: nextRevisions })),
        env.STUDIO_KV.put(`${kvKey}:rev:${nextRevision}`, JSON.stringify(envelope)),
      ]);
      return Response.json(
        {
          ok: true,
          deduped: false,
          revision: nextRevision,
          payloadHash,
          sizeBytes: validation.sizeBytes,
          savedAt: nowIso,
          revisions: nextRevisions,
        },
        { headers: privateHeaders }
      );
    }

    return Response.json(
      { ok: false, error: 'Penyimpanan cloud autosave belum tersedia.' },
      { status: 503, headers: privateHeaders }
    );
  }

  return null;
}

/**
 * Lightweight Cloudflare Container Durable Object base class for heavy
 * multimedia (FFmpeg/SoX) and design (ImageMagick/LibRaw) render offloads.
 */
class StudioContainerBase {
  protected readonly ctx: { container?: { running: boolean; start: (opts?: Record<string, unknown>) => void; getTcpPort: (port: number) => { fetch: (req: Request) => Promise<Response> } } };
  readonly defaultPort: number = 8080;

  constructor(ctx: { container?: { running: boolean; start: (opts?: Record<string, unknown>) => void; getTcpPort: (port: number) => { fetch: (req: Request) => Promise<Response> } } }) {
    this.ctx = ctx;
  }

  async fetch(request: Request): Promise<Response> {
    if (!this.ctx.container) {
      return Response.json({ ok: false, error: 'Container binding unavailable in this environment' }, { status: 503 });
    }
    if (!this.ctx.container.running) {
      this.ctx.container.start({ enableInternet: false });
    }
    return this.ctx.container.getTcpPort(this.defaultPort).fetch(request);
  }
}

export class MediaFfmpegContainer extends StudioContainerBase {
  readonly defaultPort = 8081;
}

export class AssetRawArchiveContainer extends StudioContainerBase {
  readonly defaultPort = 8082;
}
