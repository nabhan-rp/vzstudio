/**
 * Temporary 3-Hour Share Link & Cloudflare R2 Custom Domain CDN utilities.
 * Supports both:
 *  1. Share Page Link (`https://convert.vz.gay/s/<token>`) with instant TTL enforcement, live countdown, QR code & HTTP 404 on expiry.
 *  2. Direct R2 CDN Link (`https://convert.vz.cdn.jajanserver.biz.id/temp/shares/<token>/<safeFileName>`) for zero-egress edge download.
 */
import { sanitizeR2ObjectKey } from './vzAuthVerify';

export const DEFAULT_R2_CDN_DOMAIN = 'convert.vz.cdn.jajanserver.biz.id';
export const DEFAULT_SHARE_TTL_SECONDS = 10_800; // Strict 3 hours (180 minutes)
export const MAX_BROWSER_SHARE_UPLOAD_BYTES = 25 * 1024 * 1024; // 25 MB direct browser upload cap
export const SHARE_TOKEN_RE = /^[A-Za-z0-9_-]{12,48}$/;

export function isValidShareToken(token: string | null | undefined): token is string {
  return Boolean(token && SHARE_TOKEN_RE.test(token));
}

export function normalizeR2CdnBaseUrl(raw?: string | null): string {
  const fallback = `https://${DEFAULT_R2_CDN_DOMAIN}`;
  if (!raw || !raw.trim()) return fallback;
  const trimmed = raw.trim().replace(/\/+$/, '');
  const withProto = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(withProto);
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) {
      return fallback;
    }
    const host = parsed.hostname.toLowerCase();
    if (
      !host ||
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '::1' ||
      host.endsWith('.local') ||
      host.endsWith('.internal')
    ) {
      return fallback;
    }
    return `${parsed.origin}${parsed.pathname.replace(/\/+$/, '')}`;
  } catch {
    return fallback;
  }
}

/**
 * Sanitizes a filename for safe R2 storage and HTTP Content-Disposition headers.
 */
