/**
 * In-Memory Copy-on-Write + Gzip Cold Archive Store for Node/Express Local Parity
 * Mirrors `workers/shared/cowD1R2Store.ts` identically so local development & Playwright E2E
 * exercise the exact same CoW delta, coalescing, keyframe, and gzip cold-archive pipeline.
 */
import type { CowStorageStats, StudioAutosaveRevisionSummary } from '../types/studio';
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
} from './cowDeltaEngine';

interface MemoryCowEntityState {
  blobs: Map<string, CowMasterBlobRecord>;
  revisions: CowRevisionDeltaRecord[]; // ascending or kept sorted
  r2Archive: Map<string, Uint8Array>;
}

export class MemoryCowVersionStore {
  private readonly domain: 'studio' | 'photo';
  private readonly entities = new Map<string, MemoryCowEntityState>();
  private readonly globalBlobs = new Map<string, CowMasterBlobRecord>();
  private readonly coldR2 = new Map<string, Uint8Array>();

  constructor(domain: 'studio' | 'photo') {
    this.domain = domain;
  }

  private ensureEntity(entityKey: string): MemoryCowEntityState {
    let entry = this.entities.get(entityKey);
    if (!entry) {
      entry = {
        blobs: this.globalBlobs,
        revisions: [],
        r2Archive: this.coldR2,
      };
      this.entities.set(entityKey, entry);
    }
    return entry;
  }

  private async resolveBlobPayload(blobHash: string): Promise<Record<string, unknown> | null> {
    const blob = this.globalBlobs.get(blobHash);
    if (!blob) return null;
    if (blob.payloadText) {
      return JSON.parse(blob.payloadText) as Record<string, unknown>;
    }
    if (blob.archiveR2Key) {
      const gz = this.coldR2.get(blob.archiveR2Key);
      if (gz) {
        const text = await gzipDecompressUtf8(gz);
        return JSON.parse(text) as Record<string, unknown>;
      }
    }
    return null;
  }

  private async hydrateDeltaRow(row: CowRevisionDeltaRecord): Promise<CowRevisionDeltaRecord> {
    if (row.storageTier !== 'r2_cold' || !row.archiveR2Key) return row;
    if (row.strategy === 'cow_keyframe' || row.strategy === 'cow_symlink') return row;
    const gz = this.coldR2.get(row.archiveR2Key);
    if (!gz) return row;
    const text = await gzipDecompressUtf8(gz);
    const parsed = JSON.parse(text) as { deltaJson?: string };
    return typeof parsed.deltaJson === 'string' ? { ...row, deltaJson: parsed.deltaJson } : row;
  }

  async reconstruct<T extends Record<string, unknown>>(
    entityKey: string,
    targetRevision?: number
  ): Promise<{ payload: T; revisionRow: CowRevisionDeltaRecord } | null> {
    const entry = this.entities.get(entityKey);
    if (!entry || entry.revisions.length === 0) return null;

    const sortedDesc = [...entry.revisions].sort((a, b) => b.revision - a.revision);
    const target = targetRevision
      ? sortedDesc.find((r) => r.revision === targetRevision)
      : sortedDesc[0];
    if (!target) return null;

    const ascPrefix = sortedDesc
      .filter((r) => r.revision <= target.revision)
      .sort((a, b) => a.revision - b.revision);

    let keyframeIdx = 0;
    for (let i = ascPrefix.length - 1; i >= 0; i--) {
      if (ascPrefix[i].strategy === 'cow_keyframe') {
        keyframeIdx = i;
        break;
      }
    }
    const chain = await Promise.all(ascPrefix.slice(keyframeIdx).map((s) => this.hydrateDeltaRow(s)));
    const hashes = Array.from(new Set(chain.map((s) => s.baseBlobHash)));
    const blobMap = new Map<string, Record<string, unknown>>();
    for (const h of hashes) {
      const obj = await this.resolveBlobPayload(h);
      if (obj) blobMap.set(h, obj);
    }

    const payload = reconstructCowPayloadFromChain<T>(chain, blobMap);
    if (!payload) return null;
    return { payload, revisionRow: target };
  }

  private async archiveColdTail(entityKey: string): Promise<void> {
    const entry = this.entities.get(entityKey);
    if (!entry) return;
    const sortedDesc = [...entry.revisions].sort((a, b) => b.revision - a.revision);
    const tail = sortedDesc.slice(COW_HOT_WINDOW_LIMIT);

    for (const rev of tail) {
      if (rev.storageTier === 'd1_hot') {
        const key = buildCowArchiveR2Key(this.domain, entityKey, rev.revision);
        const gz = await gzipCompressUtf8(
          JSON.stringify({
            revId: rev.revId,
            entityKey: rev.entityKey,
            revision: rev.revision,
            strategy: rev.strategy,
            baseBlobHash: rev.baseBlobHash,
            deltaJson: rev.deltaJson,
            changedKeys: rev.changedKeys,
            createdAt: rev.createdAt,
          })
        );
        this.coldR2.set(key, gz);
        rev.storageTier = 'r2_cold';
        rev.archiveR2Key = key;
        rev.deltaJson = '[]';
      }
    }

    // Also offload any blob no longer referenced by hot revisions across all entities
    const hotBlobRefs = new Set<string>();
    for (const ent of this.entities.values()) {
      for (const r of ent.revisions) {
        if (r.storageTier === 'd1_hot') hotBlobRefs.add(r.baseBlobHash);
      }
    }
    for (const blob of this.globalBlobs.values()) {
      if (blob.storageTier === 'd1_hot' && blob.payloadText && !hotBlobRefs.has(blob.blobHash)) {
        const bKey = buildCowBlobArchiveR2Key(this.domain, blob.blobHash);
        const gz = await gzipCompressUtf8(blob.payloadText);
        this.coldR2.set(bKey, gz);
        blob.storageTier = 'r2_cold';
        blob.archiveR2Key = bKey;
        blob.payloadText = null;
      }
    }
  }

