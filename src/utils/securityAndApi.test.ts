import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeHmacSha256Hex,
  isAllowedVzOrigin,
  sanitizeR2ObjectKey,
  timingSafeStringEqual,
  validateConfiguredMediaWorkerUrl,
  verifyVzAccountsBearerToken,
  verifyHmacSha256Hex,
} from './vzAuthVerify';

test('CORS origin allowlist permits only *.vz.gay origins and rejects untrusted domains', () => {
  assert.equal(isAllowedVzOrigin('https://convert.vz.gay', false), true);
  assert.equal(isAllowedVzOrigin('https://desk.vz.gay', false), true);
  assert.equal(isAllowedVzOrigin('https://builder.vz.gay', false), true);
  assert.equal(isAllowedVzOrigin('https://work.vz.gay', false), true);
  assert.equal(isAllowedVzOrigin('https://vz.gay', false), true);

  assert.equal(isAllowedVzOrigin('https://vz.gay.evil.com', false), false);
  assert.equal(isAllowedVzOrigin('http://desk.vz.gay', false), false);
  assert.equal(isAllowedVzOrigin('https://attacker.example', false), false);
  assert.equal(isAllowedVzOrigin('http://localhost:3000', false), false);
  assert.equal(isAllowedVzOrigin('http://localhost:3000', true), true);
});

test('R2 object key sanitizer rejects path traversal, leading slash, and unsafe characters', () => {
  assert.equal(sanitizeR2ObjectKey('desk/exports/doc-2026.vzdoc'), 'desk/exports/doc-2026.vzdoc');
  assert.equal(sanitizeR2ObjectKey('builder/media/hero_01.webp'), 'builder/media/hero_01.webp');

  assert.equal(sanitizeR2ObjectKey('../secret/key'), null);
  assert.equal(sanitizeR2ObjectKey('/etc/passwd'), null);
  assert.equal(sanitizeR2ObjectKey('desk/../../etc/hosts'), null);
  assert.equal(sanitizeR2ObjectKey('desk/file\0.pdf'), null);
  assert.equal(sanitizeR2ObjectKey('desk/file;rm -rf /'), null);
});

test('SSRF guard validates MEDIA_WORKER_URL strictly to HTTPS in production', () => {
  assert.ok(validateConfiguredMediaWorkerUrl('https://vz-ffmpeg.southeastasia.azurecontainerapps.io', false));
  assert.equal(validateConfiguredMediaWorkerUrl('http://169.254.169.254/latest/meta-data', false), null);
  assert.equal(validateConfiguredMediaWorkerUrl('file:///etc/passwd', true), null);
  assert.equal(validateConfiguredMediaWorkerUrl('http://localhost:8081', false), null);
  assert.ok(validateConfiguredMediaWorkerUrl('http://localhost:8081', true));
});

test('HMAC-SHA256 webhook signature and timing-safe secret comparison work accurately', async () => {
  const secret = 'vz-test-hmac-secret-2026';
  const payload = JSON.stringify({ jobId: 'vzc_12345', status: 'completed' });
  const sig = await computeHmacSha256Hex(secret, payload);

  assert.equal(await verifyHmacSha256Hex(secret, payload, sig), true);
  assert.equal(await verifyHmacSha256Hex(secret, `${payload}tampered`, sig), false);
  assert.equal(await verifyHmacSha256Hex('wrong-secret', payload, sig), false);
  assert.equal(await timingSafeStringEqual('secret-a', 'secret-a'), true);
  assert.equal(await timingSafeStringEqual('secret-a', 'secret-b'), false);
});

test('Akun VZ verifier handles guest mode and local preview safely', async () => {
  const guest = await verifyVzAccountsBearerToken(null, { allowLocalDevFallback: true });
  assert.equal(guest.isAuthenticated, false);
  assert.equal(guest.provider, 'guest');

  const localAllowed = await verifyVzAccountsBearerToken('Bearer vz-local-dev-preview', {
    allowLocalDevFallback: true,
  });
  assert.equal(localAllowed.isAuthenticated, true);
  assert.equal(localAllowed.authMethod, 'local-dev-fallback');
  assert.equal(localAllowed.provider, 'vzaccounts');

  const localBlockedInProd = await verifyVzAccountsBearerToken('Bearer vz-local-dev-preview', {
    allowLocalDevFallback: false,
  });
  assert.equal(localBlockedInProd.isAuthenticated, false);
});

test('Native Akun VZ OIDC PKCE configuration resolves accounts.vz.gay, myaccount.vz.gay, and /auth/callback redirect URI', async () => {
  const {
    CANONICAL_CONVERT_ORIGIN,
    DEFAULT_VZ_ACCOUNTS_DOMAIN,
    DEFAULT_VZ_ACCOUNTS_ISSUER,
    DEFAULT_VZ_OIDC_CLIENT_ID,
    VZ_MYACCOUNT_URL,
    hasOidcCallbackParams,
    isLocalPreviewHostAllowed,
    resolveVzAccountsConfig,
  } = await import('./vzAccountsClient');

  const cfg = resolveVzAccountsConfig('https://convert.vz.gay');
  assert.equal(cfg.issuer, DEFAULT_VZ_ACCOUNTS_ISSUER);
  assert.equal(cfg.issuer, 'https://accounts.vz.gay');
  assert.equal(cfg.domain, DEFAULT_VZ_ACCOUNTS_DOMAIN);
  assert.equal(cfg.domain, 'accounts.vz.gay');
  assert.equal(cfg.clientId, DEFAULT_VZ_OIDC_CLIENT_ID);
  assert.equal(cfg.clientId, 'vzconvert');
  assert.equal(cfg.canonicalOrigin, CANONICAL_CONVERT_ORIGIN);
  assert.equal(cfg.redirectUri, 'https://convert.vz.gay/auth/callback');
  assert.equal(cfg.myAccountUrl, VZ_MYACCOUNT_URL);
  assert.equal(cfg.myAccountUrl, 'https://myaccount.vz.gay');

  assert.equal(isLocalPreviewHostAllowed({ hostname: 'localhost', isProd: false }), true);
  assert.equal(isLocalPreviewHostAllowed({ hostname: '127.0.0.1', isProd: false }), true);
  assert.equal(isLocalPreviewHostAllowed({ hostname: 'localhost', isProd: true }), false);
  assert.equal(isLocalPreviewHostAllowed({ hostname: 'convert.vz.gay', isProd: false }), false);
  assert.equal(isLocalPreviewHostAllowed({ hostname: 'convert.vz.gay', isProd: true }), false);

  const cleanQuery = hasOidcCallbackParams('');
  assert.equal(cleanQuery.hasError, false);
  assert.equal(cleanQuery.hasCodeAndState, false);

  const callbackQuery = hasOidcCallbackParams('?code=abc123xyz&state=st_987');
  assert.equal(callbackQuery.hasError, false);
  assert.equal(callbackQuery.hasCodeAndState, true);

  const errorQuery = hasOidcCallbackParams('?error=access_denied&error_description=User+cancelled+login');
  assert.equal(errorQuery.hasError, true);
  assert.equal(errorQuery.errorDescription, 'User cancelled login');
});

test('Dynamic quota policy enforces SSO tier limits (128/64/256/768 MB, 50 files) and Guest divisor (/4: 32/16/64/192 MB, 20 files)', async () => {
  const { resolveQuotaPolicy, validateFileAgainstQuota, getMaxBatchFiles } = await import('./quotaConfig');
  const policy = resolveQuotaPolicy({});

  assert.equal(policy.ssoMaxMb.image_raw, 128);
  assert.equal(policy.ssoMaxMb.office_doc, 64);
  assert.equal(policy.ssoMaxMb.archive, 256);
  assert.equal(policy.ssoMaxMb.media_av, 768);
  assert.equal(policy.maxBatchFilesSso, 50);

  assert.equal(policy.guestMaxMb.image_raw, 32);
  assert.equal(policy.guestMaxMb.office_doc, 16);
  assert.equal(policy.guestMaxMb.archive, 64);
  assert.equal(policy.guestMaxMb.media_av, 192);
  assert.equal(policy.maxBatchFilesGuest, 20);

  assert.equal(getMaxBatchFiles(false, policy), 20);
  assert.equal(getMaxBatchFiles(true, policy), 50);

  // 40 MB Camera RAW (.cr3) should fail for Guest (max 32 MB) and pass for SSO (max 128 MB)
  const raw40MbBytes = 40 * 1024 * 1024;
  const guestRawCheck = validateFileAgainstQuota('studio_shoot.cr3', raw40MbBytes, false, policy);
  assert.equal(guestRawCheck.allowed, false);
  assert.equal(guestRawCheck.maxAllowedMb, 32);
  assert.equal(guestRawCheck.ssoUpgradeMaxMb, 128);

  const ssoRawCheck = validateFileAgainstQuota('studio_shoot.cr3', raw40MbBytes, true, policy);
  assert.equal(ssoRawCheck.allowed, true);
  assert.equal(ssoRawCheck.maxAllowedMb, 128);
});

test('N-to-M cross-conversion matrix provides expanded cross-category targets across all 12 categories', async () => {
  const { getSupportedTargets, getGroupedSupportedTargets, ALL_FORMATS } = await import('../data/formats');

  assert.equal(ALL_FORMATS.length, 286);


  const docxTargets = getSupportedTargets('docx');
  assert.ok(docxTargets.length >= 17, `Expected >= 17 targets for docx, got ${docxTargets.length}`);
  assert.ok(docxTargets.includes('pdf'));
  assert.ok(docxTargets.includes('epub'));
  assert.ok(docxTargets.includes('png'));
  assert.ok(docxTargets.includes('vzdoc'));

  const docxGroups = getGroupedSupportedTargets('docx');
  assert.ok(docxGroups.length >= 4);

  const mp4Targets = getSupportedTargets('mp4');
  assert.ok(mp4Targets.includes('webm'));
  assert.ok(mp4Targets.includes('mp3'));
  assert.ok(mp4Targets.includes('flac'));
  assert.ok(mp4Targets.includes('gif'));
  assert.ok(mp4Targets.includes('webp'));
});