export function sanitizeShareFileName(raw: string | null | undefined, fallbackExt = 'bin'): string {
  const base = String(raw || '')
    .replace(/\\/g, '/')
    .split('/')
    .pop() || '';
  const cleaned = base
    .replace(/[\r\n\0"<>|:*?]/g, '_')
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .replace(/\.{2,}/g, '.')
    .replace(/^[._-]+/, '')
    .slice(0, 140);
  if (cleaned && cleaned.includes('.')) {
    return cleaned;
  }
  const safeExt = String(fallbackExt || 'bin').toLowerCase().replace(/[^a-z0-9.]/g, '') || 'bin';
  return `${cleaned || 'vz-converted'}.${safeExt}`;
}

/**
 * Confines all shared files under `temp/shares/<token>/<safeFileName>` so the
 * existing 15-minute `temp/` Cron purge automatically sweeps expired files too.
 */
export function buildShareR2ObjectKey(token: string, fileName: string): string {
  const safeToken = token.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 48) || 'share';
  const safeFile = sanitizeShareFileName(fileName);
  const candidate = `temp/shares/${safeToken}/${safeFile}`;
  return sanitizeR2ObjectKey(candidate) || `temp/shares/${safeToken}/file.bin`;
}

export function buildShareUrls(params: {
  appOrigin: string;
  r2CdnUrl?: string | null;
  token: string;
  r2Key: string;
}): {
  shareUrl: string;
  downloadUrl: string;
  cdnDirectUrl: string;
} {
  const origin = params.appOrigin.replace(/\/+$/, '');
  const cdnBase = normalizeR2CdnBaseUrl(params.r2CdnUrl);
  const encodedKey = params.r2Key
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
  return {
    shareUrl: `${origin}/s/${encodeURIComponent(params.token)}`,
    downloadUrl: `${origin}/api/v1/shares/${encodeURIComponent(params.token)}/download`,
    cdnDirectUrl: `${cdnBase}/${encodedKey}`,
  };
}

export function extractShareTokenFromPath(pathname: string): string | null {
  const match = pathname.match(/^\/s\/([A-Za-z0-9_-]{4,64})\/?$/);
  if (!match) return null;
  return match[1];
}

export function isShareExpired(expiresAtIso: string | null | undefined, nowMs = Date.now()): boolean {
  if (!expiresAtIso) return true;
  const parsed = Date.parse(expiresAtIso);
  if (!Number.isFinite(parsed)) return true;
  return nowMs >= parsed;
}

export const EXPIRING_SOON_THRESHOLD_SECONDS = 15 * 60; // 15 minutes

export function formatRemainingCountdown(
  expiresAtIso: string,
  lang: 'id' | 'en',
  nowMs = Date.now()
): { expired: boolean; text: string; compactText: string; remainingSec: number } {
  const targetMs = Date.parse(expiresAtIso);
  if (!Number.isFinite(targetMs) || nowMs >= targetMs) {
    return {
      expired: true,
      text: lang === 'id' ? 'Kedaluwarsa (404)' : 'Expired (404)',
      compactText: lang === 'id' ? 'Habis' : 'Expired',
      remainingSec: 0,
    };
  }
  const remainingSec = Math.max(0, Math.floor((targetMs - nowMs) / 1000));
  const h = Math.floor(remainingSec / 3600);
  const m = Math.floor((remainingSec % 3600) / 60);
  const s = remainingSec % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  const text =
    lang === 'id'
      ? `${h}j ${pad(m)}m ${pad(s)}d`
      : `${h}h ${pad(m)}m ${pad(s)}s`;
  const compactText =
    h > 0
      ? lang === 'id'
        ? `${h}j ${pad(m)}m`
        : `${h}h ${pad(m)}m`
      : m > 0
        ? lang === 'id'
          ? `${m}m`
          : `${m}m`
        : lang === 'id'
          ? `< 1m`
          : `< 1m`;
  return { expired: false, text, compactText, remainingSec };
}

/**
 * Formats an ISO timestamp as an unambiguous local clock label with timezone (e.g. "22.00 WIB" or "10:00 PM").
 * If the date differs from `nowMs` in the same timezone, includes a concise day indicator ("Besok" / date).
 */
export function formatExactClockTime(
  iso: string | null | undefined,
  lang: 'id' | 'en',
  options?: { nowMs?: number; timeZone?: string; includeTimeZone?: boolean }
): string {
  if (!iso) return '—';
  const parsedMs = Date.parse(iso);
  if (!Number.isFinite(parsedMs)) return '—';
  const date = new Date(parsedMs);
  const nowDate = new Date(options?.nowMs ?? Date.now());
  const locale = lang === 'id' ? 'id-ID' : 'en-US';
  const tz = options?.timeZone;
  const includeTz = options?.includeTimeZone !== false;

  try {
    const timeFmt = new Intl.DateTimeFormat(locale, {
      hour: '2-digit',
      minute: '2-digit',
      hour12: lang === 'en',
      ...(includeTz ? { timeZoneName: 'short' } : {}),
      ...(tz ? { timeZone: tz } : {}),
    });
    const dayFmt = new Intl.DateTimeFormat('en-CA', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      ...(tz ? { timeZone: tz } : {}),
    });
    const timeLabel = timeFmt.format(date);
    const sameCalendarDay = dayFmt.format(date) === dayFmt.format(nowDate);
    if (sameCalendarDay) {
      return timeLabel;
    }
    const tomorrowDate = new Date(nowDate.getTime() + 86_400_000);
    if (dayFmt.format(date) === dayFmt.format(tomorrowDate)) {
      return lang === 'id' ? `Besok ${timeLabel}` : `Tomorrow ${timeLabel}`;
    }
    const shortDate = new Intl.DateTimeFormat(locale, {
      day: 'numeric',
      month: 'short',
      ...(tz ? { timeZone: tz } : {}),
    }).format(date);
    return `${shortDate}, ${timeLabel}`;
  } catch {
    return date.toISOString().slice(11, 16) + ' UTC';
  }
}

export interface ShareRetentionViewModel {
  expired: boolean;
  expiringSoon: boolean;
  urgencyTone: 'nominal' | 'warning' | 'expired';
  remainingSec: number;
  policyRetentionSeconds: number;
  policyDurationLabel: string;
  countdownText: string;
  compactRemainingText: string;
  expiresClockLabel: string;
  landedClockLabel: string | null;
  remainingPct: number;
  timerOrigin: 'server_job' | 'share_upload';
  originSummary: string;
}

/**
 * Single source of truth for retention countdown, exact expiration clock, proportional progress bar,
 * and honest timer origin copy (cloud server job vs fresh browser-local share upload).
 */
