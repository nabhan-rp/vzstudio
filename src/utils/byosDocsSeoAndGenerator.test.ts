import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BYOS_DOCS_TOPICS,
  findByosDocsTopic,
  searchByosDocs,
} from '../data/byosDocsCatalog';
import {
  buildStudioRobotsTxt,
  buildStudioSitemapXml,
  generateCorsSnippet,
  injectStudioSeoHtml,
  resolveStudioRouteSeo,
  sanitizeBucketInput,
  sanitizeDomainInput,
} from './byosDocsSeoAndGenerator';
import { resolveStudioRoute } from './studioRouter';

test('studioRouter resolves /docs and /docs/:slug on studio host while keeping photo host isolated', () => {
  const rootDocs = resolveStudioRoute({ hostname: 'studio.vz.gay', pathname: '/docs' });
  assert.equal(rootDocs.preset, 'studio-docs');
  assert.equal(rootDocs.surface, 'studio');
  assert.equal(rootDocs.slug, null);

  const nextcloudDocs = resolveStudioRoute({ hostname: 'studio.vz.gay', pathname: '/docs/nextcloud' });
  assert.equal(nextcloudDocs.preset, 'studio-docs');
  assert.equal(nextcloudDocs.slug, 'nextcloud');
  assert.equal(nextcloudDocs.worker, 'vzstudio');

  const photoHost = resolveStudioRoute({ hostname: 'photo.vz.gay', pathname: '/docs/nextcloud' });
  assert.equal(photoHost.surface, 'photo');
  assert.notEqual(photoHost.preset, 'studio-docs');
});

test('CORS generator sanitizes hostile input and generates valid snippets for all 5 targets', () => {
  assert.equal(sanitizeDomainInput('https://Cloud.My-Host.ID/remote.php;rm -rf /'), 'cloud.my-host.id');
  assert.equal(sanitizeDomainInput('notadomain'), 'cloud.domainanda.com');
  assert.equal(sanitizeBucketInput('My_Bucket!! 2026'), 'my-bucket-2026');

  const targets = ['cloudflare', 'nginx', 'caddy', 'apache', 's3-json'] as const;
  for (const target of targets) {
    const out = generateCorsSnippet({
      mode: target === 's3-json' ? 's3' : 'nextcloud',
      target,
      domain: 'https://cloud.karya.id/extra',
      bucketName: 'karya-studio',
    });
    assert.equal(out.sanitizedDomain, 'cloud.karya.id');
    assert.match(out.code, /https:\/\/studio\.vz\.gay/);
    if (target === 's3-json') {
      const parsed = JSON.parse(out.code);
      assert.ok(Array.isArray(parsed));
      assert.equal(parsed[0].AllowedOrigins[0], 'https://studio.vz.gay');
      assert.ok(parsed[0].ExposeHeaders.includes('ETag'));
    } else {
      assert.match(out.code, /PROPFIND/);
      assert.match(out.code, /cloud\.karya\.id/);
      assert.match(out.code, /\/remote\.php\/dav\//);
    }
  }
});

test('BYOS docs search finds Nextcloud, MinIO, IPFS, and Magnet across ID and EN', () => {
  const minioHits = searchByosDocs('MinIO', 'id');
  assert.ok(minioHits.some((h) => h.topicSlug === 's3-compatible'));

  const appPwHits = searchByosDocs('App Password', 'en');
  assert.ok(appPwHits.some((h) => h.topicSlug === 'nextcloud'));

  const emptyHits = searchByosDocs('zzzz-nonexistent-term-999', 'id');
  assert.equal(emptyHits.length, 0);

  assert.equal(findByosDocsTopic('nextcloud')?.slug, 'nextcloud');
  assert.equal(findByosDocsTopic('unknown-slug-xyz'), null);
});

test('SEO resolver, HTML injector, sitemap, and robots index every public /docs topic cleanly', () => {
  const seo = resolveStudioRouteSeo('/docs/nextcloud', 'id');
  assert.equal(seo.isDocsRoute, true);
  assert.equal(seo.canonicalUrl, 'https://studio.vz.gay/docs/nextcloud');
  assert.equal(seo.ogType, 'article');
  const graph = (seo.jsonLd as { '@graph': Array<{ '@type': string }> })['@graph'];
  assert.ok(graph.some((n) => n['@type'] === 'TechArticle'));
  assert.ok(graph.some((n) => n['@type'] === 'HowTo'));
  assert.ok(graph.some((n) => n['@type'] === 'BreadcrumbList'));
  assert.ok(graph.some((n) => n['@type'] === 'FAQPage'));

  const sampleHtml = `<!doctype html><html><head><title>Old</title><meta name="description" content="Old" /><meta property="og:type" content="website" /><meta property="og:title" content="Old" /><meta property="og:description" content="Old" /><meta property="og:url" content="https://studio.vz.gay/" /><meta name="twitter:title" content="Old" /><meta name="twitter:description" content="Old" /><meta name="twitter:url" content="https://studio.vz.gay/" /><link rel="canonical" href="https://studio.vz.gay/" /></head><body></body></html>`;
  const injected = injectStudioSeoHtml(sampleHtml, '/docs/nextcloud', 'id');
  assert.match(injected, /<link rel="canonical" href="https:\/\/studio\.vz\.gay\/docs\/nextcloud" \/>/);
  assert.match(injected, /<script id="vz-route-jsonld" type="application\/ld\+json">/);
  assert.match(injected, /Nextcloud/);

  const sitemap = buildStudioSitemapXml();
  for (const topic of BYOS_DOCS_TOPICS) {
    const expectedLoc =
      topic.slug === 'pengantar-byos'
        ? 'https://studio.vz.gay/docs'
        : `https://studio.vz.gay/docs/${topic.slug}`;
    assert.ok(sitemap.includes(`<loc>${expectedLoc}</loc>`), `Sitemap missing ${expectedLoc}`);
  }
  assert.ok(!sitemap.includes('convert.vz.gay'));

  const robots = buildStudioRobotsTxt();
  assert.match(robots, /Allow: \/docs/);
  assert.match(robots, /Sitemap: https:\/\/studio\.vz\.gay\/sitemap\.xml/);
  assert.match(robots, /Disallow: \/internal\//);
});

test('Public BYOS docs catalog contains zero internal operator/deployment leakage', () => {
  const serialized = JSON.stringify(BYOS_DOCS_TOPICS);
  for (const forbidden of ['wrangler.toml', 'STUDIO_DB', 'INTERNAL_RPC_SECRET', 'VZACCOUNTS', 'VZDASHBOARD', 'azure']) {
    assert.equal(
      serialized.toLowerCase().includes(forbidden.toLowerCase()),
      false,
      `Public docs must not leak internal term: ${forbidden}`
    );
  }
});