test('Hybrid FFmpeg Router supports all 5 modes, 50:50 rotation, instant failover, and 5-minute circuit breaker cooldown', async () => {
  const {
    buildFfmpegExecutionPlan,
    createInitialRouterState,
    executeWithHybridFfmpegFailover,
    resetFfmpegCircuitBreaker,
  } = await import('./ffmpegRouter');

  const state = createInitialRouterState();
  const t0 = 1_770_000_000_000;

  // 1. Default mode: cf_primary_azure_fallback -> CF fails -> instant retry to Azure + 5m cooldown on CF
  const failoverRes = await executeWithHybridFfmpegFailover({
    state,
    mode: 'cf_primary_azure_fallback',
    cfConfigured: true,
    azureConfigured: true,
    cooldownSeconds: 300,
    nowMs: t0,
    executor: async (engine) => {
      if (engine === 'cf_container') throw new Error('CF cold-start timeout');
      return 'ok-azure';
    },
  });
  assert.equal(failoverRes.ok, true);
  assert.equal(failoverRes.engineUsed, 'azure_worker');
  assert.equal(failoverRes.didFailover, true);
  assert.equal(state.engines.cf_container.openUntilMs, t0 + 300_000);
  assert.equal(state.lastFailoverEvent?.from, 'cf_container');
  assert.equal(state.lastFailoverEvent?.to, 'azure_worker');

  // 2. Subsequent job 60s later bypasses cooling CF immediately and routes directly to Azure
  const planDuringCooldown = buildFfmpegExecutionPlan({
    mode: 'cf_primary_azure_fallback',
    cfConfigured: true,
    azureConfigured: true,
    engines: state.engines,
    rotationCounter: state.rotationCounter,
    nowMs: t0 + 60_000,
  });
  assert.deepEqual(planDuringCooldown.plan, ['azure_worker']);
  assert.deepEqual(planDuringCooldown.skippedByCooldown, ['cf_container']);

  // 3. After 5 minutes (301s), CF automatically recovers to healthy primary
  const planAfterCooldown = buildFfmpegExecutionPlan({
    mode: 'cf_primary_azure_fallback',
    cfConfigured: true,
    azureConfigured: true,
    engines: state.engines,
    rotationCounter: state.rotationCounter,
    nowMs: t0 + 301_000,
  });
  assert.deepEqual(planAfterCooldown.plan, ['cf_container', 'azure_worker']);

  // 4. Auto-rotate hybrid (50:50 Round-Robin) alternates CF -> Azure -> CF
  resetFfmpegCircuitBreaker(state, 'all');
  state.rotationCounter = 0;
  const r1 = await executeWithHybridFfmpegFailover({
    state,
    mode: 'auto_rotate_hybrid',
    cfConfigured: true,
    azureConfigured: true,
    nowMs: t0,
    executor: async (eng) => eng,
  });
  const r2 = await executeWithHybridFfmpegFailover({
    state,
    mode: 'auto_rotate_hybrid',
    cfConfigured: true,
    azureConfigured: true,
    nowMs: t0 + 1000,
    executor: async (eng) => eng,
  });
  assert.equal(r1.engineUsed, 'cf_container');
  assert.equal(r2.engineUsed, 'azure_worker');

  // 5. cf_only and azure_only strictly honor single-engine boundary
  const cfOnlyPlan = buildFfmpegExecutionPlan({
    mode: 'cf_only',
    cfConfigured: true,
    azureConfigured: true,
    engines: state.engines,
    rotationCounter: 0,
    nowMs: t0,
  });
  assert.deepEqual(cfOnlyPlan.plan, ['cf_container']);

  const azureOnlyPlan = buildFfmpegExecutionPlan({
    mode: 'azure_only',
    cfConfigured: true,
    azureConfigured: true,
    engines: state.engines,
    rotationCounter: 0,
    nowMs: t0,
  });
  assert.deepEqual(azureOnlyPlan.plan, ['azure_worker']);
});

test('Admin RBAC denies public Akun VZ members and permits only ADMIN_EMAILS allowlist or X-VZ-Admin-Secret', async () => {
  const { evaluateIsAdmin, verifyAdminAccess } = await import('./vzAuthVerify');

  assert.equal(evaluateIsAdmin('random-public-user@gmail.com', 'nabhanraflipratama.scout@gmail.com', null), false);
  assert.equal(evaluateIsAdmin('nabhanraflipratama.scout@gmail.com', 'nabhanraflipratama.scout@gmail.com,admin@vz.gay', null), true);
  assert.equal(evaluateIsAdmin('ops@vz.gay', '', { 'https://vz.gay/roles': ['admin'] }), true);

  // Public SSO member preview token is authenticated (for 4x quota) but DENIED admin routing access
  const memberAccess = await verifyAdminAccess({
    authHeader: 'Bearer vz-local-dev-preview',
    adminSecretHeader: null,
    expectedEcosystemSecret: 'super-secret-vz',
    authOptions: { adminEmails: 'nabhanraflipratama.scout@gmail.com', allowLocalDevFallback: true },
  });
  assert.equal(memberAccess.user.isAuthenticated, true);
  assert.equal(memberAccess.user.isAdmin, false);
  assert.equal(memberAccess.authorized, false);

  // Valid X-VZ-Admin-Secret grants operator admin access
  const secretAccess = await verifyAdminAccess({
    authHeader: null,
    adminSecretHeader: 'super-secret-vz',
    expectedEcosystemSecret: 'super-secret-vz',
    authOptions: { adminEmails: 'nabhanraflipratama.scout@gmail.com', allowLocalDevFallback: false },
  });
  assert.equal(secretAccess.authorized, true);
  assert.equal(secretAccess.method, 'admin-secret');
});

test('Security regression: blocks private/metadata HTTPS URLs, neutralizes filename path traversal in R2 keys, and enforces verified email + JWT exp/iss', async () => {
  const { buildSafeTempR2OutputKey, evaluateIsAdmin } = await import('./vzAuthVerify');

  // 1. Outbound URL guard must block private/loopback/metadata hosts & embedded credentials even over HTTPS
  assert.equal(validateConfiguredMediaWorkerUrl('https://169.254.169.254/latest/meta-data', false), null);
  assert.equal(validateConfiguredMediaWorkerUrl('https://127.0.0.1:8081/transcode', false), null);
  assert.equal(validateConfiguredMediaWorkerUrl('https://10.0.0.5/transcode', false), null);
  assert.equal(validateConfiguredMediaWorkerUrl('https://192.168.1.10/transcode', false), null);
  assert.equal(validateConfiguredMediaWorkerUrl('https://[::1]/transcode', false), null);
  assert.equal(validateConfiguredMediaWorkerUrl('https://metadata.google.internal/', false), null);
  assert.equal(validateConfiguredMediaWorkerUrl('https://user:pass@worker.vz.gay/transcode', false), null);
  assert.ok(validateConfiguredMediaWorkerUrl('https://vz-ffmpeg.southeastasia.azurecontainerapps.io', false));

  // 2. Output key builder neutralizes directory traversal & slashes in filenames
  const safeKey1 = buildSafeTempR2OutputKey('vzc_abc123', '../../etc/passwd.docx', 'pdf');
  assert.equal(safeKey1, 'temp/vzc_abc123/passwd.pdf');
  assert.equal(safeKey1.includes('..'), false);

  const safeKey2 = buildSafeTempR2OutputKey('vzc_abc123', '..\\..\\secret\\..\\report.xlsx', 'csv');
  assert.equal(safeKey2, 'temp/vzc_abc123/report.csv');

  // 3. Unverified email claim must never gain admin access even if email matches ADMIN_EMAILS
  assert.equal(
    evaluateIsAdmin('nabhanraflipratama.scout@gmail.com', 'nabhanraflipratama.scout@gmail.com', {
      email_verified: false,
    }),
    false
  );
  assert.equal(
    evaluateIsAdmin('nabhanraflipratama.scout@gmail.com', 'nabhanraflipratama.scout@gmail.com', {
      email_verified: true,
    }),
    true
  );

  // 4. Forged ES256 JWT without exp or with mismatched iss is immediately rejected as guest
  const b64url = (obj: unknown) =>
    Buffer.from(JSON.stringify(obj)).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const jwtNoExp = `${b64url({ alg: 'ES256', kid: 'vzaccounts-es256-1' })}.${b64url({
    iss: 'https://accounts.vz.gay',
    email: 'admin@vz.gay',
  })}.fakesig`;
  const noExpResult = await verifyVzAccountsBearerToken(`Bearer ${jwtNoExp}`, {
    accountsIssuer: 'https://accounts.vz.gay',
    allowLocalDevFallback: false,
  });
  assert.equal(noExpResult.isAuthenticated, false);
});

test('3-Hour Share Links build confined R2 keys, custom CDN URLs (convert.vz.cdn.jajanserver.biz.id), and strict expiry checks', async () => {
  const {
    buildShareR2ObjectKey,
    buildShareUrls,
    DEFAULT_R2_CDN_DOMAIN,
    extractShareTokenFromPath,
    isShareExpired,
    normalizeR2CdnBaseUrl,
  } = await import('./shareLinkConfig');

  assert.equal(normalizeR2CdnBaseUrl(undefined), `https://${DEFAULT_R2_CDN_DOMAIN}`);
  assert.equal(normalizeR2CdnBaseUrl('convert.vz.cdn.jajanserver.biz.id/'), 'https://convert.vz.cdn.jajanserver.biz.id');
  assert.equal(normalizeR2CdnBaseUrl('http://127.0.0.1:9000'), `https://${DEFAULT_R2_CDN_DOMAIN}`);

  const safeKey = buildShareR2ObjectKey('AbCdEf1234567890', '../../evil/report final.pdf');
  assert.equal(safeKey, 'temp/shares/AbCdEf1234567890/report_final.pdf');
  assert.equal(safeKey.includes('..'), false);

  const urls = buildShareUrls({
    appOrigin: 'https://convert.vz.gay',
    r2CdnUrl: 'https://convert.vz.cdn.jajanserver.biz.id',
    token: 'AbCdEf1234567890',
    r2Key: safeKey,
  });
  assert.equal(urls.shareUrl, 'https://convert.vz.gay/s/AbCdEf1234567890');
  assert.equal(urls.downloadUrl, 'https://convert.vz.gay/api/v1/shares/AbCdEf1234567890/download');
  assert.equal(
    urls.cdnDirectUrl,
    'https://convert.vz.cdn.jajanserver.biz.id/temp/shares/AbCdEf1234567890/report_final.pdf'
  );

  assert.equal(extractShareTokenFromPath('/s/AbCdEf1234567890'), 'AbCdEf1234567890');
  assert.equal(extractShareTokenFromPath('/docx-ke-pdf'), null);

  const now = 1_770_000_000_000;
  assert.equal(isShareExpired(new Date(now + 10_800_000).toISOString(), now), false);
  assert.equal(isShareExpired(new Date(now - 1000).toISOString(), now), true);
});

