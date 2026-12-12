import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildPhotoPath,
  normalizeSlugSegment,
  resolveDocumentTitleForRoute,
  resolveStudioRoute,
} from './studioRouter';

test('resolves all 6 Cloudflare Worker hosts & multi-slug paths accurately', () => {
  const hub = resolveStudioRoute({ hostname: 'studio.vz.gay', pathname: '/' });
  assert.equal(hub.worker, 'vzstudio');
  assert.equal(hub.preset, 'studio-hub');
  assert.equal(hub.surface, 'studio');

  const multi = resolveStudioRoute({ hostname: 'studio.vz.gay', pathname: '/multimedia/promo-q4' });
  assert.equal(multi.worker, 'vzstudio-multimedia');
  assert.equal(multi.preset, 'studio-multimedia');
  assert.equal(multi.slug, 'promo-q4');

  const design = resolveStudioRoute({ hostname: 'studio.vz.gay', pathname: '/design/poster-2026' });
  assert.equal(design.worker, 'vzstudio-design');
  assert.equal(design.preset, 'studio-design');
  assert.equal(design.slug, 'poster-2026');

  const mixer = resolveStudioRoute({ hostname: 'studio.vz.gay', pathname: '/mixer/live-set-01' });
  assert.equal(mixer.worker, 'vzstudio-mixer');
  assert.equal(mixer.preset, 'studio-mixer');
  assert.equal(mixer.slug, 'live-set-01');

  const media = resolveStudioRoute({ hostname: 'media.vz.gay', pathname: '/p/abc123token' });
  assert.equal(media.worker, 'vzmedia');
  assert.equal(media.preset, 'media-headless');
  assert.equal(media.surface, 'media');
  assert.equal(media.slug, 'abc123token');

  const photoRoot = resolveStudioRoute({ hostname: 'photo.vz.gay', pathname: '/' });
  assert.equal(photoRoot.worker, 'vzphotos');
  assert.equal(photoRoot.preset, 'photo-explore');
  assert.equal(photoRoot.surface, 'photo');
  assert.equal(photoRoot.isStandalonePhotoHost, true);

  const photosAlias = resolveStudioRoute({ hostname: 'photos.vz.gay', pathname: '/board/arsitektur' });
  assert.equal(photosAlias.worker, 'vzphotos');
  assert.equal(photosAlias.preset, 'photo-boards');
  assert.equal(photosAlias.slug, 'arsitektur');
});

test('supports standalone VZ Photo sub-slug routing on localhost preview host', () => {
  const search = resolveStudioRoute({ hostname: 'localhost', pathname: '/photo/search' });
  assert.equal(search.surface, 'photo');
  assert.equal(search.preset, 'photo-search');

  const detail = resolveStudioRoute({ hostname: 'localhost', pathname: '/photo/p/fajar-kaldera-bromo' });
  assert.equal(detail.surface, 'photo');
  assert.equal(detail.preset, 'photo-detail');
  assert.equal(detail.slug, 'fajar-kaldera-bromo');

  assert.equal(buildPhotoPath('detail', 'sunset-01', true), '/p/sunset-01');
  assert.equal(buildPhotoPath('detail', 'sunset-01', false), '/photo/p/sunset-01');
});

test('sanitizes slugs and produces clean titles', () => {
  assert.equal(normalizeSlugSegment('  My Project!! 2026  '), 'My-Project-2026');
  const r = resolveStudioRoute({ hostname: 'studio.vz.gay', pathname: '/design/hero-banner' });
  assert.match(resolveDocumentTitleForRoute(r, 'id'), /hero-banner/);
});
