/**
 * VZ Convert — Media & Archive Split/Merge Pure Engine
 *
 * Supports:
 * - Frame-accurate timestamp parsing (`HH:MM:SS.ff`, `MM:SS.ff`, `SS.ff`, SMPTE `HH:MM:SS:ff`)
 * - 3 flexible split modes: custom ranges, N equal parts, fixed clip duration
 * - Local pure PCM WAV splitting into ZIP + multi-WAV merging (zero DOM dependencies)
 * - Batch multi-file split packing with optional ZIP-in-ZIP (`nestedZip`)
 * - Archive merging in 2 modes: `extract_repack` (Anti-Zip-Slip) & `nested_zip`
 * - Cross-extension merge selection classifier (`video`, `audio`, `archive`, `pdf`)
 */
import JSZip from 'jszip';
import { getFormatSpec, normalizeExtension } from '../data/formats';

export interface MediaSplitSegment {
  index: number; // 1-based
  startSec: number;
  endSec: number;
  durationSec: number;
  label: string;
}

export type MergeableFamily = 'video' | 'audio' | 'archive' | 'pdf' | 'mixed';

export interface BatchMergeClassification {
  canMerge: boolean;
  family: MergeableFamily;
  selectedCount: number;
  defaultTarget: string;
  allowedTargets: string[];
  requiresCloud: boolean;
  reasonId?: string;
  reasonEn?: string;
}

/**
 * Parses a timestamp expression with optional frame suffix after decimal point or colon.
 * Examples (with fps=24):
 * - "00:05.12" -> 5 + 12/24 = 5.5s
 * - "01:02:03.06" -> 3723.25s
 * - "00:05:12" (with 3 colon parts -> HH:MM:SS) or "00:01:05:12" (4 parts -> HH:MM:SS:ff)
 * - "12.500" (3 decimal digits -> milliseconds 12.5s)
 * - "45" -> 45s
 */
export function parseTimestampWithFrames(raw: string, fps = 30): number | null {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return null;
  const safeFps = Number.isFinite(fps) && fps > 0 ? fps : 30;

  // SMPTE 4-part HH:MM:SS:ff
  const smpte = trimmed.match(/^(\d{1,2}):(\d{1,2}):(\d{1,2}):(\d{1,3})$/);
  if (smpte) {
    const h = Number(smpte[1]);
    const m = Number(smpte[2]);
    const s = Number(smpte[3]);
    const f = Number(smpte[4]);
    return Number((h * 3600 + m * 60 + s + f / safeFps).toFixed(4));
  }

  // Split decimal fractional / frame part
  const dotIdx = trimmed.lastIndexOf('.');
  let mainPart = trimmed;
  let fracSec = 0;
  if (dotIdx !== -1) {
    mainPart = trimmed.slice(0, dotIdx);
    const suffix = trimmed.slice(dotIdx + 1).trim();
    if (!/^\d+$/.test(suffix)) return null;
    const suffixNum = Number(suffix);
    // 1-2 digits strictly < fps -> interpret as frames (e.g. .12 at 24fps = 0.5s)
    // 3+ digits or >= fps -> interpret as standard decimal seconds (.500 = 0.5s)
    if (suffix.length <= 2 && suffixNum < safeFps) {
      fracSec = suffixNum / safeFps;
    } else {
      fracSec = Number(`0.${suffix}`);
    }
  }

  const colonParts = mainPart.split(':').map((p) => p.trim());
  if (colonParts.some((p) => !/^\d+$/.test(p))) return null;

  let baseSec = 0;
  if (colonParts.length === 1) {
    baseSec = Number(colonParts[0]);
  } else if (colonParts.length === 2) {
    baseSec = Number(colonParts[0]) * 60 + Number(colonParts[1]);
  } else if (colonParts.length === 3) {
    baseSec = Number(colonParts[0]) * 3600 + Number(colonParts[1]) * 60 + Number(colonParts[2]);
  } else {
    return null;
  }

  if (!Number.isFinite(baseSec) || baseSec < 0) return null;
  return Number((baseSec + fracSec).toFixed(4));
}

