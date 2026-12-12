/**
 * Dynamic Tiered Retention Policy for VZ Convert (`convert.vz.gay`).
 *
 * Balances strict privacy (Smallpdf-style 1-hour auto-purge) with real-world network
 * resilience for large media/archives (3-hour auto-purge) while minimizing temporary
 * object storage footprint:
 * - Tier 1 (`lightweight_1h` · 3,600s / 60 min):
 *   Lightweight files <= 25 MB (Documents, PDFs, Office, Images, E-books, Spreadsheets,
 *   Presentations, Vectors, Fonts, Data/Code).
 * - Tier 2 (`heavy_3h` · 10,800s / 180 min):
 *   Heavy categories (Video, Audio, Archives, Camera RAW, CAD, VZ Packages) OR any file > 25 MB
 *   so users on slower or unstable connections have ample time to finish downloading.
 *
 * Users can also permanently delete their files immediately after downloading ("Hapus Permanen Sekarang").
 */

import { getFormatSpec, normalizeExtension } from '../data/formats';
import type { FormatCategory, Language } from '../types/converter';

export const LIGHTWEIGHT_RETENTION_SECONDS = 3_600; // 1 hour (60 minutes)
export const HEAVY_RETENTION_SECONDS = 10_800; // 3 hours (180 minutes)
export const HEAVY_RETENTION_SIZE_THRESHOLD_BYTES = 25 * 1024 * 1024; // 25 MB

export type RetentionTier = 'lightweight_1h' | 'heavy_3h';

export const HEAVY_RETENTION_CATEGORIES: ReadonlySet<FormatCategory> = new Set<FormatCategory>([
  'video',
  'audio',
  'archive',
  'cad',
  'vz_native',
]);

export const HEAVY_RAW_IMAGE_EXTENSIONS: ReadonlySet<string> = new Set<string>([
  'cr2',
  'cr3',
  'nef',
  'nrw',
  'arw',
  'srf',
  'sr2',
  'dng',
  'orf',
  'rw2',
  'raf',
  'pef',
  'srw',
  'raw',
  'x3f',
  'iiq',
  '3fr',
  'fff',
  'mrw',
  'erf',
  'kdc',
  'dcr',
  'psd',
  'psb',
  'exr',
  'hdr',
]);

export interface DynamicRetentionPolicy {
  tier: RetentionTier;
  retentionSeconds: number;
  retentionMinutes: number;
  retentionHours: number;
  reasonId: string;
  reasonEn: string;
  shortLabelId: string;
  shortLabelEn: string;
}

/**
 * Resolves the authoritative server retention window (1 hour vs 3 hours) based on
 * file category (source & target formats) and byte size.
 */
