/**
 * VZ Media Studio — Client Voice Synthesis, Demo Stereo Audio & Browser Fallback Helpers
 *
 * Keeps AudioBlob conversion, server TTS calls, and graceful offline WAV synthesis
 * cleanly shared across `/voice`, `/multimedia`, and `/mixer`.
 */
import { encodeStereoFloatToWav } from './studioEngines';

export function base64ToBlob(base64: string, mimeType = 'audio/wav'): Blob {
  const clean = base64.replace(/^data:[^;]+;base64,/, '').replace(/\s+/g, '');
  const bin = atob(clean);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) {
    bytes[i] = bin.charCodeAt(i);
  }
  return new Blob([bytes.buffer], { type: mimeType });
}

export function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const str = String(reader.result || '');
      const idx = str.indexOf(',');
      resolve(idx >= 0 ? str.slice(idx + 1) : str);
    };
    reader.onerror = () => reject(new Error('Gagal membaca data audio.'));
    reader.readAsDataURL(blob);
  });
}

export function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Gagal membaca berkas audio.'));
    reader.readAsDataURL(blob);
  });
}

/**
 * Generates a realistic pleasant stereo WAV preview blob for offline/local-preview TTS
 * so Web Audio decoding, Timeline A1 clips, Mixer Deck A/B loading, and Auto-Dubbing mixing
 * work 100% deterministically even when server speech keys are not configured locally.
 */
export function synthesizeOfflineVoicePreviewWav(text: string, durationHintSec?: number): Blob {
  const sampleRate = 24_000;
  const wordCount = Math.max(1, text.trim().split(/\s+/).length);
  const durationSec = Math.max(1.2, Math.min(10, durationHintSec ?? wordCount * 0.36 + 0.5));
  const totalFrames = Math.floor(sampleRate * durationSec);
  const left = new Float32Array(totalFrames);
  const right = new Float32Array(totalFrames);

  // Create gentle syllabic formant-like cadence based on character hashes
  const chars = text.trim() || 'VZ Studio';
  for (let i = 0; i < totalFrames; i += 1) {
    const t = i / sampleRate;
    const progress = t / durationSec;
    const syllableIdx = Math.floor(progress * Math.max(3, wordCount * 2));
    const ch = chars.charCodeAt(syllableIdx % chars.length);
    const f0 = 155 + (ch % 65);
    const f1 = 480 + (ch % 240);
    const sylPhase = (progress * Math.max(3, wordCount * 2)) % 1;
    const sylEnv = Math.sin(Math.PI * Math.min(1, sylPhase)) ** 0.7;
    const fadeIn = Math.min(1, t / 0.04);
    const fadeOut = Math.min(1, (durationSec - t) / 0.08);
    const amp = 0.24 * sylEnv * fadeIn * fadeOut;

    const sig =
      Math.sin(2 * Math.PI * f0 * t) * 0.65 +
      Math.sin(2 * Math.PI * f0 * 2 * t) * 0.25 +
      Math.sin(2 * Math.PI * f1 * t) * 0.1;
    left[i] = sig * amp;
    right[i] = sig * amp;
  }

  const wavBytes = encodeStereoFloatToWav(left, right, sampleRate);
  const out = new Uint8Array(wavBytes.byteLength);
  out.set(wavBytes);
  return new Blob([out.buffer], { type: 'audio/wav' });
}

/**
 * Generates a 10.5-second stereo demo WAV containing BOTH:
 * - Wide stereo ambient chord pad (opposite L/R phase width = backsound)
 * - Center-panned speech cadence signal (center channel = original vocal)
 * Perfect for demonstrating Smart Vocal-Remove vs Full Replace vs Ducking Auto-Dubbing!
 */
