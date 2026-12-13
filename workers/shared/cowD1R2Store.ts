/**
 * Cloudflare D1 + R2 Copy-on-Write Persistence & Cold Gzip Archive Store
 * Shared between Studio (`STUDIO_DB` / expansion shards) and VZ Photo (`PHOTOS_DB` / expansion shards).
 *
 * - Keeps newest `COW_HOT_WINDOW_LIMIT` (15) revisions inline in D1 (`d1_hot`)
 * - Automatically compresses revisions #16+ and orphaned cold blobs with `gzipCompressUtf8` -> R2 (`cow-archive/...`)
 * - Reconstructs any historical revision (hot OR R2 cold) transparently on restore
 */
import type { CowStorageStats, StudioAutosaveRevisionSummary } from '../../src/types/studio';
import {
  buildCowArchiveR2Key,
  buildCowBlobArchiveR2Key,
  computeCowStorageStats,
  COW_HOT_WINDOW_LIMIT,
  gzipCompressUtf8,
  gzipDecompressUtf8,
  planCowCommit,
  reconstructCowPayloadFromChain,
  type CowMasterBlobRecord,
  type CowRevisionDeltaRecord,
} from '../../src/utils/cowDeltaEngine';
import {
  ensureDomainShardSchema,
  type D1DatabaseLike,
  type D1ShardPair,
  type R2BucketLike,
} from './d1ShardRouter';

