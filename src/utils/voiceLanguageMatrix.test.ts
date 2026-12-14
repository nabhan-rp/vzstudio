import test from 'node:test';
import assert from 'node:assert/strict';
import {
  findLanguageEntry,
  GLOBAL_LANGUAGE_CATALOG,
  listLanguagesForCapability,
  resolveSttProviderPlan,
  resolveTtsProviderPlan,
  VoiceProviderHealthTracker,
  WORKER_DIRECT_STT_MAX_BYTES,
} from './voiceLanguageMatrix';

test('union global language catalog includes both, stt-only, and tts-only languages', () => {
  assert.ok(GLOBAL_LANGUAGE_CATALOG.length >= 90, `Expected >=90 union languages, got ${GLOBAL_LANGUAGE_CATALOG.length}`);
  const both = listLanguagesForCapability('both');
  const sttOnly = listLanguagesForCapability('stt-only');
  const ttsOnly = listLanguagesForCapability('tts-only');

  assert.ok(both.length >= 60, 'Should have broad intersection of STT + TTS languages');
  assert.ok(sttOnly.length >= 15, 'Should include STT-only languages (e.g. Maori, Tibetan, Sanskrit, Breton)');
  assert.ok(ttsOnly.length >= 4, 'Should include TTS-only locales (e.g. Zulu, Inuktitut, Wu, Irish English)');

  assert.equal(findLanguageEntry('id-ID')?.supportKind, 'both');
  assert.equal(findLanguageEntry('jv-ID')?.supportKind, 'both');
  assert.equal(findLanguageEntry('mi')?.supportKind, 'stt-only');
  assert.equal(findLanguageEntry('zu-ZA')?.supportKind, 'tts-only');
});

test('TTS auto-router follows Azure -> Workers AI -> Gemini -> Container priority for full intersection (en-US)', () => {
  const plan = resolveTtsProviderPlan({
    languageCode: 'en-US',
    availability: { azure: true, workersAi: true, gemini: true, container: true },
  });
  assert.equal(plan.routeStrategy, 'intersection-fallback');
  assert.deepEqual(plan.providers, ['azure', 'workers-ai', 'gemini', 'container']);
});

test('TTS auto-router skips Workers AI for Indonesian (id-ID) and builds clean fallback chain', () => {
  const plan = resolveTtsProviderPlan({
    languageCode: 'id-ID',
    availability: { azure: true, workersAi: true, gemini: true, container: true },
  });
  assert.equal(plan.routeStrategy, 'intersection-fallback');
  assert.deepEqual(plan.providers, ['azure', 'gemini', 'container']);
  assert.ok(plan.skippedProviders.some((s) => s.provider === 'workers-ai' && s.reason === 'language_not_supported'));
});

test('TTS auto-router routes single-provider exclusive languages directly without wasted attempts', () => {
  const zuluPlan = resolveTtsProviderPlan({
    languageCode: 'zu-ZA',
    availability: { azure: true, workersAi: true, gemini: true, container: true },
  });
  assert.equal(zuluPlan.routeStrategy, 'exclusive-single');
  assert.deepEqual(zuluPlan.providers, ['azure']);

  const latinPlan = resolveTtsProviderPlan({
    languageCode: 'la',
    availability: { azure: true, workersAi: true, gemini: true, container: true },
  });
  assert.equal(latinPlan.routeStrategy, 'exclusive-single');
  assert.deepEqual(latinPlan.providers, ['container']);
});

test('TTS auto-router handles STT-only language gracefully as unsupported for TTS', () => {
  const plan = resolveTtsProviderPlan({
    languageCode: 'mi',
    availability: { azure: true, workersAi: true, gemini: true, container: true },
  });
  assert.equal(plan.routeStrategy, 'unsupported');
  assert.deepEqual(plan.providers, []);
});

test('TTS auto-router prioritizes Gemini for dual-speaker dialog mode', () => {
  const plan = resolveTtsProviderPlan({
    languageCode: 'id-ID',
    dualSpeaker: true,
    availability: { azure: true, workersAi: true, gemini: true, container: true },
  });
  assert.equal(plan.routeStrategy, 'dual-speaker');
  assert.deepEqual(plan.providers, ['gemini', 'azure', 'container']);
});

test('STT auto-router routes >25MB files directly to self-hosted container faster-whisper', () => {
  const plan = resolveSttProviderPlan({
    languageCode: 'id-ID',
    audioBytes: WORKER_DIRECT_STT_MAX_BYTES + 1024,
    availability: { workersAi: true, gemini: true, container: true },
  });
  assert.equal(plan.routeStrategy, 'large-file-container');
  assert.deepEqual(plan.providers, ['container']);
});

test('STT auto-router handles exclusive single-provider STT (Esperanto -> Gemini) and circuit breaker cooldown', () => {
  const eoPlan = resolveSttProviderPlan({
    languageCode: 'eo',
    availability: { workersAi: true, gemini: true, container: true },
  });
  assert.equal(eoPlan.routeStrategy, 'exclusive-single');
  assert.deepEqual(eoPlan.providers, ['gemini']);

  const health = new VoiceProviderHealthTracker(60_000);
  health.recordFailure('stt:workers-ai', '429 neurons limit', 60_000, 1000);
  const failoverPlan = resolveSttProviderPlan({
    languageCode: 'id-ID',
    availability: { workersAi: true, gemini: true, container: true },
    health,
    nowMs: 10_000,
  });
  assert.deepEqual(failoverPlan.providers, ['gemini', 'container']);
  assert.ok(failoverPlan.skippedProviders.some((s) => s.provider === 'workers-ai' && s.reason === 'circuit_cooldown'));
});

test('STT auto-router prioritizes audio-native Gemini for 4+ speaker rapid multi-language code-switching', () => {
  const plan = resolveSttProviderPlan({
    languageCode: 'auto',
    multiSpeakerCodeSwitch: true,
    availability: { workersAi: true, gemini: true, container: true },
  });
  assert.equal(plan.routeStrategy, 'multi-speaker-codeswitch');
  assert.deepEqual(plan.providers, ['gemini', 'workers-ai', 'container']);
});

