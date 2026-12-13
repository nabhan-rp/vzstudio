/**
 * VZ Media Studio & VZ Photo — Pure Web-Standard Copy-on-Write (CoW) Delta & Gzip Cold Archive Engine
 *
 * Modeled directly on `nabhan-rp/vzdesk` (`src/utils/cowDeltaEngine.ts`):
 * - Content-addressed SHA-256 deduplicated master blobs (pure synchronous JS SHA-256)
 * - Recursive structural JSON diff/patch (`cow_delta`, `cow_keyframe`, `cow_symlink`)
 * - 2.5-minute single-user edit coalescing (never overwriting v1, named snapshots, or restores)
 * - Periodic keyframe checkpoints every `COW_KEYFRAME_INTERVAL` incremental deltas
 * - Web-Standard `CompressionStream('gzip')` / `DecompressionStream('gzip')` for R2 cold archive offload
 * - Deterministic reconstruction across mixed hot + cold chains
 */
import type { CowRevisionStrategy, CowStorageStats, CowStorageTier } from '../types/studio';

export const COW_HOT_WINDOW_LIMIT = 15;
export const COW_KEYFRAME_INTERVAL = 10;
export const COW_COALESCE_WINDOW_MS = 150_000; // 2.5 minutes
export const COW_ARCHIVE_R2_PREFIX = 'cow-archive';

export interface CowDeltaOp {
  op: 'set' | 'del';
  path: string[];
  value?: unknown;
}

export interface CowMasterBlobRecord {
  blobHash: string;
  entityDomain: 'studio' | 'photo';
  ownerSub: string | null;
  encoding: 'json' | 'gzip';
  payloadText: string | null;
  byteSize: number;
  refCount: number;
  storageTier: CowStorageTier;
  archiveR2Key: string | null;
  createdAt: string;
}

export interface CowRevisionDeltaRecord {
  revId: string;
  masterId: string;
  entityKey: string;
  entityKind: string;
  revision: number;
  baseBlobHash: string;
  parentRevId: string | null;
  chainDepth: number;
  strategy: CowRevisionStrategy;
  deltaJson: string;
  changedKeys: string[];
  deltaBytes: number;
  logicalFullBytes: number;
  summaryNote: string;
  isNamedSnapshot: boolean;
  isRestore: boolean;
  actorSub: string | null;
  actorName: string;
  sessionStartedAt: string;
  storageTier: CowStorageTier;
  archiveR2Key: string | null;
  createdAt: string;
}

export interface CowCommitPlanResult {
  outcome: 'deduped_symlink' | 'coalesced' | 'committed';
  newBlob?: CowMasterBlobRecord;
  incrementRefBlobHash?: string;
  revisionRow: CowRevisionDeltaRecord;
  replacedRevId?: string;
}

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

export function utf8ByteLength(value: string): number {
  return new TextEncoder().encode(value).byteLength;
}

/**
 * Pure synchronous zero-dependency SHA-256 returning lowercase 64-char hex.
 * Runs identically in Cloudflare Workers, Node.js, and Browsers.
 */
export function sha256HexSync(input: string): string {
  const bytes = new TextEncoder().encode(input);
  const bitLen = bytes.length * 8;
  const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64;
  const buf = new Uint8Array(paddedLen);
  buf.set(bytes);
  buf[bytes.length] = 0x80;
  const view = new DataView(buf.buffer);
  const highBits = Math.floor(bitLen / 0x100000000);
  const lowBits = bitLen >>> 0;
  view.setUint32(paddedLen - 8, highBits, false);
  view.setUint32(paddedLen - 4, lowBits, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;
  const w = new Uint32Array(64);

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = view.getUint32(offset + i * 4, false);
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

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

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

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  return [h0, h1, h2, h3, h4, h5, h6, h7]
    .map((n) => n.toString(16).padStart(8, '0'))
    .join('');
}

function isPlainObject(val: unknown): val is Record<string, unknown> {
  return typeof val === 'object' && val !== null && !Array.isArray(val);
}

function deepCloneJson<T>(val: T): T {
  if (val === undefined || val === null) return val;
  return JSON.parse(JSON.stringify(val)) as T;
}

function stableJsonEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== typeof b || a === null || b === null) return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (!stableJsonEqual(a[i], b[i])) return false;
    }
    return true;
  }
  if (isPlainObject(a) && isPlainObject(b)) {
    const ka = Object.keys(a);
    const kb = Object.keys(b);
    if (ka.length !== kb.length) return false;
    for (const key of ka) {
      if (!Object.prototype.hasOwnProperty.call(b, key)) return false;
      if (!stableJsonEqual(a[key], b[key])) return false;
    }
    return true;
  }
  return false;
}

