import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULT_DAILY_AI_QUOTA_CREDITS,
  evaluateFeatureAccess,
  isOpenNonProductionHost,
  isProductionAccessEnforced,
  resolveClientTurnstileMode,
  shouldShowProductionLoginLock,
  SMART_BURST_ESCALATION_THRESHOLD,
  VZ_DEFAULT_TURNSTILE_EXPECTED_HOSTNAMES,
  VZ_DEFAULT_TURNSTILE_SITE_KEY,
} from '../src/utils/accessPolicy';
import {
  enforceProductionApiGuard,
  isAllowedTurnstileHostname,
  isTrustedInternalServiceBindingRequest,
  SlidingRateAndQuotaTracker,
  verifyCloudflareTurnstileToken,
} from '../src/utils/turnstileServerGuard';
import { detectPwaPlatform } from '../src/utils/usePWAInstall';
import { resolveStudioRoute } from '../src/utils/studioRouter';
import { buildContentSecurityPolicyHeader } from '../src/utils/vzAuthVerify';

test('local, sandbox, and preview hosts stay 100% open without login or Turnstile', () => {
  const openHosts = [
    'localhost',
    'localhost:3000',
    '127.0.0.1',
    'ais-dev-abc123.asia-east1.run.app',
    'vzstudio.pages.dev',
    'vzstudio.nabhan.workers.dev',
    'studio.aistudio.google.com',
  ];

  for (const host of openHosts) {
    assert.equal(isOpenNonProductionHost(host), true, `expected open host: ${host}`);
    assert.equal(isProductionAccessEnforced(host), false, `expected unenforced host: ${host}`);
    assert.equal(
      shouldShowProductionLoginLock({ featureId: 'voice_stt', hostname: host, isAuthenticated: false }),
      false
    );
    assert.equal(
      resolveClientTurnstileMode({ featureId: 'voice_tts', hostname: host, isAuthenticated: false }),
      'none'
    );
  }
});

test('production 4 web hosts (studio.vz.gay, studios.vz.gay, photo.vz.gay, photos.vz.gay) + media.vz.gay enforce Access Levels', () => {
  const prodHosts = [
    'studio.vz.gay',
    'studios.vz.gay',
    'photo.vz.gay',
    'photos.vz.gay',
    'media.vz.gay',
  ];

  assert.equal(VZ_DEFAULT_TURNSTILE_SITE_KEY, '0x4AAAAAAGWaOorjmzmCqhEP');
  assert.ok(VZ_DEFAULT_TURNSTILE_EXPECTED_HOSTNAMES.includes('studios.vz.gay'));
  assert.ok(!VZ_DEFAULT_TURNSTILE_EXPECTED_HOSTNAMES.includes('mixer.vz.gay'));

  for (const host of prodHosts) {
    assert.equal(isProductionAccessEnforced(host), true, `expected enforced prod host: ${host}`);
  }
});

test('monorepo subpaths on studio.vz.gay and studios.vz.gay resolve deterministically to service workers', () => {
  const cases = [
    { host: 'studio.vz.gay', path: '/multimedia/klip-1', preset: 'studio-multimedia', worker: 'vzstudio-multimedia' },
    { host: 'studios.vz.gay', path: '/multimedia', preset: 'studio-multimedia', worker: 'vzstudio-multimedia' },
    { host: 'studio.vz.gay', path: '/design/poster-1', preset: 'studio-design', worker: 'vzstudio-design' },
    { host: 'studios.vz.gay', path: '/design', preset: 'studio-design', worker: 'vzstudio-design' },
    { host: 'studio.vz.gay', path: '/mixer/dj-set', preset: 'studio-mixer', worker: 'vzstudio-mixer' },
    { host: 'studios.vz.gay', path: '/mixer', preset: 'studio-mixer', worker: 'vzstudio-mixer' },
    { host: 'studio.vz.gay', path: '/voice/dubbing', preset: 'studio-voice', worker: 'vzstudio' },
    { host: 'studios.vz.gay', path: '/voice', preset: 'studio-voice', worker: 'vzstudio' },
    { host: 'photo.vz.gay', path: '/upload', preset: 'photo-upload', worker: 'vzphotos' },
    { host: 'photos.vz.gay', path: '/boards', preset: 'photo-boards', worker: 'vzphotos' },
  ] as const;

  for (const c of cases) {
    const resolved = resolveStudioRoute({ hostname: c.host, pathname: c.path });
    assert.equal(resolved.preset, c.preset, `${c.host}${c.path} preset`);
    assert.equal(resolved.worker, c.worker, `${c.host}${c.path} worker`);
  }
});

