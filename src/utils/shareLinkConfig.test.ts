import test from 'node:test';
import assert from 'node:assert/strict';
import {
  EXPIRING_SOON_THRESHOLD_SECONDS,
  computeShareRetentionState,
  formatExactClockTime,
  formatRemainingCountdown,
  isShareExpired,
} from './shareLinkConfig';

test('3-hour cloud job converted at 19:00 WIB and shared at 20:00 WIB inherits 22:00 WIB expiry (2h left, 0 R2 drift)', () => {
  // 2026-12-12 19:00:00 WIB = 2026-12-12T12:00:00.000Z
  const landedAt = '2026-12-12T12:00:00.000Z';
  const sharedAt = '2026-12-12T13:00:00.000Z'; // 20:00 WIB
  const expiresAt = '2026-12-12T15:00:00.000Z'; // 22:00 WIB (19:00 + 3h)
  const nowMs = Date.parse(sharedAt);

  const state = computeShareRetentionState({
    expiresAt,
    retentionSeconds: 10_800,
    fileLandedAt: landedAt,
    createdAt: sharedAt,
    timerOrigin: 'server_job',
    lang: 'id',
    nowMs,
    timeZone: 'Asia/Jakarta',
  });

  assert.equal(state.expired, false);
  assert.equal(state.expiringSoon, false);
  assert.equal(state.urgencyTone, 'nominal');
  assert.equal(state.remainingSec, 7200);
  assert.equal(state.remainingPct, 67);
  assert.equal(state.compactRemainingText, '2j 00m');
  assert.equal(state.countdownText, '2j 00m 00d');
  assert.equal(state.policyDurationLabel, '3 jam');
  assert.equal(state.timerOrigin, 'server_job');
  assert.match(state.expiresClockLabel, /22[.:]00/);
  assert.match(state.originSummary, /19[.:]00/);
  assert.match(state.originSummary, /tanpa unggah ulang/);
});

test('1-hour lightweight cloud job converted at 19:00 WIB and shared at 19:48 WIB triggers <15m amber warning', () => {
  const landedAt = '2026-12-12T12:00:00.000Z'; // 19:00 WIB
  const sharedAt = '2026-12-12T12:48:00.000Z'; // 19:48 WIB
  const expiresAt = '2026-12-12T13:00:00.000Z'; // 20:00 WIB (19:00 + 1h)
  const nowMs = Date.parse(sharedAt);

  const state = computeShareRetentionState({
    expiresAt,
    retentionSeconds: 3600,
    fileLandedAt: landedAt,
    createdAt: sharedAt,
    timerOrigin: 'server_job',
    lang: 'id',
    nowMs,
    timeZone: 'Asia/Jakarta',
  });

  assert.equal(state.expired, false);
  assert.equal(state.remainingSec, 720);
  assert.ok(state.remainingSec < EXPIRING_SOON_THRESHOLD_SECONDS);
  assert.equal(state.expiringSoon, true);
  assert.equal(state.urgencyTone, 'warning');
  assert.equal(state.remainingPct, 20);
  assert.equal(state.compactRemainingText, '12m');
  assert.equal(state.policyDurationLabel, '1 jam');
  assert.match(state.expiresClockLabel, /20[.:]00/);
});

test('browser-local fresh share upload starts with 100% progress and share_upload origin copy', () => {
  const uploadedAt = '2026-12-12T13:00:00.000Z'; // 20:00 WIB
  const expiresAt = '2026-12-12T14:00:00.000Z'; // 21:00 WIB (1h)
  const nowMs = Date.parse(uploadedAt);

  const state = computeShareRetentionState({
    expiresAt,
    retentionSeconds: 3600,
    fileLandedAt: uploadedAt,
    createdAt: uploadedAt,
    timerOrigin: 'share_upload',
    lang: 'en',
    nowMs,
    timeZone: 'Asia/Jakarta',
  });

  assert.equal(state.expired, false);
  assert.equal(state.expiringSoon, false);
  assert.equal(state.urgencyTone, 'nominal');
  assert.equal(state.remainingPct, 100);
  assert.equal(state.timerOrigin, 'share_upload');
  assert.match(state.originSummary, /Uploaded to server when sharing was activated/);
});

test('omitted timerOrigin is automatically inferred as server_job when remaining span is shorter than full policy', () => {
  const createdAt = '2026-12-12T13:00:00.000Z';
  const expiresAt = '2026-12-12T14:30:00.000Z'; // only 1.5h left on a 3h policy
  const state = computeShareRetentionState({
    expiresAt,
    retentionSeconds: 10_800,
    createdAt,
    lang: 'id',
    nowMs: Date.parse(createdAt),
    timeZone: 'Asia/Jakarta',
  });

  assert.equal(state.timerOrigin, 'server_job');
  assert.equal(state.remainingPct, 50);
});

test('expired share link reports 404 state and zero remaining percent', () => {
  const expiresAt = '2026-12-12T15:00:00.000Z';
  const nowMs = Date.parse('2026-12-12T15:30:00.000Z'); // 22:30 WIB (30m after 22:00 expiry)

  assert.equal(isShareExpired(expiresAt, nowMs), true);
  const countdown = formatRemainingCountdown(expiresAt, 'id', nowMs);
  assert.equal(countdown.expired, true);
  assert.equal(countdown.remainingSec, 0);
  assert.match(countdown.text, /404/);

  const state = computeShareRetentionState({
    expiresAt,
    retentionSeconds: 10_800,
    timerOrigin: 'server_job',
    lang: 'id',
    nowMs,
    timeZone: 'Asia/Jakarta',
  });
  assert.equal(state.expired, true);
  assert.equal(state.expiringSoon, false);
  assert.equal(state.urgencyTone, 'expired');
  assert.equal(state.remainingPct, 0);
});

test('formatExactClockTime labels next-day expirations clearly with Besok / Tomorrow', () => {
  // 2026-12-12 22:30 WIB -> expires 2026-12-13 01:30 WIB
  const nowMs = Date.parse('2026-12-12T15:30:00.000Z');
  const nextDayIso = '2026-12-12T18:30:00.000Z';

  const labelId = formatExactClockTime(nextDayIso, 'id', { nowMs, timeZone: 'Asia/Jakarta' });
  const labelEn = formatExactClockTime(nextDayIso, 'en', { nowMs, timeZone: 'Asia/Jakarta' });
  assert.match(labelId, /^Besok /);
  assert.match(labelEn, /^Tomorrow /);
});
