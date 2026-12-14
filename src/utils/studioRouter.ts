/**
 * VZ Media Studio — Multi-Host & Multi-Slug Pure SPA Router
 *
 * Maps both production Cloudflare Worker zone routes (studio.vz.gay, photo.vz.gay, media.vz.gay)
 * and local development preview URLs into deterministic UI presets & deep slugs without Next.js.
 */
import type { ResolvedStudioRoute, StudioUiPreset } from '../types/studio';
import { resolveStudioRouteSeo } from './byosDocsSeoAndGenerator';

export function normalizeSlugSegment(raw: string | undefined | null): string | null {
  if (!raw) return null;
  const cleaned = decodeURIComponent(raw)
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 64);
  return cleaned || null;
}

export function generateProjectSlug(prefix: 'design' | 'video' | 'mix' | 'board' | 'photo' | 'voice'): string {
  const rand = Math.random().toString(36).slice(2, 8);
  const stamp = Date.now().toString(36).slice(-4);
  return `${prefix}-${stamp}${rand}`;
}

export function resolveStudioRoute(params: {
  hostname: string;
  pathname: string;
  presetHint?: string | null;
}): ResolvedStudioRoute {
  const host = (params.hostname || '').trim().toLowerCase().replace(/:\d+$/, '');
  const rawPath = (params.pathname || '/').replace(/\/+$/, '') || '/';
  const segments = rawPath.split('/').filter(Boolean);
  const first = (segments[0] || '').toLowerCase();
  const second = segments[1] || '';
  const third = segments[2] || '';

  const isPhotoHost =
    host === 'photo.vz.gay' ||
    host === 'photos.vz.gay' ||
    host.startsWith('vzphotos.') ||
    params.presetHint === 'photo';

  const isMediaHost =
    host === 'media.vz.gay' ||
    host.startsWith('vzmedia.') ||
    params.presetHint === 'media';

  // 1. Headless media.vz.gay surface
  if (isMediaHost || first === 'media') {
    const token = isMediaHost
      ? first === 'p' || first === 'o'
        ? normalizeSlugSegment(second)
        : normalizeSlugSegment(first)
      : normalizeSlugSegment(third || second);

    return {
      preset: 'media-headless',
      worker: 'vzmedia',
      surface: 'media',
      slug: token,
      subPath: rawPath,
      isStandalonePhotoHost: false,
      canonicalDomain: 'media.vz.gay',
    };
  }

  // 2. Standalone VZ Photo surface (photo.vz.gay/* OR /photo/* in unified dev preview)
  if (isPhotoHost || first === 'photo' || first === 'photos') {
    const photoSegs = isPhotoHost ? segments : segments.slice(1);
    const p0 = (photoSegs[0] || '').toLowerCase();
    const p1 = photoSegs[1] || '';

    let preset: StudioUiPreset = 'photo-explore';
    let slug: string | null = null;

    if (p0 === 'p' || p0 === 'pin' || p0 === 'item') {
      preset = 'photo-detail';
      slug = normalizeSlugSegment(p1);
    } else if (p0 === 'board' || p0 === 'boards') {
      preset = 'photo-boards';
      slug = normalizeSlugSegment(p1);
    } else if (p0 === 'search' || p0 === 'discover') {
      preset = 'photo-search';
      slug = normalizeSlugSegment(p1);
    } else if (p0 === 'upload' || p0 === 'host') {
      preset = 'photo-upload';
      slug = null;
    } else if (p0 && p0 !== 'explore') {
      // Treat /photo/:slug as direct photo slug view for clean short links
      preset = 'photo-detail';
      slug = normalizeSlugSegment(p0);
    }

    return {
      preset,
      worker: 'vzphotos',
      surface: 'photo',
      slug,
      subPath: rawPath,
      isStandalonePhotoHost: true,
      canonicalDomain: 'photo.vz.gay',
    };
  }

  // 3. VZ Studio Multi-Worker Family (studio.vz.gay/* & studios.vz.gay/* subpaths)
  const isMultimediaWorkerDev = host.startsWith('vzstudio-multimedia.');
  const isDesignWorkerDev = host.startsWith('vzstudio-design.');
  const isMixerWorkerDev = host.startsWith('vzstudio-mixer.');

  if (
    isMultimediaWorkerDev ||
    first === 'multimedia' ||
    first === 'video-editor' ||
    params.presetHint === 'multimedia'
  ) {
    return {
      preset: 'studio-multimedia',
      worker: 'vzstudio-multimedia',
      surface: 'studio',
      slug: normalizeSlugSegment(first === 'multimedia' || first === 'video-editor' ? second : first),
      subPath: rawPath,
      isStandalonePhotoHost: false,
      canonicalDomain: 'studio.vz.gay',
    };
  }

  if (
    isDesignWorkerDev ||
    first === 'design' ||
    first === 'canvas' ||
    params.presetHint === 'design'
  ) {
    return {
      preset: 'studio-design',
      worker: 'vzstudio-design',
      surface: 'studio',
      slug: normalizeSlugSegment(first === 'design' || first === 'canvas' ? second : first),
      subPath: rawPath,
      isStandalonePhotoHost: false,
      canonicalDomain: 'studio.vz.gay',
    };
  }

  if (
    isMixerWorkerDev ||
    first === 'mixer' ||
    first === 'dj' ||
    params.presetHint === 'mixer'
  ) {
    return {
      preset: 'studio-mixer',
      worker: 'vzstudio-mixer',
      surface: 'studio',
      slug: normalizeSlugSegment(first === 'mixer' || first === 'dj' ? second : first),
      subPath: rawPath,
      isStandalonePhotoHost: false,
      canonicalDomain: 'studio.vz.gay',
    };
  }

  if (first === 'voice' || first === 'subtitle' || first === 'tts' || first === 'dubbing') {
    return {
      preset: 'studio-voice',
      worker: 'vzstudio',
      surface: 'studio',
      slug: normalizeSlugSegment(second),
      subPath: rawPath,
      isStandalonePhotoHost: false,
      canonicalDomain: 'studio.vz.gay',
    };
  }

  if (first === 'storage' || first === 'cloud') {
    return {
      preset: 'studio-storage',
      worker: 'vzstudio',
      surface: 'studio',
      slug: normalizeSlugSegment(second),
      subPath: rawPath,
      isStandalonePhotoHost: false,
      canonicalDomain: 'studio.vz.gay',
    };
  }

  if (first === 'docs' || first === 'panduan') {
    return {
      preset: 'studio-docs',
      worker: 'vzstudio',
      surface: 'studio',
      slug: normalizeSlugSegment(second),
      subPath: rawPath,
      isStandalonePhotoHost: false,
      canonicalDomain: 'studio.vz.gay',
    };
  }

  return {
    preset: 'studio-hub',
    worker: 'vzstudio',
    surface: 'studio',
    slug: normalizeSlugSegment(first),
    subPath: rawPath,
    isStandalonePhotoHost: false,
    canonicalDomain: 'studio.vz.gay',
  };
}

