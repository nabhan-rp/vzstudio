import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  clearAuthVerificationCachesForTest,
  verifyVzAccountsBearerToken,
  verifyVzAccountsIdToken,
} from './vzAuthVerify';
import { handleHeadlessMediaRequest, type StudioWorkerEnv } from '../../workers/shared/studioWorkerRuntime';

function toBase64Url(input: Uint8Array | string): string {
  const buf = typeof input === 'string' ? Buffer.from(input, 'utf8') : Buffer.from(input);
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function signEs256Jwt(
  privateKey: CryptoKey,
  header: Record<string, unknown>,
  payload: Record<string, unknown>
): Promise<string> {
  const h = toBase64Url(JSON.stringify(header));
  const p = toBase64Url(JSON.stringify(payload));
  const data = new TextEncoder().encode(`${h}.${p}`);
  const sig = new Uint8Array(
    await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, privateKey, data)
  );
  return `${h}.${p}.${toBase64Url(sig)}`;
}

async function signRs256Jwt(
  privateKey: CryptoKey,
  header: Record<string, unknown>,
  payload: Record<string, unknown>
): Promise<string> {
  const h = toBase64Url(JSON.stringify(header));
  const p = toBase64Url(JSON.stringify(payload));
  const data = new TextEncoder().encode(`${h}.${p}`);
  const sig = new Uint8Array(
    await crypto.subtle.sign('RSASSA-PKCS1-v1_5', privateKey, data)
  );
  return `${h}.${p}.${toBase64Url(sig)}`;
}

test('JWKS verification handles ES256 key rotation via automatic 1-time cache refresh', async () => {
  clearAuthVerificationCachesForTest();

  const kp1 = await crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' },
    true,
    ['sign', 'verify']
  );
  const kp2 = await crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' },
    true,
    ['sign', 'verify']
  );

  const pub1 = { ...(await crypto.subtle.exportKey('jwk', kp1.publicKey)), kid: 'key-v1', use: 'sig' };
  const pub2 = { ...(await crypto.subtle.exportKey('jwk', kp2.publicKey)), kid: 'key-v2', use: 'sig' };

  let activeKeys = [pub1];
  let jwksFetchCount = 0;

  const mockBinding = {
    async fetch(input: RequestInfo | URL): Promise<Response> {
      const url = String(input);
      if (url.includes('/.well-known/jwks.json')) {
        jwksFetchCount += 1;
        return new Response(JSON.stringify({ keys: activeKeys }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ error: 'not found' }), { status: 404 });
    },
  };

  const now = Math.floor(Date.now() / 1000);
  const tok1 = await signEs256Jwt(
    kp1.privateKey,
    { alg: 'ES256', typ: 'JWT', kid: 'key-v1' },
    {
      iss: 'https://accounts.vz.gay',
      aud: 'vzstudio',
      sub: 'user-rot-1',
      email: 'creator@vz.gay',
      vz_mail: 'creator@imy.li',
      legacy_sub: 'auth0|old-1',
      exp: now + 300,
    }
  );

  const res1 = await verifyVzAccountsBearerToken(`Bearer ${tok1}`, {
    accountsIssuer: 'https://accounts.vz.gay',
    expectedAudience: 'vzstudio',
    vzAccountsBinding: mockBinding,
  });
  assert.equal(res1.isAuthenticated, true);
  assert.equal(res1.sub, 'user-rot-1');
  assert.equal(jwksFetchCount, 1);

  // Simulate upstream key rotation to key-v2 while JWKS cache still holds key-v1
  activeKeys = [pub2];
  const tok2 = await signEs256Jwt(
    kp2.privateKey,
    { alg: 'ES256', typ: 'JWT', kid: 'key-v2' },
    {
      iss: 'https://accounts.vz.gay',
      aud: 'vzstudio',
      sub: 'user-rot-2',
      email: 'rotated@vz.gay',
      vz_mail: 'rotated@imy.li',
      legacy_sub: 'auth0|old-2',
      exp: now + 300,
    }
  );

  const res2 = await verifyVzAccountsBearerToken(`Bearer ${tok2}`, {
    accountsIssuer: 'https://accounts.vz.gay',
    expectedAudience: 'vzstudio',
    vzAccountsBinding: mockBinding,
  });
  assert.equal(res2.isAuthenticated, true);
  assert.equal(res2.sub, 'user-rot-2');
  assert.equal(jwksFetchCount, 2, 'Should force-refresh JWKS once after cache miss on rotated kid');
});

