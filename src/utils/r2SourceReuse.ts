/**
 * VZ Convert (convert.vz.gay) — Zero-Reupload R2 Source Reuse (< 3h) & Streaming SHA-256 Verifier.
 *
 * Prevents duplicate R2 input uploads and saves bucket storage when users click "Konversi Ulang"
 * (Re-convert) within the active retention window (1h lightweight / 3h heavy):
 * 1. Computes cryptographic SHA-256 of local source files (hardware `crypto.subtle` for <= 32 MiB,
 *    constant-memory 4 MiB streaming FIPS 180-4 SHA-256 for > 32 MiB up to 768 MiB).
 * 2. Evaluates strict server-side reuse eligibility: actor ownership, unexpired retention window
 *    with >= 60s safety margin, exact byte length, matching source format, safe `temp/` R2 key,
 *    and constant-time SHA-256 proof-of-possession.
 * 3. Protects shared `r2_input_key` objects during DELETE / cron sweeps via active-reference checks.
 */
import { normalizeExtension } from '../data/formats';
import { sanitizeR2ObjectKey, timingSafeStringEqual } from './vzAuthVerify';

export const MIN_R2_REUSE_REMAINING_MS = 60_000; // Require >= 60s before expiry so container has time to stream
export const WEBCRYPTO_SINGLE_SHOT_SHA256_MAX_BYTES = 32 * 1024 * 1024; // 32 MiB
export const STREAMING_SHA256_CHUNK_BYTES = 4 * 1024 * 1024; // 4 MiB constant RAM buffer for huge files

const SHA256_HEX_REGEX = /^[a-f0-9]{64}$/i;
const VALID_JOB_ID_REGEX = /^vzc_[a-zA-Z0-9_-]{4,64}$/;

/**
 * Validates and normalizes a 64-character lowercase SHA-256 hex digest.
 */
export function normalizeSha256Hex(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim().toLowerCase();
  return SHA256_HEX_REGEX.test(trimmed) ? trimmed : null;
}

/**
 * Validates a reusable source job ID (`vzc_...`).
 */
export function normalizeReusableJobId(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  return VALID_JOB_ID_REGEX.test(trimmed) ? trimmed : null;
}

// Standard FIPS 180-4 SHA-256 round constants
const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

/**
 * Pure, dependency-free incremental FIPS 180-4 SHA-256 hasher.
 * Enables hashing 100–768 MiB files in 4 MiB slices with constant memory (~4 MiB)
 * on both low-RAM mobile browsers and Node/Worker runtimes.
 */
export class IncrementalSha256 {
  private h0 = 0x6a09e667;
  private h1 = 0xbb67ae85;
  private h2 = 0x3c6ef372;
  private h3 = 0xa54ff53a;
  private h4 = 0x510e527f;
  private h5 = 0x9b05688c;
  private h6 = 0x1f83d9ab;
  private h7 = 0x5be0cd19;

  private readonly block = new Uint8Array(64);
  private readonly w = new Uint32Array(64);
  private blockLen = 0;
  private totalBytes = 0;

  update(chunk: Uint8Array): this {
    const len = chunk.byteLength;
    if (len === 0) return this;
    this.totalBytes += len;

    let offset = 0;
    if (this.blockLen > 0) {
      const need = 64 - this.blockLen;
      if (len < need) {
        this.block.set(chunk, this.blockLen);
        this.blockLen += len;
        return this;
      }
      this.block.set(chunk.subarray(0, need), this.blockLen);
      this.compress(this.block, 0);
      this.blockLen = 0;
      offset = need;
    }

    while (offset + 64 <= len) {
      this.compress(chunk, offset);
      offset += 64;
    }

    if (offset < len) {
      const rem = len - offset;
      this.block.set(chunk.subarray(offset), 0);
      this.blockLen = rem;
    }
    return this;
  }