export function buildPhotoPath(
  subRoute: 'explore' | 'boards' | 'search' | 'upload' | 'detail',
  slug?: string | null,
  isNativePhotoHost = false
): string {
  const prefix = isNativePhotoHost ? '' : '/photo';
  switch (subRoute) {
    case 'boards':
      return slug ? `${prefix}/board/${encodeURIComponent(slug)}` : `${prefix}/boards`;
    case 'search':
      return `${prefix}/search`;
    case 'upload':
      return `${prefix}/upload`;
    case 'detail':
      return slug ? `${prefix}/p/${encodeURIComponent(slug)}` : prefix || '/';
    default:
      return prefix || '/';
  }
}

export function resolveDocumentTitleForRoute(route: ResolvedStudioRoute, lang: 'id' | 'en'): string {
  const isId = lang === 'id';
  switch (route.preset) {
    case 'studio-multimedia':
      return isId
        ? `Studio Multimedia${route.slug ? ` · ${route.slug}` : ''} — VZ Studio`
        : `Multimedia Studio${route.slug ? ` · ${route.slug}` : ''} — VZ Studio`;
    case 'studio-design':
      return isId
        ? `Studio Desain & Foto${route.slug ? ` · ${route.slug}` : ''} — VZ Studio`
        : `Design & Photo Studio${route.slug ? ` · ${route.slug}` : ''} — VZ Studio`;
    case 'studio-mixer':
      return isId
        ? `Studio Mixer & DJ${route.slug ? ` · ${route.slug}` : ''} — VZ Studio`
        : `Audio Mixer & DJ Studio${route.slug ? ` · ${route.slug}` : ''} — VZ Studio`;
    case 'studio-voice':
      return isId
        ? `Studio Suara & CC${route.slug ? ` · ${route.slug}` : ''} — VZ Studio`
        : `Voice & CC Studio${route.slug ? ` · ${route.slug}` : ''} — VZ Studio`;
    case 'studio-storage':
      return isId ? 'Penyimpanan Cloud Saya — VZ Studio' : 'My Cloud Storage — VZ Studio';
    case 'studio-docs':
      return resolveStudioRouteSeo(route.slug ? `/docs/${route.slug}` : '/docs', lang).title;
    case 'photo-boards':
      return isId ? 'Papan Inspirasi — VZ Photo' : 'Inspiration Boards — VZ Photo';
    case 'photo-search':
      return isId ? 'Cari Foto Web — VZ Photo' : 'Web Photo Search — VZ Photo';
    case 'photo-upload':
      return isId ? 'Unggah & Hosting Gambar — VZ Photo' : 'Upload & Image Host — VZ Photo';
    case 'photo-detail':
      return isId
        ? `Galeri Foto${route.slug ? ` · ${route.slug}` : ''} — VZ Photo`
        : `Photo View${route.slug ? ` · ${route.slug}` : ''} — VZ Photo`;
    case 'photo-explore':
      return isId
        ? 'VZ Photo — Papan Inspirasi Visual & Hosting Gambar Publik'
        : 'VZ Photo — Visual Discovery Boards & Public Image Hosting';
    case 'media-headless':
      return 'VZ Media — Pratinjau Media Sementara';
    default:
      return isId
        ? 'VZ Studio — Studio Editing Video, Desain Foto & Audio Online'
        : 'VZ Studio — Online Video, Photo Design & Audio Studio';
  }
}
