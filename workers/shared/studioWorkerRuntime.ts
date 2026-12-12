/**
 * Shared Cloudflare Worker Runtime for VZ Media Studio Monorepo (6 Workers)
 * - Injects deterministic UI Preset (`studio-hub` | `studio-multimedia` | `studio-design` | `studio-mixer` | `photo` | `media`)
 * - Hosts `StudioCollabRoomDO` Durable Object for live multi-user collaboration
 * - Serves headless `media.vz.gay/*` temp object preview & `video.vz.gay` PeerTube-serverless handoff API
 * - Serves `photo.vz.gay/*` D1 boards/pins, temp R2 image hosting & multi-source internet photo search API
 */
import { buildVzVideoHandoffManifest } from '../../src/utils/studioEngines';

export interface StudioWorkerEnv {
  ASSETS?: { fetch(req: Request): Promise<Response> };
  STUDIO_DB?: {
    prepare(sql: string): {
      bind(...args: unknown[]): {
        all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
        first<T = Record<string, unknown>>(): Promise<T | null>;
        run(): Promise<{ success: boolean }>;
      };
    };
  };
  STUDIO_KV?: {
    get(key: string): Promise<string | null>;
    put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>;
  };
  MEDIA_TEMP_R2?: {
    get(key: string): Promise<{ body: ReadableStream; httpMetadata?: { contentType?: string } } | null>;
    put(key: string, value: ArrayBuffer | Uint8Array | ReadableStream | string, options?: Record<string, unknown>): Promise<void>;
    delete(key: string): Promise<void>;
  };
  STUDIO_COLLAB_DO?: {
    idFromName(name: string): unknown;
    get(id: unknown): { fetch(req: Request): Promise<Response> };
  };
  VZACCOUNTS?: { fetch(req: Request): Promise<Response> };
  VZMEDIA?: { fetch(req: Request): Promise<Response> };
  MEDIA_WORKER_URL?: string;
  MEDIA_WORKER_SECRET?: string;
  TEMP_RETENTION_SECONDS?: string;
  R2_CDN_URL?: string;
}

export type WorkerPresetMode = 'studio-hub' | 'multimedia' | 'design' | 'mixer' | 'photo' | 'media';

/**
 * Durable Object providing WebSocket Hibernation real-time collaboration
 * for VZ Studio Design, Multimedia, and Mixer rooms (aligned with vzdesk & vzbuilder).
 */
export class StudioCollabRoomDO {
  private state: {
    storage: {
      get<T>(key: string): Promise<T | undefined>;
      put(key: string, value: unknown): Promise<void>;
    };
    acceptWebSocket?(ws: WebSocket): void;
    getWebSockets?(): WebSocket[];
  };