export function canonicalJsonStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((v) => canonicalJsonStringify(v)).join(',')}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJsonStringify(obj[k])}`).join(',')}}`;
}

/**
 * Strips noisy volatile timestamps like `updatedAt` from top-level payload before CoW hashing
 * so metadata timestamp jitter does not emit phantom delta revisions.
 */
export function extractCowCorePayload(payload: Record<string, unknown>): Record<string, unknown> {
  const cloned = deepCloneJson(payload);
  delete cloned.updatedAt;
  return cloned;
}

/**
 * Compute minimal structural Copy-on-Write delta operations between two JSON objects.
 */
export function computeCowDelta(
  prevObj: Record<string, unknown>,
  nextObj: Record<string, unknown>,
  maxDepth = 6
): {
  ops: CowDeltaOp[];
  changedKeys: string[];
  deltaJson: string;
  deltaBytes: number;
  isEmpty: boolean;
} {
  const ops: CowDeltaOp[] = [];
  const topChangedSet = new Set<string>();

  const walk = (prev: unknown, next: unknown, path: string[], depth: number) => {
    if (stableJsonEqual(prev, next)) return;
    if (depth < maxDepth && isPlainObject(prev) && isPlainObject(next)) {
      const keys = new Set([...Object.keys(prev), ...Object.keys(next)]);
      for (const key of keys) {
        const hasPrev = Object.prototype.hasOwnProperty.call(prev, key);
        const hasNext = Object.prototype.hasOwnProperty.call(next, key);
        const childPath = [...path, key];
        if (!hasNext && hasPrev) {
          ops.push({ op: 'del', path: childPath });
          if (childPath.length > 0) topChangedSet.add(childPath[0]);
        } else if (hasNext && !hasPrev) {
          ops.push({ op: 'set', path: childPath, value: deepCloneJson(next[key]) });
          if (childPath.length > 0) topChangedSet.add(childPath[0]);
        } else {
          walk(prev[key], next[key], childPath, depth + 1);
        }
      }
      return;
    }

    if (path.length > 0) {
      ops.push({ op: 'set', path, value: deepCloneJson(next) });
      topChangedSet.add(path[0]);
    }
  };

  walk(prevObj, nextObj, [], 0);
  const deltaJson = JSON.stringify(ops);
  return {
    ops,
    changedKeys: Array.from(topChangedSet).slice(0, 24),
    deltaJson,
    deltaBytes: utf8ByteLength(deltaJson),
    isEmpty: ops.length === 0,
  };
}

/**
 * Deterministically apply a list of CowDeltaOps onto a cloned base object.
 */
export function applyCowDelta<T extends Record<string, unknown>>(
  baseObj: T,
  ops: readonly CowDeltaOp[]
): T {
  const result = deepCloneJson(baseObj) as Record<string, unknown>;
  for (const op of ops) {
    if (!op.path || op.path.length === 0) continue;
    let cursor: Record<string, unknown> = result;
    for (let i = 0; i < op.path.length - 1; i++) {
      const seg = op.path[i];
      if (seg === '__proto__' || seg === 'constructor' || seg === 'prototype') {
        cursor = {};
        break;
      }
      if (!isPlainObject(cursor[seg])) {
        cursor[seg] = {};
      }
      cursor = cursor[seg] as Record<string, unknown>;
    }
    const leaf = op.path[op.path.length - 1];
    if (leaf === '__proto__' || leaf === 'constructor' || leaf === 'prototype') continue;
    if (op.op === 'del') {
      delete cursor[leaf];
    } else {
      cursor[leaf] = deepCloneJson(op.value);
    }
  }
  return result as T;
}

/**
 * Coalescing guard modeled after `vzdesk`: merges rapid edits by the same actor within 2.5 minutes,
 * while strictly protecting revision 1 (baseline), named snapshots, and restore points.
 */
