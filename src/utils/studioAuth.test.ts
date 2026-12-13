import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  buildAuthSessionSetCookieHeader,
  clearAuthVerificationCachesForTest,
  PHOTO_AUTH_SESSION_COOKIE_NAME,
  sealAuthSessionCookieValue,
  STUDIO_AUTH_SESSION_COOKIE_NAME,
  unsealAuthSessionCookieValue,
} from './vzAuthVerify';
import {
  isLocalPreviewHostAllowed,
  resolveAuthSurfaceScope,
  resolveVzAccountsConfig,
} from './vzAccountsClient';
import { handleStudioWorkerFetch, type StudioWorkerEnv } from '../../workers/shared/studioWorkerRuntime';

function base64UrlEncode(input: Uint8Array | string): string {
  const bytes = typeof input === 'string' ? new TextEncoder().encode(input) : input;
  return Buffer.from(bytes)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

async function generateTestEs256Keypair() {
  const keyPair = await crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' },
    true,
    ['sign', 'verify']
  );
  const publicJwk = (await crypto.subtle.exportKey('jwk', keyPair.publicKey)) as JsonWebKey & {
    kid?: string;
    alg?: string;
    use?: string;
  };
  publicJwk.kid = 'vzaccounts-test-es256-1';
  publicJwk.alg = 'ES256';
  publicJwk.use = 'sig';
  return { privateKey: keyPair.privateKey, publicJwk };
}

async function signEs256Jwt(privateKey: CryptoKey, payload: Record<string, unknown>): Promise<string> {
  const header = { alg: 'ES256', typ: 'JWT', kid: 'vzaccounts-test-es256-1' };
  const signingInput = `${base64UrlEncode(JSON.stringify(header))}.${base64UrlEncode(JSON.stringify(payload))}`;
  const sig = await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    privateKey,
    new TextEncoder().encode(signingInput)
  );
  return `${signingInput}.${base64UrlEncode(new Uint8Array(sig))}`;
}

test('Surface scope & cookie configuration strictly isolate studio.vz.gay vs photo.vz.gay / photos.vz.gay', () => {
  assert.equal(resolveAuthSurfaceScope({ hostname: 'studio.vz.gay', pathname: '/design/poster' }), 'studio');
  assert.equal(resolveAuthSurfaceScope({ hostname: 'photo.vz.gay', pathname: '/' }), 'photo');
  assert.equal(resolveAuthSurfaceScope({ hostname: 'photos.vz.gay', pathname: '/search' }), 'photo');
  assert.equal(resolveAuthSurfaceScope({ hostname: 'localhost', pathname: '/photo/boards' }), 'photo');
  assert.equal(resolveAuthSurfaceScope({ hostname: 'localhost', pathname: '/multimedia/clip' }), 'studio');

  const studioCfg = resolveVzAccountsConfig('https://studio.vz.gay');
  const photoCfg = resolveVzAccountsConfig('https://photo.vz.gay');
  const photosCfg = resolveVzAccountsConfig('https://photos.vz.gay');

  assert.equal(studioCfg.clientId, 'vzstudio');
  assert.equal(photoCfg.clientId, 'vzstudio');
  assert.equal(studioCfg.redirectUri, 'https://studio.vz.gay/auth/callback');
  assert.equal(photoCfg.redirectUri, 'https://photo.vz.gay/auth/callback');
  assert.equal(photosCfg.redirectUri, 'https://photos.vz.gay/auth/callback');
  assert.equal(studioCfg.cookieName, STUDIO_AUTH_SESSION_COOKIE_NAME);
  assert.equal(photoCfg.cookieName, PHOTO_AUTH_SESSION_COOKIE_NAME);
  assert.notEqual(studioCfg.cookieName, photoCfg.cookieName);
});