test('verifyVzAccountsIdToken verifies RS256 signature & nonce and rejects alg:none or bad nonce', async () => {
  clearAuthVerificationCachesForTest();

  const rsaKp = await crypto.subtle.generateKey(
    {
      name: 'RSASSA-PKCS1-v1_5',
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: 'SHA-256',
    },
    true,
    ['sign', 'verify']
  );
  const rsaPub = { ...(await crypto.subtle.exportKey('jwk', rsaKp.publicKey)), kid: 'rsa-1', use: 'sig' };

  const mockBinding = {
    async fetch(): Promise<Response> {
      return new Response(JSON.stringify({ keys: [rsaPub] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    },
  };

  const now = Math.floor(Date.now() / 1000);
  const validIdToken = await signRs256Jwt(
    rsaKp.privateKey,
    { alg: 'RS256', typ: 'JWT', kid: 'rsa-1' },
    {
      iss: 'https://accounts.vz.gay',
      aud: 'vzstudio',
      sub: 'user-rsa-99',
      nonce: 'expected-nonce-abc',
      exp: now + 300,
    }
  );

  const okRes = await verifyVzAccountsIdToken(validIdToken, {
    accountsIssuer: 'https://accounts.vz.gay',
    expectedAudience: 'vzstudio',
    vzAccountsBinding: mockBinding,
    expectedNonce: 'expected-nonce-abc',
  });
  assert.equal(okRes.valid, true);
  assert.equal(okRes.sub, 'user-rsa-99');

  const badNonceRes = await verifyVzAccountsIdToken(validIdToken, {
    accountsIssuer: 'https://accounts.vz.gay',
    expectedAudience: 'vzstudio',
    vzAccountsBinding: mockBinding,
    expectedNonce: 'wrong-nonce-xyz',
  });
  assert.equal(badNonceRes.valid, false);
  assert.equal(badNonceRes.reason, 'nonce_mismatch');

  const algNoneToken = `${toBase64Url(JSON.stringify({ alg: 'none', typ: 'JWT' }))}.${toBase64Url(
    JSON.stringify({ iss: 'https://accounts.vz.gay', aud: 'vzstudio', sub: 'attacker', exp: now + 300 })
  )}.`;
  const noneRes = await verifyVzAccountsIdToken(algNoneToken, {
    accountsIssuer: 'https://accounts.vz.gay',
    expectedAudience: 'vzstudio',
    vzAccountsBinding: mockBinding,
  });
  assert.equal(noneRes.valid, false);
});

test('POST /api/v1/media/temp-upload streams request.body directly to R2 when Content-Length is valid and rejects >25MB', async () => {
  let receivedValue: unknown = null;
  const mockEnv: StudioWorkerEnv = {
    MEDIA_TEMP_R2: {
      async get() {
        return null;
      },
      async put(_key, value) {
        receivedValue = value;
      },
      async delete() {},
    },
  };

  const payload = new Uint8Array([1, 2, 3, 4, 5, 6]);
  const req = new Request('https://media.vz.gay/api/v1/media/temp-upload', {
    method: 'POST',
    headers: {
      'Content-Type': 'image/png',
      'Content-Length': String(payload.byteLength),
    },
    body: payload,
  });

  const res = await handleHeadlessMediaRequest(req, mockEnv);
  assert.equal(res.status, 201);
  assert.ok(receivedValue instanceof ReadableStream, 'Should stream ReadableStream directly to R2 without full ArrayBuffer copy');

  const oversizedReq = new Request('https://media.vz.gay/api/v1/media/temp-upload', {
    method: 'POST',
    headers: {
      'Content-Type': 'video/mp4',
      'Content-Length': String(30 * 1024 * 1024),
    },
    body: new Uint8Array([1, 2, 3]),
  });
  const oversizedRes = await handleHeadlessMediaRequest(oversizedReq, mockEnv);
  assert.equal(oversizedRes.status, 413);
});

test('Azure scripts, Bicep, CI workflow, Dockerfiles, and Worker runtime match vzconvert/vzshares production hardening contracts', () => {
  const root = process.cwd();
  const script3 = fs.readFileSync(path.join(root, 'infra/azure/script3.sh'), 'utf8');
  const setupEdu = fs.readFileSync(path.join(root, 'infra/azure/setup-azure-edu.sh'), 'utf8');
  const bicep = fs.readFileSync(path.join(root, 'infra/azure/container-apps.bicep'), 'utf8');
  const workflow = fs.readFileSync(path.join(root, '.github/workflows/deploy-hybrid-containers.yml'), 'utf8');
  const authVerify = fs.readFileSync(path.join(root, 'src/utils/vzAuthVerify.ts'), 'utf8');
  const viteConfig = fs.readFileSync(path.join(root, 'vite.config.ts'), 'utf8');
  const mediaDocker = fs.readFileSync(path.join(root, 'containers/motion-ffmpeg/Dockerfile'), 'utf8');
  const assetDocker = fs.readFileSync(path.join(root, 'containers/media-raw-archive/Dockerfile'), 'utf8');

  // 1. script3.sh: immutable GHCR SHA/digest pinning + Express vs Workload Profiles detection
  assert.match(script3, /resolve_ghcr_digest/);
  assert.match(script3, /resolve_pool_image_ref/);
  assert.match(script3, /app_supports_revision_suffix/);
  assert.match(script3, /ROLLOUT_REV=/);
  assert.match(script3, /IMAGE_TAG="\$\{1:-\$\{IMAGE_TAG:-auto\}\}"/);

  // 2. setup-azure-edu.sh + container-apps.bicep: regional Managed Environment reuse + Express toggle
  assert.match(setupEdu, /EXISTING_CONTAINER_ENV_ID/);
  assert.match(setupEdu, /USE_WORKLOAD_PROFILE/);
  assert.match(setupEdu, /resolve_ghcr_digest/);
  assert.match(bicep, /param existingContainerEnvId string = ''/);
  assert.match(bicep, /param useWorkloadProfile bool = true/);
  assert.match(bicep, /if \(!reuseExistingEnv\)/);
  assert.match(bicep, /workloadProfileName: useWorkloadProfile \? 'Consumption' : null/);

  // 3. GitHub Actions workflow: auto-detects Express vs Workload Profiles before passing --revision-suffix
  assert.match(workflow, /supports_revision_suffix/);
  assert.match(workflow, /ROLLOUT_REV=/);
  assert.match(workflow, /:\$\{GITHUB_SHA\}/);

  // 4. Cloudflare Worker auth: strictly pure Web Crypto (zero node:crypto createPublicKey/cryptoVerify)
  assert.doesNotMatch(authVerify, /createPublicKey|node:crypto/);
  assert.match(authVerify, /crypto\.subtle\.verify/);

  // 5. PWA manifest updated to VZ Media Studio, dev SW disabled, /auth/ excluded from navigateFallback
  assert.match(viteConfig, /VZ Media Studio/);
  assert.doesNotMatch(viteConfig, /VZ Convert/);
  assert.match(viteConfig, /\^\\\/auth\\\//);
  assert.match(viteConfig, /enabled:\s*false/);

  // 6. Containers: ROLLOUT_REV exposed in /health + fixed ffprobe string parse + SSRF guard
  assert.match(mediaDocker, /rolloutRev:\s*process\.env\.ROLLOUT_REV/);
  assert.doesNotMatch(mediaDocker, /probe\.stdout/);
  assert.match(assetDocker, /rolloutRev:\s*process\.env\.ROLLOUT_REV/);
  assert.match(assetDocker, /isPrivateHost\(u\.hostname\)/);
});
