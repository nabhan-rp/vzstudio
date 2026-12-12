/**
 * Dynamic Per-File Size Quota & Batch Limit Engine for VZ Convert (convert.vz.gay)
 *
 * Default Quota Policy (configurable via environment variables):
 * - Logged-in Galbay SSO (accounts.vz.gay):
 *   • Gambar / Camera RAW / Vektor / CAD / Fon : 128 MB
 *   • Office / Dokumen / Spreadsheet / Slide / E-book / Paket VZ : 64 MB
 *   • Arsip Kompresi (7z, RAR, TAR.GZ, ZIP, dll.) : 256 MB
 *   • Video & Audio (FFmpeg Media Container) : 768 MB
 *   • Max Batch Files per Queue : 50 files
 * - Guest / Public Mode (Not Logged In = SSO ÷ 4):
 *   • Gambar / Camera RAW / Vektor / CAD / Fon : 32 MB
 *   • Office / Dokumen / Spreadsheet / Slide / E-book / Paket VZ : 16 MB
 *   • Arsip Kompresi : 64 MB
 *   • Video & Audio : 192 MB
 *   • Max Batch Files per Queue : 20 files
 */
import { detectFormatFromFileName, getFormatSpec } from '../data/formats';
import type { FormatCategory } from '../types/converter';

export type QuotaTierGroup = 'image_raw' | 'office_doc' | 'archive' | 'media_av';

export interface VzQuotaPolicy {
  ssoMaxMb: {
    image_raw: number;
    office_doc: number;
    archive: number;
    media_av: number;
  };
  guestDivisor: number;
  guestMaxMb: {
    image_raw: number;
    office_doc: number;
    archive: number;
    media_av: number;
  };
  maxBatchFilesSso: number;
  maxBatchFilesGuest: number;
  batchConcurrency: number;
}

function parsePositiveNumber(raw: unknown, fallback: number): number {
  if (raw === undefined || raw === null || raw === '') return fallback;
  const num = Number(raw);
  return Number.isFinite(num) && num > 0 ? num : fallback;
}

export function resolveQuotaPolicy(envOverrides?: Record<string, string | undefined>): VzQuotaPolicy {
  const metaEnv =
    (import.meta as unknown as { env?: Record<string, string | undefined> }).env || {};
  const procEnv =
    typeof process !== 'undefined' && process.env
      ? (process.env as Record<string, string | undefined>)
      : {};
  const env = { ...procEnv, ...metaEnv, ...(envOverrides || {}) };

  const imageSso = parsePositiveNumber(
    env.VITE_MAX_MB_IMAGE_SSO ?? env.MAX_MB_IMAGE_SSO,
    128
  );
  const officeSso = parsePositiveNumber(
    env.VITE_MAX_MB_OFFICE_SSO ?? env.MAX_MB_OFFICE_SSO,
    64
  );
  const archiveSso = parsePositiveNumber(
    env.VITE_MAX_MB_ARCHIVE_SSO ?? env.MAX_MB_ARCHIVE_SSO,
    256
  );
  const mediaSso = parsePositiveNumber(
    env.VITE_MAX_MB_MEDIA_SSO ?? env.MAX_MB_MEDIA_SSO,
    768
  );
  const divisor = parsePositiveNumber(
    env.VITE_GUEST_QUOTA_DIVISOR ?? env.GUEST_QUOTA_DIVISOR,
    4
  );

  const maxBatchFilesSso = Math.round(
    parsePositiveNumber(
      env.VITE_MAX_BATCH_FILES_SSO ?? env.MAX_BATCH_FILES_SSO,
      50
    )
  );
  const maxBatchFilesGuest = Math.round(
    parsePositiveNumber(
      env.VITE_MAX_BATCH_FILES_GUEST ?? env.MAX_BATCH_FILES_GUEST,
      20
    )
  );
  const batchConcurrency = Math.max(
    1,
    Math.min(
      8,
      Math.round(
        parsePositiveNumber(
          env.VITE_BATCH_CONCURRENCY ?? env.BATCH_CONCURRENCY,
          3
        )
      )
    )
  );

  return {
    ssoMaxMb: {
      image_raw: imageSso,
      office_doc: officeSso,
      archive: archiveSso,
      media_av: mediaSso,
    },
    guestDivisor: divisor,
    guestMaxMb: {
      image_raw: Number((imageSso / divisor).toFixed(2)),
      office_doc: Number((officeSso / divisor).toFixed(2)),
      archive: Number((archiveSso / divisor).toFixed(2)),
      media_av: Number((mediaSso / divisor).toFixed(2)),
    },
    maxBatchFilesSso,
    maxBatchFilesGuest,
    batchConcurrency,
  };
}