  listRevisionsAndStats(
    entityKey: string,
    limit = 40
  ): { revisions: StudioAutosaveRevisionSummary[]; storageStats: CowStorageStats } {
    const entry = this.entities.get(entityKey);
    if (!entry) {
      return {
        revisions: [],
        storageStats: computeCowStorageStats({ revisions: [], blobs: [] }),
      };
    }
    const sortedDesc = [...entry.revisions].sort((a, b) => b.revision - a.revision).slice(0, limit);
    const refs = new Set(entry.revisions.map((r) => r.baseBlobHash));
    const relevantBlobs = Array.from(this.globalBlobs.values()).filter((b) => refs.has(b.blobHash));

    return {
      revisions: sortedDesc.map((r) => ({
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
      })),
      storageStats: computeCowStorageStats({
        revisions: entry.revisions,
        blobs: relevantBlobs,
      }),
    };
  }

  async commit(params: {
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
  }> {
    const entry = this.ensureEntity(params.entityKey);
    const nowIso = params.nowIso || new Date().toISOString();
    const sortedDesc = [...entry.revisions].sort((a, b) => b.revision - a.revision);
    const latestRev = sortedDesc[0] || null;
    const masterId = latestRev?.masterId || `cow_${params.entityKey.replace(/[^a-zA-Z0-9_-]/g, '_')}`;

    const latestRec = latestRev ? await this.reconstruct(params.entityKey, latestRev.revision) : null;
    const prevRec = sortedDesc[1] ? await this.reconstruct(params.entityKey, sortedDesc[1].revision) : null;

    let plan = planCowCommit({
      entityDomain: this.domain,
      entityKey: params.entityKey,
      entityKind: params.entityKind,
      masterId,
      nextPayload: params.payload,
      latestRev,
      latestReconstructedPayload: latestRec?.payload ?? null,
      existingExactBlobHashMatch: false,
      previousRevisionPayload: prevRec?.payload ?? null,
      actorSub: params.actorSub,
      actorName: params.actorName,
      summaryNote: params.summaryNote,
      isNamedSnapshot: params.isNamedSnapshot,
      isRestore: params.isRestore,
      nowIso,
    });

    if (plan.outcome === 'deduped_symlink') {
      const listRes = this.listRevisionsAndStats(params.entityKey);
      return {
        revisionRow: plan.revisionRow,
        deduped: true,
        coalesced: false,
        revisions: listRes.revisions,
        storageStats: listRes.storageStats,
      };
    }

    if (plan.newBlob && this.globalBlobs.has(plan.newBlob.blobHash)) {
      plan = planCowCommit({
        entityDomain: this.domain,
        entityKey: params.entityKey,
        entityKind: params.entityKind,
        masterId,
        nextPayload: params.payload,
        latestRev,
        latestReconstructedPayload: latestRec?.payload ?? null,
        existingExactBlobHashMatch: true,
        previousRevisionPayload: prevRec?.payload ?? null,
        actorSub: params.actorSub,
        actorName: params.actorName,
        summaryNote: params.summaryNote,
        isNamedSnapshot: params.isNamedSnapshot,
        isRestore: params.isRestore,
        nowIso,
      });
    }

    if (plan.newBlob) {
      this.globalBlobs.set(plan.newBlob.blobHash, plan.newBlob);
    } else if (plan.incrementRefBlobHash) {
      const existing = this.globalBlobs.get(plan.incrementRefBlobHash);
      if (existing) existing.refCount += 1;
    }

    if (plan.outcome === 'coalesced' && plan.replacedRevId) {
      const idx = entry.revisions.findIndex((r) => r.revId === plan.replacedRevId);
      if (idx >= 0) entry.revisions[idx] = plan.revisionRow;
      else entry.revisions.push(plan.revisionRow);
    } else {
      entry.revisions.push(plan.revisionRow);
      await this.archiveColdTail(params.entityKey);
    }

    const listRes = this.listRevisionsAndStats(params.entityKey);
    return {
      revisionRow: plan.revisionRow,
      deduped: false,
      coalesced: plan.outcome === 'coalesced',
      revisions: listRes.revisions,
      storageStats: listRes.storageStats,
    };
  }
}