export function generateStereoDemoTrackWav(): Blob {
  const sampleRate = 24_000;
  const durationSec = 10.5;
  const totalFrames = Math.floor(sampleRate * durationSec);
  const left = new Float32Array(totalFrames);
  const right = new Float32Array(totalFrames);

  for (let i = 0; i < totalFrames; i += 1) {
    const t = i / sampleRate;
    const fadeIn = Math.min(1, t / 0.2);
    const fadeOut = Math.min(1, (durationSec - t) / 0.35);
    const env = fadeIn * fadeOut;

    // Wide stereo ambient music pad (distinct left/right harmonics so Mid-Side keeps it intact)
    const padL =
      (Math.sin(2 * Math.PI * 220 * t) * 0.14 +
        Math.sin(2 * Math.PI * 329.63 * t) * 0.1 +
        Math.sin(2 * Math.PI * 440 * t + 0.8) * 0.07) *
      env;
    const padR =
      (Math.sin(2 * Math.PI * 220 * t + 1.9) * 0.14 +
        Math.sin(2 * Math.PI * 277.18 * t) * 0.1 +
        Math.sin(2 * Math.PI * 493.88 * t) * 0.07) *
      env;

    // Center-panned vocal simulation active during the 3 demo cue windows (0.4-3.1, 3.3-6.6, 6.9-10.2)
    const inCue =
      (t >= 0.4 && t <= 3.1) || (t >= 3.3 && t <= 6.6) || (t >= 6.9 && t <= 10.2);
    const vocalPulse = inCue ? Math.max(0, Math.sin(2 * Math.PI * 3.8 * t)) : 0;
    const centerVocal =
      inCue
        ? (Math.sin(2 * Math.PI * 195 * t) * 0.18 + Math.sin(2 * Math.PI * 585 * t) * 0.08) *
          vocalPulse *
          env
        : 0;

    left[i] = Math.max(-0.95, Math.min(0.95, padL + centerVocal));
    right[i] = Math.max(-0.95, Math.min(0.95, padR + centerVocal));
  }

  const wavBytes = encodeStereoFloatToWav(left, right, sampleRate);
  const out = new Uint8Array(wavBytes.byteLength);
  out.set(wavBytes);
  return new Blob([out.buffer], { type: 'audio/wav' });
}

export interface ClientTtsRequest {
  text: string;
  langCode: string;
  voiceId?: string;
  ratePercent?: number;
  pitchPercent?: number;
  dualSpeaker?: boolean;
  speaker1Name?: string;
  speaker2Name?: string;
  speakBrowserPreview?: boolean;
  turnstileToken?: string | null;
}

export interface ClientTtsResult {
  blob: Blob;
  dataUrl: string;
  mimeType: string;
  isBrowserPreview: boolean;
}

/**
 * Calls `/api/v1/voice/tts` and always returns a valid playable WAV/MP3 Blob + dataUrl,
 * seamlessly falling back to browser SpeechSynthesis + WAV preview when running without cloud keys.
 */
export async function requestStudioTts(req: ClientTtsRequest): Promise<ClientTtsResult> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-Requested-With': 'XMLHttpRequest',
  };
  if (req.turnstileToken) {
    headers['X-Turnstile-Token'] = req.turnstileToken;
  }

  const res = await fetch('/api/v1/voice/tts', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      text: req.text,
      langCode: req.langCode,
      voiceId: req.voiceId,
      ratePercent: req.ratePercent ?? 0,
      pitchPercent: req.pitchPercent ?? 0,
      dualSpeaker: Boolean(req.dualSpeaker),
      speaker1Name: req.speaker1Name,
      speaker2Name: req.speaker2Name,
      turnstileToken: req.turnstileToken || undefined,
    }),
  });

  if (!res.ok) {
    const errJson = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new Error(errJson?.error || 'Gagal membuat suara.');
  }

  const json = (await res.json()) as {
    ok?: boolean;
    mode?: string;
    audioBase64?: string;
    mimeType?: string;
  };

  if (json.audioBase64) {
    const mimeType = json.mimeType || 'audio/wav';
    const blob = base64ToBlob(json.audioBase64, mimeType);
    const dataUrl = await blobToDataUrl(blob);
    return { blob, dataUrl, mimeType, isBrowserPreview: false };
  }

  // Graceful browser preview mode when server keys are not yet configured locally
  if (req.speakBrowserPreview && typeof window !== 'undefined' && 'speechSynthesis' in window) {
    try {
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(req.text.slice(0, 600));
      utter.lang = req.langCode;
      utter.rate = Math.max(0.6, Math.min(1.5, 1 + (req.ratePercent || 0) / 100));
      window.speechSynthesis.speak(utter);
    } catch {
      // headless / unsupported browser
    }
  }

  const blob = synthesizeOfflineVoicePreviewWav(req.text);
  const dataUrl = await blobToDataUrl(blob);
  return { blob, dataUrl, mimeType: 'audio/wav', isBrowserPreview: true };
}