function parseStringArray(raw: unknown): string[] {
  try {
    const parsed = JSON.parse(String(raw || '[]'));
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

function mapDeltaRow(r: Record<string, unknown>): CowRevisionDeltaRecord {
  return {
    revId: String(r.rev_id),
    masterId: String(r.master_id || ''),
    entityKey: String(r.entity_key),
    entityKind: String(r.entity_kind),
    revision: Number(r.revision || 1),
    baseBlobHash: String(r.base_blob_hash),
    parentRevId: r.parent_rev_id ? String(r.parent_rev_id) : null,
    chainDepth: Number(r.chain_depth || 0),
    strategy: String(r.strategy || 'cow_keyframe') as CowRevisionDeltaRecord['strategy'],
    deltaJson: String(r.delta_json || '[]'),
    changedKeys: parseStringArray(r.changed_keys_json),
    deltaBytes: Number(r.delta_bytes || 0),
    logicalFullBytes: Number(r.logical_full_bytes || 0),
    summaryNote: String(r.summary_note || ''),
    isNamedSnapshot: Number(r.is_named_snapshot || 0) === 1,
    isRestore: Number(r.is_restore || 0) === 1,
    actorSub: r.actor_sub ? String(r.actor_sub) : null,
    actorName: String(r.actor_name || 'Kreator VZ'),
    sessionStartedAt: String(r.session_started_at || r.created_at || ''),
    storageTier: String(r.storage_tier || 'd1_hot') as CowRevisionDeltaRecord['storageTier'],
    archiveR2Key: r.archive_r2_key ? String(r.archive_r2_key) : null,
    createdAt: String(r.created_at || ''),
  };
}

function mapBlobRow(r: Record<string, unknown>): CowMasterBlobRecord {
  return {
    blobHash: String(r.blob_hash),
    entityDomain: (String(r.entity_domain || 'studio') === 'photo' ? 'photo' : 'studio'),
    ownerSub: r.owner_sub ? String(r.owner_sub) : null,
    encoding: String(r.encoding || 'json') === 'gzip' ? 'gzip' : 'json',
    payloadText: r.payload_text != null ? String(r.payload_text) : null,
    byteSize: Number(r.byte_size || 0),
    refCount: Number(r.ref_count || 1),
    storageTier: String(r.storage_tier || 'd1_hot') as CowMasterBlobRecord['storageTier'],
    archiveR2Key: r.archive_r2_key ? String(r.archive_r2_key) : null,
    createdAt: String(r.created_at || ''),
  };
}

export function toRevisionSummary(r: CowRevisionDeltaRecord, coalesced = false): StudioAutosaveRevisionSummary {
  return {
    revision: r.revision,
    payloadHash: r.baseBlobHash,
    sizeBytes: r.logicalFullBytes,
    summaryNote: r.summaryNote,
    isNamedSnapshot: r.isNamedSnapshot,
    actorName: r.actorName,
    savedAt: r.createdAt,
    strategy: r.strategy,
    storageTier: r.storageTier,
    changedKeys: r.changedKeys,
    deltaBytes: r.deltaBytes,
    coalesced,
  };
}

async function resolveBlobObject(
  dbList: D1DatabaseLike[],
  r2: R2BucketLike | undefined,
  blobHash: string
): Promise<Record<string, unknown> | null> {
  for (const db of dbList) {
    const row = await db
      .prepare(`SELECT * FROM cow_master_blobs WHERE blob_hash = ? LIMIT 1`)
      .bind(blobHash)
      .first<Record<string, unknown>>();
    if (!row) continue;
    const mapped = mapBlobRow(row);
    if (mapped.payloadText) {
      try {
        return JSON.parse(mapped.payloadText) as Record<string, unknown>;
      } catch {
        // try archive fallback
      }
    }
    if (mapped.archiveR2Key && r2) {
      const obj = await r2.get(mapped.archiveR2Key).catch(() => null);
      if (obj) {
        try {
          const text = await gzipDecompressUtf8(obj.body);
          return JSON.parse(text) as Record<string, unknown>;
        } catch {
          // try next db
        }
      }
    }
  }
  return null;
}

async function hydrateDeltaRowIfArchived(
  row: CowRevisionDeltaRecord,
  r2: R2BucketLike | undefined
): Promise<CowRevisionDeltaRecord> {
  if (row.storageTier !== 'r2_cold' || !row.archiveR2Key || !r2) {
    return row;
  }
  if (row.strategy === 'cow_keyframe' || row.strategy === 'cow_symlink') {
    return row;
  }
  try {
    const obj = await r2.get(row.archiveR2Key);
    if (!obj) return row;
    const text = await gzipDecompressUtf8(obj.body);
    const parsed = JSON.parse(text) as { deltaJson?: string };
    if (typeof parsed.deltaJson === 'string') {
      return { ...row, deltaJson: parsed.deltaJson };
    }
  } catch {
    // keep inline deltaJson if archive unreadable
  }
  return row;
}

async function fetchEntityRevisionsAcrossDbs(
  dbList: D1DatabaseLike[],
  entityKey: string,
  limit = 50,
  maxRevision?: number
): Promise<CowRevisionDeltaRecord[]> {
  const byRev = new Map<number, CowRevisionDeltaRecord>();
  for (const db of dbList) {
    const res = typeof maxRevision === 'number'
      ? await db
          .prepare(
            `SELECT * FROM cow_revision_deltas WHERE entity_key = ? AND revision <= ? ORDER BY revision DESC LIMIT ?`
          )
          .bind(entityKey, maxRevision, limit)
          .all<Record<string, unknown>>()
      : await db
          .prepare(
            `SELECT * FROM cow_revision_deltas WHERE entity_key = ? ORDER BY revision DESC LIMIT ?`
          )
          .bind(entityKey, limit)
          .all<Record<string, unknown>>();
    for (const r of res.results || []) {
      const mapped = mapDeltaRow(r);
      if (!byRev.has(mapped.revision)) {
        byRev.set(mapped.revision, mapped);
      }
    }
  }
  return Array.from(byRev.values()).sort((a, b) => b.revision - a.revision);
}

export async function reconstructCowRevisionFromStore<T extends Record<string, unknown>>(params: {
  shard: D1ShardPair;
  domain: 'studio' | 'photo';
  r2?: R2BucketLike;
  entityKey: string;
  targetRevision?: number;
}): Promise<{ payload: T; revisionRow: CowRevisionDeltaRecord } | null> {
  const dbs = [params.shard.primary, params.shard.fallback].filter(
    (d): d is D1DatabaseLike => Boolean(d)
  );
  if (dbs.length === 0) return null;
  for (const db of dbs) {
    await ensureDomainShardSchema(db, params.domain);
  }

  const allDesc = await fetchEntityRevisionsAcrossDbs(
    dbs,
    params.entityKey,
    200,
    params.targetRevision
  );
  if (allDesc.length === 0) return null;

  const targetRow = params.targetRevision
    ? allDesc.find((r) => r.revision === params.targetRevision)
    : allDesc[0];
  if (!targetRow) return null;

  // Slice ascending from nearest keyframe <= targetRevision up to targetRevision
  const ascUpToTarget = allDesc
    .filter((r) => r.revision <= targetRow.revision)
    .sort((a, b) => a.revision - b.revision);

  let keyframeIdx = 0;
  for (let i = ascUpToTarget.length - 1; i >= 0; i--) {
    if (ascUpToTarget[i].strategy === 'cow_keyframe') {
      keyframeIdx = i;
      break;
    }
  }
  const chainSlice = ascUpToTarget.slice(keyframeIdx);

  // Hydrate any R2-archived deltas and required base blobs in parallel
  const hydratedChain = await Promise.all(
    chainSlice.map((step) => hydrateDeltaRowIfArchived(step, params.r2))
  );
  const blobHashes = Array.from(new Set(hydratedChain.map((s) => s.baseBlobHash)));
  const blobEntries = await Promise.all(
    blobHashes.map(async (h) => [h, await resolveBlobObject(dbs, params.r2, h)] as const)
  );
  const blobMap = new Map<string, Record<string, unknown>>();
  for (const [h, obj] of blobEntries) {
    if (obj) blobMap.set(h, obj);
  }

  const reconstructed = reconstructCowPayloadFromChain<T>(hydratedChain, blobMap);
  if (!reconstructed) return null;

  return { payload: reconstructed, revisionRow: targetRow };
}

async function archiveColdRevisionsToR2(params: {
  db: D1DatabaseLike;
  domain: 'studio' | 'photo';
  r2?: R2BucketLike;
  entityKey: string;
}): Promise<void> {
  if (!params.r2) return;

  const oldHotRes = await params.db
    .prepare(
      `SELECT * FROM cow_revision_deltas
       WHERE entity_key = ?
       ORDER BY revision DESC
       LIMIT ? OFFSET ?`
    )
    .bind(params.entityKey, 500, COW_HOT_WINDOW_LIMIT)
    .all<Record<string, unknown>>();

  const rowsToArchive = (oldHotRes.results || [])
    .map(mapDeltaRow)
    .filter((r) => r.storageTier === 'd1_hot');

  for (const rev of rowsToArchive) {
    const r2Key = buildCowArchiveR2Key(params.domain, params.entityKey, rev.revision);
    const archiveDoc = JSON.stringify({
      revId: rev.revId,
      entityKey: rev.entityKey,
      revision: rev.revision,
      strategy: rev.strategy,
      baseBlobHash: rev.baseBlobHash,
      deltaJson: rev.deltaJson,
      changedKeys: rev.changedKeys,
      createdAt: rev.createdAt,
    });
    const gz = await gzipCompressUtf8(archiveDoc);
    await params.r2.put(r2Key, gz, {
      httpMetadata: { contentType: 'application/gzip' },
      customMetadata: {
        entityKey: params.entityKey,
        revision: String(rev.revision),
        domain: params.domain,
      },
    });
    await params.db
      .prepare(
        `UPDATE cow_revision_deltas
         SET storage_tier = 'r2_cold', archive_r2_key = ?, delta_json = '[]'
         WHERE rev_id = ?`
      )
      .bind(r2Key, rev.revId)
      .run();
  }

  // Also offload unreferenced-in-hot-window master blobs to R2 gzip archive
  const coldBlobCandidates = await params.db
    .prepare(
      `SELECT b.*
       FROM cow_master_blobs b
       WHERE b.storage_tier = 'd1_hot'
         AND b.payload_text IS NOT NULL
         AND NOT EXISTS (
           SELECT 1 FROM cow_revision_deltas d
           WHERE d.base_blob_hash = b.blob_hash AND d.storage_tier = 'd1_hot'
         )
       LIMIT 10`
    )
    .all<Record<string, unknown>>();

  for (const row of coldBlobCandidates.results || []) {
    const blob = mapBlobRow(row);
    if (!blob.payloadText) continue;
    const blobKey = buildCowBlobArchiveR2Key(params.domain, blob.blobHash);
    const gz = await gzipCompressUtf8(blob.payloadText);
    await params.r2.put(blobKey, gz, {
      httpMetadata: { contentType: 'application/gzip' },
      customMetadata: {
        blobHash: blob.blobHash,
        domain: params.domain,
      },
    });
    await params.db
      .prepare(
        `UPDATE cow_master_blobs
         SET storage_tier = 'r2_cold', archive_r2_key = ?, payload_text = NULL
         WHERE blob_hash = ?`
      )
      .bind(blobKey, blob.blobHash)
      .run();
  }
}

export async function getCowRevisionsAndStats(params: {
  shard: D1ShardPair;
  domain: 'studio' | 'photo';
  entityKey: string;
  limit?: number;
}): Promise<{
  revisions: StudioAutosaveRevisionSummary[];
  storageStats: CowStorageStats;
}> {
  const dbs = [params.shard.primary, params.shard.fallback].filter(
    (d): d is D1DatabaseLike => Boolean(d)
  );
  if (dbs.length === 0) {
    return {
      revisions: [],
      storageStats: computeCowStorageStats({ revisions: [], blobs: [] }),
    };
  }
  for (const db of dbs) {
    await ensureDomainShardSchema(db, params.domain);
  }

  const allRevs = await fetchEntityRevisionsAcrossDbs(dbs, params.entityKey, params.limit ?? 40);
  const blobHashes = Array.from(new Set(allRevs.map((r) => r.baseBlobHash)));
  const blobRecords: Pick<CowMasterBlobRecord, 'blobHash' | 'byteSize'>[] = [];
  if (blobHashes.length > 0) {
    const placeholders = blobHashes.map(() => '?').join(', ');
    for (const db of dbs) {
      const bRes = await db
        .prepare(`SELECT blob_hash, byte_size FROM cow_master_blobs WHERE blob_hash IN (${placeholders})`)
        .bind(...blobHashes)
        .all<{ blob_hash?: string; byte_size?: number }>();
      for (const b of bRes.results || []) {
        if (b.blob_hash && !blobRecords.some((x) => x.blobHash === b.blob_hash)) {
          blobRecords.push({ blobHash: String(b.blob_hash), byteSize: Number(b.byte_size || 0) });
        }
      }
    }
  }

  return {
    revisions: allRevs.map((r) => toRevisionSummary(r, false)),
    storageStats: computeCowStorageStats({ revisions: allRevs, blobs: blobRecords }),
  };
}

export async function commitCowRevisionToStore(params: {
  shard: D1ShardPair;
  domain: 'studio' | 'photo';
  r2?: R2BucketLike;
  entityKey: string;
  entityKind: string;
  payload: Record<string, unknown>;
  actorSub: string | null;
  actorName: string;
  summaryNote: string;
  isNamedSnapshot?: boolean;
  isRestore?: boolean;
  nowIso?: string;
}): Promise<{
  revisionRow: CowRevisionDeltaRecord;
  deduped: boolean;
  coalesced: boolean;
  revisions: StudioAutosaveRevisionSummary[];
  storageStats: CowStorageStats;
} | null> {
  const db = params.shard.primary;
  if (!db) return null;
  await ensureDomainShardSchema(db, params.domain);
  if (params.shard.fallback) {
    await ensureDomainShardSchema(params.shard.fallback, params.domain);
  }

  const nowIso = params.nowIso || new Date().toISOString();
  const dbs = [db, params.shard.fallback].filter((d): d is D1DatabaseLike => Boolean(d));

  const existingDesc = await fetchEntityRevisionsAcrossDbs(dbs, params.entityKey, 40);
  const latestRev = existingDesc[0] || null;
  const masterId = latestRev?.masterId || `cow_${params.entityKey.replace(/[^a-zA-Z0-9_-]/g, '_')}`;

  let latestReconstructed: Record<string, unknown> | null = null;
  let prevRevisionPayload: Record<string, unknown> | null = null;

  if (latestRev) {
    const recLatest = await reconstructCowRevisionFromStore<Record<string, unknown>>({
      shard: params.shard,
      domain: params.domain,
      r2: params.r2,
      entityKey: params.entityKey,
      targetRevision: latestRev.revision,
    });
    latestReconstructed = recLatest?.payload ?? null;

    if (existingDesc[1]) {
      const recPrev = await reconstructCowRevisionFromStore<Record<string, unknown>>({
        shard: params.shard,
        domain: params.domain,
        r2: params.r2,
        entityKey: params.entityKey,
        targetRevision: existingDesc[1].revision,
      });
      prevRevisionPayload = recPrev?.payload ?? null;
    }
  }

  // Check if exact SHA-256 master blob already exists
  const candidateCore = JSON.stringify(params.payload);
  void candidateCore;
  const preliminaryPlan = planCowCommit({
    entityDomain: params.domain,
    entityKey: params.entityKey,
    entityKind: params.entityKind,
    masterId,
    nextPayload: params.payload,
    latestRev,
    latestReconstructedPayload: latestReconstructed,
    existingExactBlobHashMatch: false,
    previousRevisionPayload: prevRevisionPayload,
    actorSub: params.actorSub,
    actorName: params.actorName,
    summaryNote: params.summaryNote,
    isNamedSnapshot: params.isNamedSnapshot,
    isRestore: params.isRestore,
    nowIso,
  });

  if (preliminaryPlan.outcome === 'deduped_symlink') {
    const listRes = await getCowRevisionsAndStats({
      shard: params.shard,
      domain: params.domain,
      entityKey: params.entityKey,
    });
    return {
      revisionRow: preliminaryPlan.revisionRow,
      deduped: true,
      coalesced: false,
      revisions: listRes.revisions,
      storageStats: listRes.storageStats,
    };
  }

  let plan = preliminaryPlan;
  if (preliminaryPlan.newBlob) {
    const existingBlob = await db
      .prepare(`SELECT blob_hash FROM cow_master_blobs WHERE blob_hash = ? LIMIT 1`)
      .bind(preliminaryPlan.newBlob.blobHash)
      .first<{ blob_hash?: string }>();
    if (existingBlob?.blob_hash) {
      plan = planCowCommit({
        entityDomain: params.domain,
        entityKey: params.entityKey,
        entityKind: params.entityKind,
        masterId,
        nextPayload: params.payload,
        latestRev,
        latestReconstructedPayload: latestReconstructed,
        existingExactBlobHashMatch: true,
        previousRevisionPayload: prevRevisionPayload,
        actorSub: params.actorSub,
        actorName: params.actorName,
        summaryNote: params.summaryNote,
        isNamedSnapshot: params.isNamedSnapshot,
        isRestore: params.isRestore,
        nowIso,
      });
    }
  }

  if (plan.newBlob) {
    await db
      .prepare(
        `INSERT INTO cow_master_blobs
          (blob_hash, entity_domain, owner_sub, encoding, payload_text, byte_size, ref_count, storage_tier, archive_r2_key, created_at)
         VALUES (?, ?, ?, 'json', ?, ?, 1, 'd1_hot', NULL, ?)
         ON CONFLICT(blob_hash) DO UPDATE SET ref_count = ref_count + 1`
      )
      .bind(
        plan.newBlob.blobHash,
        plan.newBlob.entityDomain,
        plan.newBlob.ownerSub,
        plan.newBlob.payloadText,
        plan.newBlob.byteSize,
        plan.newBlob.createdAt
      )
      .run();
  } else if (plan.incrementRefBlobHash) {
    await db
      .prepare(`UPDATE cow_master_blobs SET ref_count = ref_count + 1 WHERE blob_hash = ?`)
      .bind(plan.incrementRefBlobHash)
      .run();
  }

  const rRow = plan.revisionRow;
  if (plan.outcome === 'coalesced' && plan.replacedRevId) {
    await db
      .prepare(
        `UPDATE cow_revision_deltas
         SET delta_json = ?, changed_keys_json = ?, delta_bytes = ?, logical_full_bytes = ?,
             summary_note = ?, created_at = ?, storage_tier = 'd1_hot', archive_r2_key = NULL
         WHERE rev_id = ?`
      )
      .bind(
        rRow.deltaJson,
        JSON.stringify(rRow.changedKeys),
        rRow.deltaBytes,
        rRow.logicalFullBytes,
        rRow.summaryNote,
        rRow.createdAt,
        plan.replacedRevId
      )
      .run();
  } else {
    await db
      .prepare(
        `INSERT OR REPLACE INTO cow_revision_deltas
          (rev_id, master_id, entity_key, entity_kind, revision, base_blob_hash, parent_rev_id,
           chain_depth, strategy, delta_json, changed_keys_json, delta_bytes, logical_full_bytes,
           summary_note, is_named_snapshot, is_restore, actor_sub, actor_name, session_started_at,
           storage_tier, archive_r2_key, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'd1_hot', NULL, ?)`
      )
      .bind(
        rRow.revId,
        rRow.masterId,
        rRow.entityKey,
        rRow.entityKind,
        rRow.revision,
        rRow.baseBlobHash,
        rRow.parentRevId,
        rRow.chainDepth,
        rRow.strategy,
        rRow.deltaJson,
        JSON.stringify(rRow.changedKeys),
        rRow.deltaBytes,
        rRow.logicalFullBytes,
        rRow.summaryNote,
        rRow.isNamedSnapshot ? 1 : 0,
        rRow.isRestore ? 1 : 0,
        rRow.actorSub,
        rRow.actorName,
        rRow.sessionStartedAt,
        rRow.createdAt
      )
      .run();

    // Cold-archive revisions older than hot window (15) to R2 Gzip
    await archiveColdRevisionsToR2({
      db,
      domain: params.domain,
      r2: params.r2,
      entityKey: params.entityKey,
    });
  }

  const listRes = await getCowRevisionsAndStats({
    shard: params.shard,
    domain: params.domain,
    entityKey: params.entityKey,
  });

  return {
    revisionRow: rRow,
    deduped: false,
    coalesced: plan.outcome === 'coalesced',
    revisions: listRes.revisions,
    storageStats: listRes.storageStats,
  };
}