test('v0.4.0-dev SEO & AI Crawler generators produce valid dynamic 1200x630 OG cards, monogram icons, llms/llvm indexes, and Changelog route meta', async () => {
  const {
    buildHumansTxt,
    buildLlmsFullText,
    buildLlmsSummaryText,
    buildRobotsTxt,
    buildSitemapXml,
    renderAdaptiveMonogramSvg,
    renderDynamicOgCardSvg,
  } = await import('./seoAndCrawlerAssets');
  const { resolveDynamicSeoMeta } = await import('../data/formats');

  const iconSvg = renderAdaptiveMonogramSvg(128);
  assert.ok(iconSvg.includes('<svg'));
  assert.ok(iconSvg.includes('width="128"'));
  assert.ok(iconSvg.includes('vzConvertGrad'));

  const ogDefault = renderDynamicOgCardSvg({ view: 'home' });
  assert.ok(ogDefault.includes('width="1200" height="630"'));
  assert.ok(ogDefault.includes('convert.vz.gay'));

  const ogPair = renderDynamicOgCardSvg({ pathname: '/docx-ke-pdf', from: 'docx', to: 'pdf' });
  assert.ok(ogPair.includes('DOCX'));
  assert.ok(ogPair.includes('PDF'));

  const ogChangelog = renderDynamicOgCardSvg({ pathname: '/changelog', view: 'changelog' });
  assert.ok(ogChangelog.includes('Changelog'));
  assert.ok(ogChangelog.includes('v0.8.0-dev'));

  const llmsTxt = buildLlmsSummaryText();
  assert.ok(llmsTxt.includes('# VZ Convert (convert.vz.gay)'));
  assert.ok(llmsTxt.includes('SpecializedNicheContainer'));
  assert.ok(llmsTxt.includes('/changelog'));
  assert.ok(llmsTxt.includes('llvm-full.txt'));
  assert.ok(llmsTxt.includes('286'));

  const llmsFull = buildLlmsFullText();
  assert.ok(llmsFull.includes('286'));
  assert.ok(llmsFull.includes('v0.8.0-dev'));
  assert.ok(llmsFull.includes('v0.7.0-dev'));
  assert.ok(llmsFull.includes('v0.6.0-dev'));
  assert.ok(llmsFull.includes('v0.5.0-dev'));
  assert.ok(llmsFull.includes('v0.4.0-dev'));
  assert.ok(llmsFull.includes('v0.1.0-dev'));

  const humansTxt = buildHumansTxt();
  assert.ok(humansTxt.includes('PT Galeri Langkah Bahagia Yuwana'));

  const robotsTxt = buildRobotsTxt();
  assert.ok(robotsTxt.includes('User-agent: GPTBot'));
  assert.ok(robotsTxt.includes('Allow: /llms.txt'));
  assert.ok(robotsTxt.includes('Sitemap: https://convert.vz.gay/sitemap.xml'));

  const sitemapXml = buildSitemapXml();
  assert.ok(sitemapXml.includes('<loc>https://convert.vz.gay/changelog</loc>'));
  assert.ok(sitemapXml.includes('<loc>https://convert.vz.gay/llms-full.txt</loc>'));

  const changelogSeo = resolveDynamicSeoMeta('/changelog');
  assert.ok(changelogSeo.title.includes('Changelog'));
  assert.equal(changelogSeo.canonicalPath, '/changelog');
  assert.equal(changelogSeo.ogImageUrl, 'https://convert.vz.gay/api/og?view=changelog');

  const pairSeo = resolveDynamicSeoMeta('/docx-ke-pdf');
  assert.equal(pairSeo.ogImageUrl, 'https://convert.vz.gay/api/og?from=docx&to=pdf');
});

test('Akun VZ security hardening enforces SHA-256 session cache eviction, CSRF guard, CSP header (without auth0.com), and storage integrity checksums', async () => {
  const {
    buildContentSecurityPolicyHeader,
    computeSha256Hex,
    evictSessionCacheByBearer,
    verifyMutationCsrfGuard,
  } = await import('./vzAuthVerify');
  const { computeStorageChecksum } = await import('./vzAccountsClient');

  const hashA = await computeSha256Hex('token-alpha');
  const hashB = await computeSha256Hex('token-alpha');
  assert.equal(hashA, hashB);
  assert.equal(hashA.length, 64);

  const evicted = await evictSessionCacheByBearer('Bearer vz-local-dev-preview');
  assert.equal(typeof evicted, 'boolean');

  const csp = buildContentSecurityPolicyHeader(false);
  assert.ok(csp.includes("default-src 'self'"));
  assert.ok(csp.includes('https://accounts.vz.gay'));
  assert.equal(csp.includes('auth0.com'), false, 'CSP must no longer allow auth0.com');
  assert.ok(csp.includes("frame-src 'self' https://accounts.vz.gay https://myaccount.vz.gay https://*.vz.gay"));
  assert.ok(csp.includes("form-action 'self' https://accounts.vz.gay https://*.vz.gay"));
  assert.ok(csp.includes("object-src 'none'"));

  // CSRF mutation guard rejects forged cross-site Origin
  const forgedOriginCheck = verifyMutationCsrfGuard({
    method: 'POST',
    originHeader: 'https://evil-phishing.example',
    requestedWithHeader: 'XMLHttpRequest',
    allowLocalDev: false,
  });
  assert.equal(forgedOriginCheck.allowed, false);

  // CSRF mutation guard accepts trusted *.vz.gay Origin with X-Requested-With
  const trustedVzCheck = verifyMutationCsrfGuard({
    method: 'POST',
    originHeader: 'https://convert.vz.gay',
    requestedWithHeader: 'XMLHttpRequest',
    allowLocalDev: false,
  });
  assert.equal(trustedVzCheck.allowed, true);

  // Checksum utility produces deterministic integrity tags
  const c1 = computeStorageChecksum('vz_theme', 'dark');
  const c2 = computeStorageChecksum('vz_theme', 'dark');
  const c3 = computeStorageChecksum('vz_theme', 'light');
  assert.equal(c1, c2);
  assert.notEqual(c1, c3);
});

test('v0.5.0-dev Multi-Browser/Multi-OS PWA & Device Capability Detector verifies compatible browsers (Chrome, Firefox, Opera, Safari), shades incompatible browsers (Internet Explorer, ADM, Opera Mini, In-App WebView), and dynamically resolves offline formats', async () => {
  const {
    BROWSER_COMPATIBILITY_CATALOG,
    detectDeviceOfflineCapabilities,
    isConversionPairSupportedOffline,
  } = await import('./pwaDeviceCapabilities');

  // 1. Compatible browsers: Chrome, Firefox, Opera, Safari
  const chromeCaps = detectDeviceOfflineCapabilities({
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36',
    hasServiceWorker: true,
    hasCacheStorage: true,
    hasWebAssembly: true,
    cpuCores: 8,
    deviceMemoryGb: 8,
    canvasWebpSupported: true,
    canvasAvifSupported: true,
  });
  assert.equal(chromeCaps.os, 'windows');
  assert.equal(chromeCaps.browserId, 'chrome');
  assert.equal(chromeCaps.canSupportOfflinePwa, true);
  assert.equal(chromeCaps.browserSpec.isShadedIncompatible, false);
  assert.equal(chromeCaps.hardware.recommendedOfflineMaxMb, 128);
  assert.ok(chromeCaps.offlineSupportedTargetExts.includes('webp'));
  assert.ok(chromeCaps.offlineSupportedTargetExts.includes('avif'));
  assert.equal(isConversionPairSupportedOffline('png', 'webp', chromeCaps, false).supported, true);
  assert.equal(isConversionPairSupportedOffline('csv', 'xlsx', chromeCaps, false).supported, true);
  assert.equal(isConversionPairSupportedOffline('vzdoc', 'pdf', chromeCaps, false).supported, true);
  // Cloud container format (.dwg -> .dxf) or OCR must require online mode
  assert.equal(isConversionPairSupportedOffline('dwg', 'dxf', chromeCaps, false).supported, false);
  assert.equal(isConversionPairSupportedOffline('pdf', 'txt', chromeCaps, true).supported, false);

  const firefoxCaps = detectDeviceOfflineCapabilities({
    userAgent: 'Mozilla/5.0 (X11; Ubuntu; Linux x86_64; rv:132.0) Gecko/20100101 Firefox/132.0',
    hasServiceWorker: true,
    hasCacheStorage: true,
    hasWebAssembly: true,
    canvasWebpSupported: true,
    canvasAvifSupported: false,
  });
  assert.equal(firefoxCaps.os, 'linux');
  assert.equal(firefoxCaps.browserId, 'firefox');
  assert.equal(firefoxCaps.canSupportOfflinePwa, true);
  assert.equal(firefoxCaps.browserSpec.supportTier, 'manual_install_supported');
  assert.equal(isConversionPairSupportedOffline('png', 'avif', firefoxCaps, false).supported, false);

  const operaCaps = detectDeviceOfflineCapabilities({
    userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/537.36 Chrome/130.0.0.0 Safari/537.36 OPR/115.0.0.0',
    hasServiceWorker: true,
    hasCacheStorage: true,
    hasWebAssembly: true,
  });
  assert.equal(operaCaps.os, 'macos');
  assert.equal(operaCaps.browserId, 'opera');
  assert.equal(operaCaps.canSupportOfflinePwa, true);

  // 2. Shaded Incompatible Browsers: Internet Explorer, Advanced Download Manager (ADM), Opera Mini, In-App WebView
  const ieCaps = detectDeviceOfflineCapabilities({
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; WOW64; Trident/7.0; rv:11.0) like Gecko',
    hasServiceWorker: false,
    hasCacheStorage: false,
    hasWebAssembly: false,
  });
  assert.equal(ieCaps.browserId, 'ie_legacy');
  assert.equal(ieCaps.canSupportOfflinePwa, false);
  assert.equal(ieCaps.browserSpec.isShadedIncompatible, true);
  assert.equal(ieCaps.offlineSupportedSourceExts.length, 0);
  assert.equal(isConversionPairSupportedOffline('png', 'jpg', ieCaps, false).supported, false);

  const admCaps = detectDeviceOfflineCapabilities({
    userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Advanced Download Manager ADM/14.0',
    hasServiceWorker: true,
    hasCacheStorage: true,
    hasWebAssembly: true,
  });
  assert.equal(admCaps.browserId, 'adm_downloader');
  assert.equal(admCaps.canSupportOfflinePwa, false);
  assert.equal(admCaps.browserSpec.isShadedIncompatible, true);

  const shadedCount = BROWSER_COMPATIBILITY_CATALOG.filter((b) => b.isShadedIncompatible).length;
  assert.ok(shadedCount >= 4);
});

