/**
 * VZ Media Studio — Express API & Real-Time WebSocket Collaboration Hub
 *
 * Mirrors all 6 Cloudflare Workers locally on port 3000:
 * - Real-time WebSocket collaboration rooms (`/ws/collab`, matching `StudioCollabRoomDO`)
 * - Headless temp media preview gateway (`/media/p/:token`, `/api/v1/media/temp-upload`)
 * - Upcoming `video.vz.gay` PeerTube-serverless handoff API (`/api/v1/video/capabilities`, `/api/v1/video/handoff`)
 * - VZ Photo public image hosting, boards/pins CRUD, and multi-source Internet Photo Search API
 *   (Pinterest discovery + Wikimedia Commons + Openverse + VZ Photo Community) with SSRF guard.
 */
import crypto from 'node:crypto';
import type { Server as HttpServer } from 'node:http';
import type { Express, Request, Response } from 'express';
import { INITIAL_PHOTO_BOARDS, INITIAL_VZ_PHOTOS, STUDIO_MEDIA_ASSETS } from '../data/studioCatalog';
import type {
  PhotoBoard,
  PhotoItem,
  PhotoSearchSource,
  StudioAutosaveEnvelope,
  StudioAutosaveRevisionSummary,
  VzVideoHandoffRequest,
} from '../types/studio';
import { buildVzVideoHandoffManifest } from './studioEngines';
import {
  buildVzStudioCloudEnvelope,
  normalizeAutosaveKind,
  normalizeAutosaveSlug,
  validateStudioAutosavePayload,
} from './studioAutosaveEngine';
import { MemoryCowVersionStore } from './cowMemoryStore';
import {
  mountCollabServerAndWebSockets,
  type CollabServerAuthOptions,
} from './studioCollabServer';
import { mountStudioVoiceExpressRoutes } from './studioVoiceExpressRoutes';
import { isProductionAccessEnforced, type StudioFeatureId } from './accessPolicy';
import {
  enforceProductionApiGuard,
  extractClientIpFromHeaders,
  extractTurnstileTokenFromRequest,
  resolveTurnstileSiteKey,
} from './turnstileServerGuard';

interface TempMediaEntry {
  token: string;
  buffer: Buffer;
  mimeType: string;
  fileName: string;
  createdAt: number;
  expiresAt: number;
}

const MAX_TEMP_UPLOAD_BYTES = 15 * 1024 * 1024; // 15 MB per local dev upload
const TEMP_TTL_MS = 3 * 60 * 60 * 1000; // 3 hours

const ALLOWED_IMAGE_MIMES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/avif',
  'image/gif',
  'image/svg+xml',
  'video/webm',
  'video/mp4',
  'audio/wav',
  'audio/mpeg',
]);

