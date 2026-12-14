import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildAutoSpeakerVoiceCast,
  buildAzureSsmlDocument,
  DEFAULT_SUBTITLE_STYLE,
  escapeAzureSsmlText,
  parseSrtOrVtt,
  planDubbingTiming,
  sanitizeAssText,
  serializeCuesToAss,
  serializeCuesToSrt,
  serializeCuesToVtt,
  summarizeDetectedLanguages,
  wrapSubtitleLines,
} from './subtitleEngine';
import type { SubtitleCue } from '../types/studio';

test('SRT and VTT serialization and parsing round-trip cleanly', () => {
  const cues: SubtitleCue[] = [
    { id: 'c1', startSec: 0.5, endSec: 3.25, text: 'Selamat datang di VZ Media Studio.' },
    { id: 'c2', startSec: 3.5, endSec: 6.8, text: 'Transkripsi dan dubbing otomatis multi-bahasa.' },
  ];

  const srt = serializeCuesToSrt(cues);
  assert.ok(srt.includes('00:00:00,500 --> 00:00:03,250'));
  const parsedSrt = parseSrtOrVtt(srt);
  assert.equal(parsedSrt.length, 2);
  assert.equal(parsedSrt[0].text, cues[0].text);
  assert.equal(parsedSrt[1].endSec, 6.8);

  const vtt = serializeCuesToVtt(cues);
  assert.ok(vtt.startsWith('WEBVTT\n\n'));
  assert.ok(vtt.includes('00:00:00.500 --> 00:00:03.250'));
  const parsedVtt = parseSrtOrVtt(vtt);
  assert.equal(parsedVtt.length, 2);
  assert.equal(parsedVtt[1].text, cues[1].text);
});

test('wrapSubtitleLines splits long text cleanly into 2 balanced lines', () => {
  const wrapped = wrapSubtitleLines(
    'Halo semuanya selamat datang kembali di studio kreatif video dan suara online gratis',
    42,
    2
  );
  const lines = wrapped.split('\n');
  assert.equal(lines.length, 2);
  assert.ok(lines[0].length <= 42);
});

test('SSML XML escaping and ASS sanitization neutralize injection sequences', () => {
  const escaped = escapeAzureSsmlText('Hello <break time="10s"/> & "friends" \'ok\'');
  assert.equal(escaped.includes('<break'), false);
  assert.ok(escaped.includes('&lt;break'));
  assert.ok(escaped.includes('&amp;'));

  const ssml = buildAzureSsmlDocument({
    langCode: 'id-ID',
    voiceName: 'id-ID-GadisNeural',
    text: 'Tes <script>alert(1)</script>',
    ratePercent: 999,
  });
  assert.ok(ssml.includes('rate="+40%"'));
  assert.equal(ssml.includes('<script>'), false);

  const safeAss = sanitizeAssText('{\\pos(0,0)}Halo\nDunia\\N');
  assert.equal(safeAss.includes('{'), false);
  assert.equal(safeAss.includes('}'), false);
  assert.ok(safeAss.includes('Halo\\NDunia'));

  const assDoc = serializeCuesToAss(
    [{ id: 'c1', startSec: 1, endSec: 3, text: 'Halo', translatedText: 'Hello' }],
    { ...DEFAULT_SUBTITLE_STYLE, bilingualMode: 'dual-stack' }
  );
  assert.ok(assDoc.includes('Dialogue: 0,0:00:01.00,0:00:03.00,Default,,0,0,0,,Hello\\NHalo'));
});

test('planDubbingTiming prevents overlaps and clamps speed-up cleanly to 1.35x', () => {
  const scheduled = planDubbingTiming([
    { cueId: 'a', startSec: 0, endSec: 2, rawDurationSec: 3.5 },
    { cueId: 'b', startSec: 2.1, endSec: 4.5, rawDurationSec: 1.8 },
  ]);
  assert.equal(scheduled.length, 2);
  assert.equal(scheduled[0].playbackRate, 1.35);
  assert.ok(scheduled[1].startSec >= scheduled[0].effectiveEndSec + 0.039);
});

test('5-speaker rapid multi-language code-switching cues produce distinct voice casting & summary', () => {
  const cues: SubtitleCue[] = [
    { id: '1', startSec: 0.2, endSec: 1.9, text: 'Halo tim!', detectedLang: 'id-ID', speakerId: 'S1', speaker: 'Pembicara 1', speakerGender: 'female' },
    { id: '2', startSec: 2.0, endSec: 3.4, text: 'Ready here!', detectedLang: 'en-US', speakerId: 'S2', speaker: 'Pembicara 2', speakerGender: 'male' },
    { id: '3', startSec: 3.5, endSec: 5.0, text: '準備できました', detectedLang: 'ja-JP', speakerId: 'S3', speaker: 'Pembicara 3', speakerGender: 'female' },
    { id: '4', startSec: 5.1, endSec: 6.7, text: 'Monggo lanjut', detectedLang: 'jv-ID', speakerId: 'S4', speaker: 'Pembicara 4', speakerGender: 'male' },
    { id: '5', startSec: 6.8, endSec: 8.2, text: 'ممتاز', detectedLang: 'ar-SA', speakerId: 'S5', speaker: 'Pembicara 5', speakerGender: 'male' },
  ];

  const summary = summarizeDetectedLanguages(cues);
  assert.equal(summary.isMultiLanguage, true);
  assert.equal(summary.isMultiSpeaker, true);
  assert.equal(summary.speakerCount, 5);
  assert.equal(summary.languages.length, 5);
  assert.equal(summary.hasShortTurns, true);

  const cast = buildAutoSpeakerVoiceCast({
    cues,
    availableVoices: [
      { id: 'v-female', gender: 'female' },
      { id: 'v-male', gender: 'male' },
    ],
  });
  assert.equal(cast.length, 5);
  // Every speaker #3..#5 gets distinct pitch offset so 5 speakers never sound identical
  assert.notEqual(cast[2].pitchPercent, cast[0].pitchPercent);
  assert.notEqual(cast[3].pitchPercent, cast[1].pitchPercent);
  assert.notEqual(cast[4].pitchPercent, cast[3].pitchPercent);
});