test('Cloud job upload regression: confined R2 input key sanitizer, HTML-safe JSON parser, and single-statement Worker D1 DDL', async () => {
  const { buildSafeTempR2InputKey } = await import('./vzAuthVerify');
  const { parseApiJsonResponse } = await import('./apiResponse');
  const fs = await import('node:fs');
  const path = await import('node:path');

  // 1. Confined R2 input key blocks path traversal
  const safeInput = buildSafeTempR2InputKey('vzc_998877', '../../unul-dataset-all.zip', 'zip');
  assert.equal(safeInput, 'temp/inputs/vzc_998877/unul-dataset-all.zip');
  assert.equal(safeInput.includes('..'), false);

  // 2. parseApiJsonResponse handles Cloudflare HTML 500 error page cleanly (never throws SyntaxError)
  const htmlErrRes = new Response('<!DOCTYPE html><html><title>Worker threw exception</title></html>', {
    status: 500,
    headers: { 'Content-Type': 'text/html; charset=utf-8' },
  });
  const parsedHtml = await parseApiJsonResponse(htmlErrRes, 'id');
  assert.equal(parsedHtml.ok, false);
  assert.equal(parsedHtml.isHtmlFallback, true);
  assert.ok(parsedHtml.errorMessage?.includes('HTTP 500'));
  assert.ok(parsedHtml.errorMessage?.includes('tidak rusak'));

  // 3. parseApiJsonResponse parses normal JSON success and structured API errors
  const okRes = new Response(JSON.stringify({ job: { id: 'vzc_abc123', status: 'queued' } }), {
    status: 202,
    headers: { 'Content-Type': 'application/json' },
  });
  const parsedOk = await parseApiJsonResponse<{ job: { id: string; status: string } }>(okRes, 'id');
  assert.equal(parsedOk.ok, true);
  assert.equal(parsedOk.data?.job.id, 'vzc_abc123');

  // 4. Static guard: cloudflare/worker-convert.ts must never invoke multi-line db.exec() in ensureD1Schema
  const workerSource = fs.readFileSync(path.resolve('cloudflare/worker-convert.ts'), 'utf8');
  assert.equal(workerSource.includes('db.exec('), false);
  assert.ok(workerSource.includes('D1_SCHEMA_STATEMENTS'));
  assert.ok(workerSource.includes('downloadJobMatch'));
  assert.ok(workerSource.includes('multipart/form-data'));
});

test('R2 Multipart Chunked Upload (20 MiB parts up to 768 MiB), HMAC internal R2 streaming URLs across all 4 containers (Cloudflare & Azure), and public lifecycle statuses', async () => {
  const {
    DEFAULT_MULTIPART_CHUNK_BYTES,
    buildSignedContainerR2StreamUrls,
    createSignedUploadSessionToken,
    formatMegabytesTabular,
    planMultipartChunks,
    resolveQueueItemPublicLifecycle,
    verifyInternalR2StreamParams,
    verifySignedUploadSessionToken,
  } = await import('./r2MultipartAndStream');
  const fs = await import('node:fs');
  const path = await import('node:path');

  // 1. 443.23 MB video file is planned into 23 chunks of 20 MiB (no single request > 100 MB)
  const videoBytes = Math.round(443.23 * 1024 * 1024);
  const chunks = planMultipartChunks(videoBytes, DEFAULT_MULTIPART_CHUNK_BYTES);
  assert.equal(chunks.length, 23);
  assert.equal(chunks[0].partNumber, 1);
  assert.equal(chunks[0].startByte, 0);
  assert.equal(chunks[0].sizeBytes, 20 * 1024 * 1024);
  assert.equal(chunks[chunks.length - 1].partNumber, 23);
  assert.equal(chunks[chunks.length - 1].endByte, videoBytes);

  // 2. Signed upload session token validates and rejects tampering or expiry
  const nowSec = 1_770_000_000;
  const token = await createSignedUploadSessionToken({
    jobId: 'vzc_vid443',
    uploadId: 'r2_mpu_998877',
    r2InputKey: 'temp/inputs/vzc_vid443/clip.mp4',
    inputBytes: videoBytes,
    expiresAtEpochSec: nowSec + 3600,
    secret: 'test-secret-2026',
  });
  assert.equal(
    await verifySignedUploadSessionToken({
      token,
      jobId: 'vzc_vid443',
      uploadId: 'r2_mpu_998877',
      r2InputKey: 'temp/inputs/vzc_vid443/clip.mp4',
      inputBytes: videoBytes,
      secret: 'test-secret-2026',
      nowEpochSec: nowSec + 60,
    }),
    true
  );
  assert.equal(
    await verifySignedUploadSessionToken({
      token,
      jobId: 'vzc_tampered',
      uploadId: 'r2_mpu_998877',
      r2InputKey: 'temp/inputs/vzc_vid443/clip.mp4',
      inputBytes: videoBytes,
      secret: 'test-secret-2026',
      nowEpochSec: nowSec + 60,
    }),
    false
  );

  // 3. Signed internal R2 stream URLs work for both read (GET) and write (PUT/Multipart) modes
  const streamUrls = await buildSignedContainerR2StreamUrls({
    baseOrigin: 'https://convert.vz.gay',
    jobId: 'vzc_vid443',
    r2InputKey: 'temp/inputs/vzc_vid443/clip.mp4',
    r2OutputKey: 'temp/vzc_vid443/clip.mp3',
    secret: 'test-secret-2026',
    nowEpochSec: nowSec,
  });
  const readUrl = new URL(streamUrls.inputStreamUrl);
  const writeUrl = new URL(streamUrls.outputStreamUrl);
  assert.equal(readUrl.pathname, '/api/v1/internal/r2-stream');
  assert.equal(writeUrl.pathname, '/api/v1/internal/r2-stream');

  assert.equal(
    await verifyInternalR2StreamParams({
      jobId: readUrl.searchParams.get('jobId') || '',
      r2Key: readUrl.searchParams.get('key') || '',
      mode: 'read',
      expiresAtEpochSec: Number(readUrl.searchParams.get('exp')),
      signature: readUrl.searchParams.get('sig') || '',
      secret: 'test-secret-2026',
      nowEpochSec: nowSec + 30,
    }),
    true
  );
  assert.equal(
    await verifyInternalR2StreamParams({
      jobId: writeUrl.searchParams.get('jobId') || '',
      r2Key: writeUrl.searchParams.get('key') || '',
      mode: 'write',
      expiresAtEpochSec: Number(writeUrl.searchParams.get('exp')),
      signature: writeUrl.searchParams.get('sig') || '',
      secret: 'test-secret-2026',
      nowEpochSec: nowSec + 30,
    }),
    true
  );

  // 4. Public queue lifecycle status formatter outputs clean MB/%, Cancel/Retry flags, and zero internal system jargon
  assert.equal(formatMegabytesTabular(140 * 1024 * 1024), '140.00 MB');
  const dummyFile = { size: 443 * 1024 * 1024 } as File;
  const uploadingState = resolveQueueItemPublicLifecycle(
    {
      status: 'converting',
      lifecyclePhase: 'uploading',
      progress: 50,
      uploadedBytes: 221.5 * 1024 * 1024,
      totalUploadBytes: 443 * 1024 * 1024,
      file: dummyFile,
    },
    undefined,
    'id'
  );
  assert.equal(uploadingState.label, 'Sedang diunggah');
  assert.equal(uploadingState.detail, '50% · 221.50 MB / 443.00 MB');
  assert.equal(uploadingState.canCancel, true);
  assert.equal(uploadingState.canRetry, false);

  const phasesToCheck: Array<{
    phase:
      | 'ready'
      | 'uploading'
      | 'upload_failed'
      | 'queued'
      | 'processing'
      | 'process_failed'
      | 'uploading_cdn'
      | 'cdn_failed'
      | 'completed'
      | 'cancelled';
    expectedIdLabel: string;
  }> = [
    { phase: 'ready', expectedIdLabel: 'Siap dikonversi' },
    { phase: 'uploading', expectedIdLabel: 'Sedang diunggah' },
    { phase: 'upload_failed', expectedIdLabel: 'Gagal mengunggah' },
    { phase: 'queued', expectedIdLabel: 'Dalam antrean' },
    { phase: 'processing', expectedIdLabel: 'Sedang diproses' },
    { phase: 'process_failed', expectedIdLabel: 'Gagal diproses' },
    { phase: 'uploading_cdn', expectedIdLabel: 'Mengunggah ke CDN' },
    { phase: 'cdn_failed', expectedIdLabel: 'Gagal unggah ke CDN' },
    { phase: 'completed', expectedIdLabel: 'Berhasil' },
    { phase: 'cancelled', expectedIdLabel: 'Dibatalkan' },
  ];
  for (const entry of phasesToCheck) {
    const p = resolveQueueItemPublicLifecycle(
      {
        status: entry.phase === 'completed' ? 'completed' : entry.phase === 'ready' ? 'ready' : 'converting',
        lifecyclePhase: entry.phase,
        progress: 40,
        uploadedBytes: 10 * 1024 * 1024,
        totalUploadBytes: 25 * 1024 * 1024,
        file: dummyFile,
      },
      undefined,
      'id'
    );
    assert.equal(p.label, entry.expectedIdLabel);
    assert.equal(/pool|standard-1|standard-2|standard-3|r2_input_key/i.test(`${p.label} ${p.detail || ''}`), false);
  }

  // 5. All 4 container Dockerfiles support streaming inputStreamUrl & outputStreamUrl (single PUT + multipart > 20 MiB)
  const containerDockerfiles = [
    'containers/motion-ffmpeg/Dockerfile',
    'containers/office-pdf/Dockerfile',
    'containers/media-raw-archive/Dockerfile',
    'containers/niche-ebook-vector-cad/Dockerfile',
  ];
  for (const relPath of containerDockerfiles) {
    const content = fs.readFileSync(path.resolve(relPath), 'utf8');
    assert.ok(content.includes('/api/v1/internal/r2-stream'), `${relPath} missing /api/v1/internal/r2-stream`);
    assert.ok(content.includes('downloadInputStreamToFile'), `${relPath} missing downloadInputStreamToFile`);
    assert.ok(content.includes('uploadOutputFileToR2Stream'), `${relPath} missing uploadOutputFileToR2Stream`);
  }
});