// Curated visual web index (including Pinterest visual inspiration entries) so search works reliably
// even in offline/rate-limited sandboxes, combined with live Wikimedia Commons & Openverse queries!
const CURATED_WEB_PHOTO_INDEX: PhotoItem[] = [
  {
    id: 'pin-arch-minimal-1',
    slug: 'pinterest-minimalist-tropical-courtyard',
    title: 'Minimalist Concrete Courtyard & Sunlight Study',
    description: 'Architectural light-and-shadow composition curated from Pinterest Architecture Boards.',
    imageUrl: STUDIO_MEDIA_ASSETS.archBrutalist,
    thumbnailUrl: STUDIO_MEDIA_ASSETS.archBrutalist,
    width: 1200,
    height: 1600,
    format: 'JPG',
    sizeBytes: 518_440,
    category: 'Arsitektur',
    tags: ['architecture', 'arsitektur', 'concrete', 'beton', 'minimalist', 'pinterest', 'interior', 'design'],
    authorName: 'Studio Arch Pin',
    authorHandle: 'pinterest.com/archminimal',
    source: 'pinterest',
    sourcePageUrl: 'https://www.pinterest.com/search/pins/?q=minimalist%20tropical%20concrete%20architecture',
    exifSummary: 'Curated Pin · 3:4 Portrait',
    dominantColor: '#9EA89D',
    likes: 1840,
    saves: 920,
    createdAt: '2026-12-09T10:00:00Z',
  },
  {
    id: 'pin-coffee-aesthetic-2',
    slug: 'pinterest-morning-pourover-editorial',
    title: 'Specialty Pour-Over Coffee Table Aesthetic',
    description: 'Warm morning light café styling and ceramic dripper composition from Pinterest Food & Styling.',
    imageUrl: STUDIO_MEDIA_ASSETS.culinaryCoffee,
    thumbnailUrl: STUDIO_MEDIA_ASSETS.culinaryCoffee,
    width: 1600,
    height: 1200,
    format: 'JPG',
    sizeBytes: 472_900,
    category: 'Kuliner',
    tags: ['coffee', 'kopi', 'cafe', 'aesthetic', 'pinterest', 'food', 'kuliner', 'morning'],
    authorName: 'Brew Editorial Pins',
    authorHandle: 'pinterest.com/breweditorial',
    source: 'pinterest',
    sourcePageUrl: 'https://www.pinterest.com/search/pins/?q=pour%20over%20coffee%20aesthetic',
    exifSummary: 'Curated Pin · 4:3 Editorial',
    dominantColor: '#3B4248',
    likes: 2310,
    saves: 1450,
    createdAt: '2026-12-09T12:30:00Z',
  },
  {
    id: 'pin-rain-alley-3',
    slug: 'pinterest-rainy-night-street-cinematography',
    title: 'Rainy Night Urban Street Color Palette',
    description: 'Amber-and-cobalt wet street reflections pinned for film color grading & poster moodboards.',
    imageUrl: STUDIO_MEDIA_ASSETS.streetRain,
    thumbnailUrl: STUDIO_MEDIA_ASSETS.streetRain,
    width: 1200,
    height: 1600,
    format: 'JPG',
    sizeBytes: 589_310,
    category: 'Jalanan',
    tags: ['street', 'jalanan', 'night', 'malam', 'rain', 'hujan', 'cinema', 'pinterest', 'moodboard'],
    authorName: 'Cinema Moodboards',
    authorHandle: 'pinterest.com/cinemamood',
    source: 'pinterest',
    sourcePageUrl: 'https://www.pinterest.com/search/pins/?q=rainy%20night%20street%20photography',
    exifSummary: 'Curated Pin · 3:4 Moodboard',
    dominantColor: '#2B3A55',
    likes: 3120,
    saves: 2180,
    createdAt: '2026-12-10T16:15:00Z',
  },
  {
    id: 'pin-ceramic-4',
    slug: 'pinterest-wabi-sabi-ceramic-decor',
    title: 'Wabi-Sabi Ceramic & Travertine Plinth',
    description: 'Neutral plaster textures and handcrafted stoneware styling from Pinterest Interior Boards.',
    imageUrl: STUDIO_MEDIA_ASSETS.ceramicStilllife,
    thumbnailUrl: STUDIO_MEDIA_ASSETS.ceramicStilllife,
    width: 1400,
    height: 1400,
    format: 'JPG',
    sizeBytes: 394_800,
    category: 'Interior',
    tags: ['ceramic', 'keramik', 'minimalist', 'interior', 'botanical', 'pinterest', 'studio', 'stilllife'],
    authorName: 'Neutral Home Curations',
    authorHandle: 'pinterest.com/neutralhome',
    source: 'pinterest',
    sourcePageUrl: 'https://www.pinterest.com/search/pins/?q=minimalist%20ceramic%20vase%20travertine',
    exifSummary: 'Curated Pin · 1:1 Square',
    dominantColor: '#D6CFC4',
    likes: 1590,
    saves: 1120,
    createdAt: '2026-12-10T18:00:00Z',
  },
  {
    id: 'pin-volcano-5',
    slug: 'pinterest-indonesia-bromo-sunrise-landscape',
    title: 'Volcanic Sea of Mist Sunrise — East Java',
    description: 'Golden-hour mountain mist cinematography & travel wallpaper inspiration.',
    imageUrl: STUDIO_MEDIA_ASSETS.bromoDawn,
    thumbnailUrl: STUDIO_MEDIA_ASSETS.bromoDawn,
    width: 1920,
    height: 1080,
    format: 'JPG',
    sizeBytes: 642_120,
    category: 'Lanskap',
    tags: ['nature', 'alam', 'mountain', 'gunung', 'bromo', 'indonesia', 'sunrise', 'landscape', 'pinterest'],
    authorName: 'Nusantara Visuals',
    authorHandle: 'pinterest.com/nusantaravisuals',
    source: 'pinterest',
    sourcePageUrl: 'https://www.pinterest.com/search/pins/?q=mount%20bromo%20sunrise%20landscape',
    exifSummary: 'Curated Pin · 16:9 Widescreen',
    dominantColor: '#D98A4E',
    likes: 4250,
    saves: 2940,
    createdAt: '2026-12-11T05:00:00Z',
  },
  {
    id: 'pin-vinyl-6',
    slug: 'pinterest-analog-dj-turntable-setup',
    title: 'Analog Turntable & Matte Black DJ Desk',
    description: 'Studio desk lighting and vinyl deck inspiration for music producers and DJs.',
    imageUrl: STUDIO_MEDIA_ASSETS.vinylTurntable,
    thumbnailUrl: STUDIO_MEDIA_ASSETS.vinylTurntable,
    width: 1600,
    height: 1200,
    format: 'JPG',
    sizeBytes: 511_200,
    category: 'Musik',
    tags: ['vinyl', 'dj', 'music', 'musik', 'turntable', 'audio', 'studio', 'pinterest'],
    authorName: 'Analog Sound Archive',
    authorHandle: 'pinterest.com/analogsound',
    source: 'pinterest',
    sourcePageUrl: 'https://www.pinterest.com/search/pins/?q=dj%20turntable%20vinyl%20aesthetic',
    exifSummary: 'Curated Pin · 4:3 Studio',
    dominantColor: '#1E2126',
    likes: 1970,
    saves: 880,
    createdAt: '2026-12-11T19:00:00Z',
  },
];

function isSafeRemoteImageUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    return (
      host.endsWith('.wikimedia.org') ||
      host.endsWith('.openverse.org') ||
      host.endsWith('.staticflickr.com') ||
      host.endsWith('.pinimg.com') ||
      host.endsWith('.vz.gay')
    );
  } catch {
    return false;
  }
}

async function queryWikimediaPhotos(query: string, limit = 8): Promise<PhotoItem[]> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3500);
    const apiUrl = new URL('https://commons.wikimedia.org/w/api.php');
    apiUrl.searchParams.set('action', 'query');
    apiUrl.searchParams.set('generator', 'search');
    apiUrl.searchParams.set('gsrnamespace', '6');
    apiUrl.searchParams.set('gsrsearch', `${query} filetype:bitmap`);
    apiUrl.searchParams.set('gsrlimit', String(limit));
    apiUrl.searchParams.set('prop', 'imageinfo');
    apiUrl.searchParams.set('iiprop', 'url|size|mime');
    apiUrl.searchParams.set('iiurlwidth', '960');
    apiUrl.searchParams.set('format', 'json');

    const res = await fetch(apiUrl.toString(), {
      signal: controller.signal,
      headers: { 'User-Agent': 'VZPhotoSearch/1.0 (https://photo.vz.gay)' },
    });
    clearTimeout(timer);
    if (!res.ok) return [];

    const json = (await res.json()) as {
      query?: {
        pages?: Record<
          string,
          {
            pageid: number;
            title: string;
            imageinfo?: Array<{
              url?: string;
              thumburl?: string;
              width?: number;
              height?: number;
              size?: number;
              mime?: string;
              descriptionurl?: string;
            }>;
          }
        >;
      };
    };

    const pages = Object.values(json.query?.pages || {});
    const out: PhotoItem[] = [];
    for (const p of pages) {
      const info = p.imageinfo?.[0];
      const imgUrl = info?.thumburl || info?.url || '';
      if (!imgUrl || !isSafeRemoteImageUrl(imgUrl)) continue;
      if (!/^image\/(jpeg|png|webp)$/i.test(info?.mime || '')) continue;
      const cleanTitle = p.title.replace(/^File:/i, '').replace(/\.[^.]+$/, '').replace(/_/g, ' ').slice(0, 80);
      out.push({
        id: `wiki-${p.pageid}`,
        slug: `wiki-${p.pageid}`,
        title: cleanTitle || query,
        description: `Arsip foto terbuka Wikimedia Commons untuk pencarian "${query}".`,
        imageUrl: imgUrl,
        thumbnailUrl: imgUrl,
        width: info?.width || 960,
        height: info?.height || 720,
        format: info?.mime?.includes('png') ? 'PNG' : 'JPG',
        sizeBytes: info?.size || 240_000,
        category: 'Wikimedia',
        tags: [query.toLowerCase(), 'wikimedia', 'open-license'],
        authorName: 'Wikimedia Commons',
        authorHandle: 'commons.wikimedia.org',
        source: 'wikimedia',
        sourcePageUrl: info?.descriptionurl,
        dominantColor: '#334155',
        likes: 42,
        saves: 19,
        createdAt: new Date().toISOString(),
      });
    }
    return out;
  } catch {
    return [];
  }
}

