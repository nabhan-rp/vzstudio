import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  canAttemptClientR2Reuse,
  computeBlobSha256Hex,
  evaluateR2SourceReuse,
  IncrementalSha256,
  normalizeReusableJobId,
  normalizeSha256Hex,
  selectDeletableR2Keys,
} from './r2SourceReuse';

function nodeSha256(buf: Uint8Array): string {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

test('IncrementalSha256 matches Node crypto SHA-256 across edge block boundaries and multi-chunk streams', () => {
  const sizes = [0, 1, 3, 55, 56, 63, 64, 65, 119, 120, 128, 1024, 131_077];
  for (const size of sizes) {
    const payload = crypto.randomBytes(size);
    const expected = nodeSha256(payload);

    // Single update
    const single = new IncrementalSha256().update(payload).digestHex();
    assert.equal(single, expected, `Single-update mismatch at size=${size}`);

    // Irregular multi-chunk streaming updates (17-byte and 4093-byte chunks)
    const streamed = new IncrementalSha256();
    let offset = 0;
    let step = 17;
    while (offset < payload.length) {
      const end = Math.min(payload.length, offset + step);
      streamed.update(payload.subarray(offset, end));
      offset = end;
      step = step === 17 ? 4093 : 17;
    }
    assert.equal(streamed.digestHex(), expected, `Streamed mismatch at size=${size}`);
  }
});

test('computeBlobSha256Hex computes exact digest and aborts cleanly when cancelled', async () => {
  const bytes = new TextEncoder().encode('vzconvert-zero-reupload-r2-sha256-test');
  const blob = new Blob([bytes], { type: 'application/octet-stream' });
  const digest = await computeBlobSha256Hex(blob);
  assert.equal(digest, nodeSha256(bytes));

  const controller = new AbortController();
  controller.abort();
  await assert.rejects(() => computeBlobSha256Hex(blob, controller.signal), { name: 'AbortError' });
});

test('normalizeSha256Hex and normalizeReusableJobId enforce strict formats', () => {
  const validHex = 'A'.repeat(64);
  assert.equal(normalizeSha256Hex(`  ${validHex}  `), 'a'.repeat(64));
  assert.equal(normalizeSha256Hex('abc123'), null);
  assert.equal(normalizeSha256Hex('z'.repeat(64)), null);

  assert.equal(normalizeReusableJobId('vzc_1234567890'), 'vzc_1234567890');
  assert.equal(normalizeReusableJobId('../etc/passwd'), null);
  assert.equal(normalizeReusableJobId('bad_prefix_1234'), null);
});

test('evaluateR2SourceReuse allows valid unexpired <3h reuse and blocks unauthorized/expired/tampered requests', async () => {
  const nowMs = Date.parse('2026-12-10T10:00:00.000Z');
  const validHash = '0123456789abcdef'.repeat(4);
  const validBase = {
    actorCanAccessSource: true,
    sourceR2InputKey: 'temp/in/vzc_abc1234567/demo.mp4',
    sourceFormat: 'mp4',
    requestedSourceFormat: 'mp4',
    sourceInputBytes: 5_242_880,
    requestedInputBytes: 5_242_880,
    sourceSha256: validHash,
    requestedSha256: validHash.toUpperCase(),
    sourceExpiresAt: '2026-12-10T12:45:00.000Z', // 2h 45m remaining (< 3h)
    r2ObjectMeta: {
      exists: true,
      sizeBytes: 5_242_880,
      customExpiresAt: '2026-12-10T12:45:00.000Z',
    },
    nowMs,
  };

  // 1. Valid reuse -> allowed
  const ok = await evaluateR2SourceReuse(validBase);
  assert.equal(ok.allowed, true);
  assert.equal(ok.r2InputKey, 'temp/in/vzc_abc1234567/demo.mp4');
  assert.equal(ok.verifiedSha256, validHash);

  // 2. Cross-user IDOR -> blocked
  const idor = await evaluateR2SourceReuse({ ...validBase, actorCanAccessSource: false });
  assert.equal(idor.allowed, false);
  assert.equal(idor.reason, 'unauthorized_actor');

  // 3. Expired (> 3h) or < 60s remaining -> blocked
  const expired = await evaluateR2SourceReuse({
    ...validBase,
    sourceExpiresAt: '2026-12-10T09:59:00.000Z',
  });
  assert.equal(expired.allowed, false);
  assert.equal(expired.reason, 'expired_or_expiring_soon');

  const expiringSoon = await evaluateR2SourceReuse({
    ...validBase,
    sourceExpiresAt: '2026-12-10T10:00:30.000Z',
  });
  assert.equal(expiringSoon.allowed, false);
  assert.equal(expiringSoon.reason, 'expired_or_expiring_soon');

  // 4. Hash mismatch -> blocked
  const badHash = await evaluateR2SourceReuse({
    ...validBase,
    requestedSha256: 'f'.repeat(64),
  });
  assert.equal(badHash.allowed, false);
  assert.equal(badHash.reason, 'hash_mismatch');

  // 5. Byte size mismatch -> blocked
  const badSize = await evaluateR2SourceReuse({
    ...validBase,
    requestedInputBytes: 5_242_881,
  });
  assert.equal(badSize.allowed, false);
  assert.equal(badSize.reason, 'input_size_mismatch');

  // 6. R2 object deleted / missing -> blocked
  const missingR2 = await evaluateR2SourceReuse({
    ...validBase,
    r2ObjectMeta: { exists: false },
  });
  assert.equal(missingR2.allowed, false);
  assert.equal(missingR2.reason, 'r2_object_missing');

  // 7. Non-temp or traversal R2 key -> blocked
  const traversal = await evaluateR2SourceReuse({
    ...validBase,
    sourceR2InputKey: '../secrets/private.mp4',
  });
  assert.equal(traversal.allowed, false);
  assert.equal(traversal.reason, 'invalid_r2_input_key');
});

test('selectDeletableR2Keys preserves shared r2_input_key while another active job references it', () => {
  const sharedInput = 'temp/in/vzc_jobA/movie.mp4';
  const outputA = 'temp/out/vzc_jobA/movie.webm';

  // Job B still references sharedInput -> only outputA is deleted
  const whileShared = selectDeletableR2Keys([sharedInput, outputA], new Set([sharedInput]));
  assert.deepEqual(whileShared, [outputA]);

  // No other active job references sharedInput -> both deleted cleanly
  const whenLast = selectDeletableR2Keys([sharedInput, outputA], new Set());
  assert.deepEqual(whenLast, [sharedInput, outputA]);
});

test('canAttemptClientR2Reuse skips purged or expired items and allows valid <3h items', () => {
  const nowMs = Date.parse('2026-12-10T10:00:00.000Z');
  assert.equal(
    canAttemptClientR2Reuse({
      remoteJobId: 'vzc_abcd123456',
      purgedFromServer: false,
      serverExpiresAt: '2026-12-10T12:30:00.000Z',
      nowMs,
    }),
    true
  );
  assert.equal(
    canAttemptClientR2Reuse({
      remoteJobId: 'vzc_abcd123456',
      purgedFromServer: true,
      serverExpiresAt: '2026-12-10T12:30:00.000Z',
      nowMs,
    }),
    false
  );
  assert.equal(
    canAttemptClientR2Reuse({
      remoteJobId: 'vzc_abcd123456',
      purgedFromServer: false,
      serverExpiresAt: '2026-12-10T09:50:00.000Z',
      nowMs,
    }),
    false
  );
});