export function formatSecToTimestamp(sec: number): string {
  const safe = Math.max(0, Number.isFinite(sec) ? sec : 0);
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = (safe % 60).toFixed(2).padStart(5, '0');
  if (h > 0) {
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${s}`;
  }
  return `${String(m).padStart(2, '0')}:${s}`;
}

/**
 * Generates deterministic split segment descriptors for all 3 modes:
 * - `ranges`: comma or newline separated `start - end` pairs (with frame suffix support)
 * - `equal_parts`: N equal clips across `totalDurationSec`
 * - `fixed_duration`: clips of `fixedDurationSec` seconds each
 */
export function planMediaSplitSegments(params: {
  mode: 'ranges' | 'equal_parts' | 'fixed_duration';
  totalDurationSec: number;
  fps?: number;
  rangesText?: string;
  partsCount?: number;
  fixedDurationSec?: number;
}): MediaSplitSegment[] {
  const total = Math.max(0, Number(params.totalDurationSec) || 0);
  const fps = params.fps && params.fps > 0 ? params.fps : 30;
  const segments: MediaSplitSegment[] = [];

  if (params.mode === 'ranges') {
    const rawItems = String(params.rangesText || '')
      .split(/[,;\n]+/)
      .map((s) => s.trim())
      .filter(Boolean);

    let idx = 1;
    for (const item of rawItems) {
      const parts = item.split(/\s*(?:-|–|—|\bto\b|\bsampai\b)\s*/i);
      if (parts.length !== 2) continue;
      const start = parseTimestampWithFrames(parts[0], fps);
      const end = parseTimestampWithFrames(parts[1], fps);
      if (start === null || end === null) continue;
      const clampedStart = total > 0 ? Math.min(start, total) : start;
      const clampedEnd = total > 0 ? Math.min(end, total) : end;
      if (clampedEnd <= clampedStart) continue;
      segments.push({
        index: idx++,
        startSec: Number(clampedStart.toFixed(4)),
        endSec: Number(clampedEnd.toFixed(4)),
        durationSec: Number((clampedEnd - clampedStart).toFixed(4)),
        label: `part-${String(idx - 1).padStart(2, '0')}`,
      });
    }
    return segments;
  }

  if (total <= 0) return [];

  if (params.mode === 'equal_parts') {
    const n = Math.max(2, Math.min(50, Math.round(params.partsCount || 2)));
    const sliceLen = total / n;
    for (let i = 0; i < n; i++) {
      const startSec = Number((i * sliceLen).toFixed(4));
      const endSec = Number((i === n - 1 ? total : (i + 1) * sliceLen).toFixed(4));
      if (endSec <= startSec) continue;
      segments.push({
        index: i + 1,
        startSec,
        endSec,
        durationSec: Number((endSec - startSec).toFixed(4)),
        label: `part-${String(i + 1).padStart(2, '0')}`,
      });
    }
    return segments;
  }

  // fixed_duration
  const step = Math.max(1, Number(params.fixedDurationSec) || 30);
  let cursor = 0;
  let idx = 1;
  while (cursor < total && idx <= 100) {
    const endSec = Math.min(total, cursor + step);
    if (endSec - cursor < 0.05 && idx > 1) break;
    segments.push({
      index: idx,
      startSec: Number(cursor.toFixed(4)),
      endSec: Number(endSec.toFixed(4)),
      durationSec: Number((endSec - cursor).toFixed(4)),
      label: `part-${String(idx).padStart(2, '0')}`,
    });
    cursor = endSec;
    idx++;
  }
  return segments;
}

// ── Pure PCM WAV Header Parsing, Frame-Accurate Split & Merge ──────────────

export interface ParsedPcmWav {
  sampleRate: number;
  numChannels: number;
  bitsPerSample: number;
  blockAlign: number;
  pcmData: Uint8Array;
  durationSec: number;
}

export function parsePcmWavBytes(wavBytes: Uint8Array): ParsedPcmWav {
  if (wavBytes.length < 44) {
    throw new Error('Berkas WAV tidak valid atau terlalu pendek.');
  }
  const dv = new DataView(wavBytes.buffer, wavBytes.byteOffset, wavBytes.byteLength);
  const riff = String.fromCharCode(wavBytes[0], wavBytes[1], wavBytes[2], wavBytes[3]);
  const wave = String.fromCharCode(wavBytes[8], wavBytes[9], wavBytes[10], wavBytes[11]);
  if (riff !== 'RIFF' || wave !== 'WAVE') {
    throw new Error('Header RIFF/WAVE tidak ditemukan pada berkas WAV.');
  }

  let sampleRate = 44100;
  let numChannels = 2;
  let bitsPerSample = 16;
  let pcmData: Uint8Array | null = null;

  let pos = 12;
  while (pos + 8 <= wavBytes.length) {
    const id = String.fromCharCode(
      wavBytes[pos],
      wavBytes[pos + 1],
      wavBytes[pos + 2],
      wavBytes[pos + 3]
    );
    const size = dv.getUint32(pos + 4, true);
    const dataStart = pos + 8;
    const dataEnd = Math.min(wavBytes.length, dataStart + size);

    if (id === 'fmt ' && dataEnd - dataStart >= 16) {
      numChannels = dv.getUint16(dataStart + 2, true) || 1;
      sampleRate = dv.getUint32(dataStart + 4, true) || 44100;
      bitsPerSample = dv.getUint16(dataStart + 14, true) || 16;
    } else if (id === 'data') {
      pcmData = wavBytes.subarray(dataStart, dataEnd);
    }

    pos = dataStart + size + (size % 2);
  }

  if (!pcmData) {
    throw new Error('Chunk data PCM tidak ditemukan pada berkas WAV.');
  }
  const blockAlign = Math.max(1, numChannels * Math.max(1, Math.floor(bitsPerSample / 8)));
  const totalFrames = Math.floor(pcmData.byteLength / blockAlign);
  const durationSec = sampleRate > 0 ? totalFrames / sampleRate : 0;

  return { sampleRate, numChannels, bitsPerSample, blockAlign, pcmData, durationSec };
}

export function buildPcmWavBytes(params: {
  sampleRate: number;
  numChannels: number;
  bitsPerSample: number;
  pcmData: Uint8Array;
}): Uint8Array {
  const bytesPerSample = Math.max(1, Math.floor(params.bitsPerSample / 8));
  const blockAlign = params.numChannels * bytesPerSample;
  const byteRate = params.sampleRate * blockAlign;
  const dataSize = params.pcmData.byteLength;
  const out = new Uint8Array(44 + dataSize);
  const dv = new DataView(out.buffer);

  const writeStr = (off: number, s: string) => {
    for (let i = 0; i < s.length; i++) out[off + i] = s.charCodeAt(i);
  };
  writeStr(0, 'RIFF');
  dv.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  dv.setUint32(16, 16, true);
  dv.setUint16(20, 1, true); // PCM
  dv.setUint16(22, params.numChannels, true);
  dv.setUint32(24, params.sampleRate, true);
  dv.setUint32(28, byteRate, true);
  dv.setUint16(32, blockAlign, true);
  dv.setUint16(34, params.bitsPerSample, true);
  writeStr(36, 'data');
  dv.setUint32(40, dataSize, true);
  out.set(params.pcmData, 44);
  return out;
}

/**
 * Splits a PCM WAV binary into frame-accurate WAV clips based on planned segments.
 */
export function splitWavBytesIntoClips(
  wavBytes: Uint8Array,
  baseName: string,
  segments: MediaSplitSegment[]
): Array<{ fileName: string; bytes: Uint8Array; segment: MediaSplitSegment }> {
  const parsed = parsePcmWavBytes(wavBytes);
  const stem = baseName.replace(/\.[^/.]+$/, '') || 'audio';
  const clips: Array<{ fileName: string; bytes: Uint8Array; segment: MediaSplitSegment }> = [];

  for (const seg of segments) {
    const startFrame = Math.max(0, Math.floor(seg.startSec * parsed.sampleRate));
    const endFrame = Math.min(
      Math.floor(parsed.pcmData.byteLength / parsed.blockAlign),
      Math.ceil(seg.endSec * parsed.sampleRate)
    );
    if (endFrame <= startFrame) continue;
    const slice = parsed.pcmData.subarray(
      startFrame * parsed.blockAlign,
      endFrame * parsed.blockAlign
    );
    const clipWav = buildPcmWavBytes({
      sampleRate: parsed.sampleRate,
      numChannels: parsed.numChannels,
      bitsPerSample: parsed.bitsPerSample,
      pcmData: slice,
    });
    clips.push({
      fileName: `${stem}-${seg.label}.wav`,
      bytes: clipWav,
      segment: seg,
    });
  }
  return clips;
}

/**
 * Splits a WAV binary according to split options and bundles all clips into a downloadable ZIP.
 */
export async function splitWavIntoZip(
  wavBytes: Uint8Array,
  baseName: string,
  segments: MediaSplitSegment[]
): Promise<{ zipBytes: Uint8Array; clipCount: number; clips: Array<{ fileName: string; bytes: Uint8Array }> }> {
  const clips = splitWavBytesIntoClips(wavBytes, baseName, segments);
  if (clips.length === 0) {
    throw new Error('Tidak ada segmen potongan valid yang dapat dihasilkan dari rentang waktu tersebut.');
  }
  const zip = new JSZip();
  for (const clip of clips) {
    zip.file(clip.fileName, clip.bytes);
  }
  const zipBytes = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
  return {
    zipBytes,
    clipCount: clips.length,
    clips: clips.map((c) => ({ fileName: c.fileName, bytes: c.bytes })),
  };
}

/**
 * Merges multiple PCM WAV buffers sequentially into a single WAV file.
 * Uses the first track's sample rate/channel layout and concatenates PCM frames cleanly.
 */
export function mergePcmWavBytes(wavList: Uint8Array[]): Uint8Array {
  if (wavList.length === 0) {
    throw new Error('Minimal satu berkas WAV diperlukan untuk penggabungan.');
  }
  const parsedList = wavList.map((b) => parsePcmWavBytes(b));
  const ref = parsedList[0];
  const totalDataBytes = parsedList.reduce((sum, p) => sum + p.pcmData.byteLength, 0);
  const mergedPcm = new Uint8Array(totalDataBytes);
  let offset = 0;
  for (const p of parsedList) {
    mergedPcm.set(p.pcmData, offset);
    offset += p.pcmData.byteLength;
  }
  return buildPcmWavBytes({
    sampleRate: ref.sampleRate,
    numChannels: ref.numChannels,
    bitsPerSample: ref.bitsPerSample,
    pcmData: mergedPcm,
  });
}

/**
 * Packs split outputs from one or more source files into a ZIP archive.
 * When `nestedZip: true` (and multiple bundles exist), creates a ZIP-in-ZIP structure:
 * each source media file's split clips are packed into `<sourceBaseName>-split.zip`,
 * then all inner ZIPs are packed inside a single master ZIP archive.
 */
export async function packMultiFileSplitBundlesToZip(
  bundles: Array<{
    sourceBaseName: string;
    clips: Array<{ fileName: string; bytes: Uint8Array }>;
  }>,
  options: { nestedZip: boolean }
): Promise<Uint8Array> {
  const master = new JSZip();
  const usedTopNames = new Map<string, number>();

  const dedupeName = (name: string): string => {
    const count = usedTopNames.get(name) || 0;
    usedTopNames.set(name, count + 1);
    if (count === 0) return name;
    const dot = name.lastIndexOf('.');
    return dot !== -1
      ? `${name.slice(0, dot)}-${count + 1}${name.slice(dot)}`
      : `${name}-${count + 1}`;
  };

  if (options.nestedZip && bundles.length > 1) {
    for (const bundle of bundles) {
      const inner = new JSZip();
      for (const clip of bundle.clips) {
        inner.file(clip.fileName, clip.bytes);
      }
      const innerBytes = await inner.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
      const cleanStem = bundle.sourceBaseName.replace(/[^a-zA-Z0-9._-]/g, '_') || 'media';
      master.file(dedupeName(`${cleanStem}-split.zip`), innerBytes);
    }
  } else {
    for (const bundle of bundles) {
      const cleanStem = bundle.sourceBaseName.replace(/[^a-zA-Z0-9._-]/g, '_') || 'media';
      for (const clip of bundle.clips) {
        const entryPath = bundles.length > 1 ? `${cleanStem}/${clip.fileName}` : clip.fileName;
        master.file(dedupeName(entryPath), clip.bytes);
      }
    }
  }

  return master.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

// ── Archive Local Merge (Mode 1: Extract & Repack, Mode 2: Nested ZIP) ─────

export function sanitizeArchiveEntryPath(rawPath: string): string | null {
  const normalized = rawPath.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!normalized || normalized.endsWith('/')) return null;
  const parts = normalized.split('/').filter((p) => p.length > 0 && p !== '.');
  if (parts.length === 0 || parts.some((p) => p === '..')) {
    return null; // Anti-Zip-Slip protection
  }
  return parts.join('/');
}

/**
 * Merges multiple archive files locally into a unified `.zip` archive:
 * - `nested_zip`: packs all original archive files intact inside one outer `.zip` (works with ANY extension including `.rar`, `.tar.zst`, `.7z`, `.zip`).
 * - `extract_repack`: safely extracts ZIP-based archives (Anti-Zip-Slip) and repacks every file into one clean `.zip`.
 */
export async function mergeArchivesLocally(
  files: Array<{ name: string; bytes: Uint8Array }>,
  mode: 'extract_repack' | 'nested_zip'
): Promise<{ zipBytes: Uint8Array; entryCount: number; notes: string }> {
  if (files.length < 2) {
    throw new Error('Pilih minimal 2 berkas arsip untuk digabungkan.');
  }

  const outZip = new JSZip();
  const usedPaths = new Map<string, number>();

  const reserveUniquePath = (candidate: string): string => {
    const count = usedPaths.get(candidate) || 0;
    usedPaths.set(candidate, count + 1);
    if (count === 0) return candidate;
    const dot = candidate.lastIndexOf('.');
    return dot !== -1
      ? `${candidate.slice(0, dot)}-${count + 1}${candidate.slice(dot)}`
      : `${candidate}-${count + 1}`;
  };

  if (mode === 'nested_zip') {
    for (const f of files) {
      const safeName = sanitizeArchiveEntryPath(f.name) || 'archive.bin';
      outZip.file(reserveUniquePath(safeName), f.bytes);
    }
    const zipBytes = await outZip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
    return {
      zipBytes,
      entryCount: files.length,
      notes: `${files.length} arsip digabungkan sebagai arsip bersarang (ZIP di dalam ZIP) tanpa mengekstrak isinya.`,
    };
  }

  // extract_repack mode (locally supports PKZIP-based formats; non-ZIP like .rar/.7z/.tar.zst use cloud container)
  let totalEntries = 0;
  for (const f of files) {
    const ext = normalizeExtension(f.name.split('.').pop() || '');
    const isZipMagic =
      f.bytes.length >= 4 && f.bytes[0] === 0x50 && f.bytes[1] === 0x4b;
    if (!isZipMagic && ext !== 'zip' && ext !== 'jar' && ext !== 'cbz') {
      throw new Error(`CLOUD_ARCHIVE_MERGE_REQUIRED:${ext}`);
    }
    const loaded = await JSZip.loadAsync(f.bytes);
    const folderPrefix = f.name.replace(/\.[^/.]+$/, '').replace(/[^a-zA-Z0-9._-]/g, '_') || 'archive';
    for (const [entryName, entry] of Object.entries(loaded.files)) {
      if (entry.dir) continue;
      const safe = sanitizeArchiveEntryPath(entryName);
      if (!safe) continue;
      const content = await entry.async('uint8array');
      outZip.file(reserveUniquePath(`${folderPrefix}/${safe}`), content);
      totalEntries++;
    }
  }

  const zipBytes = await outZip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
  return {
    zipBytes,
    entryCount: totalEntries,
    notes: `${files.length} arsip diekstrak aman (Anti Zip-Slip) dan dibungkus ulang menjadi ${totalEntries} berkas dalam 1 arsip.`,
  };
}

// ── Cross-Extension Batch Selection Merge Classifier ───────────────────────

/**
 * Classifies a set of selected queue items to determine whether they can be merged together
 * (even across different extensions, e.g., `.mp4` + `.mov`, `.mp3` + `.wav`, `.zip` + `.rar` + `.tar.zst`).
 */
export function classifyBatchMergeSelection(
  items: Array<{ id: string; sourceExt: string }>
): BatchMergeClassification {
  const count = items.length;
  if (count < 2) {
    return {
      canMerge: false,
      family: 'mixed',
      selectedCount: count,
      defaultTarget: 'zip',
      allowedTargets: [],
      requiresCloud: false,
      reasonId: 'Pilih minimal 2 berkas untuk digabungkan.',
      reasonEn: 'Select at least 2 files to merge.',
    };
  }

  const normalizedExts = items.map((i) => normalizeExtension(i.sourceExt));
  const categories = normalizedExts.map((ext) => {
    if (ext === 'pdf') return 'pdf';
    const spec = getFormatSpec(ext);
    return spec?.category || 'other';
  });

  if (categories.every((c) => c === 'pdf')) {
    return {
      canMerge: true,
      family: 'pdf',
      selectedCount: count,
      defaultTarget: 'pdf',
      allowedTargets: ['pdf'],
      requiresCloud: false,
    };
  }

  if (categories.every((c) => c === 'video')) {
    return {
      canMerge: true,
      family: 'video',
      selectedCount: count,
      defaultTarget: 'mp4',
      allowedTargets: ['mp4', 'mkv', 'webm', 'mov', 'avi', 'ts', 'm4v'],
      requiresCloud: true,
    };
  }

  if (categories.every((c) => c === 'audio')) {
    const allWav = normalizedExts.every((e) => e === 'wav');
    return {
      canMerge: true,
      family: 'audio',
      selectedCount: count,
      defaultTarget: allWav ? 'wav' : 'mp3',
      allowedTargets: ['mp3', 'wav', 'flac', 'm4a', 'aac', 'opus', 'ogg'],
      requiresCloud: !allWav,
    };
  }

  if (categories.every((c) => c === 'archive')) {
    const allZip = normalizedExts.every((e) => e === 'zip' || e === 'jar');
    return {
      canMerge: true,
      family: 'archive',
      selectedCount: count,
      defaultTarget: 'zip',
      // RAR is strictly prohibited as output target
      allowedTargets: ['zip', '7z', 'tar.zst', 'tar.gz', 'tar.xz', 'tar.bz2', 'tar.lz4', 'tar'],
      requiresCloud: !allZip,
    };
  }

  return {
    canMerge: false,
    family: 'mixed',
    selectedCount: count,
    defaultTarget: 'zip',
    allowedTargets: [],
    requiresCloud: false,
    reasonId: 'Berkas yang dipilih berasal dari kategori berbeda. Pilih sesama Video, sesama Audio, sesama Arsip, atau sesama PDF.',
    reasonEn: 'Selected files come from incompatible categories. Select all Video, all Audio, all Archives, or all PDFs.',
  };
}