async function queryOpenversePhotos(query: string, limit = 8): Promise<PhotoItem[]> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3500);
    const apiUrl = new URL('https://api.openverse.org/v1/images/');
    apiUrl.searchParams.set('q', query);
    apiUrl.searchParams.set('page_size', String(limit));
    const res = await fetch(apiUrl.toString(), {
      signal: controller.signal,
      headers: { Accept: 'application/json', 'User-Agent': 'VZPhotoSearch/1.0 (https://photo.vz.gay)' },
    });
    clearTimeout(timer);
    if (!res.ok) return [];
    const json = (await res.json()) as {
      results?: Array<{
        id: string;
        title?: string;
        url?: string;
        thumbnail?: string;
        width?: number;
        height?: number;
        creator?: string;
        foreign_landing_url?: string;
        license?: string;
      }>;
    };

    const out: PhotoItem[] = [];
    for (const item of json.results || []) {
      const candidate = item.thumbnail || item.url || '';
      if (!candidate || !isSafeRemoteImageUrl(candidate)) continue;
      out.push({
        id: `ov-${item.id.slice(0, 12)}`,
        slug: `ov-${item.id.slice(0, 12)}`,
        title: (item.title || query).slice(0, 80),
        description: `Foto Creative Commons (${(item.license || 'CC').toUpperCase()}) melalui Openverse.`,
        imageUrl: candidate,
        thumbnailUrl: candidate,
        width: item.width || 1000,
        height: item.height || 750,
        format: 'JPG',
        sizeBytes: 280_000,
        category: 'Openverse',
        tags: [query.toLowerCase(), 'openverse', item.license || 'cc'],
        authorName: item.creator || 'Openverse Creator',
        authorHandle: 'openverse.org',
        source: 'openverse',
        sourcePageUrl: item.foreign_landing_url,
        dominantColor: '#475569',
        likes: 64,
        saves: 31,
        createdAt: new Date().toISOString(),
      });
    }
    return out;
  } catch {
    return [];
  }
}

