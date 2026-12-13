import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createStarterMultimediaProject,
  duplicateTimelineClip,
  formatFrameTimecode,
  moveTimelineClip,
  normalizeDetectedFps,
  resizeTimelineClipEdge,
  sliceAllTracksAtPlayhead,
  snapTimeToFrame,
  splitTimelineClipAtPlayhead,
  stepTimeByFrames,
  trimTimelineClipAtPlayhead,
} from './studioEngines';
import {
  computeStudioPayloadFingerprint,
  isStudioDraftNewerThanCloud,
  reconcileStudioCloudSaveAck,
  serializeStudioDraftKey,
  shouldApplyStudioRemoteSnapshot,
  validateStudioAutosavePayload,
} from './studioAutosaveEngine';

test('normalizeDetectedFps snaps measured frame intervals to standard media FPS rates', () => {
  assert.equal(normalizeDetectedFps(23.97), 23.976);
  assert.equal(normalizeDetectedFps(24.12), 24);
  assert.equal(normalizeDetectedFps(25.02), 25);
  assert.equal(normalizeDetectedFps(29.96), 29.97);
  assert.equal(normalizeDetectedFps(30.15), 30);
  assert.equal(normalizeDetectedFps(59.95), 60);
  assert.equal(normalizeDetectedFps(48.1), 48);
  assert.equal(normalizeDetectedFps(-5), 30);
});

test('formatFrameTimecode displays exact frame count behind the seconds decimal dot for each FPS', () => {
  // 24 fps: frames 00..23
  assert.equal(formatFrameTimecode(0, 24), '00:00.00');
  assert.equal(formatFrameTimecode(23 / 24, 24), '00:00.23');
  assert.equal(formatFrameTimecode(24 / 24, 24), '00:01.00');
  assert.equal(formatFrameTimecode(1 + 12 / 24, 24), '00:01.12');

  // 25 fps: frames 00..24
  assert.equal(formatFrameTimecode(24 / 25, 25), '00:00.24');
  assert.equal(formatFrameTimecode(25 / 25, 25), '00:01.00');

  // 30 fps: frames 00..29
  assert.equal(formatFrameTimecode(1.2, 30), '00:01.06');
  assert.equal(formatFrameTimecode(29 / 30, 30), '00:00.29');
  assert.equal(formatFrameTimecode(30 / 30, 30), '00:01.00');

  // 60 fps: frames 00..59
  assert.equal(formatFrameTimecode(59 / 60, 60), '00:00.59');
  assert.equal(formatFrameTimecode(60 / 60, 60), '00:01.00');

  // 23.976 nominal 24 base
  assert.equal(formatFrameTimecode(23 / 24, 23.976), '00:00.23');
  // Hours format when >= 1 hour
  assert.equal(formatFrameTimecode(3661 + 15 / 30, 30), '01:01:01.15');
});

test('snapTimeToFrame and stepTimeByFrames advance cleanly by exact single frames', () => {
  const start = snapTimeToFrame(1.2, 24);
  const next = stepTimeByFrames(start, 1, 24, 12);
  const prev = stepTimeByFrames(next, -1, 24, 12);
  assert.equal(prev, start);
  assert.equal(formatFrameTimecode(stepTimeByFrames(0, 23, 24, 12), 24), '00:00.23');
  assert.equal(formatFrameTimecode(stepTimeByFrames(0, 24, 24, 12), 24), '00:01.00');
});

test('resizeTimelineClipEdge trims left and right edges with frame-accurate trimIn/trimOut', () => {
  const starter = createStarterMultimediaProject('uji-nle', ['/a.jpg', '/b.jpg', '/c.jpg']);

  // Resize right edge of clip-v1 (0..4.5) to 6.0s at 30fps
  const resizedRight = resizeTimelineClipEdge(starter.clips, 'clip-v1', 'right', 6.0, 30);
  const v1Right = resizedRight.find((c) => c.id === 'clip-v1')!;
  assert.equal(v1Right.startSec, 0);
  assert.equal(v1Right.durationSec, 6.0);
  assert.equal(v1Right.trimOutSec, 6.0);

  // Resize left edge of clip-v1 (0..6.0) to 1.5s -> startSec=1.5, duration=4.5, trimIn=1.5
  const resizedLeft = resizeTimelineClipEdge(resizedRight, 'clip-v1', 'left', 1.5, 30);
  const v1Left = resizedLeft.find((c) => c.id === 'clip-v1')!;
  assert.equal(v1Left.startSec, 1.5);
  assert.equal(v1Left.durationSec, 4.5);
  assert.equal(v1Left.trimInSec, 1.5);
  assert.equal(v1Left.trimOutSec, 6.0);
});

test('moveTimelineClip clamps at 0 and snaps to frame grid', () => {
  const starter = createStarterMultimediaProject('uji-move', ['/a.jpg', '/b.jpg', '/c.jpg']);
  const movedForward = moveTimelineClip(starter.clips, 'clip-t1', 2.5, 30);
  assert.equal(movedForward.find((c) => c.id === 'clip-t1')!.startSec, 2.5);

  const clampedZero = moveTimelineClip(starter.clips, 'clip-t1', -3.0, 30);
  assert.equal(clampedZero.find((c) => c.id === 'clip-t1')!.startSec, 0);
});