export function resolveDynamicRetentionPolicy(params: {
  sourceFormat?: string | null;
  targetFormat?: string | null;
  fileName?: string | null;
  sizeBytes?: number | null;
  maxOverrideSeconds?: number | null;
}): DynamicRetentionPolicy {
  const srcExt = normalizeExtension(params.sourceFormat || '');
  const tgtExt = normalizeExtension(params.targetFormat || '');
  const fileExt = params.fileName ? normalizeExtension(params.fileName) : '';

  const srcCat = srcExt ? getFormatSpec(srcExt)?.category : undefined;
  const tgtCat = tgtExt ? getFormatSpec(tgtExt)?.category : undefined;
  const fileCat = fileExt ? getFormatSpec(fileExt)?.category : undefined;

  const sizeBytes = Math.max(0, Number(params.sizeBytes || 0));
  const isHeavyCategory =
    (srcCat !== undefined && HEAVY_RETENTION_CATEGORIES.has(srcCat)) ||
    (tgtCat !== undefined && HEAVY_RETENTION_CATEGORIES.has(tgtCat)) ||
    (fileCat !== undefined && HEAVY_RETENTION_CATEGORIES.has(fileCat)) ||
    HEAVY_RAW_IMAGE_EXTENSIONS.has(srcExt) ||
    HEAVY_RAW_IMAGE_EXTENSIONS.has(tgtExt) ||
    HEAVY_RAW_IMAGE_EXTENSIONS.has(fileExt);
  const isLargeFile = sizeBytes > HEAVY_RETENTION_SIZE_THRESHOLD_BYTES;

  const isHeavy = isHeavyCategory || isLargeFile;
  const baseSeconds = isHeavy ? HEAVY_RETENTION_SECONDS : LIGHTWEIGHT_RETENTION_SECONDS;

  const maxCap =
    params.maxOverrideSeconds && Number.isFinite(Number(params.maxOverrideSeconds))
      ? Math.max(300, Math.floor(Number(params.maxOverrideSeconds)))
      : HEAVY_RETENTION_SECONDS;

  const retentionSeconds = Math.max(300, Math.min(baseSeconds, maxCap));
  const retentionMinutes = Math.max(5, Math.round(retentionSeconds / 60));
  const retentionHours = Math.max(1, Math.round(retentionSeconds / 3600));

  if (isHeavy && retentionSeconds > LIGHTWEIGHT_RETENTION_SECONDS) {
    return {
      tier: 'heavy_3h',
      retentionSeconds,
      retentionMinutes,
      retentionHours,
      reasonId: isLargeFile
        ? 'Berkas > 25 MB (retensi 3 jam agar aman di koneksi lambat)'
        : 'Media/Arsip/RAW/CAD (retensi 3 jam agar aman di koneksi lambat)',
      reasonEn: isLargeFile
        ? 'File > 25 MB (3-hour retention for slower links)'
        : 'Media/Archive/RAW/CAD (3-hour retention for slower links)',
      shortLabelId: `${retentionHours} jam`,
      shortLabelEn: `${retentionHours}h`,
    };
  }

  return {
    tier: 'lightweight_1h',
    retentionSeconds,
    retentionMinutes,
    retentionHours,
    reasonId: 'Berkas ringan (auto-hapus ketat 1 jam demi privasi)',
    reasonEn: 'Lightweight file (strict 1-hour auto-delete for privacy)',
    shortLabelId: `${retentionHours} jam`,
    shortLabelEn: `${retentionHours}h`,
  };
}

/**
 * Formats a concise localized label for a retention duration in seconds (e.g., "1 jam" / "3 jam").
 */
export function formatRetentionDurationLabel(
  retentionSeconds: number | null | undefined,
  lang: Language
): string {
  const sec = Math.max(300, Number(retentionSeconds || HEAVY_RETENTION_SECONDS));
  if (sec < 3600) {
    const mins = Math.max(1, Math.round(sec / 60));
    return lang === 'id' ? `${mins} menit` : `${mins} min`;
  }
  const hours = Math.max(1, Math.round(sec / 3600));
  return lang === 'id' ? `${hours} jam` : hours === 1 ? '1 hour' : `${hours} hours`;
}

/**
 * Computes the effective remaining retention policy for an existing job record,
 * deriving it from `retentionSeconds` when present or from category + size.
 */
export function inferJobRetentionPolicy(job: {
  sourceFormat?: string | null;
  targetFormat?: string | null;
  inputFileName?: string | null;
  inputBytes?: number | null;
  outputBytes?: number | null;
  retentionSeconds?: number | null;
}): DynamicRetentionPolicy {
  const effectiveBytes = Math.max(Number(job.inputBytes || 0), Number(job.outputBytes || 0));
  const resolved = resolveDynamicRetentionPolicy({
    sourceFormat: job.sourceFormat,
    targetFormat: job.targetFormat,
    fileName: job.inputFileName,
    sizeBytes: effectiveBytes,
  });
  if (job.retentionSeconds && Number.isFinite(job.retentionSeconds) && job.retentionSeconds > 0) {
    const sec = Math.max(300, Math.floor(job.retentionSeconds));
    const hours = Math.max(1, Math.round(sec / 3600));
    const tier: RetentionTier = sec <= LIGHTWEIGHT_RETENTION_SECONDS ? 'lightweight_1h' : 'heavy_3h';
    return {
      ...resolved,
      tier,
      retentionSeconds: sec,
      retentionMinutes: Math.max(5, Math.round(sec / 60)),
      retentionHours: hours,
      shortLabelId: `${hours} jam`,
      shortLabelEn: `${hours}h`,
    };
  }
  return resolved;
}