test('Host-only session cookies NEVER emit Domain=.vz.gay and enforce cryptographic cross-surface key separation', async () => {
  const secret = 'test-session-secret-at-least-32-chars-long-012345';
  const studioSealed = await sealAuthSessionCookieValue('eyJ.studio.token', secret, STUDIO_AUTH_SESSION_COOKIE_NAME);
  assert.ok(studioSealed);

  // Decrypting under the matching surface succeeds
  assert.equal(
    await unsealAuthSessionCookieValue(studioSealed, secret, STUDIO_AUTH_SESSION_COOKIE_NAME),
    'eyJ.studio.token'
  );
  // Attempting to decrypt a Studio sealed cookie under the Photo surface MUST FAIL cryptographically
  assert.equal(
    await unsealAuthSessionCookieValue(studioSealed, secret, PHOTO_AUTH_SESSION_COOKIE_NAME),
    null
  );

  const studioSetCookie = buildAuthSessionSetCookieHeader(studioSealed!, {
    isSecure: true,
    hostname: 'studio.vz.gay',
    maxAgeSeconds: 3600,
    cookieName: STUDIO_AUTH_SESSION_COOKIE_NAME,
  });
  assert.ok(studioSetCookie.startsWith(`${STUDIO_AUTH_SESSION_COOKIE_NAME}=`));
  assert.ok(studioSetCookie.includes('HttpOnly'));
  assert.ok(studioSetCookie.includes('Secure'));
  assert.ok(studioSetCookie.includes('SameSite=Lax'));
  assert.equal(/Domain=/i.test(studioSetCookie), false, 'Must be strictly host-only (no Domain=.vz.gay)');
});

test('Production hosts and production builds strictly block local preview/mock auth', () => {
  assert.equal(isLocalPreviewHostAllowed({ hostname: 'studio.vz.gay', isProd: false }), false);
  assert.equal(isLocalPreviewHostAllowed({ hostname: 'photo.vz.gay', isProd: false }), false);
  assert.equal(isLocalPreviewHostAllowed({ hostname: 'photos.vz.gay', isProd: false }), false);
  assert.equal(isLocalPreviewHostAllowed({ hostname: 'localhost', isProd: true }), false);
  assert.equal(isLocalPreviewHostAllowed({ hostname: 'localhost', isProd: false }), true);
});