test('trimTimelineClipAtPlayhead, split, sliceAllTracks, and duplicateTimelineClip work accurately', () => {
  const starter = createStarterMultimediaProject('uji-ops', ['/a.jpg', '/b.jpg', '/c.jpg']);

  // Potong Kiri at 1.0s on clip-v1 (0..4.5)
  const trimmedL = trimTimelineClipAtPlayhead(starter.clips, 'clip-v1', 1.0, 'left', 30);
  assert.equal(trimmedL.find((c) => c.id === 'clip-v1')!.startSec, 1.0);
  assert.equal(trimmedL.find((c) => c.id === 'clip-v1')!.durationSec, 3.5);

  // Potong Kanan at 3.0s on clip-v1 (1.0..4.5)
  const trimmedR = trimTimelineClipAtPlayhead(trimmedL, 'clip-v1', 3.0, 'right', 30);
  assert.equal(trimmedR.find((c) => c.id === 'clip-v1')!.durationSec, 2.0);

  // Split single clip at 2.0s
  const afterSplit = splitTimelineClipAtPlayhead(starter.clips, 'clip-v1', 2.0, 30);
  assert.equal(afterSplit.length, starter.clips.length + 1);
  assert.equal(afterSplit[0].durationSec, 2.0);
  assert.equal(afterSplit[1].startSec, 2.0);
  assert.equal(afterSplit[1].durationSec, 2.5);

  // Slice ALL tracks at 2.0s (clip-v1, clip-t1, clip-a1 all span 2.0s), locking clip-a1 to test peer lock respect
  const sliced = sliceAllTracksAtPlayhead(starter.clips, 2.0, 30, new Set(['clip-a1']));
  assert.equal(sliced.slicedCount, 2);
  assert.equal(sliced.clips.length, starter.clips.length + 2);

  // Duplicate clip-v1 (0..4.5) when clip-v2 & clip-v3 occupy 4.5..12.0 -> clone placed cleanly at 12.0s (no overlap!)
  const dup = duplicateTimelineClip(starter.clips, 'clip-v1', 30);
  assert.ok(dup.duplicatedClip);
  assert.equal(dup.clips.length, starter.clips.length + 1);
  assert.equal(dup.duplicatedClip!.startSec, 12.0);
  assert.equal(dup.duplicatedClip!.durationSec, 4.5);

  // Duplicate overlay clip-t1 (0.4..4.0) when no other overlay clip exists -> placed immediately after at 4.0s
  const dupOverlay = duplicateTimelineClip(starter.clips, 'clip-t1', 30);
  assert.equal(dupOverlay.duplicatedClip!.startSec, 4.0);
});

test('VZ Desk-style .vzstudio cloud autosave guards prevent clobbering, corruption, and redundant saves', () => {
  // Fingerprint ignores updatedAt noise and key ordering
  const fp1 = computeStudioPayloadFingerprint({ title: 'A', clips: [{ id: '1' }], updatedAt: '2026-01-01T00:00:00Z' });
  const fp2 = computeStudioPayloadFingerprint({ updatedAt: '2026-12-13T00:00:00Z', clips: [{ id: '1' }], title: 'A' });
  assert.equal(fp1, fp2);

  // Validation rejects malformed/empty structures
  assert.equal(validateStudioAutosavePayload('multimedia', { title: 'Broken' }).valid, false);
  assert.equal(validateStudioAutosavePayload('multimedia', { clips: [] }).valid, true);
  assert.equal(validateStudioAutosavePayload('design', { layers: [], width: 1080, height: 1080 }).valid, true);
  assert.equal(validateStudioAutosavePayload('mixer', { deckA: {}, deckB: {} }).valid, true);

  // Cursor-safe ack reconciliation detects edits made while PUT was in flight
  const ackInFlight = reconcileStudioCloudSaveAck({
    currentRevision: 2,
    sentSeq: 5,
    latestLocalSeq: 7,
    serverRevision: 3,
    serverSavedAt: '2026-12-13T10:00:00Z',
    serverPayloadHash: fp1,
  });
  assert.equal(ackInFlight.revision, 3);
  assert.equal(ackInFlight.hasPendingLocalEdits, true);
  assert.equal(ackInFlight.shouldScheduleFollowupSave, true);

  // Remote sync cooldown prevents jumping during active typing
  assert.equal(
    shouldApplyStudioRemoteSnapshot({
      hasPendingLocalEdits: false,
      isSaveInFlight: false,
      msSinceLastLocalEdit: 400,
      incomingRevision: 4,
      localRevision: 3,
    }),
    false
  );
  assert.equal(
    shouldApplyStudioRemoteSnapshot({
      hasPendingLocalEdits: false,
      isSaveInFlight: false,
      msSinceLastLocalEdit: 2500,
      incomingRevision: 4,
      localRevision: 3,
    }),
    true
  );

  // Local draft key scoping and recency check
  const key = serializeStudioDraftKey('multimedia', 'Sorotan Editorial', 'Nabhan@VZ');
  assert.ok(key.startsWith('vz_studio_draft_v1:nabhan@vz:multimedia:sorotan-editorial'));
  assert.equal(
    isStudioDraftNewerThanCloud(
      {
        kind: 'multimedia',
        slug: 'sorotan',
        title: 'Test',
        payloadHash: 'aaa',
        savedAt: '2026-12-13T10:05:00Z',
        revision: 2,
        state: {},
      },
      '2026-12-13T10:00:00Z',
      'bbb'
    ),
    true
  );
});