export function shouldCoalesceCowRevision(params: {
  latestRev: Pick<
    CowRevisionDeltaRecord,
    'revision' | 'isNamedSnapshot' | 'isRestore' | 'actorSub' | 'actorName' | 'sessionStartedAt' | 'createdAt'
  > | null;
  actorSub: string | null;
  actorName: string;
  isNamedSnapshot?: boolean;
  isRestore?: boolean;
  nowIso: string;
  coalesceWindowMs?: number;
}): boolean {
  const { latestRev, actorSub, actorName, isNamedSnapshot, isRestore, nowIso } = params;
  if (!latestRev) return false;
  if (latestRev.revision <= 1) return false;
  if (isNamedSnapshot || latestRev.isNamedSnapshot) return false;
  if (isRestore || latestRev.isRestore) return false;

  const sameActor = actorSub && latestRev.actorSub
    ? actorSub === latestRev.actorSub
    : actorName.trim().toLowerCase() === latestRev.actorName.trim().toLowerCase();
  if (!sameActor) return false;

  const anchorTime = Date.parse(latestRev.sessionStartedAt || latestRev.createdAt);
  const nowMs = Date.parse(nowIso);
  if (!Number.isFinite(anchorTime) || !Number.isFinite(nowMs)) return false;

  const windowMs = params.coalesceWindowMs ?? COW_COALESCE_WINDOW_MS;
  return nowMs - anchorTime >= 0 && nowMs - anchorTime <= windowMs;
}

/**
 * Reconstructs a full payload from an ordered chain `[keyframe, delta1, delta2, ..., target]`.
 */
export function reconstructCowPayloadFromChain<T extends Record<string, unknown>>(
  chain: ReadonlyArray<{
    strategy: CowRevisionStrategy;
    baseBlobHash: string;
    deltaJson: string;
  }>,
  blobPayloads: ReadonlyMap<string, Record<string, unknown>>
): T | null {
  if (chain.length === 0) return null;

  // Locate the latest keyframe in the supplied prefix, or fall back to base blob of step 0
  let startIndex = 0;
  for (let i = chain.length - 1; i >= 0; i--) {
    if (chain[i].strategy === 'cow_keyframe') {
      startIndex = i;
      break;
    }
  }

  const baseHash = chain[startIndex].baseBlobHash;
  const baseObj = blobPayloads.get(baseHash);
  if (!baseObj) return null;

  let current = deepCloneJson(baseObj) as Record<string, unknown>;
  for (let i = startIndex; i < chain.length; i++) {
    const step = chain[i];
    if (step.strategy === 'cow_keyframe') {
      const kfBlob = blobPayloads.get(step.baseBlobHash);
      if (!kfBlob) return null;
      current = deepCloneJson(kfBlob);
      continue;
    }
    if (step.strategy === 'cow_symlink') {
      // Symlink points to identical logical state as its parent step in the chain
      continue;
    }
    let ops: CowDeltaOp[] = [];
    try {
      const parsed = JSON.parse(step.deltaJson || '[]');
      if (Array.isArray(parsed)) ops = parsed as CowDeltaOp[];
    } catch {
      ops = [];
    }
    current = applyCowDelta(current, ops);
  }

  return current as T;
}