test('Cloudflare Worker OIDC PKCE + ES256 JWKS via VZACCOUNTS & VZDASHBOARD Service Bindings works end-to-end with zero cross-subdomain auto-login', async () => {
  clearAuthVerificationCachesForTest();
  const { privateKey, publicJwk } = await generateTestEs256Keypair();
  const nowSec = Math.floor(Date.now() / 1000);
  let issuedNonce: string | null = null;
  let issuedAccessToken: string | null = null;
  let vzAccountsCalls = 0;
  let vzDashboardCalls = 0;
  const kvStore = new Map<string, string>();

  const env: StudioWorkerEnv = {
    SESSION_SECRET: 'prod-32-byte-secret-value-for-unit-test-only-987654',
    INTERNAL_RPC_SECRET: 'internal-shared-secret-test-1234567890',
    VZ_ACCOUNTS_ISSUER: 'https://accounts.vz.gay',
    VZ_OIDC_CLIENT_ID: 'vzstudio',
    STUDIO_KV: {
      async get(k) {
        return kvStore.get(k) ?? null;
      },
      async put(k, v) {
        kvStore.set(k, v);
      },
      async delete(k) {
        kvStore.delete(k);
      },
    },
    VZACCOUNTS: {
      async fetch(input, init) {
        vzAccountsCalls += 1;
        const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url);
        if (url.pathname === '/.well-known/jwks.json') {
          return Response.json({ keys: [publicJwk] });
        }
        if (url.pathname === '/oauth/token') {
          const bodyStr = String(init?.body || '');
          const form = new URLSearchParams(bodyStr);
          assert.equal(form.get('client_id'), 'vzstudio');
          assert.equal(form.get('redirect_uri'), 'https://studio.vz.gay/auth/callback');
          assert.ok(form.get('code_verifier'));

          const accessToken = await signEs256Jwt(privateKey, {
            iss: 'https://accounts.vz.gay',
            sub: 'usr_real_es256_001',
            aud: 'vzstudio',
            scope: 'openid profile email',
            iat: nowSec,
            exp: nowSec + 3600,
          });
          const idToken = await signEs256Jwt(privateKey, {
            iss: 'https://accounts.vz.gay',
            sub: 'usr_real_es256_001',
            aud: 'vzstudio',
            nonce: issuedNonce || undefined,
            preferred_username: 'nabhan',
            name: 'Nabhan Studio',
            email: 'nabhan@vz.gay',
            email_verified: true,
            vz_mail: 'nabhan@imy.li',
            iat: nowSec,
            exp: nowSec + 3600,
          });
          issuedAccessToken = accessToken;
          return Response.json({
            token_type: 'Bearer',
            expires_in: 3600,
            access_token: accessToken,
            id_token: idToken,
          });
        }
        if (url.pathname === '/oauth/userinfo') {
          const authHeader =
            init?.headers instanceof Headers
              ? init.headers.get('Authorization')
              : (init?.headers as Record<string, string> | undefined)?.Authorization ||
                (init?.headers as Record<string, string> | undefined)?.authorization;
          if (!issuedAccessToken || authHeader !== `Bearer ${issuedAccessToken}`) {
            return Response.json({ error: 'invalid_token' }, { status: 401 });
          }
          return Response.json({
            sub: 'usr_real_es256_001',
            preferred_username: 'nabhan',
            name: 'Nabhan Studio',
            email: 'nabhan@vz.gay',
            email_verified: true,
            vz_mail: 'nabhan@imy.li',
          });
        }
        if (url.pathname === '/oauth/revoke') {
          return Response.json({ ok: true });
        }
        return new Response('Not found', { status: 404 });
      },
    },
    VZDASHBOARD: {
      async fetch(input) {
        vzDashboardCalls += 1;
        const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url);
        if (url.pathname === '/internal/v1/connected-apps/record') {
          return Response.json({ ok: true });
        }
        if (url.pathname === '/internal/v1/profile/public') {
          return Response.json({
            displayName: 'Nabhan (VZ Dashboard)',
            avatarUrl: 'https://myaccount.vz.gay/api/avatar/usr_real_es256_001/avatar.webp',
          });
        }
        return new Response('Not found', { status: 404 });
      },
    },
  };

  // 1. Mint PKCE login URL on studio.vz.gay
  const loginRes = await handleStudioWorkerFetch(
    new Request('https://studio.vz.gay/api/auth/login-url?return_to=/design/poster'),
    env,
    'studio-hub'
  );
  assert.equal(loginRes.status, 200);
  const loginJson = (await loginRes.json()) as { ok: boolean; authorizeUrl: string; surface: string };
  assert.equal(loginJson.ok, true);
  assert.equal(loginJson.surface, 'studio');
  const authUrl = new URL(loginJson.authorizeUrl);
  assert.equal(authUrl.origin, 'https://accounts.vz.gay');
  assert.equal(authUrl.searchParams.get('client_id'), 'vzstudio');
  assert.equal(authUrl.searchParams.get('code_challenge_method'), 'S256');
  const state = authUrl.searchParams.get('state')!;
  issuedNonce = authUrl.searchParams.get('nonce');
  assert.ok(state && issuedNonce);

  // 2. Callback on studio.vz.gay exchanges code via VZACCOUNTS binding & verifies ES256 JWKS
  const cbRes = await handleStudioWorkerFetch(
    new Request(`https://studio.vz.gay/auth/callback?code=real_auth_code_123&state=${encodeURIComponent(state)}`),
    env,
    'studio-hub'
  );
  assert.equal(cbRes.status, 302);
  assert.equal(cbRes.headers.get('Location'), 'https://studio.vz.gay/design/poster');
  const setCookieHeader = cbRes.headers.get('Set-Cookie') || '';
  assert.ok(setCookieHeader.includes(`${STUDIO_AUTH_SESSION_COOKIE_NAME}=`));
  assert.equal(/Domain=/i.test(setCookieHeader), false);
  const studioCookiePair = setCookieHeader.match(/vz_studio_session=[^;]+/)?.[0];
  assert.ok(studioCookiePair);

  // 3. Session check on studio.vz.gay succeeds with ES256 verified user + VZDASHBOARD avatar
  const studioSessionRes = await handleStudioWorkerFetch(
    new Request('https://studio.vz.gay/api/auth/session', {
      headers: { Cookie: studioCookiePair! },
    }),
    env,
    'studio-hub'
  );
  const studioSession = (await studioSessionRes.json()) as {
    isAuthenticated: boolean;
    sub: string;
    name: string;
    avatarUrl: string;
    cookieName: string;
    viaServiceBinding: boolean;
  };
  assert.equal(studioSession.isAuthenticated, true);
  assert.equal(studioSession.sub, 'usr_real_es256_001');
  assert.equal(studioSession.name, 'Nabhan (VZ Dashboard)');
  assert.equal(studioSession.cookieName, STUDIO_AUTH_SESSION_COOKIE_NAME);
  assert.equal(studioSession.viaServiceBinding, true);
  assert.ok(vzAccountsCalls >= 2, 'Must call VZACCOUNTS Service Binding (zero Error 1042)');
  assert.ok(vzDashboardCalls >= 2, 'Must call VZDASHBOARD Service Binding (zero Error 1042)');

  // 4. Same cookie sent to photo.vz.gay MUST NOT auto-login (strict isolation!)
  const photoSessionRes = await handleStudioWorkerFetch(
    new Request('https://photo.vz.gay/api/auth/session', {
      headers: { Cookie: studioCookiePair! },
    }),
    { ...env, AUTH_SURFACE: 'photo', AUTH_COOKIE_NAME: PHOTO_AUTH_SESSION_COOKIE_NAME },
    'photo'
  );
  const photoSession = (await photoSessionRes.json()) as { isAuthenticated: boolean; cookieName: string };
  assert.equal(photoSession.isAuthenticated, false);
  assert.equal(photoSession.cookieName, PHOTO_AUTH_SESSION_COOKIE_NAME);

  // 5. Production Worker MUST reject local mock preview tokens
  const mockAttemptRes = await handleStudioWorkerFetch(
    new Request('https://studio.vz.gay/api/auth/session', {
      headers: { Authorization: 'Bearer vz-local-dev-preview' },
    }),
    env,
    'studio-hub'
  );
  const mockAttempt = (await mockAttemptRes.json()) as { isAuthenticated: boolean };
  assert.equal(mockAttempt.isAuthenticated, false);

  // 6. Internal user-summary RPC requires valid X-VZ-Internal-Secret
  const unauthRpc = await handleStudioWorkerFetch(
    new Request('https://studio.vz.gay/internal/v1/user-summary'),
    env,
    'studio-hub'
  );
  assert.equal(unauthRpc.status, 401);

  const authRpc = await handleStudioWorkerFetch(
    new Request('https://studio.vz.gay/internal/v1/user-summary', {
      headers: {
        'X-VZ-Internal-Secret': env.INTERNAL_RPC_SECRET!,
        'X-VZ-User-Sub': 'usr_real_es256_001',
      },
    }),
    env,
    'studio-hub'
  );
  assert.equal(authRpc.status, 200);
  const rpcJson = (await authRpc.json()) as { ok: boolean; serviceId: string; domain: string };
  assert.equal(rpcJson.ok, true);
  assert.equal(rpcJson.serviceId, 'vzstudio');
  assert.equal(rpcJson.domain, 'studio.vz.gay');
});

