/**
 * VZ Media Studio — Browser-Side Auto-Dubbing Audio Mixer & Smart Vocal-Remove Engine
 *
 * Supports 3 dubbing audio mix modes:
 *  - `replace-full`: Replaces original audio completely with dubbed speech (music/backsound removed)
 *  - `duck-bg`: Smoothly ducks original audio to ~20% during dubbed lines and raises it during pauses
 *  - `vocal-remove`: Smart Mid-Side center-channel vocal cancellation + bass retention to suppress
 *    original dialogue while preserving stereo background music / ambience underneath dubbed speech!
 */
import type { DubMixMode } from '../types/studio';
import { encodeStereoFloatToWav } from './studioEngines';
import { planDubbingTiming } from './subtitleEngine';

export interface DubbingSegmentInput {
  cueId: string;
  startSec: number;
  endSec: number;
  audioBlob: Blob;
}

export interface MixedDubbingResult {
  wavBlob: Blob;
  dataUrl: string;
  durationSec: number;
  segmentCount: number;
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Failed reading audio blob'));
    reader.readAsDataURL(blob);
  });
}

/**
 * Applies real-time / offline center-channel vocal attenuation to stereo buffers:
 * Preserves stereo side signal `(L - R)` (music, reverb, instruments) + sub-bass `< 160 Hz`,
 * while attenuating center-panned human speech `(L + R) * 0.5` in the vocal formants band.
 */
export function applyMidSideVocalSuppression(
  left: Float32Array,
  right: Float32Array,
  sampleRate: number,
  centerKeepRatio = 0.1
): { outL: Float32Array; outR: Float32Array } {
  const len = Math.min(left.length, right.length);
  const outL = new Float32Array(len);
  const outR = new Float32Array(len);

  // Simple 1-pole low-pass (~165 Hz) on mid channel so kick/bass stays punchy while mid vocals drop
  const rc = 1 / (2 * Math.PI * 165);
  const dt = 1 / Math.max(8000, sampleRate);
  const alpha = dt / (rc + dt);
  let lpMid = 0;

  for (let i = 0; i < len; i += 1) {
    const l = left[i];
    const r = right[i];
    const mid = (l + r) * 0.5;
    const side = (l - r) * 0.5;
    lpMid = lpMid + alpha * (mid - lpMid);
    const attenuatedMid = lpMid * 0.8 + (mid - lpMid) * centerKeepRatio;
    outL[i] = Math.max(-1, Math.min(1, attenuatedMid + side * 1.15));
    outR[i] = Math.max(-1, Math.min(1, attenuatedMid - side * 1.15));
  }
  return { outL, outR };
}

/**
 * Mixes synthesized TTS dubbing segments with optional original audio track according to `mixMode`.
 */