  private compress(buf: Uint8Array, offset: number): void {
    const w = this.w;
    for (let i = 0; i < 16; i++) {
      const j = offset + i * 4;
      w[i] =
        ((buf[j] << 24) | (buf[j + 1] << 16) | (buf[j + 2] << 8) | buf[j + 3]) >>> 0;
    }
    for (let i = 16; i < 64; i++) {
      const s0 =
        ((w[i - 15] >>> 7) | (w[i - 15] << 25)) ^
        ((w[i - 15] >>> 18) | (w[i - 15] << 14)) ^
        (w[i - 15] >>> 3);
      const s1 =
        ((w[i - 2] >>> 17) | (w[i - 2] << 15)) ^
        ((w[i - 2] >>> 19) | (w[i - 2] << 13)) ^
        (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let a = this.h0;
    let b = this.h1;
    let c = this.h2;
    let d = this.h3;
    let e = this.h4;
    let f = this.h5;
    let g = this.h6;
    let h = this.h7;

    for (let i = 0; i < 64; i++) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    this.h0 = (this.h0 + a) >>> 0;
    this.h1 = (this.h1 + b) >>> 0;
    this.h2 = (this.h2 + c) >>> 0;
    this.h3 = (this.h3 + d) >>> 0;
    this.h4 = (this.h4 + e) >>> 0;
    this.h5 = (this.h5 + f) >>> 0;
    this.h6 = (this.h6 + g) >>> 0;
    this.h7 = (this.h7 + h) >>> 0;
  }

  digestHex(): string {
    const padBlock = new Uint8Array(64);
    padBlock.set(this.block.subarray(0, this.blockLen), 0);
    padBlock[this.blockLen] = 0x80;

    if (this.blockLen >= 56) {
      this.compress(padBlock, 0);
      padBlock.fill(0);
    }

    // 64-bit big-endian bit length (safe up to 2^53 / 8 = ~1 PB)
    const highBits = Math.floor(this.totalBytes / 0x20000000);
    const lowBits = (this.totalBytes * 8) >>> 0;
    const view = new DataView(padBlock.buffer);
    view.setUint32(56, highBits >>> 0, false);
    view.setUint32(60, lowBits, false);
    this.compress(padBlock, 0);

    const words = [this.h0, this.h1, this.h2, this.h3, this.h4, this.h5, this.h6, this.h7];
    return words.map((word) => word.toString(16).padStart(8, '0')).join('');
  }
}

export async function computeBytesSha256Hex(bytes: Uint8Array): Promise<string> {
  if (typeof crypto !== 'undefined' && crypto.subtle?.digest) {
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    const digest = await crypto.subtle.digest('SHA-256', copy.buffer);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  return new IncrementalSha256().update(bytes).digestHex();
}

/**
 * Computes lowercase 64-hex SHA-256 for any File/Blob without spiking RAM on large media:
 * - <= 32 MiB: hardware-accelerated `crypto.subtle.digest`
 * - > 32 MiB: zero-copy `blob.slice()` 4 MiB streaming chunks via `IncrementalSha256`
 */
export async function computeBlobSha256Hex(
  blob: Blob,
  signal?: AbortSignal
): Promise<string> {
  if (signal?.aborted) {
    throw new DOMException('Perhitungan hash dibatalkan oleh pengguna.', 'AbortError');
  }

  if (
    blob.size <= WEBCRYPTO_SINGLE_SHOT_SHA256_MAX_BYTES &&
    typeof crypto !== 'undefined' &&
    crypto.subtle?.digest
  ) {
    const buf = await blob.arrayBuffer();
    if (signal?.aborted) {
      throw new DOMException('Perhitungan hash dibatalkan oleh pengguna.', 'AbortError');
    }
    const digest = await crypto.subtle.digest('SHA-256', buf);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }

  const hasher = new IncrementalSha256();
  let offset = 0;
  while (offset < blob.size) {
    if (signal?.aborted) {
      throw new DOMException('Perhitungan hash dibatalkan oleh pengguna.', 'AbortError');
    }
    const end = Math.min(blob.size, offset + STREAMING_SHA256_CHUNK_BYTES);
    const sliceBuf = await blob.slice(offset, end).arrayBuffer();
    hasher.update(new Uint8Array(sliceBuf));
    offset = end;
  }
  return hasher.digestHex();
}

export type R2SourceReuseRejectionReason =
  | 'unauthorized_actor'
  | 'missing_r2_input_key'
  | 'invalid_r2_input_key'
  | 'expired_or_expiring_soon'
  | 'source_format_mismatch'
  | 'input_size_mismatch'
  | 'invalid_client_hash'
  | 'missing_server_hash'
  | 'hash_mismatch'
  | 'r2_object_missing'
  | 'r2_size_mismatch';

export interface R2SourceReuseEvaluationResult {
  allowed: boolean;
  r2InputKey: string | null;
  verifiedSha256: string | null;
  effectiveExpiresAt: string | null;
  reason?: R2SourceReuseRejectionReason;
}

export interface EvaluateR2SourceReuseParams {
  actorCanAccessSource: boolean;
  sourceR2InputKey: string | null | undefined;
  sourceFormat: string;
  requestedSourceFormat: string;
  sourceInputBytes: number;
  requestedInputBytes: number;
  sourceSha256: string | null | undefined;
  requestedSha256: string | null | undefined;
  sourceExpiresAt: string | null | undefined;
  r2ObjectMeta?: {
    exists: boolean;
    sizeBytes?: number | null;
    customExpiresAt?: string | null;
  };
  nowMs?: number;
  minRemainingMs?: number;
}

/**
 * Pure server-side gate for zero-reupload R2 source reuse (< 1h / < 3h).
 * Enforces actor ownership, safe `temp/` confinement, active retention window,
 * exact format & byte length, live R2 object check, and constant-time SHA-256 verification.
 */
export async function evaluateR2SourceReuse(
  params: EvaluateR2SourceReuseParams
): Promise<R2SourceReuseEvaluationResult> {
  if (!params.actorCanAccessSource) {
    return { allowed: false, r2InputKey: null, verifiedSha256: null, effectiveExpiresAt: null, reason: 'unauthorized_actor' };
  }

  if (!params.sourceR2InputKey || !params.sourceR2InputKey.trim()) {
    return { allowed: false, r2InputKey: null, verifiedSha256: null, effectiveExpiresAt: null, reason: 'missing_r2_input_key' };
  }

  const safeKey = sanitizeR2ObjectKey(params.sourceR2InputKey);
  if (!safeKey || !safeKey.startsWith('temp/')) {
    return { allowed: false, r2InputKey: null, verifiedSha256: null, effectiveExpiresAt: null, reason: 'invalid_r2_input_key' };
  }

  const nowMs = params.nowMs ?? Date.now();
  const minRemainingMs = Math.max(0, params.minRemainingMs ?? MIN_R2_REUSE_REMAINING_MS);

  const candidateExpiryMs: number[] = [];
  if (params.sourceExpiresAt) {
    const parsed = Date.parse(params.sourceExpiresAt);
    if (Number.isFinite(parsed)) candidateExpiryMs.push(parsed);
  }
  if (params.r2ObjectMeta?.customExpiresAt) {
    const parsed = Date.parse(params.r2ObjectMeta.customExpiresAt);
    if (Number.isFinite(parsed)) candidateExpiryMs.push(parsed);
  }

  if (candidateExpiryMs.length === 0) {
    return { allowed: false, r2InputKey: null, verifiedSha256: null, effectiveExpiresAt: null, reason: 'expired_or_expiring_soon' };
  }

  const earliestExpiryMs = Math.min(...candidateExpiryMs);
  if (earliestExpiryMs - nowMs < minRemainingMs) {
    return {
      allowed: false,
      r2InputKey: null,
      verifiedSha256: null,
      effectiveExpiresAt: new Date(earliestExpiryMs).toISOString(),
      reason: 'expired_or_expiring_soon',
    };
  }

  const srcFmt = normalizeExtension(params.sourceFormat);
  const reqFmt = normalizeExtension(params.requestedSourceFormat);
  if (!srcFmt || srcFmt !== reqFmt) {
    return { allowed: false, r2InputKey: null, verifiedSha256: null, effectiveExpiresAt: null, reason: 'source_format_mismatch' };
  }

  const srcBytes = Math.max(0, Math.floor(Number(params.sourceInputBytes || 0)));
  const reqBytes = Math.max(0, Math.floor(Number(params.requestedInputBytes || 0)));
  if (srcBytes <= 0 || srcBytes !== reqBytes) {
    return { allowed: false, r2InputKey: null, verifiedSha256: null, effectiveExpiresAt: null, reason: 'input_size_mismatch' };
  }

  const normalizedClientHash = normalizeSha256Hex(params.requestedSha256);
  if (!normalizedClientHash) {
    return { allowed: false, r2InputKey: null, verifiedSha256: null, effectiveExpiresAt: null, reason: 'invalid_client_hash' };
  }

  const normalizedServerHash = normalizeSha256Hex(params.sourceSha256);
  if (!normalizedServerHash) {
    return { allowed: false, r2InputKey: null, verifiedSha256: null, effectiveExpiresAt: null, reason: 'missing_server_hash' };
  }

  const hashMatch = await timingSafeStringEqual(normalizedServerHash, normalizedClientHash);
  if (!hashMatch) {
    return { allowed: false, r2InputKey: null, verifiedSha256: null, effectiveExpiresAt: null, reason: 'hash_mismatch' };
  }

  if (params.r2ObjectMeta) {
    if (!params.r2ObjectMeta.exists) {
      return { allowed: false, r2InputKey: null, verifiedSha256: null, effectiveExpiresAt: null, reason: 'r2_object_missing' };
    }
    if (
      typeof params.r2ObjectMeta.sizeBytes === 'number' &&
      Number.isFinite(params.r2ObjectMeta.sizeBytes) &&
      params.r2ObjectMeta.sizeBytes !== srcBytes
    ) {
      return { allowed: false, r2InputKey: null, verifiedSha256: null, effectiveExpiresAt: null, reason: 'r2_size_mismatch' };
    }
  }

  return {
    allowed: true,
    r2InputKey: safeKey,
    verifiedSha256: normalizedServerHash,
    effectiveExpiresAt: new Date(earliestExpiryMs).toISOString(),
  };
}

/**
 * Pure reference-count filter for safe R2 deletion when multiple jobs share one `r2_input_key`.
 * Only deletes keys under `temp/` that are NOT still referenced by any active/unexpired job.
 */
export function selectDeletableR2Keys(
  candidateKeys: ReadonlyArray<string | null | undefined>,
  stillActiveInputKeys: ReadonlySet<string>
): string[] {
  const result = new Set<string>();
  for (const rawKey of candidateKeys) {
    const safeKey = sanitizeR2ObjectKey(rawKey);
    if (!safeKey || !safeKey.startsWith('temp/')) continue;
    if (stillActiveInputKeys.has(safeKey)) continue;
    result.add(safeKey);
  }
  return Array.from(result);
}

/**
 * Client-side preflight check to decide whether attempting zero-reupload R2 reuse is worthwhile
 * before calling `POST /api/v1/convert/jobs` (avoids an unnecessary round-trip on expired/purged items).
 */
export function canAttemptClientR2Reuse(params: {
  remoteJobId?: string | null;
  purgedFromServer?: boolean;
  serverExpiresAt?: string | null;
  nowMs?: number;
  minRemainingMs?: number;
}): boolean {
  if (!normalizeReusableJobId(params.remoteJobId)) return false;
  if (params.purgedFromServer) return false;
  if (!params.serverExpiresAt) return true; // Let server verify authoritative expiry
  const parsed = Date.parse(params.serverExpiresAt);
  if (!Number.isFinite(parsed)) return true;
  const nowMs = params.nowMs ?? Date.now();
  const minRemainingMs = params.minRemainingMs ?? MIN_R2_REUSE_REMAINING_MS;
  return parsed - nowMs >= minRemainingMs;
}