export function planCowCommit(params: {
  entityDomain: 'studio' | 'photo';
  entityKey: string;
  entityKind: string;
  masterId: string;
  nextPayload: Record<string, unknown>;
  latestRev: CowRevisionDeltaRecord | null;
  latestReconstructedPayload: Record<string, unknown> | null;
  existingExactBlobHashMatch: boolean;
  previousRevisionPayload?: Record<string, unknown> | null;
  actorSub: string | null;
  actorName: string;
  summaryNote: string;
  isNamedSnapshot?: boolean;
  isRestore?: boolean;
  nowIso: string;
}): CowCommitPlanResult {
  const corePayload = extractCowCorePayload(params.nextPayload);
  const fullPayloadText = canonicalJsonStringify(corePayload);
  const fullHash = sha256HexSync(fullPayloadText);
  const fullBytes = utf8ByteLength(fullPayloadText);
  const isNamed = Boolean(params.isNamedSnapshot);
  const isRestore = Boolean(params.isRestore);

  // Dedupe exact same content unless user explicitly pinned a named snapshot or restored a prior rev
  if (params.latestRev && params.latestReconstructedPayload) {
    const latestCoreText = canonicalJsonStringify(extractCowCorePayload(params.latestReconstructedPayload));
    const latestHash = sha256HexSync(latestCoreText);
    if (latestHash === fullHash && !isNamed && !isRestore) {
      return {
        outcome: 'deduped_symlink',
        revisionRow: params.latestRev,
      };
    }

    if (latestHash === fullHash && (isNamed || isRestore)) {
      const nextRev = params.latestRev.revision + 1;
      return {
        outcome: 'committed',
        revisionRow: {
          revId: `${params.entityKey}:v${nextRev}`,
          masterId: params.masterId,
          entityKey: params.entityKey,
          entityKind: params.entityKind,
          revision: nextRev,
          baseBlobHash: params.latestRev.baseBlobHash,
          parentRevId: params.latestRev.revId,
          chainDepth: params.latestRev.chainDepth,
          strategy: 'cow_symlink',
          deltaJson: '[]',
          changedKeys: ['snapshot'],
          deltaBytes: 0,
          logicalFullBytes: fullBytes,
          summaryNote: params.summaryNote || (isNamed ? 'Snapshot Manual' : 'Pulihkan Versi'),
          isNamedSnapshot: isNamed,
          isRestore,
          actorSub: params.actorSub,
          actorName: params.actorName,
          sessionStartedAt: params.nowIso,
          storageTier: 'd1_hot',
          archiveR2Key: null,
          createdAt: params.nowIso,
        },
      };
    }
  }

  // Coalesce rapid single-user edits within 2.5 minutes (comparing against latest's parent if present)
  const canCoalesce = shouldCoalesceCowRevision({
    latestRev: params.latestRev,
    actorSub: params.actorSub,
    actorName: params.actorName,
    isNamedSnapshot: isNamed,
    isRestore,
    nowIso: params.nowIso,
  });

  if (canCoalesce && params.latestRev && params.latestRev.strategy === 'cow_delta' && params.previousRevisionPayload) {
    const prevCore = extractCowCorePayload(params.previousRevisionPayload);
    const diff = computeCowDelta(prevCore, corePayload);
    if (diff.deltaBytes < fullBytes * 0.72) {
      const updatedRev: CowRevisionDeltaRecord = {
        ...params.latestRev,
        deltaJson: diff.deltaJson,
        changedKeys: diff.changedKeys,
        deltaBytes: diff.deltaBytes,
        logicalFullBytes: fullBytes,
        summaryNote: params.summaryNote || params.latestRev.summaryNote || 'Autosave',
        createdAt: params.nowIso,
        storageTier: 'd1_hot',
        archiveR2Key: null,
      };
      return {
        outcome: 'coalesced',
        revisionRow: updatedRev,
        replacedRevId: params.latestRev.revId,
      };
    }
  }

  const nextRevision = (params.latestRev?.revision || 0) + 1;

  // Try incremental delta when an active keyframe chain exists and depth < keyframe interval
  if (
    params.latestRev &&
    params.latestReconstructedPayload &&
    params.latestRev.chainDepth < COW_KEYFRAME_INTERVAL - 1 &&
    !isRestore
  ) {
    const prevCore = extractCowCorePayload(params.latestReconstructedPayload);
    const diff = computeCowDelta(prevCore, corePayload);
    if (diff.isEmpty) {
      return {
        outcome: 'deduped_symlink',
        revisionRow: params.latestRev,
      };
    }
    // Emit delta when compact (< 72% of full payload size)
    if (diff.deltaBytes < fullBytes * 0.72) {
      return {
        outcome: 'committed',
        revisionRow: {
          revId: `${params.entityKey}:v${nextRevision}`,
          masterId: params.masterId,
          entityKey: params.entityKey,
          entityKind: params.entityKind,
          revision: nextRevision,
          baseBlobHash: params.latestRev.baseBlobHash,
          parentRevId: params.latestRev.revId,
          chainDepth: params.latestRev.chainDepth + 1,
          strategy: 'cow_delta',
          deltaJson: diff.deltaJson,
          changedKeys: diff.changedKeys,
          deltaBytes: diff.deltaBytes,
          logicalFullBytes: fullBytes,
          summaryNote: params.summaryNote || (isNamed ? 'Snapshot Manual' : 'Autosave'),
          isNamedSnapshot: isNamed,
          isRestore,
          actorSub: params.actorSub,
          actorName: params.actorName,
          sessionStartedAt: params.nowIso,
          storageTier: 'd1_hot',
          archiveR2Key: null,
          createdAt: params.nowIso,
        },
      };
    }
  }

  // Emit Keyframe Checkpoint + content-addressed SHA-256 Master Blob
  const newBlob: CowMasterBlobRecord | undefined = params.existingExactBlobHashMatch
    ? undefined
    : {
        blobHash: fullHash,
        entityDomain: params.entityDomain,
        ownerSub: params.actorSub,
        encoding: 'json',
        payloadText: JSON.stringify(corePayload),
        byteSize: fullBytes,
        refCount: 1,
        storageTier: 'd1_hot',
        archiveR2Key: null,
        createdAt: params.nowIso,
      };

  return {
    outcome: 'committed',
    newBlob,
    incrementRefBlobHash: params.existingExactBlobHashMatch ? fullHash : undefined,
    revisionRow: {
      revId: `${params.entityKey}:v${nextRevision}`,
      masterId: params.masterId,
      entityKey: params.entityKey,
      entityKind: params.entityKind,
      revision: nextRevision,
      baseBlobHash: fullHash,
      parentRevId: params.latestRev?.revId ?? null,
      chainDepth: 0,
      strategy: 'cow_keyframe',
      deltaJson: '[]',
      changedKeys: isRestore ? ['restore'] : ['keyframe'],
      deltaBytes: 0,
      logicalFullBytes: fullBytes,
      summaryNote: params.summaryNote || (isNamed ? 'Snapshot Manual' : isRestore ? 'Pulihkan Versi' : 'Autosave'),
      isNamedSnapshot: isNamed,
      isRestore,
      actorSub: params.actorSub,
      actorName: params.actorName,
      sessionStartedAt: params.nowIso,
      storageTier: 'd1_hot',
      archiveR2Key: null,
      createdAt: params.nowIso,
    },
  };
}