export async function renderDubbedAudioMix(params: {
  segments: DubbingSegmentInput[];
  originalMediaBlob?: Blob | null;
  mixMode: DubMixMode;
  targetSampleRate?: number;
}): Promise<MixedDubbingResult> {
  const sampleRate = params.targetSampleRate || 24_000;
  const Ctx =
    typeof window !== 'undefined'
      ? window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
      : null;

  if (!Ctx || params.segments.length === 0) {
    throw new Error('AudioContext atau segmen dubbing tidak tersedia.');
  }

  const decodeCtx = new Ctx({ sampleRate });
  try {
    const decodedSegs: Array<{
      cueId: string;
      startSec: number;
      endSec: number;
      buffer: AudioBuffer;
    }> = [];

    for (const seg of params.segments) {
      const ab = await seg.audioBlob.arrayBuffer();
      const audioBuf = await decodeCtx.decodeAudioData(ab.slice(0));
      decodedSegs.push({
        cueId: seg.cueId,
        startSec: seg.startSec,
        endSec: seg.endSec,
        buffer: audioBuf,
      });
    }

    let originalBuf: AudioBuffer | null = null;
    if (params.originalMediaBlob && params.mixMode !== 'replace-full') {
      try {
        const origAb = await params.originalMediaBlob.arrayBuffer();
        originalBuf = await decodeCtx.decodeAudioData(origAb.slice(0));
      } catch {
        originalBuf = null;
      }
    }

    const schedule = planDubbingTiming(
      decodedSegs.map((s) => ({
        cueId: s.cueId,
        startSec: s.startSec,
        endSec: s.endSec,
        rawDurationSec: s.buffer.duration,
      }))
    );

    const maxSegEnd = schedule.reduce((m, s) => Math.max(m, s.effectiveEndSec), 1);
    const totalDuration = Math.max(maxSegEnd + 0.35, originalBuf ? originalBuf.duration : 0);
    const totalFrames = Math.max(sampleRate, Math.ceil(totalDuration * sampleRate));

    const offline = new OfflineAudioContext(2, totalFrames, sampleRate);

    // 1. Original track handling (absent in `replace-full`, ducked in `duck-bg`, vocal-removed in `vocal-remove`)
    if (originalBuf && params.mixMode !== 'replace-full') {
      let preparedOrig = originalBuf;
      if (params.mixMode === 'vocal-remove' && originalBuf.numberOfChannels >= 2) {
        const { outL, outR } = applyMidSideVocalSuppression(
          originalBuf.getChannelData(0),
          originalBuf.getChannelData(1),
          originalBuf.sampleRate,
          0.08
        );
        const stripped = offline.createBuffer(2, outL.length, originalBuf.sampleRate);
        stripped.copyToChannel(new Float32Array(outL), 0);
        stripped.copyToChannel(new Float32Array(outR), 1);
        preparedOrig = stripped;
      }

      const bgSrc = offline.createBufferSource();
      bgSrc.buffer = preparedOrig;
      const bgGain = offline.createGain();

      if (params.mixMode === 'duck-bg') {
        bgGain.gain.setValueAtTime(0.75, 0);
        let lastTime = 0;
        for (const item of schedule) {
          const duckStart = Math.max(lastTime, item.startSec - 0.12);
          const rampDownEnd = Math.max(duckStart + 0.02, item.startSec);
          const holdEnd = Math.max(rampDownEnd + 0.05, item.effectiveEndSec);
          const rampUpEnd = holdEnd + 0.18;
          bgGain.gain.setValueAtTime(0.75, duckStart);
          bgGain.gain.linearRampToValueAtTime(0.18, rampDownEnd);
          bgGain.gain.setValueAtTime(0.18, holdEnd);
          bgGain.gain.linearRampToValueAtTime(0.75, rampUpEnd);
          lastTime = rampUpEnd;
        }
      } else {
        // `vocal-remove`: keep stereo backsound strong (~0.72) with light duck (~0.46) during speech
        bgGain.gain.setValueAtTime(0.72, 0);
        let lastTime = 0;
        for (const item of schedule) {
          const duckStart = Math.max(lastTime, item.startSec - 0.08);
          const rampDownEnd = Math.max(duckStart + 0.02, item.startSec);
          const holdEnd = Math.max(rampDownEnd + 0.05, item.effectiveEndSec);
          const rampUpEnd = holdEnd + 0.14;
          bgGain.gain.setValueAtTime(0.72, duckStart);
          bgGain.gain.linearRampToValueAtTime(0.46, rampDownEnd);
          bgGain.gain.setValueAtTime(0.46, holdEnd);
          bgGain.gain.linearRampToValueAtTime(0.72, rampUpEnd);
          lastTime = rampUpEnd;
        }
      }

      bgSrc.connect(bgGain);
      bgGain.connect(offline.destination);
      bgSrc.start(0);
    }

    // 2. Schedule each dubbed TTS cue at its aligned timestamp
    for (const item of schedule) {
      const match = decodedSegs.find((s) => s.cueId === item.cueId);
      if (!match) continue;
      const src = offline.createBufferSource();
      src.buffer = match.buffer;
      src.playbackRate.value = item.playbackRate;
      const voiceGain = offline.createGain();
      voiceGain.gain.value = 1.0;
      src.connect(voiceGain);
      voiceGain.connect(offline.destination);
      src.start(item.startSec);
    }

    const rendered = await offline.startRendering();
    const left = rendered.getChannelData(0);
    const right = rendered.numberOfChannels > 1 ? rendered.getChannelData(1) : left;
    const wavBytes = encodeStereoFloatToWav(left, right, sampleRate);
    const copy = new Uint8Array(wavBytes.byteLength);
    copy.set(wavBytes);
    const wavBlob = new Blob([copy.buffer], { type: 'audio/wav' });
    const dataUrl = await blobToDataUrl(wavBlob);

    return {
      wavBlob,
      dataUrl,
      durationSec: Number(rendered.duration.toFixed(2)),
      segmentCount: schedule.length,
    };
  } finally {
    await decodeCtx.close().catch(() => {});
  }
}

export const VOICE_HANDOFF_STORAGE_KEY = 'vz_studio_voice_handoff_v1';

export function writeVoiceStudioHandoff(payload: unknown): void {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.setItem(VOICE_HANDOFF_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // ignore storage quota errors on huge blobs
  }
}

export function consumeVoiceStudioHandoff<T = unknown>(expectedPrefix: string): T | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.sessionStorage.getItem(VOICE_HANDOFF_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { kind?: string };
    if (!parsed?.kind || !parsed.kind.startsWith(expectedPrefix)) return null;
    window.sessionStorage.removeItem(VOICE_HANDOFF_STORAGE_KEY);
    return parsed as T;
  } catch {
    return null;
  }
}