export function computeShareRetentionState(params: {
  expiresAt: string;
  retentionSeconds: number;
  fileLandedAt?: string | null;
  createdAt?: string | null;
  timerOrigin?: 'server_job' | 'share_upload' | null;
  lang: 'id' | 'en';
  nowMs?: number;
  timeZone?: string;
}): ShareRetentionViewModel {
  const nowMs = params.nowMs ?? Date.now();
  const policySec = Math.max(300, Math.round(Number(params.retentionSeconds || DEFAULT_SHARE_TTL_SECONDS)));
  const countdown = formatRemainingCountdown(params.expiresAt, params.lang, nowMs);
  const expiringSoon = !countdown.expired && countdown.remainingSec < EXPIRING_SOON_THRESHOLD_SECONDS;
  const urgencyTone: 'nominal' | 'warning' | 'expired' = countdown.expired
    ? 'expired'
    : expiringSoon
      ? 'warning'
      : 'nominal';

  const policyHours = Math.max(1, Math.round(policySec / 3600));
  const policyDurationLabel =
    policySec < 3600
      ? params.lang === 'id'
        ? `${Math.max(1, Math.round(policySec / 60))} menit`
        : `${Math.max(1, Math.round(policySec / 60))} min`
      : params.lang === 'id'
        ? `${policyHours} jam`
        : policyHours === 1
          ? '1 hour'
          : `${policyHours} hours`;

  const expiresClockLabel = formatExactClockTime(params.expiresAt, params.lang, {
    nowMs,
    timeZone: params.timeZone,
    includeTimeZone: true,
  });

  const landedIso = params.fileLandedAt || params.createdAt || null;
  const landedClockLabel = landedIso
    ? formatExactClockTime(landedIso, params.lang, {
        nowMs,
        timeZone: params.timeZone,
        includeTimeZone: true,
      })
    : null;

  // Infer timer origin when omitted: if expiresAt - createdAt is noticeably shorter than policySec (>90s),
  // it inherited an earlier server job's retention clock.
  let timerOrigin: 'server_job' | 'share_upload' = params.timerOrigin || 'share_upload';
  if (!params.timerOrigin && params.createdAt) {
    const createdMs = Date.parse(params.createdAt);
    const expMs = Date.parse(params.expiresAt);
    if (Number.isFinite(createdMs) && Number.isFinite(expMs)) {
      const spanSec = (expMs - createdMs) / 1000;
      if (spanSec < policySec - 90) {
        timerOrigin = 'server_job';
      }
    }
  }

  const remainingPct = countdown.expired
    ? 0
    : Math.max(1, Math.min(100, Math.round((countdown.remainingSec / policySec) * 100)));

  let originSummary: string;
  if (timerOrigin === 'server_job') {
    originSummary =
      params.lang === 'id'
        ? landedClockLabel
          ? `Mengikuti masa simpan berkas di server sejak pukul ${landedClockLabel} (kebijakan ${policyDurationLabel} · tanpa unggah ulang).`
          : `Mengikuti sisa masa simpan asli berkas di server (kebijakan ${policyDurationLabel} · tanpa unggah ulang).`
        : landedClockLabel
          ? `Inherits original server retention since ${landedClockLabel} (${policyDurationLabel} policy · no re-upload).`
          : `Inherits original server retention (${policyDurationLabel} policy · no re-upload).`;
  } else {
    originSummary =
      params.lang === 'id'
        ? landedClockLabel
          ? `Baru diunggah ke server saat tautan diaktifkan pada pukul ${landedClockLabel} (retensi penuh ${policyDurationLabel}).`
          : `Baru diunggah ke server saat tautan diaktifkan (retensi penuh ${policyDurationLabel}).`
        : landedClockLabel
          ? `Uploaded to server when sharing was activated at ${landedClockLabel} (full ${policyDurationLabel} retention).`
          : `Uploaded to server when sharing was activated (full ${policyDurationLabel} retention).`;
  }

  return {
    expired: countdown.expired,
    expiringSoon,
    urgencyTone,
    remainingSec: countdown.remainingSec,
    policyRetentionSeconds: policySec,
    policyDurationLabel,
    countdownText: countdown.text,
    compactRemainingText: countdown.compactText,
    expiresClockLabel,
    landedClockLabel,
    remainingPct,
    timerOrigin,
    originSummary,
  };
}

export function generateUrlSafeShareToken(byteLength = 16): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