test('Audio Mixer & WebDJ, Design, Multimedia, and Photo Explore stay public and offline-capable in production', () => {
  const publicOfflineFeatures = [
    'mixer_webdj_local',
    'design_local',
    'multimedia_local',
    'photo_explore',
  ] as const;

  for (const featureId of publicOfflineFeatures) {
    const onlineGuest = evaluateFeatureAccess({
      featureId,
      hostname: 'studio.vz.gay',
      isAuthenticated: false,
      isOnline: true,
    });
    assert.equal(onlineGuest.allowed, true);
    assert.equal(onlineGuest.requiresLogin, false);
    assert.equal(onlineGuest.turnstilePrompt, 'none');

    const offlineGuest = evaluateFeatureAccess({
      featureId,
      hostname: 'studios.vz.gay',
      isAuthenticated: false,
      isOnline: false,
    });
    assert.equal(offlineGuest.allowed, true);
    assert.equal(offlineGuest.offlineBlocked, false);
    assert.equal(offlineGuest.reason, 'offline_pwa_local');
  }
});

test('AI, Cloud, Upload, and Collab features require Akun VZ login in production and show Lock icon', () => {
  const authFeatures = [
    'voice_stt',
    'voice_translate',
    'voice_tts',
    'voice_burn',
    'mixer_voice_drop',
    'cloud_autosave',
    'byos_sync',
    'collab_realtime',
    'photo_upload',
    'photo_boards_write',
    'video_handoff',
    'media_temp_upload',
  ] as const;

  for (const featureId of authFeatures) {
    assert.equal(
      shouldShowProductionLoginLock({ featureId, hostname: 'studio.vz.gay', isAuthenticated: false }),
      true,
      `expected lock for ${featureId}`
    );
    assert.equal(
      shouldShowProductionLoginLock({ featureId, hostname: 'studio.vz.gay', isAuthenticated: true }),
      false,
      `expected unlocked when signed in for ${featureId}`
    );
  }
});