export function computeCowStorageStats(params: {
  revisions: ReadonlyArray<
    Pick<CowRevisionDeltaRecord, 'baseBlobHash' | 'deltaBytes' | 'logicalFullBytes' | 'storageTier'>
  >;
  blobs: ReadonlyArray<Pick<CowMasterBlobRecord, 'blobHash' | 'byteSize'>>;
}): CowStorageStats {
  const referenced = new Set(params.revisions.map((r) => r.baseBlobHash));
  let blobBytes = 0;
  let uniqueBlobs = 0;
  for (const blob of params.blobs) {
    if (referenced.size === 0 || referenced.has(blob.blobHash)) {
      blobBytes += Math.max(0, blob.byteSize);
      uniqueBlobs += 1;
    }
  }

  let deltaBytesTotal = 0;
  let logicalFullBytesTotal = 0;
  let hotRevisions = 0;
  let coldRevisions = 0;

  for (const rev of params.revisions) {
    deltaBytesTotal += Math.max(0, rev.deltaBytes);
    logicalFullBytesTotal += Math.max(0, rev.logicalFullBytes);
    if (rev.storageTier === 'r2_cold') coldRevisions += 1;
    else hotRevisions += 1;
  }

  const storedBytes = blobBytes + deltaBytesTotal;
  const savedBytes = Math.max(0, logicalFullBytesTotal - storedBytes);
  const savedPercent =
    logicalFullBytesTotal > 0 ? Math.round((savedBytes / logicalFullBytesTotal) * 1000) / 10 : 0;

  return {
    totalRevisions: params.revisions.length,
    hotRevisions,
    coldRevisions,
    uniqueBlobs,
    logicalFullBytes: logicalFullBytesTotal,
    storedBytes,
    savedBytes,
    savedPercent,
  };
}

export function buildCowArchiveR2Key(
  domain: 'studio' | 'photo',
  entityKey: string,
  revision: number
): string {
  const safeKey = entityKey.replace(/[^a-zA-Z0-9:_-]+/g, '_');
  return `${COW_ARCHIVE_R2_PREFIX}/${domain}/${safeKey}/rev-${revision}.json.gz`;
}

export function buildCowBlobArchiveR2Key(domain: 'studio' | 'photo', blobHash: string): string {
  const safeHash = blobHash.replace(/[^a-f0-9]/gi, '').slice(0, 64) || 'blob';
  return `${COW_ARCHIVE_R2_PREFIX}/${domain}/blobs/${safeHash}.json.gz`;
}

/**
 * Compresses UTF-8 text into a Gzip byte array using Web-Standard CompressionStream.
 */
export async function gzipCompressUtf8(text: string): Promise<Uint8Array> {
  const input = new TextEncoder().encode(text);
  const cs = new CompressionStream('gzip');
  const writer = cs.writable.getWriter();
  await writer.write(input);
  await writer.close();
  const buf = await new Response(cs.readable).arrayBuffer();
  return new Uint8Array(buf);
}

/**
 * Decompresses Gzip bytes/stream back into UTF-8 text using Web-Standard DecompressionStream.
 */
export async function gzipDecompressUtf8(
  source: Uint8Array | ArrayBuffer | ReadableStream<Uint8Array>
): Promise<string> {
  let readable: ReadableStream<Uint8Array>;
  if (source instanceof ReadableStream) {
    readable = source;
  } else {
    const ab: ArrayBuffer =
      source instanceof Uint8Array ? (source.slice().buffer as ArrayBuffer) : source;
    readable = new Blob([ab]).stream();
  }
  const ds = new DecompressionStream('gzip');
  const writer = ds.writable.getWriter();
  const reader = readable.getReader();
  void (async () => {
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) await writer.write(value.slice());
      }
      await writer.close();
    } catch (err) {
      await writer.abort(err);
    }
  })();
  return new Response(ds.readable).text();
}