test('Zero-outbound-egress Direct Response Stream pipes Cloudflare Container output to R2 in 8 MiB chunks without full-file RAM buffering while preserving Azure r2-stream', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const { DIRECT_STREAM_PART_BYTES, streamReadableToR2Multipart } = await import('./r2MultipartAndStream');

  assert.equal(DIRECT_STREAM_PART_BYTES, 8 * 1024 * 1024);

  // 1. Large stream (21 MiB emitted in 64 KiB network chunks) -> chunked 8 MiB R2 multipart (3 parts: 8+8+5 MiB)
  const totalLargeBytes = 21 * 1024 * 1024;
  const chunkSize = 64 * 1024;
  const largeStream = new ReadableStream<Uint8Array>({
    start(controller) {
      let offset = 0;
      while (offset < totalLargeBytes) {
        const len = Math.min(chunkSize, totalLargeBytes - offset);
        const buf = new Uint8Array(len);
        buf.fill((offset / chunkSize) & 0xff);
        controller.enqueue(buf);
        offset += len;
      }
      controller.close();
    },
  });

  const uploadedPartSizes: number[] = [];
  let completedPartsCount = 0;
  let abortedCount = 0;
  let putCalls = 0;

  const mockBucket = {
    async put(_key: string, _val: unknown) {
      putCalls++;
    },
    async createMultipartUpload(key: string) {
      return {
        uploadId: 'mp-direct-1',
        key,
        async uploadPart(partNumber: number, value: Uint8Array | ArrayBuffer | ReadableStream<Uint8Array> | string) {
          const bytes = value instanceof Uint8Array ? value : new Uint8Array(0);
          uploadedPartSizes.push(bytes.byteLength);
          return { partNumber, etag: `etag-${partNumber}` };
        },
        async complete(parts: Array<{ partNumber: number; etag: string }>) {
          completedPartsCount = parts.length;
          return { key, etag: 'final-etag' };
        },
        async abort() {
          abortedCount++;
        },
      };
    },
  };

  const largeRes = await streamReadableToR2Multipart({
    bucket: mockBucket,
    r2Key: 'temp/outputs/vzc_big/video.mp4',
    stream: largeStream,
    customMetadata: { jobId: 'vzc_big' },
    partSizeBytes: DIRECT_STREAM_PART_BYTES,
    expectedBytes: totalLargeBytes,
  });

  assert.equal(largeRes.totalBytes, totalLargeBytes);
  assert.equal(largeRes.usedMultipart, true);
  assert.equal(largeRes.partsCount, 3);
  assert.deepEqual(uploadedPartSizes, [8 * 1024 * 1024, 8 * 1024 * 1024, 5 * 1024 * 1024]);
  assert.equal(completedPartsCount, 3);
  assert.equal(putCalls, 0);
  assert.equal(abortedCount, 0);
  // Peak buffered memory stays strictly bounded around 1 part (8 MiB), proving constant low Worker RAM << 128 MB
  assert.ok(
    largeRes.peakBufferedBytes <= DIRECT_STREAM_PART_BYTES + chunkSize,
    `Expected peak buffered bytes <= 8 MiB + 64 KiB, got ${largeRes.peakBufferedBytes}`
  );

  // 2. Small stream (< 8 MiB) -> single native R2 put with zero multipart overhead
  const smallBytes = new Uint8Array(512 * 1024);
  smallBytes.fill(0x42);
  let putPayloadSize = 0;
  const smallBucket = {
    async put(_key: string, val: Uint8Array | ArrayBuffer | ReadableStream<Uint8Array> | string) {
      putPayloadSize = val instanceof Uint8Array ? val.byteLength : 0;
    },
    async createMultipartUpload() {
      throw new Error('Should not start multipart for < 8 MiB stream');
    },
  };
  const smallStream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(smallBytes);
      controller.close();
    },
  });
  const smallRes = await streamReadableToR2Multipart({
    bucket: smallBucket,
    r2Key: 'temp/outputs/vzc_small/doc.pdf',
    stream: smallStream,
    partSizeBytes: DIRECT_STREAM_PART_BYTES,
    expectedBytes: smallBytes.byteLength,
  });
  assert.equal(smallRes.usedMultipart, false);
  assert.equal(smallRes.totalBytes, smallBytes.byteLength);
  assert.equal(putPayloadSize, smallBytes.byteLength);

  // 3. Truncated stream (container crashed mid-stream) -> must reject AND call multipart.abort() immediately
  let abortCalledOnTruncate = false;
  const truncBucket = {
    async put() {},
    async createMultipartUpload(key: string) {
      return {
        uploadId: 'mp-trunc',
        key,
        async uploadPart(partNumber: number) {
          return { partNumber, etag: `etag-${partNumber}` };
        },
        async complete() {
          throw new Error('Should not complete truncated stream');
        },
        async abort() {
          abortCalledOnTruncate = true;
        },
      };
    },
  };
  const truncStream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new Uint8Array(9 * 1024 * 1024));
      controller.close(); // Prematurely closed before 20 MiB expectedBytes
    },
  });
  await assert.rejects(
    () =>
      streamReadableToR2Multipart({
        bucket: truncBucket,
        r2Key: 'temp/outputs/vzc_trunc/out.mp4',
        stream: truncStream,
        partSizeBytes: DIRECT_STREAM_PART_BYTES,
        expectedBytes: 20 * 1024 * 1024,
      }),
    /terputus sebelum lengkap/i
  );
  assert.equal(abortCalledOnTruncate, true);

  // 4. Verify all 4 Dockerfiles implement zero-egress X-VZ-Direct-Stream + createReadStream pipeline + safe headersSent destroy
  const dockerfiles = [
    'containers/office-pdf/Dockerfile',
    'containers/media-raw-archive/Dockerfile',
    'containers/motion-ffmpeg/Dockerfile',
    'containers/niche-ebook-vector-cad/Dockerfile',
  ];
  for (const rel of dockerfiles) {
    const src = fs.readFileSync(path.resolve(rel), 'utf8');
    assert.ok(src.includes('createReadStream'), `${rel} missing createReadStream`);
    assert.ok(src.includes('directStreamResponse'), `${rel} missing directStreamResponse`);
    assert.ok(src.includes("'X-VZ-Direct-Stream': '1'"), `${rel} missing X-VZ-Direct-Stream header`);
    assert.ok(src.includes('if (res.headersSent)'), `${rel} missing res.headersSent stream error guard`);
  }

  // 5. Verify cloudflare/worker-convert.ts wires directStreamResponse for all 4 CF Containers while preserving Azure outputStreamUrl
  const workerSrc = fs.readFileSync(path.resolve('cloudflare/worker-convert.ts'), 'utf8');
  assert.ok(workerSrc.includes('persistContainerResponseToR2'), 'worker-convert.ts missing persistContainerResponseToR2');
  assert.ok(workerSrc.includes('streamReadableToR2Multipart'), 'worker-convert.ts missing streamReadableToR2Multipart');
  const directStreamMatches = workerSrc.match(/directStreamResponse:\s*true/g) || [];
  assert.equal(directStreamMatches.length, 4, 'Expected directStreamResponse: true on Media, Tier 2 (Office/Asset), Tier 4 (Niche), and Batch Merge CF container dispatchers');
  assert.ok(
    workerSrc.includes('invokeAzurePoolEndpoint') &&
      workerSrc.includes("outputStreamUrl: params.outputStreamUrl, presignedOutputUrl: params.outputStreamUrl"),
    'Azure Container Apps must preserve HTTPS outputStreamUrl (/api/v1/internal/r2-stream)'
  );
});