test('Turnstile Managed siteverify validates success, expected hostname, action, and fails closed without secret', async () => {
  assert.equal(isAllowedTurnstileHostname('studio.vz.gay', 'studio.vz.gay'), true);
  assert.equal(isAllowedTurnstileHostname('studios.vz.gay', 'studios.vz.gay'), true);
  assert.equal(isAllowedTurnstileHostname('photo.vz.gay', 'photo.vz.gay'), true);
  assert.equal(isAllowedTurnstileHostname('photos.vz.gay', 'photos.vz.gay'), true);
  assert.equal(isAllowedTurnstileHostname('evil.example.com', 'studio.vz.gay'), false);
  assert.equal(isAllowedTurnstileHostname('localhost', 'studio.vz.gay'), false);

  // Fail closed when secret missing in production
  const missingSecret = await verifyCloudflareTurnstileToken({
    token: 'valid-token-1234567890',
    requestHostname: 'studio.vz.gay',
    expectedAction: 'voice-tts',
    env: { TURNSTILE_SECRET_KEY: '' },
  });
  assert.equal(missingSecret.ok, false);
  assert.equal(missingSecret.status, 503);
  assert.ok(missingSecret.errorCodes?.includes('missing-input-secret'));

  // Accepts matching hostname & action
  const okRes = await verifyCloudflareTurnstileToken({
    token: 'valid-token-1234567890',
    requestHostname: 'studios.vz.gay',
    clientIp: '203.0.113.10',
    expectedAction: 'voice-tts',
    env: {
      TURNSTILE_SECRET_KEY: 'test-secret',
      TURNSTILE_EXPECTED_HOSTNAMES: VZ_DEFAULT_TURNSTILE_EXPECTED_HOSTNAMES,
    },
    fetchFn: async () =>
      new Response(
        JSON.stringify({
          success: true,
          hostname: 'studios.vz.gay',
          action: 'voice-tts',
          challenge_ts: new Date().toISOString(),
        }),
        { status: 200 }
      ),
  });
  assert.equal(okRes.ok, true);
  assert.equal(okRes.mode, 'turnstile_verified');

  // Rejects mismatched hostname
  const badHost = await verifyCloudflareTurnstileToken({
    token: 'valid-token-1234567890',
    requestHostname: 'studio.vz.gay',
    expectedAction: 'voice-tts',
    env: {
      TURNSTILE_SECRET_KEY: 'test-secret',
      TURNSTILE_EXPECTED_HOSTNAMES: VZ_DEFAULT_TURNSTILE_EXPECTED_HOSTNAMES,
    },
    fetchFn: async () =>
      new Response(
        JSON.stringify({
          success: true,
          hostname: 'spoofed-site.example',
          action: 'voice-tts',
        }),
        { status: 200 }
      ),
  });
  assert.equal(badHost.ok, false);
  assert.ok(badHost.errorCodes?.includes('hostname-mismatch'));

  // Rejects mismatched action
  const badAction = await verifyCloudflareTurnstileToken({
    token: 'valid-token-1234567890',
    requestHostname: 'photo.vz.gay',
    expectedAction: 'photo-upload',
    env: {
      TURNSTILE_SECRET_KEY: 'test-secret',
      TURNSTILE_EXPECTED_HOSTNAMES: VZ_DEFAULT_TURNSTILE_EXPECTED_HOSTNAMES,
    },
    fetchFn: async () =>
      new Response(
        JSON.stringify({
          success: true,
          hostname: 'photo.vz.gay',
          action: 'voice-tts',
        }),
        { status: 200 }
      ),
  });
  assert.equal(badAction.ok, false);
  assert.ok(badAction.errorCodes?.includes('action-mismatch'));
});

