import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  applyCowDelta,
  buildCowArchiveR2Key,
  computeCowDelta,
  COW_HOT_WINDOW_LIMIT,
  COW_KEYFRAME_INTERVAL,
  gzipCompressUtf8,
  gzipDecompressUtf8,
  planCowCommit,
  reconstructCowPayloadFromChain,
  sha256HexSync,
  shouldCoalesceCowRevision,
} from './cowDeltaEngine';
import { MemoryCowVersionStore } from './cowMemoryStore';
import {
  ensurePhotoShardSchema,
  ensureStudioShardSchema,
  resolveCollabDbPair,
  resolvePhotoDbPair,
  resolveStudioDbPair,
  type D1DatabaseLike,
  type D1ShardBindingsEnv,
  type R2BucketLike,
  type R2ObjectLike,
} from '../../workers/shared/d1ShardRouter';
import {
  commitCowRevisionToStore,
  getCowRevisionsAndStats,
  reconstructCowRevisionFromStore,
} from '../../workers/shared/cowD1R2Store';

// ---------------------------------------------------------------------------
// Minimal In-Memory D1 & R2 Mock for Edge Persistence Verification
// ---------------------------------------------------------------------------
interface StoredBlobRow {
  blob_hash: string;
  entity_domain: string;
  owner_sub: string | null;
  encoding: string;
  payload_text: string | null;
  byte_size: number;
  ref_count: number;
  storage_tier: string;
  archive_r2_key: string | null;
  created_at: string;
}

interface StoredDeltaRow {
  rev_id: string;
  master_id: string;
  entity_key: string;
  entity_kind: string;
  revision: number;
  base_blob_hash: string;
  parent_rev_id: string | null;
  chain_depth: number;
  strategy: string;
  delta_json: string;
  changed_keys_json: string;
  delta_bytes: number;
  logical_full_bytes: number;
  summary_note: string;
  is_named_snapshot: number;
  is_restore: number;
  actor_sub: string | null;
  actor_name: string;
  session_started_at: string;
  storage_tier: string;
  archive_r2_key: string | null;
  created_at: string;
}