  constructor(state: StudioCollabRoomDO['state']) {
    this.state = state;
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (request.headers.get('Upgrade') === 'websocket') {
      const WebSocketPairCtor = (globalThis as unknown as { WebSocketPair: new () => { 0: WebSocket; 1: WebSocket } })
        .WebSocketPair;
      const pair = new WebSocketPairCtor();
      const client = pair[0];
      const server = pair[1];
      if (this.state.acceptWebSocket) {
        this.state.acceptWebSocket(server);
      } else {
        (server as unknown as { accept(): void }).accept();
      }

      const existing = await this.state.storage.get<Record<string, unknown>>('room_snapshot');
      server.send(
        JSON.stringify({
          type: 'studio:init',
          payload: existing || null,
          serverTime: new Date().toISOString(),
        })
      );
      return new Response(null, { status: 101, webSocket: client } as ResponseInit);
    }

    if (request.method === 'POST' && url.pathname.endsWith('/snapshot')) {
      const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
      if (!body) return Response.json({ ok: false, error: 'Invalid JSON snapshot' }, { status: 400 });
      await this.state.storage.put('room_snapshot', body);
      return Response.json({ ok: true, savedAt: new Date().toISOString() });
    }

    const snapshot = await this.state.storage.get<Record<string, unknown>>('room_snapshot');
    return Response.json({ ok: true, payload: snapshot || null });
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    const raw = typeof message === 'string' ? message : new TextDecoder().decode(message);
    try {
      const parsed = JSON.parse(raw) as { type?: string; payload?: Record<string, unknown> };
      if (parsed.type === 'studio:sync' && parsed.payload) {
        await this.state.storage.put('room_snapshot', parsed.payload);
      }
      const sockets = this.state.getWebSockets ? this.state.getWebSockets() : [];
      for (const peer of sockets) {
        if (peer !== ws) {
          try {
            peer.send(raw);
          } catch {
            // Ignore closed peer socket
          }
        }
      }
    } catch {
      // Ignore malformed frame
    }
  }
}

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

  if (path === '/' || path === '/health') {
    return Response.json(
      {
        service: 'vzmedia',
        domain: 'media.vz.gay',
        ui: false,
        note: 'Headless temporary media preview & handoff gateway (distinct from cdn.vz.gay).',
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
    const body = (await request.json().catch(() => null)) as Parameters<typeof buildVzVideoHandoffManifest>[0] | null;
    if (!body || !body.title || !body.sourceProjectSlug) {
      return Response.json({ ok: false, error: 'title and sourceProjectSlug are required' }, { status: 400 });
    }
    const manifest = buildVzVideoHandoffManifest(body);
    if (env.STUDIO_DB) {
      await env.STUDIO_DB.prepare(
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
    if (!env.MEDIA_TEMP_R2) {
      return Response.json({ ok: false, error: 'Temporary media bucket unavailable' }, { status: 503 });
    }
    const contentType = request.headers.get('Content-Type') || 'application/octet-stream';
    const rawBytes = await request.arrayBuffer();
    if (rawBytes.byteLength === 0 || rawBytes.byteLength > 25 * 1024 * 1024) {
      return Response.json({ ok: false, error: 'Payload must be between 1 byte and 25 MB' }, { status: 413 });
    }
    const token = crypto.randomUUID().replace(/-/g, '').slice(0, 18);
    if (!isSafeToken(token)) {
      return Response.json({ ok: false, error: 'Token generation failed' }, { status: 500 });
    }
    await env.MEDIA_TEMP_R2.put(`temp/${token}`, rawBytes, {
      httpMetadata: { contentType },
    });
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
 * Injects `<meta name="vz-ui-preset" content="...">` so each worker renders its dedicated preset immediately.
 */
export async function handleStudioWorkerFetch(
  request: Request,
  env: StudioWorkerEnv,
  preset: WorkerPresetMode
): Promise<Response> {
  if (preset === 'media') {
    return handleHeadlessMediaRequest(request, env);
  }

  const url = new URL(request.url);

  // Collaborative Durable Object WebSocket upgrade
  if (url.pathname === '/ws/collab' && env.STUDIO_COLLAB_DO) {
    const room = (url.searchParams.get('room') || 'default').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64) || 'default';
    const stub = env.STUDIO_COLLAB_DO.get(env.STUDIO_COLLAB_DO.idFromName(room));
    return stub.fetch(request);
  }

  // Forward headless media/video APIs via Service Binding to `vzmedia`
  if (
    (url.pathname.startsWith('/api/v1/media/') || url.pathname.startsWith('/api/v1/video/')) &&
    env.VZMEDIA
  ) {
    return env.VZMEDIA.fetch(request);
  }

  // Serve SPA asset from Cloudflare Workers Assets binding with preset meta injection
  if (env.ASSETS) {
    const assetRes = await env.ASSETS.fetch(request);
    const contentType = assetRes.headers.get('Content-Type') || '';
    if (contentType.includes('text/html')) {
      const html = await assetRes.text();
      const injected = html.replace(
        '</head>',
        `<meta name="vz-ui-preset" content="${preset}" /></head>`
      );
      const headers = new Headers(assetRes.headers);
      headers.set('Cache-Control', 'no-cache, no-store, must-revalidate');
      return new Response(injected, { status: assetRes.status, headers });
    }
    return assetRes;
  }

  return Response.json({ ok: true, workerPreset: preset, path: url.pathname });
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