export function mountStudioBackendAndWebSockets(
  app: Express,
  httpServer: HttpServer,
  collabAuthOptions?: CollabServerAuthOptions
): void {
  const tempMediaStore = new Map<string, TempMediaEntry>();
  const photoStore: PhotoItem[] = [...INITIAL_VZ_PHOTOS];
  const boardStore: PhotoBoard[] = [...INITIAL_PHOTO_BOARDS];

  // Periodic cleanup of expired ephemeral media buffers (3-hour max TTL)
  const cleanupTimer = setInterval(() => {
    const now = Date.now();
    for (const [token, entry] of tempMediaStore.entries()) {
      if (entry.expiresAt <= now) {
        tempMediaStore.delete(token);
      }
    }
  }, 60_000);
  cleanupTimer.unref?.();

  // ── 0. Access-Level Policy Probe & Production Guard Parity (100% open on localhost/preview) ──
  app.get('/api/v1/access/policy', (req: Request, res: Response) => {
    const reqHost = String(req.headers['x-forwarded-host'] || req.headers.host || 'localhost');
    res.setHeader('Cache-Control', 'private, no-store');
    res.json({
      ok: true,
      enforced: isProductionAccessEnforced(reqHost),
      turnstileSiteKey: resolveTurnstileSiteKey({
        TURNSTILE_SITE_KEY: process.env.TURNSTILE_SITE_KEY || process.env.VITE_TURNSTILE_SITE_KEY,
      }),
      isAuthenticated: false,
      quotaRemaining: null,
      quotaLimit: null,
    });
  });

  app.use('/api/v1', async (req: Request, res: Response, next) => {
    const reqHost = String(req.headers['x-forwarded-host'] || req.headers.host || 'localhost');
    // Fast-path open bypass in local / sandbox / preview environments
    if (!isProductionAccessEnforced(reqHost)) {
      next();
      return;
    }
    const path = req.path.replace(/\/+$/, '');
    let featureId: StudioFeatureId | null = null;
    if (req.method === 'POST' && path === '/voice/tts') featureId = 'voice_tts';
    else if (req.method === 'POST' && path === '/voice/transcribe') featureId = 'voice_stt';
    else if (req.method === 'POST' && path === '/voice/subtitles/translate') featureId = 'voice_translate';
    else if (req.method === 'POST' && path === '/voice/subtitles/burn') featureId = 'voice_burn';
    else if (req.method === 'PUT' && /^\/studio\/projects\/[^/]+\/[^/]+\/autosave$/.test(path)) featureId = 'cloud_autosave';
    else if (req.method === 'POST' && path === '/video/handoff') featureId = 'video_handoff';
    else if (req.method === 'POST' && path === '/media/temp-upload') featureId = 'media_temp_upload';
    else if (req.method === 'POST' && path === '/photos') featureId = 'photo_upload';
    else if (req.method !== 'GET' && path.startsWith('/photos')) featureId = 'photo_boards_write';
    else if (req.method === 'GET' && path === '/photos/search') featureId = 'photo_search';
    else if (req.method !== 'GET' && path.startsWith('/collab')) featureId = 'collab_realtime';

    if (!featureId) {
      next();
      return;
    }

    const authHeader = String(req.headers.authorization || '').trim();
    const guard = await enforceProductionApiGuard({
      featureId,
      requestHostname: reqHost,
      clientIp: extractClientIpFromHeaders(req.headers as Record<string, string | string[] | undefined>),
      isAuthenticated: authHeader.startsWith('Bearer ') && authHeader.length > 16,
      userSub: null,
      turnstileToken: extractTurnstileTokenFromRequest(
        req.headers as Record<string, string | string[] | undefined>,
        (req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : null)
      ),
      internalSecretHeader: String(req.headers['x-vz-internal-secret'] || ''),
      serviceCallerHeader: String(req.headers['x-vz-service-caller'] || ''),
      env: {
        TURNSTILE_SITE_KEY: process.env.TURNSTILE_SITE_KEY,
        TURNSTILE_SECRET_KEY: process.env.TURNSTILE_SECRET_KEY || process.env.TURNSTILE_SECRET,
        TURNSTILE_EXPECTED_HOSTNAMES: process.env.TURNSTILE_EXPECTED_HOSTNAMES,
        INTERNAL_RPC_SECRET: process.env.INTERNAL_RPC_SECRET,
      },
    });
    if (!guard.allowed) {
      res.status(guard.status).json({
        ok: false,
        error: guard.error,
        loginRequired: Boolean(guard.loginRequired),
        turnstileRequired: Boolean(guard.turnstileRequired),
        turnstileAction: guard.turnstileAction,
      });
      return;
    }
    next();
  });

  // ── 1. Real-Time Collaborative WebSocket Server + User Role & Role Link APIs ──
  mountCollabServerAndWebSockets(app, httpServer, collabAuthOptions);

  // ── 1a. Multi-Language Voice (STT, Subtitle/CC, Translation, TTS & Burn-In) APIs ──
  mountStudioVoiceExpressRoutes(app);

  // ── 1b. `.vzstudio` CoW Cloud Autosave & Revision History APIs (Express parity) ──
  const studioCowStore = new MemoryCowVersionStore('studio');
  const photoCowStore = new MemoryCowVersionStore('photo');
  const studioHeads = new Map<string, StudioAutosaveEnvelope>();

  // Seed baseline v1 CoW snapshots for initial photo boards
  for (const b of INITIAL_PHOTO_BOARDS) {
    void photoCowStore.commit({
      entityKey: `board:${b.id}`,
      entityKind: 'board',
      payload: b as unknown as Record<string, unknown>,
      actorSub: null,
      actorName: 'Kurator VZ',
      summaryNote: 'Versi awal papan',
      nowIso: b.updatedAt,
    });
  }

  app.get('/api/v1/studio/projects/:kind/:slug/autosave', (req: Request, res: Response) => {
    const kind = normalizeAutosaveKind(String(req.params.kind || ''));
    if (!kind) {
      res.status(400).json({ ok: false, error: 'Jenis studio tidak valid.' });
      return;
    }
    const slug = normalizeAutosaveSlug(String(req.params.slug || ''));
    const key = `${kind}:${slug}`;
    const head = studioHeads.get(key);
    res.setHeader('Cache-Control', 'private, no-store');
    if (!head) {
      res.json({ ok: true, found: false, envelope: null, revisions: [] });
      return;
    }
    const history = studioCowStore.listRevisionsAndStats(key, 40);
    res.json({
      ok: true,
      found: true,
      envelope: head,
      revisions: history.revisions,
      storageStats: history.storageStats,
    });
  });

  app.put('/api/v1/studio/projects/:kind/:slug/autosave', async (req: Request, res: Response) => {
    const origin = req.headers.origin;
    const host = req.get('host');
    if (origin && host) {
      try {
        if (new URL(origin).host.toLowerCase() !== host.toLowerCase()) {
          res.status(403).json({ ok: false, error: 'Origin permintaan tidak cocok.' });
          return;
        }
      } catch {
        res.status(403).json({ ok: false, error: 'Header Origin tidak valid.' });
        return;
      }
    }

    const kind = normalizeAutosaveKind(String(req.params.kind || ''));
    if (!kind) {
      res.status(400).json({ ok: false, error: 'Jenis studio tidak valid.' });
      return;
    }
    const slug = normalizeAutosaveSlug(String(req.params.slug || ''));
    const body = req.body as {
      title?: string;
      state?: Record<string, unknown>;
      summaryNote?: string;
      isNamedSnapshot?: boolean;
      actorName?: string;
    } | null;

    const validation = validateStudioAutosavePayload(kind, body?.state);
    if (!validation.valid || !body?.state) {
      res.status(400).json({ ok: false, error: validation.reason || 'Payload proyek tidak valid.' });
      return;
    }

    const key = `${kind}:${slug}`;
    const isNamed = Boolean(body.isNamedSnapshot);
    const nowIso = new Date().toISOString();
    const actorName = String(body.actorName || 'Kreator VZ').trim().slice(0, 64) || 'Kreator VZ';
    const title = String(body.title || slug).trim().slice(0, 120) || slug;
    const summaryNote = String(body.summaryNote || '').trim().slice(0, 96) || (isNamed ? 'Snapshot Manual' : 'Autosave');
    const isRestore = summaryNote.toLowerCase().startsWith('pulihkan');

    res.setHeader('Cache-Control', 'private, no-store');

    const committed = await studioCowStore.commit({
      entityKey: key,
      entityKind: kind,
      payload: body.state,
      actorSub: null,
      actorName,
      summaryNote,
      isNamedSnapshot: isNamed,
      isRestore,
      nowIso,
    });

    const revRow = committed.revisionRow;
    const envelope = buildVzStudioCloudEnvelope({
      studioKind: kind,
      projectSlug: slug,
      title,
      revision: revRow.revision,
      payloadHash: revRow.baseBlobHash,
      sizeBytes: revRow.logicalFullBytes || validation.sizeBytes,
      savedAt: revRow.createdAt,
      actorName,
      state: body.state,
    });
    studioHeads.set(key, envelope);

    res.json({
      ok: true,
      deduped: committed.deduped,
      coalesced: committed.coalesced,
      revision: revRow.revision,
      payloadHash: revRow.baseBlobHash,
      sizeBytes: revRow.logicalFullBytes || validation.sizeBytes,
      savedAt: revRow.createdAt,
      revisions: committed.revisions,
      storageStats: committed.storageStats,
    });
  });

  app.get('/api/v1/studio/projects/:kind/:slug/autosave/revisions/:rev', async (req: Request, res: Response) => {
    const kind = normalizeAutosaveKind(String(req.params.kind || ''));
    if (!kind) {
      res.status(400).json({ ok: false, error: 'Jenis studio tidak valid.' });
      return;
    }
    const slug = normalizeAutosaveSlug(String(req.params.slug || ''));
    const revNum = Number.parseInt(String(req.params.rev || ''), 10);
    if (!Number.isFinite(revNum) || revNum < 1) {
      res.status(400).json({ ok: false, error: 'Nomor revisi tidak valid.' });
      return;
    }
    const key = `${kind}:${slug}`;
    res.setHeader('Cache-Control', 'private, no-store');
    const rec = await studioCowStore.reconstruct<Record<string, unknown>>(key, revNum);
    if (!rec) {
      res.status(404).json({ ok: false, error: 'Revisi snapshot tidak ditemukan.' });
      return;
    }
    const head = studioHeads.get(key);
    const envelope = buildVzStudioCloudEnvelope({
      studioKind: kind,
      projectSlug: slug,
      title: head?.title || slug,
      revision: rec.revisionRow.revision,
      payloadHash: rec.revisionRow.baseBlobHash,
      sizeBytes: rec.revisionRow.logicalFullBytes,
      savedAt: rec.revisionRow.createdAt,
      actorName: rec.revisionRow.actorName,
      state: rec.payload,
    });
    res.json({ ok: true, envelope });
  });

  // ── 2. Headless `media.vz.gay/*` Temp Media Preview & Handoff APIs ──────────
  app.get('/api/v1/media/health', (_req: Request, res: Response) => {
    const r2CdnBase = (process.env.R2_CDN_URL || 'https://studio.vz.cdn.jajanserver.biz.id').replace(/\/+$/, '');
    res.json({
      ok: true,
      service: 'vzmedia',
      domain: 'media.vz.gay',
      r2CdnUrl: r2CdnBase,
      ui: false,
      activeTempObjects: tempMediaStore.size,
      retentionHours: 3,
    });
  });

  app.post('/api/v1/media/temp-upload', (req: Request, res: Response) => {
    const body = req.body as {
      dataUrl?: string;
      fileName?: string;
      mimeType?: string;
    };
    if (!body?.dataUrl || typeof body.dataUrl !== 'string') {
      res.status(400).json({ ok: false, error: 'dataUrl is required' });
      return;
    }

    const match = body.dataUrl.match(/^data:([a-z0-9.+-]+\/[a-z0-9.+-]+);base64,([A-Za-z0-9+/=]+)$/i);
    if (!match) {
      res.status(400).json({ ok: false, error: 'Invalid base64 media dataUrl' });
      return;
    }

    const mimeType = match[1].toLowerCase();
    if (!ALLOWED_IMAGE_MIMES.has(mimeType)) {
      res.status(415).json({ ok: false, error: `Unsupported media MIME type: ${mimeType}` });
      return;
    }

    const buffer = Buffer.from(match[2], 'base64');
    if (buffer.byteLength === 0 || buffer.byteLength > MAX_TEMP_UPLOAD_BYTES) {
      res.status(413).json({ ok: false, error: 'Media payload exceeds temporary preview limit (15 MB)' });
      return;
    }

    const token = crypto.randomBytes(9).toString('base64url');
    const now = Date.now();
    const safeFileName = (body.fileName || `media-${token}`).replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 80);

    tempMediaStore.set(token, {
      token,
      buffer,
      mimeType,
      fileName: safeFileName,
      createdAt: now,
      expiresAt: now + TEMP_TTL_MS,
    });

    const origin = `${req.protocol}://${req.get('host')}`;
    const r2CdnBase = (process.env.R2_CDN_URL || 'https://studio.vz.cdn.jajanserver.biz.id').replace(/\/+$/, '');
    res.status(201).json({
      ok: true,
      token,
      previewUrl: `${origin}/media/p/${token}`,
      canonicalMediaUrl: `https://media.vz.gay/p/${token}`,
      r2CdnUrl: `${r2CdnBase}/temp/${token}`,
      mimeType,
      sizeBytes: buffer.byteLength,
      expiresAt: new Date(now + TEMP_TTL_MS).toISOString(),
    });
  });

  app.get('/media/p/:token', (req: Request, res: Response) => {
    const token = String(req.params.token || '');
    if (!/^[a-zA-Z0-9_-]{6,64}$/.test(token)) {
      res.status(400).json({ ok: false, error: 'Invalid media token' });
      return;
    }
    const entry = tempMediaStore.get(token);
    if (!entry || entry.expiresAt <= Date.now()) {
      tempMediaStore.delete(token);
      res.status(404).json({ ok: false, error: 'Media sementara tidak ditemukan atau telah kedaluwarsa' });
      return;
    }
    res.setHeader('Content-Type', entry.mimeType);
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-VZ-Media-Retention', 'ephemeral-3h');
    res.send(entry.buffer);
  });

  // ── 3. Upcoming VZ Video (`video.vz.gay` PeerTube Serverless) API Contract ──
  app.get('/api/v1/video/capabilities', (_req: Request, res: Response) => {
    res.json({
      ok: true,
      service: 'vzvideo',
      domain: 'video.vz.gay',
      status: 'coming_soon_api_ready',
      supportedStorages: ['r2-byos', 'nostr-blossom', 'ipfs', 'odysee-lbry', 'hls-custom'],
      protocols: ['ActivityPub', 'Nostr NIP-71', 'Blossom NIP-96', 'HLS'],
    });
  });

  app.post('/api/v1/video/handoff', (req: Request, res: Response) => {
    const body = req.body as Partial<VzVideoHandoffRequest> | undefined;
    if (!body?.title || !body?.sourceProjectSlug) {
      res.status(400).json({ ok: false, error: 'Judul video dan slug proyek wajib diisi.' });
      return;
    }
    const manifest = buildVzVideoHandoffManifest({
      title: String(body.title),
      description: String(body.description || ''),
      sourceProjectSlug: String(body.sourceProjectSlug),
      mediaPreviewUrl: body.mediaPreviewUrl ? String(body.mediaPreviewUrl) : undefined,
      storageBackend: body.storageBackend || 'r2-byos',
      storageTargetUri: body.storageTargetUri ? String(body.storageTargetUri) : undefined,
      aspectRatio: String(body.aspectRatio || '16:9'),
      durationSec: Number(body.durationSec || 10),
      tags: Array.isArray(body.tags) ? body.tags.map(String) : [],
    });
    res.status(201).json(manifest);
  });

  // ── 4. VZ Photo (`photo.vz.gay`) Gallery, Image Hosting, Boards & Web Search
  app.get('/api/v1/photos', (req: Request, res: Response) => {
    const category = String(req.query.category || '').trim().toLowerCase();
    const filtered = category && category !== 'semua' && category !== 'all'
      ? photoStore.filter((p) => p.category.toLowerCase() === category)
      : photoStore;
    res.json({ ok: true, items: filtered, total: filtered.length });
  });

  app.post('/api/v1/photos', (req: Request, res: Response) => {
    const body = req.body as {
      title?: string;
      description?: string;
      category?: string;
      tags?: string[];
      dataUrl?: string;
      width?: number;
      height?: number;
      format?: 'JPG' | 'PNG' | 'WEBP' | 'AVIF';
      authorName?: string;
    };

    if (!body?.dataUrl || typeof body.dataUrl !== 'string') {
      res.status(400).json({ ok: false, error: 'Berkas gambar (dataUrl) wajib disertakan.' });
      return;
    }

    const match = body.dataUrl.match(/^data:(image\/(?:png|jpeg|webp|avif|gif));base64,([A-Za-z0-9+/=]+)$/i);
    if (!match) {
      res.status(400).json({ ok: false, error: 'Format gambar harus PNG, JPG, WebP, AVIF, atau GIF.' });
      return;
    }

    const mimeType = match[1].toLowerCase();
    const buffer = Buffer.from(match[2], 'base64');
    if (buffer.byteLength === 0 || buffer.byteLength > MAX_TEMP_UPLOAD_BYTES) {
      res.status(413).json({ ok: false, error: 'Ukuran gambar maksimal 15 MB.' });
      return;
    }

    const token = crypto.randomBytes(8).toString('base64url');
    const now = Date.now();
    const expiresAt = new Date(now + TEMP_TTL_MS).toISOString();
    tempMediaStore.set(token, {
      token,
      buffer,
      mimeType,
      fileName: `photo-${token}`,
      createdAt: now,
      expiresAt: now + TEMP_TTL_MS,
    });

    const slugBase = (body.title || 'foto-baru')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 36);
    const slug = `${slugBase || 'foto'}-${token.slice(0, 6)}`;
    const imageUrl = `/media/p/${token}`;

    const newItem: PhotoItem = {
      id: `vzph-${token}`,
      slug,
      title: (body.title || 'Unggahan Gambar Baru').trim().slice(0, 100),
      description: (body.description || 'Diunggah melalui VZ Photo Public Image Host.').trim().slice(0, 300),
      imageUrl,
      thumbnailUrl: imageUrl,
      width: Math.max(64, Math.min(8192, Number(body.width) || 1200)),
      height: Math.max(64, Math.min(8192, Number(body.height) || 900)),
      format: body.format || (mimeType.includes('webp') ? 'WEBP' : mimeType.includes('png') ? 'PNG' : 'JPG'),
      sizeBytes: buffer.byteLength,
      category: (body.category || 'Unggahan').trim().slice(0, 40),
      tags: Array.isArray(body.tags) ? body.tags.map((t) => String(t).trim()).filter(Boolean).slice(0, 10) : ['unggah'],
      authorName: (body.authorName || 'Kreator VZ').trim().slice(0, 48),
      authorHandle: '@kreator',
      source: 'community',
      dominantColor: '#1E293B',
      likes: 1,
      saves: 0,
      createdAt: new Date(now).toISOString(),
      isTemporaryHost: true,
      expiresAt,
    };

    photoStore.unshift(newItem);
    res.status(201).json({
      ok: true,
      item: newItem,
      directMediaUrl: imageUrl,
      canonicalMediaUrl: `https://media.vz.gay/p/${token}`,
      canonicalPhotoUrl: `https://photo.vz.gay/p/${slug}`,
    });
  });

  app.get('/api/v1/photos/boards', (_req: Request, res: Response) => {
    res.json({ ok: true, boards: boardStore });
  });

  app.post('/api/v1/photos/boards', async (req: Request, res: Response) => {
    const body = req.body as { title?: string; description?: string };
    const title = (body?.title || '').trim().slice(0, 80);
    if (!title) {
      res.status(400).json({ ok: false, error: 'Judul papan inspirasi wajib diisi.' });
      return;
    }
    const nowIso = new Date().toISOString();
    const slug = `${title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'papan'}-${Date.now().toString(36).slice(-4)}`;
    const board: PhotoBoard = {
      id: `board-${crypto.randomBytes(4).toString('hex')}`,
      slug,
      title,
      description: (body?.description || 'Papan kurasi visual pribadi di VZ Photo.').trim().slice(0, 200),
      pinIds: [],
      isPublic: true,
      updatedAt: nowIso,
    };
    boardStore.unshift(board);
    const cowRes = await photoCowStore.commit({
      entityKey: `board:${board.id}`,
      entityKind: 'board',
      payload: board as unknown as Record<string, unknown>,
      actorSub: null,
      actorName: 'Kreator VZ',
      summaryNote: 'Papan dibuat',
      isNamedSnapshot: true,
      nowIso,
    });
    res.status(201).json({ ok: true, board, revisions: cowRes.revisions, storageStats: cowRes.storageStats });
  });

  app.patch('/api/v1/photos/boards/:boardId', async (req: Request, res: Response) => {
    const boardId = String(req.params.boardId || '');
    const board = boardStore.find((b) => b.id === boardId || b.slug === boardId);
    if (!board) {
      res.status(404).json({ ok: false, error: 'Papan tidak ditemukan.' });
      return;
    }
    const body = req.body as { title?: string; description?: string; pinIds?: string[]; summaryNote?: string };
    const nowIso = new Date().toISOString();
    if (typeof body?.title === 'string' && body.title.trim()) board.title = body.title.trim().slice(0, 80);
    if (typeof body?.description === 'string') board.description = body.description.trim().slice(0, 200);
    if (Array.isArray(body?.pinIds)) board.pinIds = body.pinIds.map(String);
    board.updatedAt = nowIso;

    const cowRes = await photoCowStore.commit({
      entityKey: `board:${board.id}`,
      entityKind: 'board',
      payload: board as unknown as Record<string, unknown>,
      actorSub: null,
      actorName: 'Kreator VZ',
      summaryNote: String(body?.summaryNote || '').trim().slice(0, 80) || 'Perbarui papan',
      nowIso,
    });
    res.json({ ok: true, board, revisions: cowRes.revisions, storageStats: cowRes.storageStats });
  });

  app.post('/api/v1/photos/boards/:boardId/pins', async (req: Request, res: Response) => {
    const boardId = String(req.params.boardId || '');
    const body = req.body as { photoId?: string; item?: PhotoItem };
    const board = boardStore.find((b) => b.id === boardId || b.slug === boardId);
    if (!board) {
      res.status(404).json({ ok: false, error: 'Papan tidak ditemukan.' });
      return;
    }
    const photoId = String(body?.photoId || body?.item?.id || '').trim();
    if (!photoId) {
      res.status(400).json({ ok: false, error: 'photoId wajib diisi.' });
      return;
    }
    if (body?.item && !photoStore.some((p) => p.id === photoId)) {
      photoStore.push(body.item);
    }
    if (!board.pinIds.includes(photoId)) {
      board.pinIds.unshift(photoId);
      board.updatedAt = new Date().toISOString();
    }
    const cowRes = await photoCowStore.commit({
      entityKey: `board:${board.id}`,
      entityKind: 'board',
      payload: board as unknown as Record<string, unknown>,
      actorSub: null,
      actorName: 'Kreator VZ',
      summaryNote: `Tambah pin (${board.pinIds.length} foto)`,
      nowIso: board.updatedAt,
    });
    res.json({ ok: true, board, revisions: cowRes.revisions, storageStats: cowRes.storageStats });
  });

  app.delete('/api/v1/photos/boards/:boardId/pins/:photoId', async (req: Request, res: Response) => {
    const boardId = String(req.params.boardId || '');
    const photoId = String(req.params.photoId || '');
    const board = boardStore.find((b) => b.id === boardId || b.slug === boardId);
    if (!board) {
      res.status(404).json({ ok: false, error: 'Papan tidak ditemukan.' });
      return;
    }
    board.pinIds = board.pinIds.filter((id) => id !== photoId);
    board.updatedAt = new Date().toISOString();
    const cowRes = await photoCowStore.commit({
      entityKey: `board:${board.id}`,
      entityKind: 'board',
      payload: board as unknown as Record<string, unknown>,
      actorSub: null,
      actorName: 'Kreator VZ',
      summaryNote: `Hapus pin (${board.pinIds.length} foto)`,
      nowIso: board.updatedAt,
    });
    res.json({ ok: true, board, revisions: cowRes.revisions, storageStats: cowRes.storageStats });
  });

  app.get('/api/v1/photos/boards/:boardId/versions', (req: Request, res: Response) => {
    const boardId = String(req.params.boardId || '');
    const board = boardStore.find((b) => b.id === boardId || b.slug === boardId);
    if (!board) {
      res.status(404).json({ ok: false, error: 'Papan tidak ditemukan.' });
      return;
    }
    const history = photoCowStore.listRevisionsAndStats(`board:${board.id}`, 40);
    res.json({ ok: true, board, revisions: history.revisions, storageStats: history.storageStats });
  });

  app.post('/api/v1/photos/boards/:boardId/versions', async (req: Request, res: Response) => {
    const boardId = String(req.params.boardId || '');
    const board = boardStore.find((b) => b.id === boardId || b.slug === boardId);
    if (!board) {
      res.status(404).json({ ok: false, error: 'Papan tidak ditemukan.' });
      return;
    }
    const body = req.body as { summaryNote?: string };
    const cowRes = await photoCowStore.commit({
      entityKey: `board:${board.id}`,
      entityKind: 'board',
      payload: board as unknown as Record<string, unknown>,
      actorSub: null,
      actorName: 'Kreator VZ',
      summaryNote: String(body?.summaryNote || '').trim().slice(0, 80) || 'Snapshot Manual Papan',
      isNamedSnapshot: true,
      nowIso: new Date().toISOString(),
    });
    res.json({ ok: true, board, revisions: cowRes.revisions, storageStats: cowRes.storageStats });
  });

  app.post('/api/v1/photos/boards/:boardId/versions/:rev/restore', async (req: Request, res: Response) => {
    const boardId = String(req.params.boardId || '');
    const revNum = Number.parseInt(String(req.params.rev || ''), 10);
    const board = boardStore.find((b) => b.id === boardId || b.slug === boardId);
    if (!board || !Number.isFinite(revNum)) {
      res.status(404).json({ ok: false, error: 'Papan atau revisi tidak ditemukan.' });
      return;
    }
    const rec = await photoCowStore.reconstruct<Record<string, unknown>>(`board:${board.id}`, revNum);
    if (!rec) {
      res.status(404).json({ ok: false, error: 'Versi papan tidak ditemukan.' });
      return;
    }
    const nowIso = new Date().toISOString();
    if (typeof rec.payload.title === 'string') board.title = rec.payload.title;
    if (typeof rec.payload.description === 'string') board.description = rec.payload.description;
    if (Array.isArray(rec.payload.pinIds)) board.pinIds = rec.payload.pinIds.map(String);
    if (typeof rec.payload.isPublic === 'boolean') board.isPublic = rec.payload.isPublic;
    board.updatedAt = nowIso;

    const cowRes = await photoCowStore.commit({
      entityKey: `board:${board.id}`,
      entityKind: 'board',
      payload: board as unknown as Record<string, unknown>,
      actorSub: null,
      actorName: 'Kreator VZ',
      summaryNote: `Pulihkan dari v${revNum}`,
      isNamedSnapshot: true,
      isRestore: true,
      nowIso,
    });
    res.json({ ok: true, board, revisions: cowRes.revisions, storageStats: cowRes.storageStats });
  });

  app.patch('/api/v1/photos/:photoId', async (req: Request, res: Response) => {
    const photoId = String(req.params.photoId || '');
    const item = photoStore.find((p) => p.id === photoId || p.slug === photoId);
    if (!item) {
      res.status(404).json({ ok: false, error: 'Foto tidak ditemukan.' });
      return;
    }
    // Ensure baseline v1 metadata exists before first edit
    const existingHist = photoCowStore.listRevisionsAndStats(`photo_meta:${item.id}`, 1);
    if (existingHist.revisions.length === 0) {
      await photoCowStore.commit({
        entityKey: `photo_meta:${item.id}`,
        entityKind: 'photo_meta',
        payload: {
          id: item.id,
          title: item.title,
          description: item.description,
          category: item.category,
          tags: item.tags,
        },
        actorSub: null,
        actorName: item.authorName,
        summaryNote: 'Metadata awal',
        nowIso: item.createdAt,
      });
    }

    const body = req.body as { title?: string; description?: string; category?: string; tags?: string[]; summaryNote?: string };
    if (typeof body?.title === 'string' && body.title.trim()) item.title = body.title.trim().slice(0, 100);
    if (typeof body?.description === 'string') item.description = body.description.trim().slice(0, 300);
    if (typeof body?.category === 'string' && body.category.trim()) item.category = body.category.trim().slice(0, 40);
    if (Array.isArray(body?.tags)) {
      item.tags = body.tags.map((t) => String(t).trim()).filter(Boolean).slice(0, 12);
    }

    const cowRes = await photoCowStore.commit({
      entityKey: `photo_meta:${item.id}`,
      entityKind: 'photo_meta',
      payload: {
        id: item.id,
        title: item.title,
        description: item.description,
        category: item.category,
        tags: item.tags,
      },
      actorSub: null,
      actorName: 'Kreator VZ',
      summaryNote: String(body?.summaryNote || '').trim().slice(0, 80) || 'Sunting info foto',
      nowIso: new Date().toISOString(),
    });
    res.json({ ok: true, item, revisions: cowRes.revisions, storageStats: cowRes.storageStats });
  });

  app.get('/api/v1/photos/:photoId/versions', (req: Request, res: Response) => {
    const photoId = String(req.params.photoId || '');
    const item = photoStore.find((p) => p.id === photoId || p.slug === photoId);
    const idKey = item?.id || photoId;
    const history = photoCowStore.listRevisionsAndStats(`photo_meta:${idKey}`, 40);
    res.json({ ok: true, revisions: history.revisions, storageStats: history.storageStats });
  });

  app.post('/api/v1/photos/:photoId/versions/:rev/restore', async (req: Request, res: Response) => {
    const photoId = String(req.params.photoId || '');
    const revNum = Number.parseInt(String(req.params.rev || ''), 10);
    const item = photoStore.find((p) => p.id === photoId || p.slug === photoId);
    if (!item || !Number.isFinite(revNum)) {
      res.status(404).json({ ok: false, error: 'Foto atau revisi tidak ditemukan.' });
      return;
    }
    const rec = await photoCowStore.reconstruct<Record<string, unknown>>(`photo_meta:${item.id}`, revNum);
    if (!rec) {
      res.status(404).json({ ok: false, error: 'Versi metadata foto tidak ditemukan.' });
      return;
    }
    if (typeof rec.payload.title === 'string') item.title = rec.payload.title;
    if (typeof rec.payload.description === 'string') item.description = rec.payload.description;
    if (typeof rec.payload.category === 'string') item.category = rec.payload.category;
    if (Array.isArray(rec.payload.tags)) item.tags = rec.payload.tags.map(String);

    const cowRes = await photoCowStore.commit({
      entityKey: `photo_meta:${item.id}`,
      entityKind: 'photo_meta',
      payload: {
        id: item.id,
        title: item.title,
        description: item.description,
        category: item.category,
        tags: item.tags,
      },
      actorSub: null,
      actorName: 'Kreator VZ',
      summaryNote: `Pulihkan info dari v${revNum}`,
      isNamedSnapshot: true,
      isRestore: true,
      nowIso: new Date().toISOString(),
    });
    res.json({ ok: true, item, revisions: cowRes.revisions, storageStats: cowRes.storageStats });
  });

  // Multi-source Internet Photo Search API (Pinterest + Wikimedia + Openverse + Community)
  app.get('/api/v1/photos/search', async (req: Request, res: Response) => {
    const q = String(req.query.q || '').trim().slice(0, 120);
    const rawSource = String(req.query.source || 'all').toLowerCase();
    const source: PhotoSearchSource =
      rawSource === 'pinterest' ||
      rawSource === 'wikimedia' ||
      rawSource === 'openverse' ||
      rawSource === 'community'
        ? rawSource
        : 'all';

    const tokens = q
      .toLowerCase()
      .split(/\s+/)
      .filter((w) => w.length >= 2);

    const matchesQuery = (item: PhotoItem) => {
      if (!tokens.length) return true;
      const haystack = `${item.title} ${item.description} ${item.category} ${item.tags.join(' ')} ${item.authorName}`.toLowerCase();
      return tokens.some((tok) => haystack.includes(tok));
    };

    const communityMatches =
      source === 'all' || source === 'community' ? photoStore.filter(matchesQuery) : [];

    const pinterestMatches =
      source === 'all' || source === 'pinterest'
        ? (() => {
            const matched = CURATED_WEB_PHOTO_INDEX.filter(matchesQuery);
            return matched.length > 0 ? matched : CURATED_WEB_PHOTO_INDEX.slice(0, 4);
          })()
        : [];

    const [wikiResults, openverseResults] = await Promise.all([
      q && (source === 'all' || source === 'wikimedia') ? queryWikimediaPhotos(q, 6) : Promise.resolve([]),
      q && (source === 'all' || source === 'openverse') ? queryOpenversePhotos(q, 6) : Promise.resolve([]),
    ]);

    const combined = [...pinterestMatches, ...wikiResults, ...openverseResults, ...communityMatches];
    const deduped: PhotoItem[] = [];
    const seen = new Set<string>();
    for (const item of combined) {
      if (!seen.has(item.id)) {
        seen.add(item.id);
        deduped.push(item);
      }
    }

    res.json({
      ok: true,
      query: q,
      source,
      total: deduped.length,
      items: deduped,
      externalExploreUrl: q
        ? `https://www.pinterest.com/search/pins/?q=${encodeURIComponent(q)}`
        : 'https://www.pinterest.com/ideas/',
    });
  });
}