test('Akun VZ ES256 JWKS & VZACCOUNTS Service Binding verifier extracts dual-identity claims and enriches via /oauth/userinfo', async () => {
  const {
    doesDualIdentityOwnRecord,
    resetJwksCacheForTest,
  } = await import('./vzAuthVerify');

  resetJwksCacheForTest();

  // Generate real ECDSA P-256 (ES256) keypair matching accounts.vz.gay
  const keyPair = await crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' },
    true,
    ['sign', 'verify']
  );
  const pubJwk = await crypto.subtle.exportKey('jwk', keyPair.publicKey);
  const jwksPayload = {
    keys: [
      {
        ...pubJwk,
        kid: 'vzaccounts-es256-test-1',
        alg: 'ES256',
        use: 'sig',
      },
    ],
  };

  const b64url = (bytes: Uint8Array | string) => {
    const buf = typeof bytes === 'string' ? Buffer.from(bytes, 'utf8') : Buffer.from(bytes);
    return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  };
  const nowSec = Math.floor(Date.now() / 1000);
  const headerB64 = b64url(JSON.stringify({ alg: 'ES256', typ: 'JWT', kid: 'vzaccounts-es256-test-1' }));
  const payloadB64 = b64url(
    JSON.stringify({
      iss: 'https://accounts.vz.gay',
      sub: 'vz_user_2026_01',
      aud: 'vzconvert',
      scope: 'openid profile email',
      iat: nowSec - 10,
      exp: nowSec + 3600,
    })
  );
  const signingInput = new TextEncoder().encode(`${headerB64}.${payloadB64}`);
  const sigBuf = await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    keyPair.privateKey,
    signingInput
  );
  const jwt = `${headerB64}.${payloadB64}.${b64url(new Uint8Array(sigBuf))}`;

  let jwksBindingHit = 0;
  let userinfoBindingHit = 0;
  const mockVzAccountsBinding = {
    async fetch(input: RequestInfo | URL) {
      const url = String(input);
      if (url.endsWith('/.well-known/jwks.json')) {
        jwksBindingHit += 1;
        return new Response(JSON.stringify(jwksPayload), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.endsWith('/oauth/userinfo')) {
        userinfoBindingHit += 1;
        return new Response(
          JSON.stringify({
            sub: 'vz_user_2026_01',
            legacy_auth0_sub: 'auth0|legacy_old_sub',
            email: 'member@gmail.com',
            email_verified: true,
            vz_mail: 'member@vz.gay',
            username: 'membervz',
            name: 'Member VZ',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('Not found', { status: 404 });
    },
  };

  const session = await verifyVzAccountsBearerToken(`Bearer ${jwt}`, {
    accountsIssuer: 'https://accounts.vz.gay',
    vzAccountsBinding: mockVzAccountsBinding,
    allowLocalDevFallback: false,
  });

  assert.equal(jwksBindingHit, 1);
  assert.equal(userinfoBindingHit, 1);
  assert.equal(session.isAuthenticated, true);
  assert.equal(session.provider, 'vzaccounts');
  assert.equal(session.authMethod, 'vzaccounts-binding');
  assert.equal(session.sub, 'vz_user_2026_01');
  assert.equal(session.legacyAuth0Sub, 'auth0|legacy_old_sub');
  assert.equal(session.email, 'member@gmail.com');
  assert.equal(session.vzMail, 'member@vz.gay');
  assert.equal(session.username, 'membervz');

  // Dual-identity ownership matches new sub, legacy auth0 sub, primary email, or vzMail
  const sessionIdentity = {
    sub: session.sub,
    legacyAuth0Sub: session.legacyAuth0Sub,
    primaryEmail: session.email,
    vzMail: session.vzMail,
  };
  assert.equal(
    doesDualIdentityOwnRecord({ actorEmail: 'member@gmail.com' }, sessionIdentity),
    true
  );
  assert.equal(
    doesDualIdentityOwnRecord({ actorEmail: 'member@vz.gay' }, sessionIdentity),
    true
  );
  assert.equal(
    doesDualIdentityOwnRecord({ actorLegacySub: 'auth0|legacy_old_sub' }, sessionIdentity),
    true
  );
  assert.equal(
    doesDualIdentityOwnRecord({ actorSub: 'vz_user_2026_01' }, sessionIdentity),
    true
  );
  assert.equal(
    doesDualIdentityOwnRecord({ actorSub: 'other_user', actorEmail: 'stranger@vz.gay' }, sessionIdentity),
    false
  );
});

test('Internal GET /internal/v1/user-summary enforces STRICTLY READ-ONLY parameterized SELECT and returns dual-identity summary for myaccount.vz.gay', async () => {
  const {
    assertReadOnlyUserSelectSql,
    executeReadOnlyUserSummaryQuery,
  } = await import('./vzAuthVerify');

  // SQL read-only guard rejects any mutation or DDL statements
  assert.equal(assertReadOnlyUserSelectSql('DELETE FROM conversion_jobs WHERE id = ?').safe, false);
  assert.equal(assertReadOnlyUserSelectSql('UPDATE conversion_jobs SET status = ? WHERE id = ?').safe, false);
  assert.equal(assertReadOnlyUserSelectSql('INSERT INTO conversion_jobs (id) VALUES (?)').safe, false);
  assert.equal(assertReadOnlyUserSelectSql('ALTER TABLE conversion_jobs ADD COLUMN x TEXT').safe, false);
  assert.equal(
    assertReadOnlyUserSelectSql('SELECT * FROM conversion_jobs; DROP TABLE conversion_jobs').safe,
    false
  );
  assert.equal(assertReadOnlyUserSelectSql('SELECT COUNT(*) FROM conversion_jobs').safe, false); // missing WHERE

  // Valid parameterized SELECT ... WHERE ... passes guard
  assert.equal(
    assertReadOnlyUserSelectSql(
      'SELECT COUNT(*) AS total_jobs FROM conversion_jobs WHERE actor_sub = ? OR lower(actor_email) = ?'
    ).safe,
    true
  );

  // Execute against a mock D1 database that records every SQL statement and verifies zero writes
  const executedSqls: string[] = [];
  const executedParams: unknown[][] = [];
  const mockReadOnlyDb = {
    prepare(sql: string) {
      executedSqls.push(sql);
      return {
        bind(...values: unknown[]) {
          executedParams.push(values);
          return {
            async first<T>() {
              return {
                total_jobs: 14,
                completed_jobs: 12,
                active_jobs: 1,
                ocr_jobs: 4,
                last_activity_at: '2026-12-09T07:45:00.000Z',
              } as T;
            },
          };
        },
      };
    },
  };

  const summary = await executeReadOnlyUserSummaryQuery(mockReadOnlyDb, {
    sub: 'vz_user_2026_01',
    legacyAuth0Sub: 'auth0|old_user_1',
    primaryEmail: 'User@Gmail.com',
    vzMail: 'user@vz.gay',
  });

  assert.equal(executedSqls.length, 1);
  assert.match(executedSqls[0], /^\s*SELECT\b/i);
  assert.match(executedSqls[0], /\bWHERE\b/i);
  assert.equal(/\b(INSERT|UPDATE|DELETE|CREATE|ALTER|DROP|REPLACE)\b/i.test(executedSqls[0]), false);
  assert.deepEqual(executedParams[0], [
    'vz_user_2026_01',
    'auth0|old_user_1',
    'vz_user_2026_01',
    'auth0|old_user_1',
    'user@gmail.com',
    'user@vz.gay',
  ]);

  assert.equal(summary.ok, true);
  assert.equal(summary.serviceId, 'vzconvert');
  assert.equal(summary.status, 'active');
  assert.equal(summary.hasActivity, true);
  assert.equal(summary.itemCount, 14);
  assert.equal(summary.lastActivityAt, '2026-12-09T07:45:00.000Z');
  assert.ok(summary.headline.includes('14'));
  assert.ok(summary.highlights.length >= 2);
  assert.ok(summary.highlights.every((h) => h.label && h.labelId && h.labelEn && h.value));

  // Verify pre-migration fallback (when actor_sub column doesn't exist yet) still runs strictly read-only SELECT
  let callCount = 0;
  const legacySchemaDb = {
    prepare(sql: string) {
      assertReadOnlyUserSelectSql(sql);
      return {
        bind(..._values: unknown[]) {
          return {
            async first<T>() {
              callCount += 1;
              if (callCount === 1) {
                throw new Error('no such column: actor_sub');
              }
              return {
                total_jobs: 3,
                completed_jobs: 3,
                active_jobs: 0,
                ocr_jobs: 0,
                last_activity_at: '2026-11-20T10:00:00.000Z',
              } as T;
            },
          };
        },
      };
    },
  };

  const fallbackSummary = await executeReadOnlyUserSummaryQuery(legacySchemaDb, {
    sub: 'vz_user_2026_01',
    primaryEmail: 'legacy@gmail.com',
    vzMail: 'legacy@vz.gay',
  });
  assert.equal(fallbackSummary.ok, true);
  assert.equal(fallbackSummary.itemCount, 3);
  assert.equal(fallbackSummary.lastActivityAt, '2026-11-20T10:00:00.000Z');
});

test('Migration hygiene: @auth0/auth0-spa-js removed, header links to myaccount.vz.gay, and public UI is clean of vendor jargon', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');

  const pkg = JSON.parse(fs.readFileSync(path.resolve('package.json'), 'utf8')) as {
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
  };
  assert.equal(pkg.dependencies?.['@auth0/auth0-spa-js'], undefined);
  assert.equal(pkg.devDependencies?.['@auth0/auth0-spa-js'], undefined);

  const topBarSrc = fs.readFileSync(path.resolve('src/components/TopBar.tsx'), 'utf8');
  assert.ok(
    topBarSrc.includes('VZ_MYACCOUNT_URL') || topBarSrc.includes('https://myaccount.vz.gay'),
    'TopBar header must link profile to https://myaccount.vz.gay'
  );

  const publicUiFiles = [
    'src/components/TopBar.tsx',
    'src/components/Sidebar.tsx',
    'src/components/AuthSsoModal.tsx',
    'src/components/BrandFooter.tsx',
    'src/components/ConverterWorkspace.tsx',
    'src/components/UrlIngestPanel.tsx',
    'src/components/ShareDownloadView.tsx',
    'src/components/ShareLinkModal.tsx',
    'src/components/LegalAndReleaseView.tsx',
    'src/components/JobsHistoryView.tsx',
    'src/components/GuestClaimBanner.tsx',
    'src/components/LiveQueueStatusCard.tsx',
    'src/components/ChangelogView.tsx',
    'src/data/i18n.ts',
    'index.html',
  ];

  for (const rel of publicUiFiles) {
    const raw = fs.readFileSync(path.resolve(rel), 'utf8');
    // Strip JS/JSX comments so internal code comments aren't mistaken for rendered UI copy
    const withoutComments = raw
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\/\/[^\n]*/g, '');
    assert.equal(
      /\b(Cloudflare|Auth0|Galbay SSO)\b/i.test(withoutComments),
      false,
      `${rel} must not contain Cloudflare, Auth0, or Galbay SSO in public UI copy`
    );
    assert.equal(
      /\b(D1|R2)\b/.test(withoutComments),
      false,
      `${rel} must not expose internal D1 or R2 terms in public UI copy`
    );
  }
});

test('Dynamic tiered retention (1h lightweight vs 3h heavy/large) and instant permanent purge protect privacy and save R2 storage', async () => {
  const {
    formatRetentionDurationLabel,
    HEAVY_RETENTION_SECONDS,
    inferJobRetentionPolicy,
    LIGHTWEIGHT_RETENTION_SECONDS,
    resolveDynamicRetentionPolicy,
  } = await import('./retentionPolicy');
  const fs = await import('node:fs');
  const path = await import('node:path');

  // Lightweight documents, images, e-books, spreadsheets, code <= 25 MB get strict 1-hour retention
  for (const sample of [
    { sourceFormat: 'docx', targetFormat: 'pdf', sizeBytes: 2 * 1024 * 1024 },
    { sourceFormat: 'png', targetFormat: 'webp', sizeBytes: 4 * 1024 * 1024 },
    { sourceFormat: 'epub', targetFormat: 'pdf', sizeBytes: 8 * 1024 * 1024 },
    { sourceFormat: 'xlsx', targetFormat: 'csv', sizeBytes: 1 * 1024 * 1024 },
    { sourceFormat: 'svg', targetFormat: 'png', sizeBytes: 512 * 1024 },
  ]) {
    const policy = resolveDynamicRetentionPolicy(sample);
    assert.equal(policy.tier, 'lightweight_1h', `${sample.sourceFormat}->${sample.targetFormat} should be 1h`);
    assert.equal(policy.retentionSeconds, LIGHTWEIGHT_RETENTION_SECONDS);
    assert.equal(policy.retentionHours, 1);
  }

  // Heavy categories (video, audio, archives, RAW, CAD, VZ packages) get 3-hour retention
  for (const sample of [
    { sourceFormat: 'mp4', targetFormat: 'webm', sizeBytes: 12 * 1024 * 1024 },
    { sourceFormat: 'flac', targetFormat: 'mp3', sizeBytes: 10 * 1024 * 1024 },
    { sourceFormat: 'rar', targetFormat: 'zip', sizeBytes: 6 * 1024 * 1024 },
    { sourceFormat: 'cr3', targetFormat: 'jpg', sizeBytes: 18 * 1024 * 1024 },
    { sourceFormat: 'dwg', targetFormat: 'pdf', sizeBytes: 3 * 1024 * 1024 },
    { sourceFormat: 'vzdoc', targetFormat: 'pdf', sizeBytes: 500 * 1024 },
  ]) {
    const policy = resolveDynamicRetentionPolicy(sample);
    assert.equal(policy.tier, 'heavy_3h', `${sample.sourceFormat}->${sample.targetFormat} should be 3h`);
    assert.equal(policy.retentionSeconds, HEAVY_RETENTION_SECONDS);
    assert.equal(policy.retentionHours, 3);
  }

  // Any lightweight document > 25 MB is promoted to 3-hour retention for slower links
  const largePdf = resolveDynamicRetentionPolicy({
    sourceFormat: 'pdf',
    targetFormat: 'docx',
    sizeBytes: 32 * 1024 * 1024,
  });
  assert.equal(largePdf.tier, 'heavy_3h');
  assert.equal(largePdf.retentionSeconds, HEAVY_RETENTION_SECONDS);

  // Format labels localize cleanly
  assert.equal(formatRetentionDurationLabel(3600, 'id'), '1 jam');
  assert.equal(formatRetentionDurationLabel(3600, 'en'), '1 hour');
  assert.equal(formatRetentionDurationLabel(10800, 'id'), '3 jam');
  assert.equal(formatRetentionDurationLabel(10800, 'en'), '3 hours');

  // Job inference respects explicit retentionSeconds
  const inferred = inferJobRetentionPolicy({
    sourceFormat: 'docx',
    targetFormat: 'pdf',
    inputBytes: 1024 * 1024,
    retentionSeconds: 3600,
  });
  assert.equal(inferred.tier, 'lightweight_1h');
  assert.equal(inferred.retentionSeconds, 3600);

  // Verify UI exposes explicit "Hapus Permanen" / "Delete Now" controls and Worker cascades R2 + share purge
  const historySrc = fs.readFileSync(path.resolve('src/components/JobsHistoryView.tsx'), 'utf8');
  assert.ok(historySrc.includes('Hapus Permanen'), 'JobsHistoryView must include Hapus Permanen button');
  assert.ok(historySrc.includes('confirm-purge-job-'), 'JobsHistoryView must include inline purge confirmation');

  const workspaceSrc = fs.readFileSync(path.resolve('src/components/ConverterWorkspace.tsx'), 'utf8');
  assert.ok(workspaceSrc.includes('workspace-purge-now-'), 'ConverterWorkspace must include instant Delete Permanently button');

  const workerSrc = fs.readFileSync(path.resolve('cloudflare/worker-convert.ts'), 'utf8');
  assert.ok(workerSrc.includes('resolveDynamicRetentionPolicy'), 'Worker must compute tiered 1h/3h retention');
  assert.ok(workerSrc.includes("include: ['customMetadata']"), 'Worker Cron must sweep R2 using per-object customMetadata.expiresAt');
  assert.ok(workerSrc.includes('revokedShareCount'), 'Worker DELETE job endpoint must cascade revoke linked shared_files');
});

test('Signed vz_guest_sid cookie isolates guest conversion history strictly per browser and rejects tampering', async () => {
  const {
    GUEST_SESSION_COOKIE_NAME,
    buildClearGuestSessionCookieHeader,
    buildGuestSessionSetCookieHeader,
    canActorAccessConversionJob,
    createSignedGuestSessionCookieValue,
    extractVerifiedGuestSessionId,
    verifySignedGuestSessionCookieValue,
  } = await import('./vzAuthVerify');

  const secret = 'vz-guest-signing-secret-2026';
  const sidA = 'gsid_browser_alpha_123456';
  const sidB = 'gsid_browser_beta_789012';
  const { guestSessionId: createdSidA, cookieValue: cookieA } = await createSignedGuestSessionCookieValue(secret, sidA);

  assert.equal(createdSidA, sidA);
  assert.equal(await verifySignedGuestSessionCookieValue(cookieA, secret), sidA);
  // Tampered payload or signature must be rejected
  assert.equal(await verifySignedGuestSessionCookieValue(`${cookieA}0`, secret), null);
  assert.equal(await verifySignedGuestSessionCookieValue(cookieA, 'wrong-secret'), null);
  assert.equal(await verifySignedGuestSessionCookieValue('malformed-no-dot', secret), null);

  // Extract from Cookie header containing multiple cookies
  const parsedSid = await extractVerifiedGuestSessionId(
    `theme=dark; ${GUEST_SESSION_COOKIE_NAME}=${cookieA}; lang=id`,
    secret
  );
  assert.equal(parsedSid, sidA);
  assert.equal(await extractVerifiedGuestSessionId('theme=dark', secret), null);

  // Set-Cookie and Clear-Cookie security attributes for HTTPS vs local HTTP
  const httpsSetCookie = buildGuestSessionSetCookieHeader(cookieA, { isSecure: true });
  assert.ok(httpsSetCookie.includes('HttpOnly'));
  assert.ok(httpsSetCookie.includes('Secure'));
  assert.ok(httpsSetCookie.includes('SameSite=None'));
  assert.ok(httpsSetCookie.includes('Partitioned'));
  assert.ok(httpsSetCookie.includes('Path=/'));

  const httpSetCookie = buildGuestSessionSetCookieHeader(cookieA, { isSecure: false });
  assert.ok(httpSetCookie.includes('HttpOnly'));
  assert.ok(httpSetCookie.includes('SameSite=Lax'));
  assert.equal(httpSetCookie.includes('Secure'), false);

  const clearCookie = buildClearGuestSessionCookieHeader(true);
  assert.ok(clearCookie.includes(`${GUEST_SESSION_COOKIE_NAME}=;`));
  assert.ok(clearCookie.includes('Max-Age=0'));

  // Strict per-browser & per-account access matrix
  const guestSession = {
    isAuthenticated: false,
    isAdmin: false,
    provider: 'guest' as const,
    sub: null,
    legacyAuth0Sub: null,
    email: null,
    emailVerified: false,
    vzMail: null,
    verifiedEmails: [],
    legacyEmails: [],
    hasLegacyAuth0Link: false,
    username: null,
    name: null,
    picture: null,
    authMethod: 'guest' as const,
  };
  const memberSession = {
    ...guestSession,
    isAuthenticated: true,
    provider: 'vzaccounts' as const,
    sub: 'vz_usr_member_01',
    email: 'member@vz.gay',
    emailVerified: true,
    verifiedEmails: ['member@vz.gay'],
    authMethod: 'vzaccounts-jwks' as const,
  };

  const guestAJob = { sourceApp: 'portal', guestSessionId: sidA, actorSub: null, actorEmail: null };
  const guestBJob = { sourceApp: 'portal', guestSessionId: sidB, actorSub: null, actorEmail: null };
  const nonPortalJob = { sourceApp: 'desk', guestSessionId: sidA, actorSub: null, actorEmail: null };
  const unscopedLegacyNullJob = { sourceApp: 'portal', guestSessionId: null, actorSub: null, actorEmail: null };
  const memberJob = { sourceApp: 'portal', guestSessionId: null, actorSub: 'vz_usr_member_01', actorEmail: 'member@vz.gay' };

  // Guest A sees ONLY Guest A's portal job — never Guest B, never non-portal, never unscoped NULL rows, never Member's job
  assert.equal(canActorAccessConversionJob(guestAJob, guestSession, { isAdmin: false, guestSessionId: sidA }), true);
  assert.equal(canActorAccessConversionJob(guestBJob, guestSession, { isAdmin: false, guestSessionId: sidA }), false);
  assert.equal(canActorAccessConversionJob(nonPortalJob, guestSession, { isAdmin: false, guestSessionId: sidA }), false);
  assert.equal(canActorAccessConversionJob(unscopedLegacyNullJob, guestSession, { isAdmin: false, guestSessionId: sidA }), false);
  assert.equal(canActorAccessConversionJob(memberJob, guestSession, { isAdmin: false, guestSessionId: sidA }), false);

  // Unauthenticated caller with NO verified cookie sees nothing at all
  assert.equal(canActorAccessConversionJob(guestAJob, guestSession, { isAdmin: false, guestSessionId: null }), false);
  assert.equal(canActorAccessConversionJob(unscopedLegacyNullJob, guestSession, { isAdmin: false, guestSessionId: null }), false);

  // Authenticated member sees their own jobs, NOT unclaimed guest jobs until explicitly claimed
  assert.equal(canActorAccessConversionJob(memberJob, memberSession, { isAdmin: false, guestSessionId: sidA }), true);
  assert.equal(canActorAccessConversionJob(guestAJob, memberSession, { isAdmin: false, guestSessionId: sidA }), false);

  // Operator admin can inspect all jobs for support/moderation
  assert.equal(canActorAccessConversionJob(guestAJob, guestSession, { isAdmin: true, guestSessionId: null }), true);
  assert.equal(canActorAccessConversionJob(memberJob, guestSession, { isAdmin: true, guestSessionId: null }), true);
});

test('Legacy Auth0 recovery enriches via accounts.vz.gay /internal/v1/security/overview, blocks unverified emails, and revokes upstream OAuth tokens on logout', async () => {
  const {
    doesDualIdentityOwnRecord,
    resetJwksCacheForTest,
    revokeVzAccountsAccessToken,
  } = await import('./vzAuthVerify');

  resetJwksCacheForTest();

  const keyPair = await crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' },
    true,
    ['sign', 'verify']
  );
  const pubJwk = await crypto.subtle.exportKey('jwk', keyPair.publicKey);
  const jwksPayload = {
    keys: [{ ...pubJwk, kid: 'vz-legacy-test-key', alg: 'ES256', use: 'sig' }],
  };

  const b64url = (bytes: Uint8Array | string) => {
    const buf = typeof bytes === 'string' ? Buffer.from(bytes, 'utf8') : Buffer.from(bytes);
    return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  };
  const signCompactToken = async (sub: string) => {
    const nowSec = Math.floor(Date.now() / 1000);
    const headerB64 = b64url(JSON.stringify({ alg: 'ES256', typ: 'JWT', kid: 'vz-legacy-test-key' }));
    const payloadB64 = b64url(
      JSON.stringify({
        iss: 'https://accounts.vz.gay',
        sub,
        aud: 'vzconvert',
        scope: 'openid profile email',
        iat: nowSec - 5,
        exp: nowSec + 3600,
      })
    );
    const sigBuf = await crypto.subtle.sign(
      { name: 'ECDSA', hash: 'SHA-256' },
      keyPair.privateKey,
      new TextEncoder().encode(`${headerB64}.${payloadB64}`)
    );
    return `${headerB64}.${payloadB64}.${b64url(new Uint8Array(sigBuf))}`;
  };

  const tokenVerified = await signCompactToken('vz_migrated_user_42');
  const tokenUnverified = await signCompactToken('vz_unverified_user_99');

  let receivedInternalSecret: string | null = null;
  let receivedRevokeBody: string | null = null;

  const mockVzAccountsBinding = {
    async fetch(input: RequestInfo | URL, init?: RequestInit) {
      const url = String(input);
      if (url.endsWith('/.well-known/jwks.json')) {
        return new Response(JSON.stringify(jwksPayload), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.endsWith('/oauth/userinfo')) {
        const auth = new Headers(init?.headers).get('Authorization') || '';
        if (auth.includes(tokenUnverified)) {
          return new Response(
            JSON.stringify({
              sub: 'vz_unverified_user_99',
              preferred_username: 'unverified_attacker',
              email: 'victim@gmail.com',
              email_verified: false,
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response(
          JSON.stringify({
            sub: 'vz_migrated_user_42',
            preferred_username: 'nabhan_new',
            name: 'Nabhan VZ',
            email: 'nabhan.new@gmail.com',
            email_verified: true,
            vz_mail: 'nabhan_new@imy.li',
            vz_mail_activated: true,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.endsWith('/internal/v1/security/overview')) {
        receivedInternalSecret = new Headers(init?.headers).get('X-VZ-Internal-Secret');
        const body = JSON.parse(String(init?.body || '{}')) as { userId?: string };
        if (body.userId === 'vz_migrated_user_42') {
          return new Response(
            JSON.stringify({
              ok: true,
              user: {
                id: 'vz_migrated_user_42',
                email: 'nabhan.new@gmail.com',
                recovery_email: 'nabhan.recovery@gmail.com',
                recovery_email_verified: 1,
                vz_mail_activated: 1,
              },
              socialIdentities: [
                {
                  provider: 'auth0',
                  provider_user_id: 'auth0|65f0a1b2c3d4e5f6',
                  provider_email: 'nabhan.old.auth0@gmail.com',
                },
              ],
              retiredUsernames: [{ username: 'nabhan_old' }],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response(JSON.stringify({ ok: false }), { status: 404 });
      }
      if (url.endsWith('/oauth/revoke')) {
        receivedRevokeBody = String(init?.body || '');
        return new Response(JSON.stringify({ revoked: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response('Not found', { status: 404 });
    },
  };

  // 1. Migrated "Akun VZ Lama" user recovers legacy Auth0 sub, legacy Auth0 email, recovery email, and retired @imy.li alias
  const migratedSession = await verifyVzAccountsBearerToken(`Bearer ${tokenVerified}`, {
    accountsIssuer: 'https://accounts.vz.gay',
    vzAccountsBinding: mockVzAccountsBinding,
    internalRpcSecret: 'vz-shared-internal-rpc-secret',
    allowLocalDevFallback: false,
  });
  assert.equal(receivedInternalSecret, 'vz-shared-internal-rpc-secret');
  assert.equal(migratedSession.isAuthenticated, true);
  assert.equal(migratedSession.hasLegacyAuth0Link, true);
  assert.equal(migratedSession.legacyAuth0Sub, 'auth0|65f0a1b2c3d4e5f6');
  assert.ok(migratedSession.verifiedEmails?.includes('nabhan.old.auth0@gmail.com'));
  assert.ok(migratedSession.verifiedEmails?.includes('nabhan.recovery@gmail.com'));
  assert.ok(migratedSession.verifiedEmails?.includes('nabhan_old@imy.li'));

  const migratedIdentity = {
    sub: migratedSession.sub,
    legacyAuth0Sub: migratedSession.legacyAuth0Sub,
    primaryEmail: migratedSession.email,
    emailVerified: migratedSession.emailVerified,
    vzMail: migratedSession.vzMail,
    verifiedEmails: migratedSession.verifiedEmails,
  };
  assert.equal(
    doesDualIdentityOwnRecord({ actorSub: 'auth0|65f0a1b2c3d4e5f6', actorEmail: 'nabhan.old.auth0@gmail.com' }, migratedIdentity),
    true
  );
  assert.equal(
    doesDualIdentityOwnRecord({ actorEmail: 'nabhan_old@imy.li' }, migratedIdentity),
    true
  );

  // 2. Unverified email MUST NEVER claim or read another user's legacy jobs via email matching
  const unverifiedSession = await verifyVzAccountsBearerToken(`Bearer ${tokenUnverified}`, {
    accountsIssuer: 'https://accounts.vz.gay',
    vzAccountsBinding: mockVzAccountsBinding,
    internalRpcSecret: 'vz-shared-internal-rpc-secret',
    allowLocalDevFallback: false,
  });
  assert.equal(unverifiedSession.isAuthenticated, true);
  assert.equal(unverifiedSession.emailVerified, false);
  assert.equal(
    doesDualIdentityOwnRecord(
      { actorEmail: 'victim@gmail.com' },
      {
        sub: unverifiedSession.sub,
        primaryEmail: unverifiedSession.email,
        emailVerified: unverifiedSession.emailVerified,
        verifiedEmails: unverifiedSession.verifiedEmails,
      }
    ),
    false,
    'Unverified email must be blocked from matching historical records by email'
  );

  // 3. Logout revokes upstream OAuth access token via POST /oauth/revoke
  const revoked = await revokeVzAccountsAccessToken(`Bearer ${tokenVerified}`, {
    accountsIssuer: 'https://accounts.vz.gay',
    vzAccountsBinding: mockVzAccountsBinding,
  });
  assert.equal(revoked, true);
  assert.ok(String(receivedRevokeBody || '').includes(`token=${encodeURIComponent(tokenVerified)}`));
});

test('Reload session persistence: AES-256-GCM sealed HttpOnly vz_auth_session cookie round-trip, tamper rejection, header precedence, TTL clamping, and SameSite attributes', async () => {
  const {
    AUTH_SESSION_COOKIE_NAME,
    buildAuthSessionSetCookieHeader,
    buildClearAuthSessionCookieHeader,
    computeAuthCookieMaxAgeSeconds,
    resolveEffectiveAuthHeader,
    sealAuthSessionCookieValue,
    unsealAuthSessionCookieValue,
  } = await import('./vzAuthVerify');

  const secret = 'vz-auth-cookie-test-secret-2026';
  const rawToken = 'vz_test_access_token_eyJhbGciOiJSUzI1NiJ9.payload.sig';

  // 1. AES-256-GCM seal & unseal round-trip
  const sealed = await sealAuthSessionCookieValue(`Bearer ${rawToken}`, secret);
  assert.ok(sealed && sealed.startsWith('as1.'), 'Sealed cookie value must start with as1. prefix');
  assert.equal(sealed.includes(rawToken), false, 'Raw Bearer token must never appear plaintext in cookie');

  const unsealed = await unsealAuthSessionCookieValue(sealed, secret);
  assert.equal(unsealed, rawToken);

  // 2. Tamper & wrong-secret rejection
  assert.equal(await unsealAuthSessionCookieValue(`${sealed}X`, secret), null);
  assert.equal(await unsealAuthSessionCookieValue(sealed, 'wrong-secret'), null);
  assert.equal(await unsealAuthSessionCookieValue('bad.prefix.value', secret), null);

  // 3. Precedence: explicit Authorization header > sealed HttpOnly cookie > none
  const cookieHeader = `foo=bar; ${AUTH_SESSION_COOKIE_NAME}=${encodeURIComponent(sealed)}; baz=qux`;
  const fromCookie = await resolveEffectiveAuthHeader(null, cookieHeader, secret);
  assert.deepEqual(fromCookie, { authHeader: `Bearer ${rawToken}`, source: 'cookie' });

  const fromHeader = await resolveEffectiveAuthHeader('Bearer explicit_override_tok', cookieHeader, secret);
  assert.deepEqual(fromHeader, { authHeader: 'Bearer explicit_override_tok', source: 'header' });

  const fromNone = await resolveEffectiveAuthHeader(null, 'foo=bar', secret);
  assert.deepEqual(fromNone, { authHeader: null, source: 'none' });

  // 4. Max-Age clamping against JWT exp claim & local preview tokens
  const b64u = (obj: unknown) => Buffer.from(JSON.stringify(obj)).toString('base64url');
  const nowSec = 1_800_000_000;
  const jwtValid = `${b64u({ alg: 'RS256' })}.${b64u({ sub: 'vz_1', exp: nowSec + 1800 })}.sig`;
  const jwtExpired = `${b64u({ alg: 'RS256' })}.${b64u({ sub: 'vz_1', exp: nowSec - 10 })}.sig`;
  assert.equal(computeAuthCookieMaxAgeSeconds(jwtValid, nowSec), 1800);
  assert.equal(computeAuthCookieMaxAgeSeconds(jwtExpired, nowSec), 0);
  assert.equal(computeAuthCookieMaxAgeSeconds('Bearer vz-local-dev-preview', nowSec), 8 * 3600);

  // 5. Cookie flags per origin: convert.vz.gay uses SameSite=Lax; HTTPS preview iframe uses SameSite=None; Partitioned; localhost HTTP uses SameSite=Lax without Secure
  const prodCookie = buildAuthSessionSetCookieHeader(sealed, {
    isSecure: true,
    hostname: 'convert.vz.gay',
    maxAgeSeconds: 1800,
  });
  assert.ok(prodCookie.includes('HttpOnly'));
  assert.ok(prodCookie.includes('Secure'));
  assert.ok(prodCookie.includes('SameSite=Lax'));
  assert.equal(prodCookie.includes('Partitioned'), false);
  assert.ok(prodCookie.includes('Max-Age=1800'));

  const previewCookie = buildAuthSessionSetCookieHeader(sealed, {
    isSecure: true,
    hostname: 'ais-dev-demo.us-west1.run.app',
    maxAgeSeconds: 3600,
  });
  assert.ok(previewCookie.includes('HttpOnly'));
  assert.ok(previewCookie.includes('Secure'));
  assert.ok(previewCookie.includes('SameSite=None'));
  assert.ok(previewCookie.includes('Partitioned'));

  const localCookie = buildAuthSessionSetCookieHeader(sealed, {
    isSecure: false,
    hostname: 'localhost',
    maxAgeSeconds: 3600,
  });
  assert.ok(localCookie.includes('HttpOnly'));
  assert.ok(localCookie.includes('SameSite=Lax'));
  assert.equal(localCookie.includes('Secure'), false);

  const clearProd = buildClearAuthSessionCookieHeader({ isSecure: true, hostname: 'convert.vz.gay' });
  assert.ok(clearProd.includes(`${AUTH_SESSION_COOKIE_NAME}=`));
  assert.ok(clearProd.includes('Max-Age=0'));
  assert.ok(clearProd.includes('SameSite=Lax'));
});




