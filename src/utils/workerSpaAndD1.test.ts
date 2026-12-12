import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  CONVERSION_JOBS_D1_MIGRATIONS,
  computeMissingD1Migrations,
  isSpaHtmlNavigationRoute,
  needsSpaShellFallback,
} from './workerSpaRouting';

test('SPA fallback triggers for direct /s/<token> links (new tab / QR / curl), SPA views, and SEO pairs including compound .tar.gz', () => {
  // Active or expired share links returning empty 404 or non-HTML from Cloudflare Assets MUST fall back to SPA root `/`
  assert.equal(
    needsSpaShellFallback({
      method: 'GET',
      pathname: '/s/qdqlYx4li1VrehM2wqCVSw',
      assetStatus: 404,
      assetContentType: '',
    }),
    true
  );
  assert.equal(
    needsSpaShellFallback({
      method: 'HEAD',
      pathname: '/s/qdqlYx4li1VrehM2wqCVSw',
      assetStatus: 404,
      assetContentType: '',
    }),
    true
  );
  assert.equal(
    needsSpaShellFallback({
      method: 'GET',
      pathname: '/s/qdqlYx4li1VrehM2wqCVSw',
      assetStatus: 200,
      assetContentType: '',
    }),
    true
  );
  // Already-valid HTML share response does not need redundant fallback fetch
  assert.equal(
    needsSpaShellFallback({
      method: 'GET',
      pathname: '/s/qdqlYx4li1VrehM2wqCVSw',
      assetStatus: 200,
      assetContentType: 'text/html; charset=utf-8',
    }),
    false
  );

  // Direct SPA routes & dynamic SEO format-pair routes (including compound .tar.gz!)
  for (const route of ['/changelog', '/jobs', '/pdf-studio', '/vz-package', '/docx-ke-pdf', '/zip-ke-tar.gz']) {
    assert.equal(isSpaHtmlNavigationRoute('GET', route), true, `${route} must be recognized as SPA route`);
    assert.equal(
      needsSpaShellFallback({
        method: 'GET',
        pathname: route,
        assetStatus: 404,
        assetContentType: '',
      }),
      true,
      `${route} 404 must trigger SPA shell fallback`
    );
  }

  // Genuine missing static files, /api/*, and /internal/* endpoints must NOT fall back to SPA HTML
  for (const nonSpa of [
    '/api/v1/shares/qdqlYx4li1VrehM2wqCVSw',
    '/internal/v1/user-summary',
    '/assets/missing.js',
    '/assets/missing.png',
    '/robots.txt',
  ]) {
    assert.equal(
      needsSpaShellFallback({
        method: 'GET',
        pathname: nonSpa,
        assetStatus: 404,
        assetContentType: '',
      }),
      false,
      `${nonSpa} must keep its real 404 response`
    );
  }
});

test('computeMissingD1Migrations executes zero ALTER TABLE queries when all columns already exist (zero d1_run ERROR noise)', () => {
  const fullColumns = [
    'id',
    'source_app',
    'ocr_enabled',
    'ocr_language',
    'expires_at',
    'priority_tier',
    'pool_key',
    'assigned_slot',
    'actor_sub',
    'actor_legacy_sub',
    'source_sha256',
    'guest_session_id',
  ];
  assert.deepEqual(computeMissingD1Migrations(fullColumns), []);

  // Legacy DB missing the multi-slot queue, dual-identity, source hash & guest isolation columns
  const legacyColumns = ['id', 'ocr_enabled', 'ocr_language', 'expires_at'];
  const missing = computeMissingD1Migrations(legacyColumns);
  assert.deepEqual(
    missing.map((m) => m.column),
    ['priority_tier', 'pool_key', 'assigned_slot', 'actor_sub', 'actor_legacy_sub', 'source_sha256', 'guest_session_id']
  );

  // Fallback when PRAGMA returns null/empty
  assert.equal(computeMissingD1Migrations(null).length, CONVERSION_JOBS_D1_MIGRATIONS.length);
});

test('wrangler.toml, cloudflare/worker-convert.ts, and vite.config.ts wire SPA fallback, VZACCOUNTS Service Binding, PRAGMA D1 check, and aistudio precache ignore', () => {
  const wranglerToml = fs.readFileSync(path.resolve(process.cwd(), 'wrangler.toml'), 'utf-8');
  assert.match(wranglerToml, /not_found_handling\s*=\s*"single-page-application"/);
  assert.match(wranglerToml, /global_fetch_strictly_public/);
  assert.match(wranglerToml, /\n\[\[services\]\]\nbinding\s*=\s*"VZACCOUNTS"\nservice\s*=\s*"vzaccounts"/);

  const workerTs = fs.readFileSync(path.resolve(process.cwd(), 'cloudflare/worker-convert.ts'), 'utf-8');
  assert.match(workerTs, /PRAGMA table_info\(conversion_jobs\)/);
  assert.match(workerTs, /needsSpaShellFallback/);

  const viteCfg = fs.readFileSync(path.resolve(process.cwd(), 'vite.config.ts'), 'utf-8');
  assert.match(viteCfg, /globIgnores:\s*\[[^\]]*assets\/aistudio/);
});
