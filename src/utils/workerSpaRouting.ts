/**
 * Pure Cloudflare Worker SPA Fallback & D1 Schema Migration Helpers.
 *
 * Shared by `cloudflare/worker-convert.ts` and unit-tested under Node (`node:test`)
 * without requiring the `cloudflare:workers` runtime.
 */

import { resolveDynamicSeoMeta } from '../data/formats';
import { extractShareTokenFromPath } from './shareLinkConfig';

export interface D1ColumnMigration {
  column: string;
  alterSql: string;
}

export const CONVERSION_JOBS_D1_MIGRATIONS: readonly D1ColumnMigration[] = [
  {
    column: 'ocr_enabled',
    alterSql: 'ALTER TABLE conversion_jobs ADD COLUMN ocr_enabled INTEGER NOT NULL DEFAULT 0',
  },
  {
    column: 'ocr_language',
    alterSql: 'ALTER TABLE conversion_jobs ADD COLUMN ocr_language TEXT',
  },
  {
    column: 'expires_at',
    alterSql: 'ALTER TABLE conversion_jobs ADD COLUMN expires_at TEXT',
  },
  {
    column: 'priority_tier',
    alterSql: "ALTER TABLE conversion_jobs ADD COLUMN priority_tier TEXT NOT NULL DEFAULT 'standard'",
  },
  {
    column: 'pool_key',
    alterSql: 'ALTER TABLE conversion_jobs ADD COLUMN pool_key TEXT',
  },
  {
    column: 'assigned_slot',
    alterSql: 'ALTER TABLE conversion_jobs ADD COLUMN assigned_slot INTEGER',
  },
  {
    column: 'actor_sub',
    alterSql: 'ALTER TABLE conversion_jobs ADD COLUMN actor_sub TEXT',
  },
  {
    column: 'actor_legacy_sub',
    alterSql: 'ALTER TABLE conversion_jobs ADD COLUMN actor_legacy_sub TEXT',
  },
  {
    column: 'source_sha256',
    alterSql: 'ALTER TABLE conversion_jobs ADD COLUMN source_sha256 TEXT',
  },
  {
    column: 'guest_session_id',
    alterSql: 'ALTER TABLE conversion_jobs ADD COLUMN guest_session_id TEXT',
  },
];

const STATIC_ASSET_EXT_REGEX =
  /\.(?:js|mjs|cjs|css|map|png|jpe?g|gif|webp|avif|svg|ico|woff2?|ttf|eot|otf|json|webmanifest|txt|xml|pdf|zip|wasm)$/i;

/**
 * Determines whether a request should fall back to serving the root SPA HTML shell (`/`)
 * when Cloudflare Static Assets returns 404 (or non-HTML on a `/s/<token>` route).
 *
 * - Always returns `true` for `/s/<token>` (new tabs, QR scans, copy-pasted URLs, incognito).
 * - Always returns `true` for SPA routes (`/changelog`, `/jobs`, `/pdf-studio`, etc.)
 *   and dynamic SEO format-pair routes including compound extensions (`/zip-ke-tar.gz`).
 * - Always returns `false` for `/api/*` and genuine static file extensions (`/assets/missing.js`).
 */
export function isSpaHtmlNavigationRoute(method: string, pathname: string): boolean {
  const upperMethod = method.toUpperCase();
  if (upperMethod !== 'GET' && upperMethod !== 'HEAD') return false;
  if (pathname.startsWith('/api/') || pathname.startsWith('/internal/')) return false;
  if (extractShareTokenFromPath(pathname)) return true;

  const seo = resolveDynamicSeoMeta(pathname);
  if (seo.sourceExt && seo.targetExt) return true;

  return !STATIC_ASSET_EXT_REGEX.test(pathname);
}

/**
 * Decides whether `env.ASSETS.fetch(request)` output must be replaced with the root `/` SPA shell.
 */
export function needsSpaShellFallback(params: {
  method: string;
  pathname: string;
  assetStatus: number;
  assetContentType: string;
}): boolean {
  if (!isSpaHtmlNavigationRoute(params.method, params.pathname)) {
    return false;
  }
  const hasShareToken = Boolean(extractShareTokenFromPath(params.pathname));
  const isHtml = params.assetContentType.toLowerCase().includes('text/html');
  return params.assetStatus === 404 || (hasShareToken && !isHtml);
}

/**
 * Computes ONLY the missing `ALTER TABLE` statements given the column names returned by
 * `PRAGMA table_info(conversion_jobs)`. Prevents redundant failing `ALTER TABLE` queries
 * that trigger `d1_run ERROR` logs in Cloudflare Workers Observability.
 */
export function computeMissingD1Migrations(
  existingColumnNames: readonly string[] | null,
  migrations: readonly D1ColumnMigration[] = CONVERSION_JOBS_D1_MIGRATIONS
): D1ColumnMigration[] {
  if (!existingColumnNames || existingColumnNames.length === 0) {
    return [...migrations];
  }
  const existingSet = new Set(existingColumnNames.map((c) => c.trim().toLowerCase()).filter(Boolean));
  return migrations.filter((m) => !existingSet.has(m.column.toLowerCase()));
}