export function getQuotaTierGroupForCategory(category?: FormatCategory): QuotaTierGroup {
  switch (category) {
    case 'image':
    case 'vector':
    case 'cad':
    case 'font':
      return 'image_raw';
    case 'archive':
      return 'archive';
    case 'video':
    case 'audio':
      return 'media_av';
    case 'document':
    case 'spreadsheet':
    case 'presentation':
    case 'ebook':
    case 'vz_native':
    default:
      return 'office_doc';
  }
}

export function getQuotaTierGroupForExtension(extRaw: string): QuotaTierGroup {
  const spec = getFormatSpec(extRaw);
  if (extRaw === 'vzmotion') return 'media_av';
  return getQuotaTierGroupForCategory(spec?.category);
}

export function getQuotaGroupLabel(group: QuotaTierGroup, lang: 'id' | 'en'): string {
  const labels: Record<QuotaTierGroup, { id: string; en: string }> = {
    image_raw: { id: 'Gambar/RAW/Vektor/CAD/Fon', en: 'Image/RAW/Vector/CAD/Font' },
    office_doc: { id: 'Office/Dokumen/Slide/E-book/VZ', en: 'Office/Doc/Slide/E-book/VZ' },
    archive: { id: 'Arsip Kompresi', en: 'Compressed Archive' },
    media_av: { id: 'Video & Audio', en: 'Video & Audio' },
  };
  return labels[group][lang];
}

export function getMaxFileMbForExtension(
  extRaw: string,
  isAuthenticated: boolean,
  policy: VzQuotaPolicy = resolveQuotaPolicy()
): number {
  const group = getQuotaTierGroupForExtension(extRaw);
  return isAuthenticated ? policy.ssoMaxMb[group] : policy.guestMaxMb[group];
}

export function getMaxFileBytesForExtension(
  extRaw: string,
  isAuthenticated: boolean,
  policy: VzQuotaPolicy = resolveQuotaPolicy()
): number {
  return Math.round(getMaxFileMbForExtension(extRaw, isAuthenticated, policy) * 1024 * 1024);
}

export function getMaxBatchFiles(
  isAuthenticated: boolean,
  policy: VzQuotaPolicy = resolveQuotaPolicy()
): number {
  return isAuthenticated ? policy.maxBatchFilesSso : policy.maxBatchFilesGuest;
}

export interface FileQuotaValidationResult {
  allowed: boolean;
  sourceExt: string;
  group: QuotaTierGroup;
  fileBytes: number;
  maxAllowedMb: number;
  maxAllowedBytes: number;
  ssoUpgradeMaxMb: number;
  reasonId?: string;
  reasonEn?: string;
}

export function validateFileAgainstQuota(
  fileName: string,
  fileBytes: number,
  isAuthenticated: boolean,
  policy: VzQuotaPolicy = resolveQuotaPolicy()
): FileQuotaValidationResult {
  const sourceExt = detectFormatFromFileName(fileName);
  const group = getQuotaTierGroupForExtension(sourceExt);
  const maxAllowedMb = isAuthenticated ? policy.ssoMaxMb[group] : policy.guestMaxMb[group];
  const maxAllowedBytes = Math.round(maxAllowedMb * 1024 * 1024);
  const ssoUpgradeMaxMb = policy.ssoMaxMb[group];

  if (fileBytes > maxAllowedBytes) {
    const actualMb = (fileBytes / (1024 * 1024)).toFixed(1);
    const upgradeHintId = !isAuthenticated
      ? ` Masuk dengan Akun VZ untuk menaikkan batas tier ini ${policy.guestDivisor}× menjadi ${ssoUpgradeMaxMb} MB.`
      : '';
    const upgradeHintEn = !isAuthenticated
      ? ` Sign in with VZ Account to raise this tier limit ${policy.guestDivisor}× to ${ssoUpgradeMaxMb} MB.`
      : '';
    return {
      allowed: false,
      sourceExt,
      group,
      fileBytes,
      maxAllowedMb,
      maxAllowedBytes,
      ssoUpgradeMaxMb,
      reasonId: `${fileName} (${actualMb} MB) melebihi batas ukuran ${getQuotaGroupLabel(group, 'id')} (${maxAllowedMb} MB).${upgradeHintId}`,
      reasonEn: `${fileName} (${actualMb} MB) exceeds the ${getQuotaGroupLabel(group, 'en')} size limit (${maxAllowedMb} MB).${upgradeHintEn}`,
    };
  }

  return {
    allowed: true,
    sourceExt,
    group,
    fileBytes,
    maxAllowedMb,
    maxAllowedBytes,
    ssoUpgradeMaxMb,
  };
}