test('enforceProductionApiGuard enforces login, Turnstile, IP burst escalation, daily AI quota, and Service Binding bypass', async () => {
  const tracker = new SlidingRateAndQuotaTracker();
  const internalSecret = 'super-secret-rpc-token-32bytes-min';

  // 1. Trusted Service Binding bypasses login & Turnstile cleanly
  assert.equal(
    await isTrustedInternalServiceBindingRequest({
      internalSecretHeader: internalSecret,
      expectedInternalSecret: internalSecret,
      serviceCallerHeader: 'vzstudio-mixer',
    }),
    true
  );
  assert.equal(
    await isTrustedInternalServiceBindingRequest({
      internalSecretHeader: 'wrong',
      expectedInternalSecret: internalSecret,
    }),
    false
  );

  const bypassResult = await enforceProductionApiGuard({
    featureId: 'voice_tts',
    requestHostname: 'studio.vz.gay',
    internalSecretHeader: internalSecret,
    serviceCallerHeader: 'vzstudio-mixer',
    isAuthenticated: false,
    env: { INTERNAL_RPC_SECRET: internalSecret },
    tracker,
  });
  assert.equal(bypassResult.allowed, true);
  assert.equal(bypassResult.mode, 'service_binding_bypass');

  // 2. Unauthenticated guest on studio.vz.gay is rejected with 401 loginRequired
  const guestResult = await enforceProductionApiGuard({
    featureId: 'voice_tts',
    requestHostname: 'studio.vz.gay',
    isAuthenticated: false,
    clientIp: '198.51.100.2',
    env: { TURNSTILE_SECRET_KEY: 'test-secret' },
    tracker,
  });
  assert.equal(guestResult.allowed, false);
  assert.equal(guestResult.status, 401);
  assert.equal(guestResult.loginRequired, true);

  // 3. Authenticated user without Turnstile token on managed_explicit feature gets 403 turnstileRequired
  const missingToken = await enforceProductionApiGuard({
    featureId: 'voice_tts',
    requestHostname: 'studio.vz.gay',
    isAuthenticated: true,
    userSub: 'user-1',
    clientIp: '198.51.100.3',
    env: { TURNSTILE_SECRET_KEY: 'test-secret' },
    tracker,
  });
  assert.equal(missingToken.allowed, false);
  assert.equal(missingToken.status, 403);
  assert.equal(missingToken.turnstileRequired, true);

  // 4. Daily AI quota exhaustion returns 429
  const quotaTracker = new SlidingRateAndQuotaTracker();
  const mockOkFetch = async () =>
    new Response(JSON.stringify({ success: true, hostname: 'studio.vz.gay', action: 'voice-burn' }), { status: 200 });

  for (let i = 0; i < Math.floor(DEFAULT_DAILY_AI_QUOTA_CREDITS / 4); i += 1) {
    quotaTracker.consumeDailyAiQuota('quota-user', 4, DEFAULT_DAILY_AI_QUOTA_CREDITS, 1_700_000_000_000);
  }
  const overQuota = await enforceProductionApiGuard({
    featureId: 'voice_burn',
    requestHostname: 'studio.vz.gay',
    turnstileToken: 'valid-token-1234567890',
    isAuthenticated: true,
    userSub: 'quota-user',
    clientIp: '198.51.100.4',
    env: { TURNSTILE_SECRET_KEY: 'test-secret' },
    tracker: quotaTracker,
    fetchFn: mockOkFetch,
    nowMs: 1_700_000_000_000,
  });
  assert.equal(overQuota.allowed, false);
  assert.equal(overQuota.status, 429);
  assert.equal(overQuota.mode, 'quota_exceeded');

  // 5. Public photo_search escalates to Turnstile after burst threshold
  const burstTracker = new SlidingRateAndQuotaTracker();
  const baseTs = 1_700_000_100_000;
  for (let i = 0; i < SMART_BURST_ESCALATION_THRESHOLD; i += 1) {
    burstTracker.recordIpRequest('198.51.100.99', baseTs + i * 10);
  }
  const escalated = await enforceProductionApiGuard({
    featureId: 'photo_search',
    requestHostname: 'photo.vz.gay',
    isAuthenticated: false,
    clientIp: '198.51.100.99',
    env: { TURNSTILE_SECRET_KEY: 'test-secret' },
    tracker: burstTracker,
    nowMs: baseTs + 500,
  });
  assert.equal(escalated.allowed, false);
  assert.equal(escalated.status, 403);
  assert.equal(escalated.turnstileRequired, true);
  assert.equal(escalated.escalatedByBurst, true);
});

test('detectPwaPlatform detects multi-OS and multi-browser targets accurately', () => {
  assert.equal(
    detectPwaPlatform(
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
      5
    ),
    'ios-safari'
  );
  assert.equal(
    detectPwaPlatform(
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.6 Safari/605.1.15',
      0
    ),
    'macos-safari'
  );
  assert.equal(
    detectPwaPlatform(
      'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
      5
    ),
    'android-chromium'
  );
  assert.equal(
    detectPwaPlatform(
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0',
      0
    ),
    'desktop-chromium'
  );
  assert.equal(
    detectPwaPlatform(
      'Mozilla/5.0 (X11; Linux x86_64; rv:132.0) Gecko/20100101 Firefox/132.0',
      0
    ),
    'desktop-firefox'
  );
});

test('CSP header permits Cloudflare Turnstile challenges.cloudflare.com without unsafe wildcards', () => {
  const csp = buildContentSecurityPolicyHeader(false);
  assert.ok(csp.includes('script-src') && csp.includes('https://challenges.cloudflare.com'));
  assert.ok(csp.includes('frame-src') && csp.includes('https://challenges.cloudflare.com'));
  assert.ok(csp.includes('connect-src') && csp.includes('https://challenges.cloudflare.com'));
});