test('All 7 Wrangler configs bind BOTH VZACCOUNTS & VZDASHBOARD and enable global_fetch_strictly_public (anti Error 1042)', () => {
  const configs = [
    'wrangler.toml',
    'workers/vzstudio/wrangler.toml',
    'workers/vzstudio-multimedia/wrangler.toml',
    'workers/vzstudio-design/wrangler.toml',
    'workers/vzstudio-mixer/wrangler.toml',
    'workers/vzmedia/wrangler.toml',
    'workers/vzphotos/wrangler.toml',
  ];
  for (const relPath of configs) {
    const content = fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');
    assert.ok(content.includes('global_fetch_strictly_public'), `${relPath} missing global_fetch_strictly_public`);
    assert.ok(content.includes('binding = "VZACCOUNTS"'), `${relPath} missing VZACCOUNTS binding`);
    assert.ok(content.includes('service = "vzaccounts"'), `${relPath} missing vzaccounts service`);
    assert.ok(content.includes('binding = "VZDASHBOARD"'), `${relPath} missing VZDASHBOARD binding`);
    assert.ok(content.includes('service = "vzdashboard"'), `${relPath} missing vzdashboard service`);
  }

  const photoToml = fs.readFileSync(path.resolve(process.cwd(), 'workers/vzphotos/wrangler.toml'), 'utf8');
  assert.ok(photoToml.includes('AUTH_COOKIE_NAME = "vz_photo_session"'));
  const studioToml = fs.readFileSync(path.resolve(process.cwd(), 'wrangler.toml'), 'utf8');
  assert.ok(studioToml.includes('AUTH_COOKIE_NAME = "vz_studio_session"'));
});