function createMockD1(): D1DatabaseLike & {
  ddlCount: number;
  blobs: Map<string, StoredBlobRow>;
  deltas: Map<string, StoredDeltaRow>;
} {
  const blobs = new Map<string, StoredBlobRow>();
  const deltas = new Map<string, StoredDeltaRow>();
  const mock = {
    ddlCount: 0,
    blobs,
    deltas,
    prepare(sql: string) {
      const normalized = sql.replace(/\s+/g, ' ').trim();
      const exec = (args: unknown[]) => ({
        async all<T = Record<string, unknown>>(): Promise<{ results: T[] }> {
          if (/^PRAGMA table_info\(/i.test(normalized)) {
            return {
              results: [
                { name: 'master_id' },
                { name: 'latest_rev_id' },
                { name: 'updated_at' },
                { name: 'revision' },
                { name: 'position' },
              ] as unknown as T[],
            };
          }
          if (/FROM cow_revision_deltas WHERE entity_key = \? AND revision <= \? ORDER BY revision DESC LIMIT \?/i.test(normalized)) {
            const [entityKey, maxRev, limit] = args as [string, number, number];
            const rows = Array.from(deltas.values())
              .filter((r) => r.entity_key === entityKey && r.revision <= maxRev)
              .sort((a, b) => b.revision - a.revision)
              .slice(0, limit);
            return { results: rows as unknown as T[] };
          }
          if (/FROM cow_revision_deltas WHERE entity_key = \? ORDER BY revision DESC LIMIT \? OFFSET \?/i.test(normalized)) {
            const [entityKey, limit, offset] = args as [string, number, number];
            const rows = Array.from(deltas.values())
              .filter((r) => r.entity_key === entityKey)
              .sort((a, b) => b.revision - a.revision)
              .slice(offset, offset + limit);
            return { results: rows as unknown as T[] };
          }
          if (/FROM cow_revision_deltas WHERE entity_key = \? ORDER BY revision DESC LIMIT \?/i.test(normalized)) {
            const [entityKey, limit] = args as [string, number];
            const rows = Array.from(deltas.values())
              .filter((r) => r.entity_key === entityKey)
              .sort((a, b) => b.revision - a.revision)
              .slice(0, limit);
            return { results: rows as unknown as T[] };
          }
          if (/FROM cow_master_blobs WHERE blob_hash IN/i.test(normalized)) {
            const hashSet = new Set(args.map(String));
            const rows = Array.from(blobs.values()).filter((b) => hashSet.has(b.blob_hash));
            return { results: rows as unknown as T[] };
          }
          if (/FROM cow_master_blobs b WHERE b\.storage_tier = 'd1_hot'/i.test(normalized)) {
            const hotRefs = new Set(
              Array.from(deltas.values())
                .filter((d) => d.storage_tier === 'd1_hot')
                .map((d) => d.base_blob_hash)
            );
            const rows = Array.from(blobs.values()).filter(
              (b) => b.storage_tier === 'd1_hot' && b.payload_text !== null && !hotRefs.has(b.blob_hash)
            );
            return { results: rows as unknown as T[] };
          }
          return { results: [] };
        },
        async first<T = Record<string, unknown>>(): Promise<T | null> {
          if (/FROM cow_master_blobs WHERE blob_hash = \? LIMIT 1/i.test(normalized)) {
            const [hash] = args as [string];
            return (blobs.get(hash) as unknown as T) || null;
          }
          return null;
        },
        async run(): Promise<{ success: boolean }> {
          if (/^CREATE TABLE|^CREATE INDEX|^ALTER TABLE/i.test(normalized)) {
            mock.ddlCount += 1;
            return { success: true };
          }
          if (/^INSERT INTO cow_master_blobs/i.test(normalized)) {
            const [blobHash, entityDomain, ownerSub, payloadText, byteSize, createdAt] = args as [
              string,
              string,
              string | null,
              string,
              number,
              string,
            ];
            const existing = blobs.get(blobHash);
            if (existing) {
              existing.ref_count += 1;
            } else {
              blobs.set(blobHash, {
                blob_hash: blobHash,
                entity_domain: entityDomain,
                owner_sub: ownerSub,
                encoding: 'json',
                payload_text: payloadText,
                byte_size: byteSize,
                ref_count: 1,
                storage_tier: 'd1_hot',
                archive_r2_key: null,
                created_at: createdAt,
              });
            }
            return { success: true };
          }
          if (/^UPDATE cow_master_blobs SET ref_count = ref_count \+ 1/i.test(normalized)) {
            const [blobHash] = args as [string];
            const existing = blobs.get(blobHash);
            if (existing) existing.ref_count += 1;
            return { success: true };
          }
          if (/^UPDATE cow_master_blobs SET storage_tier = 'r2_cold'/i.test(normalized)) {
            const [r2Key, blobHash] = args as [string, string];
            const existing = blobs.get(blobHash);
            if (existing) {
              existing.storage_tier = 'r2_cold';
              existing.archive_r2_key = r2Key;
              existing.payload_text = null;
            }
            return { success: true };
          }
          if (/^INSERT OR REPLACE INTO cow_revision_deltas/i.test(normalized)) {
            const [
              revId,
              masterId,
              entityKey,
              entityKind,
              revision,
              baseBlobHash,
              parentRevId,
              chainDepth,
              strategy,
              deltaJson,
              changedKeysJson,
              deltaBytes,
              logicalFullBytes,
              summaryNote,
              isNamedSnapshot,
              isRestore,
              actorSub,
              actorName,
              sessionStartedAt,
              createdAt,
            ] = args as [
              string,
              string,
              string,
              string,
              number,
              string,
              string | null,
              number,
              string,
              string,
              string,
              number,
              number,
              string,
              number,
              number,
              string | null,
              string,
              string,
              string,
            ];
            deltas.set(revId, {
              rev_id: revId,
              master_id: masterId,
              entity_key: entityKey,
              entity_kind: entityKind,
              revision,
              base_blob_hash: baseBlobHash,
              parent_rev_id: parentRevId,
              chain_depth: chainDepth,
              strategy,
              delta_json: deltaJson,
              changed_keys_json: changedKeysJson,
              delta_bytes: deltaBytes,
              logical_full_bytes: logicalFullBytes,
              summary_note: summaryNote,
              is_named_snapshot: isNamedSnapshot,
              is_restore: isRestore,
              actor_sub: actorSub,
              actor_name: actorName,
              session_started_at: sessionStartedAt,
              storage_tier: 'd1_hot',
              archive_r2_key: null,
              created_at: createdAt,
            });
            return { success: true };
          }
          if (/^UPDATE cow_revision_deltas SET delta_json = \?/i.test(normalized)) {
            const [deltaJson, changedKeysJson, deltaBytes, logicalFullBytes, summaryNote, createdAt, revId] =
              args as [string, string, number, number, string, string, string];
            const existing = deltas.get(revId);
            if (existing) {
              existing.delta_json = deltaJson;
              existing.changed_keys_json = changedKeysJson;
              existing.delta_bytes = deltaBytes;
              existing.logical_full_bytes = logicalFullBytes;
              existing.summary_note = summaryNote;
              existing.created_at = createdAt;
            }
            return { success: true };
          }
          if (/^UPDATE cow_revision_deltas SET storage_tier = 'r2_cold'/i.test(normalized)) {
            const [r2Key, revId] = args as [string, string];
            const existing = deltas.get(revId);
            if (existing) {
              existing.storage_tier = 'r2_cold';
              existing.archive_r2_key = r2Key;
              existing.delta_json = '[]';
            }
            return { success: true };
          }
          return { success: true };
        },
      });

      return {
        bind: (...args: unknown[]) => exec(args),
        ...exec([]),
      };
    },
  };
  return mock;
}

function createMockR2(): R2BucketLike & { objects: Map<string, Uint8Array> } {
  const objects = new Map<string, Uint8Array>();
  return {
    objects,
    async get(key: string): Promise<R2ObjectLike | null> {
      const bytes = objects.get(key);
      if (!bytes) return null;
      return {
        body: new Blob([bytes.slice().buffer as ArrayBuffer]).stream(),
        async arrayBuffer() {
          return bytes.slice().buffer;
        },
        async text() {
          return new TextDecoder().decode(bytes);
        },
      };
    },
    async put(key: string, value: ArrayBuffer | Uint8Array | ReadableStream | string): Promise<void> {
      if (value instanceof Uint8Array) {
        objects.set(key, value);
      } else if (value instanceof ArrayBuffer) {
        objects.set(key, new Uint8Array(value));
      } else if (typeof value === 'string') {
        objects.set(key, new TextEncoder().encode(value));
      } else {
        const buf = await new Response(value).arrayBuffer();
        objects.set(key, new Uint8Array(buf));
      }
    },
    async delete(key: string): Promise<void> {
      objects.delete(key);
    },
  };
}

// ---------------------------------------------------------------------------
// 1. Pure CoW Delta Engine Tests
// ---------------------------------------------------------------------------
test('sha256HexSync matches Node native crypto SHA-256 across ASCII and UTF-8', () => {
  for (const sample of ['', 'vz-studio', 'Fajar Kaldera Bromo — 24fps 🎬', JSON.stringify({ a: 1, b: [true, null] })]) {
    const expected = crypto.createHash('sha256').update(sample, 'utf8').digest('hex');
    assert.equal(sha256HexSync(sample), expected);
  }
});

test('computeCowDelta & applyCowDelta produce reversible minimal structural patches and block prototype pollution', () => {
  const prev = {
    title: 'Cut Awal',
    meta: { fps: 24, color: 'warm', unusedFlag: true },
    clips: [{ id: 'c1', durationSec: 4.5 }, { id: 'c2', durationSec: 5 }],
  };
  const next = {
    title: 'Cut Final',
    meta: { fps: 30, color: 'warm', grade: 'cinematic' },
    clips: [{ id: 'c1', durationSec: 4.5 }, { id: 'c2', durationSec: 6.2 }],
  };

  const diff = computeCowDelta(prev, next);
  assert.equal(diff.isEmpty, false);
  assert.ok(diff.changedKeys.includes('title'));
  assert.ok(diff.changedKeys.includes('meta'));

  const patched = applyCowDelta(prev, diff.ops);
  assert.deepEqual(patched, next);

  // Prototype pollution defense
  const evil = applyCowDelta({ safe: 1 }, [{ op: 'set', path: ['__proto__', 'polluted'], value: true }]);
  assert.equal(({} as Record<string, unknown>).polluted, undefined);
  assert.deepEqual(evil, { safe: 1 });
});

test('reconstructCowPayloadFromChain preserves earlier deltas across cow_symlink snapshots', async () => {
  const store = new MemoryCowVersionStore('studio');
  const filler = 'x'.repeat(1200);

  // v1 keyframe
  await store.commit({
    entityKey: 'multimedia:symlink-check',
    entityKind: 'multimedia',
    payload: { title: 'V1 Base', note: filler, step: 1 },
    actorSub: 'u1',
    actorName: 'Kreator',
    summaryNote: 'Baseline',
    nowIso: '2026-12-13T10:00:00.000Z',
  });

  // v2 delta (> 3 mins later so no coalescing)
  await store.commit({
    entityKey: 'multimedia:symlink-check',
    entityKind: 'multimedia',
    payload: { title: 'V2 Edited', note: filler, step: 2 },
    actorSub: 'u1',
    actorName: 'Kreator',
    summaryNote: 'Edit judul',
    nowIso: '2026-12-13T10:05:00.000Z',
  });

  // v3 named snapshot with identical state -> cow_symlink
  const snapRes = await store.commit({
    entityKey: 'multimedia:symlink-check',
    entityKind: 'multimedia',
    payload: { title: 'V2 Edited', note: filler, step: 2 },
    actorSub: 'u1',
    actorName: 'Kreator',
    summaryNote: 'Snapshot V2',
    isNamedSnapshot: true,
    nowIso: '2026-12-13T10:06:00.000Z',
  });
  assert.equal(snapRes.revisionRow.strategy, 'cow_symlink');

  // v4 delta after symlink
  await store.commit({
    entityKey: 'multimedia:symlink-check',
    entityKind: 'multimedia',
    payload: { title: 'V2 Edited', note: filler, step: 4 },
    actorSub: 'u1',
    actorName: 'Kreator',
    summaryNote: 'Step 4',
    nowIso: '2026-12-13T10:12:00.000Z',
  });

  const recV3 = await store.reconstruct<{ title: string; step: number }>('multimedia:symlink-check', 3);
  const recV4 = await store.reconstruct<{ title: string; step: number }>('multimedia:symlink-check', 4);
  assert.equal(recV3?.payload.title, 'V2 Edited');
  assert.equal(recV3?.payload.step, 2);
  assert.equal(recV4?.payload.title, 'V2 Edited');
  assert.equal(recV4?.payload.step, 4);
});

test('shouldCoalesceCowRevision enforces 2.5-min same-actor rule and protects v1, snapshots, and restores', () => {
  const baseRev = {
    revision: 2,
    isNamedSnapshot: false,
    isRestore: false,
    actorSub: 'user-1',
    actorName: 'Nadia',
    sessionStartedAt: '2026-12-13T10:00:00.000Z',
    createdAt: '2026-12-13T10:00:00.000Z',
  };

  // Same user within 60s -> coalesces
  assert.equal(
    shouldCoalesceCowRevision({
      latestRev: baseRev,
      actorSub: 'user-1',
      actorName: 'Nadia',
      nowIso: '2026-12-13T10:01:00.000Z',
    }),
    true
  );

  // Same user after 3 minutes -> new revision
  assert.equal(
    shouldCoalesceCowRevision({
      latestRev: baseRev,
      actorSub: 'user-1',
      actorName: 'Nadia',
      nowIso: '2026-12-13T10:03:00.000Z',
    }),
    false
  );

  // Different user -> never coalesces
  assert.equal(
    shouldCoalesceCowRevision({
      latestRev: baseRev,
      actorSub: 'user-2',
      actorName: 'Bima',
      nowIso: '2026-12-13T10:00:30.000Z',
    }),
    false
  );

  // Revision 1, Named Snapshots, and Restores are always protected
  assert.equal(
    shouldCoalesceCowRevision({
      latestRev: { ...baseRev, revision: 1 },
      actorSub: 'user-1',
      actorName: 'Nadia',
      nowIso: '2026-12-13T10:00:30.000Z',
    }),
    false
  );
  assert.equal(
    shouldCoalesceCowRevision({
      latestRev: baseRev,
      actorSub: 'user-1',
      actorName: 'Nadia',
      isNamedSnapshot: true,
      nowIso: '2026-12-13T10:00:30.000Z',
    }),
    false
  );
  assert.equal(
    shouldCoalesceCowRevision({
      latestRev: { ...baseRev, isRestore: true },
      actorSub: 'user-1',
      actorName: 'Nadia',
      nowIso: '2026-12-13T10:00:30.000Z',
    }),
    false
  );
});

test('gzipCompressUtf8 and gzipDecompressUtf8 round-trip payloads cleanly and buildCowArchiveR2Key avoids temp/', async () => {
  const payload = JSON.stringify({
    project: 'Sorotan Nusantara',
    clips: Array.from({ length: 20 }, (_, i) => ({ id: `c${i}`, durationSec: i + 1.5 })),
  });
  const gz = await gzipCompressUtf8(payload);
  assert.ok(gz.byteLength > 20 && gz.byteLength < payload.length);
  const decoded = await gzipDecompressUtf8(gz);
  assert.equal(decoded, payload);

  const key = buildCowArchiveR2Key('studio', 'multimedia:demo', 21);
  assert.ok(key.startsWith('cow-archive/studio/'));
  assert.equal(key.startsWith('temp/'), false);
});

// ---------------------------------------------------------------------------
// 2. Memory Store & D1+R2 Store: Hot-15 Window + Cold Gzip Archival + Keyframe Interval
// ---------------------------------------------------------------------------
test('MemoryCowVersionStore keeps 15 hot revisions, gzips #16+ to cold archive, emits keyframes every 10 deltas, and restores cold versions', async () => {
  const store = new MemoryCowVersionStore('studio');
  const heavyTemplate = 'media-track-data-'.repeat(80);
  const startMs = Date.parse('2026-12-13T08:00:00.000Z');

  for (let rev = 1; rev <= 18; rev++) {
    const res = await store.commit({
      entityKey: 'design:poster-kampanye',
      entityKind: 'design',
      payload: {
        title: `Poster Revisi ${rev}`,
        heavyTemplate,
        layers: [{ id: 'bg', color: '#0F172A' }, { id: 'headline', text: `Headline ${rev}` }],
      },
      actorSub: 'u-editor',
      actorName: 'Raka',
      summaryNote: `Revisi #${rev}`,
      nowIso: new Date(startMs + rev * 240_000).toISOString(), // 4-min gaps -> distinct revisions
    });

    if (rev === 1 || (rev - 1) % COW_KEYFRAME_INTERVAL === 0) {
      assert.equal(res.revisionRow.strategy, 'cow_keyframe', `rev ${rev} must be a keyframe checkpoint`);
    } else {
      assert.equal(res.revisionRow.strategy, 'cow_delta', `rev ${rev} should be compact CoW delta`);
    }
  }

  const list = store.listRevisionsAndStats('design:poster-kampanye');
  assert.equal(list.storageStats.totalRevisions, 18);
  assert.equal(list.storageStats.hotRevisions, COW_HOT_WINDOW_LIMIT);
  assert.equal(list.storageStats.coldRevisions, 3);
  assert.ok(list.storageStats.savedPercent > 40, `Expected high CoW space savings, got ${list.storageStats.savedPercent}%`);

  // Cold revisions (1, 2, 3) and hot revision (18) must reconstruct identically
  for (const rev of [1, 2, 3, 11, 18]) {
    const restored = await store.reconstruct<{ title: string; layers: Array<{ text?: string }> }>(
      'design:poster-kampanye',
      rev
    );
    assert.ok(restored);
    assert.equal(restored!.payload.title, `Poster Revisi ${rev}`);
    assert.equal(restored!.payload.layers[1].text, `Headline ${rev}`);
  }
});

test('commitCowRevisionToStore + reconstructCowRevisionFromStore offloads old revisions & cold blobs to R2 gzip and restores them', async () => {
  const mockD1 = createMockD1();
  const mockR2 = createMockR2();
  const shard = resolvePhotoDbPair({ PHOTOS_DB: mockD1 }, 'boards');
  const heavyBoardMeta = 'curated-moodboard-layout-'.repeat(70);
  const baseMs = Date.parse('2026-12-13T09:00:00.000Z');

  for (let rev = 1; rev <= 26; rev++) {
    const pinIds = Array.from({ length: rev }, (_, idx) => `p${idx + 1}`);
    await commitCowRevisionToStore({
      shard,
      domain: 'photo',
      r2: mockR2,
      entityKey: 'board:board-arsitektur',
      entityKind: 'board',
      payload: {
        boardId: 'board-arsitektur',
        title: 'Arsitektur & Cahaya',
        description: heavyBoardMeta,
        pinIds,
      },
      actorSub: 'u-photo',
      actorName: 'Tara',
      summaryNote: `Update Pin #${rev}`,
      nowIso: new Date(baseMs + rev * 240_000).toISOString(),
    });
  }

  // Verify hot vs cold split in D1 + Gzip R2 (newest 15 hot, oldest 11 cold)
  const coldDeltas = Array.from(mockD1.deltas.values()).filter((d) => d.storage_tier === 'r2_cold');
  const hotDeltas = Array.from(mockD1.deltas.values()).filter((d) => d.storage_tier === 'd1_hot');
  assert.equal(hotDeltas.length, 15);
  assert.equal(coldDeltas.length, 11);
  for (const cold of coldDeltas) {
    assert.equal(cold.delta_json, '[]', 'Archived cold row must strip inline delta_json in D1');
    assert.ok(cold.archive_r2_key && mockR2.objects.has(cold.archive_r2_key), 'Cold delta gzip must exist in R2');
  }

  // Blob v1 is no longer referenced by any d1_hot revision (hot revisions are v12..v26 on keyframe v11/v21), so it offloads to R2
  const coldBlobs = Array.from(mockD1.blobs.values()).filter((b) => b.storage_tier === 'r2_cold');
  assert.ok(coldBlobs.length >= 1, 'Orphaned base blob should offload to R2 gzip');
  assert.equal(coldBlobs[0].payload_text, null);
  assert.ok(coldBlobs[0].archive_r2_key && mockR2.objects.has(coldBlobs[0].archive_r2_key));

  // Reconstruct cold revisions (#2, #10) and latest revision (#26) transparently through D1 + R2
  const rec2 = await reconstructCowRevisionFromStore<{ pinIds: string[] }>({
    shard,
    domain: 'photo',
    r2: mockR2,
    entityKey: 'board:board-arsitektur',
    targetRevision: 2,
  });
  assert.deepEqual(rec2?.payload.pinIds, ['p1', 'p2']);

  const rec10 = await reconstructCowRevisionFromStore<{ pinIds: string[] }>({
    shard,
    domain: 'photo',
    r2: mockR2,
    entityKey: 'board:board-arsitektur',
    targetRevision: 10,
  });
  assert.equal(rec10?.payload.pinIds.length, 10);

  const rec26 = await reconstructCowRevisionFromStore<{ pinIds: string[] }>({
    shard,
    domain: 'photo',
    r2: mockR2,
    entityKey: 'board:board-arsitektur',
    targetRevision: 26,
  });
  assert.equal(rec26?.payload.pinIds.length, 26);

  const stats = await getCowRevisionsAndStats({
    shard,
    domain: 'photo',
    entityKey: 'board:board-arsitektur',
  });
  assert.equal(stats.storageStats.coldRevisions, 11);
  assert.equal(stats.storageStats.hotRevisions, 15);
  assert.ok(stats.storageStats.savedPercent > 0);
});

// ---------------------------------------------------------------------------
// 3. 2-D1 Subdomain Isolation, Expansion Shard Routing & Auto-DDL Idempotency
// ---------------------------------------------------------------------------
test('d1ShardRouter strictly isolates STUDIO_DB vs PHOTOS_DB, routes expansion shards, and caches Auto-DDL via WeakSet', async () => {
  const studioDb = createMockD1();
  const photoDb = createMockD1();
  const photoBoardsShard = createMockD1();
  const studioAutosaveShard = createMockD1();

  const env: D1ShardBindingsEnv = {
    STUDIO_DB: studioDb,
    PHOTOS_DB: photoDb,
    DB_PHOTOS_BOARDS: photoBoardsShard,
    DB_AUTOSAVE: studioAutosaveShard,
  };

  // Strict domain boundary checks
  const sDesign = resolveStudioDbPair(env, 'design');
  assert.equal(sDesign.primary, studioDb);
  assert.equal(sDesign.domain, 'studio');
  assert.equal(sDesign.shardName, 'STUDIO_DB');

  const sAutosave = resolveStudioDbPair(env, 'autosave');
  assert.equal(sAutosave.primary, studioAutosaveShard);
  assert.equal(sAutosave.fallback, studioDb);
  assert.equal(sAutosave.isDedicatedShard, true);
  assert.equal(sAutosave.shardName, 'DB_AUTOSAVE');

  const pPublic = resolvePhotoDbPair(env, 'public');
  assert.equal(pPublic.primary, photoDb);
  assert.equal(pPublic.domain, 'photo');
  assert.equal(pPublic.shardName, 'PHOTOS_DB');

  const pBoards = resolvePhotoDbPair(env, 'boards');
  assert.equal(pBoards.primary, photoBoardsShard);
  assert.equal(pBoards.fallback, photoDb);
  assert.equal(pBoards.isDedicatedShard, true);
  assert.equal(pBoards.shardName, 'DB_PHOTOS_BOARDS');

  // Collab room DB isolation
  assert.equal(resolveCollabDbPair(env, 'board').domain, 'photo');
  assert.equal(resolveCollabDbPair(env, 'board').primary, photoBoardsShard);
  assert.equal(resolveCollabDbPair(env, 'multimedia').domain, 'studio');
  assert.equal(resolveCollabDbPair(env, 'multimedia').primary, studioDb);

  // WeakSet Auto-DDL executes once per D1 instance
  assert.equal(await ensureStudioShardSchema(studioDb), true);
  const firstStudioDdl = studioDb.ddlCount;
  assert.ok(firstStudioDdl > 10);
  assert.equal(await ensureStudioShardSchema(studioDb), true);
  assert.equal(studioDb.ddlCount, firstStudioDdl, 'WeakSet cache must skip repeat Studio DDL');

  assert.equal(await ensurePhotoShardSchema(photoDb), true);
  const firstPhotoDdl = photoDb.ddlCount;
  assert.ok(firstPhotoDdl > 10);
  assert.equal(await ensurePhotoShardSchema(photoDb), true);
  assert.equal(photoDb.ddlCount, firstPhotoDdl, 'WeakSet cache must skip repeat Photo DDL');
});

test('SQL schemas and worker wrangler.toml bindings preserve strict Studio vs Photo 2-D1 isolation', () => {
  const studioSql = fs.readFileSync(path.resolve(process.cwd(), 'cloudflare/schema-studio.sql'), 'utf-8');
  const photoSql = fs.readFileSync(path.resolve(process.cwd(), 'cloudflare/schema-photos.sql'), 'utf-8');

  assert.match(studioSql, /CREATE TABLE IF NOT EXISTS studio_project_autosaves/);
  assert.match(studioSql, /CREATE TABLE IF NOT EXISTS cow_revision_deltas/);
  assert.doesNotMatch(studioSql, /CREATE TABLE IF NOT EXISTS photo_items/);

  assert.match(photoSql, /CREATE TABLE IF NOT EXISTS photo_items/);
  assert.match(photoSql, /CREATE TABLE IF NOT EXISTS photo_boards/);
  assert.match(photoSql, /CREATE TABLE IF NOT EXISTS photo_entity_heads/);
  assert.match(photoSql, /CREATE TABLE IF NOT EXISTS cow_revision_deltas/);
  assert.doesNotMatch(photoSql, /CREATE TABLE IF NOT EXISTS studio_project_autosaves/);

  // Verify VZ Photo worker binds PHOTOS_DB (never STUDIO_DB) and Studio workers bind STUDIO_DB (never PHOTOS_DB)
  const photoToml = fs.readFileSync(path.resolve(process.cwd(), 'workers/vzphotos/wrangler.toml'), 'utf-8');
  assert.match(photoToml, /binding = "PHOTOS_DB"/);
  assert.doesNotMatch(photoToml, /\nbinding = "STUDIO_DB"/);

  for (const w of ['vzstudio', 'vzstudio-multimedia', 'vzstudio-design', 'vzstudio-mixer', 'vzmedia']) {
    const toml = fs.readFileSync(path.resolve(process.cwd(), `workers/${w}/wrangler.toml`), 'utf-8');
    assert.match(toml, /binding = "STUDIO_DB"/, `${w}/wrangler.toml must bind STUDIO_DB`);
    assert.doesNotMatch(toml, /\nbinding = "PHOTOS_DB"/, `${w}/wrangler.toml must not bind PHOTOS_DB`);
  }
});

test('standalone chain reconstruction still succeeds via manual cow_keyframe + cow_delta sequence', () => {
  const blobHash = sha256HexSync('{"k":1}');
  const blobs = new Map<string, Record<string, unknown>>([[blobHash, { title: 'Awal', items: [1] }]]);
  const out = reconstructCowPayloadFromChain<{ title: string; items: number[] }>(
    [
      { strategy: 'cow_keyframe', baseBlobHash: blobHash, deltaJson: '[]' },
      {
        strategy: 'cow_delta',
        baseBlobHash: blobHash,
        deltaJson: JSON.stringify([{ op: 'set', path: ['title'], value: 'Terbaru' }]),
      },
      { strategy: 'cow_symlink', baseBlobHash: blobHash, deltaJson: '[]' },
    ],
    blobs
  );
  assert.deepEqual(out, { title: 'Terbaru', items: [1] });
});
