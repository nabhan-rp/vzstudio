/**
 * VZ Media Studio — Cloudflare Workers Edge Runtime for Voice (STT, Subtitle/CC, Translation, TTS & Burn-In)
 *
 * Implements the smart `if / then / else` Multi-Language Capability Matrix with Health Circuit Breaker:
 *  - STT Cascade: Cloudflare Workers AI (`@cf/openai/whisper-large-v3-turbo` / `@cf/openai/whisper`)
 *                 -> Google GenAI (`gemini-3.5-transcribe`)
 *                 -> Self-Hosted Container (`faster-whisper`)
 *  - CC Format & Translation Cascade: Cloudflare Workers AI (`@cf/meta/llama-3.1-8b-instruct-fast`)
 *                 -> Google GenAI (`gemini-4-hydrogen` structured JSON)
 *  - TTS Cascade: R2 SHA-256 Cache -> Azure AI Speech Neural (Students F0)
 *                 -> Cloudflare Workers AI (`@cf/deepgram/aura-2-*` / `@cf/myshell-ai/melotts`)
 *                 -> Google GenAI (`gemini-3.8-flash-lite-tts` / `gemini-3.8-flash-tts`)
 *                 -> Self-Hosted Container (`gTTS` -> 24kHz WAV)
 *  - FFmpeg Burn-In & Dub Audio Mix: Self-Hosted Container (`POST /burn-subtitles`)
 */
import type { DubMixMode, SubtitleCue, SubtitleStyleConfig } from '../../src/types/studio';
import {
  buildAzureSsmlDocument,
  DEFAULT_SUBTITLE_STYLE,
  normalizeSubtitleCues,
  serializeCuesToAss,
  wrapSubtitleLines,
} from '../../src/utils/subtitleEngine';
import {
  findLanguageEntry,
  getVoicesForLanguage,
  resolveSttProviderPlan,
  resolveTtsProviderPlan,
  VoiceProviderHealthTracker,
  type SttProviderId,
  type TtsProviderId,
} from '../../src/utils/voiceLanguageMatrix';
import {
  DEFAULT_VZ_ACCOUNTS_ISSUER,
  resolveEffectiveAuthHeader,
  resolveSurfaceCookieName,
  verifyMutationCsrfGuard,
  verifyVzAccountsBearerToken,
  type VzServiceBindingFetcher,
} from '../../src/utils/vzAuthVerify';
import {
  enforceProductionApiGuard,
  extractClientIpFromHeaders,
  extractTurnstileTokenFromRequest,
  type ProductionGuardEnvLike,
} from '../../src/utils/turnstileServerGuard';
import type { StudioFeatureId } from '../../src/utils/accessPolicy';
import type { R2BucketLike } from './d1ShardRouter';

export interface WorkersAiBindingLike {
  run(model: string, inputs: Record<string, unknown>): Promise<unknown>;
}

export interface StudioVoiceWorkerEnv extends ProductionGuardEnvLike {
  AI?: WorkersAiBindingLike;
  MEDIA_TEMP_R2?: R2BucketLike;
  AZURE_SPEECH_KEY?: string;
  AZURE_SPEECH_REGION?: string;
  GEMINI_API_KEY?: string;
  MEDIA_WORKER_URL?: string;
  MEDIA_WORKER_SECRET?: string;
  SESSION_SECRET?: string;
  VZACCOUNTS?: VzServiceBindingFetcher;
  VZ_ACCOUNTS_ISSUER?: string;
  VZ_OIDC_CLIENT_ID?: string;
  AUTH_COOKIE_NAME?: string;
  ADMIN_EMAILS?: string;
}

const workerVoiceHealth = new VoiceProviderHealthTracker(120_000);
const MAX_TTS_TEXT_CHARS = 5000;
const MAX_CUES_PER_REQ = 400;

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function base64ToUint8(b64: string): Uint8Array {
  const clean = b64.replace(/^data:[^;]+;base64,/, '').replace(/\s+/g, '');
  const bin = atob(clean);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
}

async function sha256HexEdge(input: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function getSafeContainerUrl(env: StudioVoiceWorkerEnv): string | null {
  const raw = (env.MEDIA_WORKER_URL || '').trim().replace(/\/+$/, '');
  if (!raw || !(env.MEDIA_WORKER_SECRET || '').trim()) return null;
  try {
    const u = new URL(raw);
    if (u.protocol !== 'https:') return null;
    return u.origin + u.pathname.replace(/\/+$/, '');
  } catch {
    return null;
  }
}

// ── TTS Providers ─────────────────────────────────────────────────────────────

async function synthesizeWithAzureEdge(params: {
  env: StudioVoiceWorkerEnv;
  text: string;
  langCode: string;
  voiceName: string;
  ratePercent: number;
  pitchPercent: number;
}): Promise<{ bytes: Uint8Array; mimeType: string }> {
  const key = (params.env.AZURE_SPEECH_KEY || '').trim();
  const region = (params.env.AZURE_SPEECH_REGION || 'southeastasia').trim().toLowerCase();
  if (!key || !/^[a-z0-9-]+$/.test(region)) {
    throw new Error('Azure Speech tidak terkonfigurasi');
  }

  const ssml = buildAzureSsmlDocument({
    langCode: params.langCode,
    voiceName: params.voiceName,
    text: params.text,
    ratePercent: params.ratePercent,
    pitchPercent: params.pitchPercent,
  });

  const resp = await fetch(`https://${region}.tts.speech.microsoft.com/cognitiveservices/v1`, {
    method: 'POST',
    headers: {
      'Ocp-Apim-Subscription-Key': key,
      'Content-Type': 'application/ssml+xml',
      'X-Microsoft-OutputFormat': 'riff-24khz-16bit-mono-pcm',
      'User-Agent': 'VZMediaStudio/1.0',
    },
    body: ssml,
  });

  if (!resp.ok) {
    throw new Error(`Azure TTS HTTP ${resp.status}`);
  }
  const ab = await resp.arrayBuffer();
  if (ab.byteLength < 64) throw new Error('Azure TTS mengembalikan audio kosong');
  return { bytes: new Uint8Array(ab), mimeType: 'audio/wav' };
}

async function synthesizeWithWorkersAiEdge(params: {
  env: StudioVoiceWorkerEnv;
  text: string;
  langCode: string;
}): Promise<{ bytes: Uint8Array; mimeType: string }> {
  if (!params.env.AI) throw new Error('Workers AI binding tidak tersedia');
  const entry = findLanguageEntry(params.langCode);
  const spec = entry?.workersAiTts;
  if (!spec) throw new Error(`Workers AI TTS belum mendukung ${params.langCode}`);

  const payload: Record<string, unknown> = spec.model.includes('melotts')
    ? { prompt: params.text, lang: entry?.iso639 || 'en' }
    : { text: params.text, speaker: spec.speaker || 'luna' };

  const out = await params.env.AI.run(spec.model, payload);

  if (out instanceof ReadableStream) {
    const ab = await new Response(out).arrayBuffer();
    return { bytes: new Uint8Array(ab), mimeType: 'audio/mpeg' };
  }
  if (out instanceof Uint8Array) {
    return { bytes: out, mimeType: 'audio/mpeg' };
  }
  if (out instanceof ArrayBuffer) {
    return { bytes: new Uint8Array(out), mimeType: 'audio/mpeg' };
  }
  if (out && typeof out === 'object' && 'audio' in out && typeof (out as { audio?: string }).audio === 'string') {
    return { bytes: base64ToUint8((out as { audio: string }).audio), mimeType: 'audio/mpeg' };
  }
  throw new Error('Format respons Workers AI TTS tidak dikenali');
}

async function synthesizeWithGeminiEdge(params: {
  env: StudioVoiceWorkerEnv;
  text: string;
  voiceName: string;
  dualSpeaker?: boolean;
  speaker1Name?: string;
  speaker2Name?: string;
}): Promise<{ bytes: Uint8Array; mimeType: string }> {
  const apiKey = (params.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) throw new Error('Gemini API key tidak tersedia');

  const model = params.dualSpeaker ? 'gemini-3.8-flash-tts' : 'gemini-3.8-flash-lite-tts';
  const speechConfig = params.dualSpeaker
    ? {
        multiSpeakerVoiceConfig: {
          speakerVoiceConfigs: [
            {
              speaker: params.speaker1Name || 'Speaker1',
              voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Kore' } },
            },
            {
              speaker: params.speaker2Name || 'Speaker2',
              voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Puck' } },
            },
          ],
        },
      }
    : {
        voiceConfig: {
          prebuiltVoiceConfig: { voiceName: params.voiceName || 'Kore' },
        },
      };

  const resp = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'aistudio-build',
      },
      body: JSON.stringify({
        contents: [{ parts: [{ text: params.text }] }],
        generationConfig: {
          responseModalities: ['AUDIO'],
          speechConfig,
        },
      }),
    }
  );

  if (!resp.ok) {
    throw new Error(`Gemini TTS HTTP ${resp.status}`);
  }
  const json = (await resp.json()) as {
    candidates?: Array<{
      content?: { parts?: Array<{ inlineData?: { data?: string; mimeType?: string } }> };
    }>;
  };
  const inline = json.candidates?.[0]?.content?.parts?.[0]?.inlineData;
  if (!inline?.data) throw new Error('Gemini TTS tidak mengembalikan data audio');
  return {
    bytes: base64ToUint8(inline.data),
    mimeType: inline.mimeType || 'audio/wav',
  };
}

async function synthesizeWithContainerEdge(params: {
  env: StudioVoiceWorkerEnv;
  text: string;
  langCode: string;
  ratePercent: number;
}): Promise<{ bytes: Uint8Array; mimeType: string }> {
  const baseUrl = getSafeContainerUrl(params.env);
  if (!baseUrl) throw new Error('Container media tidak terkonfigurasi');
  const entry = findLanguageEntry(params.langCode);
  const resp = await fetch(`${baseUrl}/tts`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${(params.env.MEDIA_WORKER_SECRET || '').trim()}`,
    },
    body: JSON.stringify({
      text: params.text,
      lang: entry?.gttsLangCode || entry?.iso639 || 'id',
      slow: params.ratePercent <= -20,
    }),
  });
  if (!resp.ok) throw new Error(`Container gTTS HTTP ${resp.status}`);
  const json = (await resp.json()) as { ok?: boolean; audioBase64?: string; mimeType?: string };
  if (!json.ok || !json.audioBase64) throw new Error('Container gTTS mengembalikan respons kosong');
  return { bytes: base64ToUint8(json.audioBase64), mimeType: json.mimeType || 'audio/wav' };
}

// ── STT Providers ─────────────────────────────────────────────────────────────

async function transcribeWithWorkersAiEdge(params: {
  env: StudioVoiceWorkerEnv;
  audioBase64: string;
  langCode?: string | null;
  multiLangDiarization?: boolean;
}): Promise<{ text: string; detectedLanguage: string; cues: SubtitleCue[] }> {
  if (!params.env.AI) throw new Error('Workers AI binding tidak tersedia');
  const entry = findLanguageEntry(params.langCode);
  // IMPORTANT: When multiLangDiarization is enabled, do NOT lock a single global language so code-switching is preserved!
  const whisperLang = params.multiLangDiarization ? undefined : entry?.whisperLangCode;

  // Try @cf/openai/whisper-large-v3-turbo first (supports base64 audio + timestamps)
  let raw: unknown;
  try {
    raw = await params.env.AI.run('@cf/openai/whisper-large-v3-turbo', {
      audio: params.audioBase64,
      ...(whisperLang ? { language: whisperLang } : {}),
    });
  } catch {
    const bytes = base64ToUint8(params.audioBase64);
    raw = await params.env.AI.run('@cf/openai/whisper', {
      audio: Array.from(bytes),
    });
  }

  const parsed = raw as {
    text?: string;
    language?: string;
    segments?: Array<{ start?: number; end?: number; text?: string }>;
  };

  const fullText = String(parsed?.text || '').trim();
  const detectedLang = String(parsed?.language || entry?.code || 'id-ID');
  let cues: SubtitleCue[] = [];

  if (Array.isArray(parsed?.segments) && parsed.segments.length > 0) {
    cues = parsed.segments
      .filter((s) => String(s.text || '').trim().length > 0)
      .map((s, idx) => ({
        id: `cue-stt-${idx + 1}`,
        startSec: Math.max(0, Number(s.start || 0)),
        endSec: Math.max(Number(s.start || 0) + 0.4, Number(s.end || Number(s.start || 0) + 2.5)),
        text: wrapSubtitleLines(String(s.text || '').trim()),
        sourceLang: detectedLang,
        detectedLang,
        speakerId: 'S1',
        speaker: 'Pembicara 1',
      }));
  } else if (fullText) {
    const sentences = fullText.split(/(?<=[.!?])\s+/).filter(Boolean);
    let cursor = 0;
    cues = sentences.map((s, idx) => {
      const dur = Math.max(1.5, Math.min(5.2, s.split(/\s+/).length * 0.42));
      const cue: SubtitleCue = {
        id: `cue-stt-${idx + 1}`,
        startSec: Number(cursor.toFixed(2)),
        endSec: Number((cursor + dur).toFixed(2)),
        text: wrapSubtitleLines(s),
        sourceLang: detectedLang,
        detectedLang,
        speakerId: 'S1',
        speaker: 'Pembicara 1',
      };
      cursor += dur + 0.12;
      return cue;
    });
  }

  // Enrich each short segment with per-turn BCP-47 language & speaker diarization via Workers AI Llama
  if (params.multiLangDiarization && cues.length > 0 && params.env.AI) {
    try {
      const tagRes = (await params.env.AI.run('@cf/meta/llama-3.1-8b-instruct-fast', {
        messages: [
          {
            role: 'system',
            content:
              'You detect per-segment BCP-47 language codes and speaker turns (S1, S2, S3, S4, S5...) for rapid multi-speaker, multi-language transcripts. Output ONLY valid JSON array.',
          },
          {
            role: 'user',
            content: `Tag each segment with its exact BCP-47 language (e.g. id-ID, en-US, ja-JP, jv-ID, ar-SA), speakerId (S1..S8), and speakerGender (female|male). Return [{"id":"...","detectedLang":"...","speakerId":"S1","speakerGender":"female"}].\n\nSEGMENTS:\n${JSON.stringify(
              cues.map((c) => ({ id: c.id, start: c.startSec, end: c.endSec, text: c.text }))
            )}`,
          },
        ],
        max_tokens: 1536,
      })) as { response?: string };
      const match = String(tagRes?.response || '').match(/\[[\s\S]*\]/);
      if (match) {
        const arr = JSON.parse(match[0]) as Array<{
          id?: string;
          detectedLang?: string;
          speakerId?: string;
          speakerGender?: 'female' | 'male' | 'neutral';
        }>;
        const byId = new Map(arr.map((a) => [a.id, a]));
        cues = cues.map((c) => {
          const t = byId.get(c.id);
          if (!t) return c;
          const sid = t.speakerId || c.speakerId || 'S1';
          const num = sid.replace(/\D/g, '') || '1';
          return {
            ...c,
            detectedLang: t.detectedLang || c.detectedLang,
            sourceLang: t.detectedLang || c.sourceLang,
            speakerId: sid,
            speaker: `Pembicara ${num}`,
            speakerGender: t.speakerGender || 'neutral',
          };
        });
      }
    } catch {
      // keep Whisper base cues if enrichment fails
    }
  }

  return { text: fullText, detectedLanguage: detectedLang, cues: normalizeSubtitleCues(cues) };
}

async function transcribeWithGeminiEdge(params: {
  env: StudioVoiceWorkerEnv;
  audioBase64: string;
  mimeType: string;
  langCode?: string | null;
  multiLangDiarization?: boolean;
}): Promise<{ text: string; detectedLanguage: string; cues: SubtitleCue[] }> {
  const apiKey = (params.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) throw new Error('Gemini API key tidak tersedia');

  const entry = findLanguageEntry(params.langCode);
  const hint = params.multiLangDiarization
    ? 'This audio may contain MULTIPLE languages switching rapidly across short utterances and 4+ distinct speakers. Detect the EXACT spoken BCP-47 language AND speaker identity (S1, S2, S3, S4, S5...) + gender (female/male) PER INDIVIDUAL UTTERANCE without translating the transcript.'
    : entry
      ? `Expected spoken language: ${entry.nameEn} (${entry.code}).`
      : 'Auto-detect spoken language per segment.';

  const resp = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-transcribe:generateContent?key=${encodeURIComponent(apiKey)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [
          {
            parts: [
              { inlineData: { mimeType: params.mimeType || 'audio/wav', data: params.audioBase64 } },
              {
                text: `Transcribe this audio verbatim in its ORIGINAL spoken language(s) with precise timestamps even for short 1-2s turns. ${hint} Return ONLY valid JSON: {"language":"<primary-bcp47>","text":"<full transcript>","segments":[{"start":0.0,"end":2.1,"language":"<segment-bcp47>","speakerId":"S1","speakerGender":"female","text":"..."}]}.`,
              },
            ],
          },
        ],
        generationConfig: { responseMimeType: 'application/json' },
      }),
    }
  );

  if (!resp.ok) throw new Error(`Gemini STT HTTP ${resp.status}`);
  const data = (await resp.json()) as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
  };
  const rawText = data.candidates?.[0]?.content?.parts?.[0]?.text || '{}';
  const parsed = JSON.parse(rawText) as {
    language?: string;
    text?: string;
    segments?: Array<{
      start?: number;
      end?: number;
      language?: string;
      speakerId?: string;
      speakerGender?: 'female' | 'male' | 'neutral';
      text?: string;
    }>;
  };

  const detectedLang = parsed.language || entry?.code || 'id-ID';
  const cues: SubtitleCue[] = (parsed.segments || []).map((s, idx) => {
    const segLang = s.language || detectedLang;
    const sid = s.speakerId || 'S1';
    const num = sid.replace(/\D/g, '') || '1';
    return {
      id: `cue-gem-${idx + 1}`,
      startSec: Math.max(0, Number(s.start || 0)),
      endSec: Math.max(Number(s.start || 0) + 0.35, Number(s.end || Number(s.start || 0) + 2.2)),
      text: wrapSubtitleLines(String(s.text || '').trim()),
      sourceLang: segLang,
      detectedLang: segLang,
      speakerId: sid,
      speaker: `Pembicara ${num}`,
      speakerGender: s.speakerGender || 'neutral',
    };
  });

  return {
    text: String(parsed.text || cues.map((c) => c.text).join(' ')).trim(),
    detectedLanguage: detectedLang,
    cues: normalizeSubtitleCues(cues),
  };
}

async function transcribeWithContainerEdge(params: {
  env: StudioVoiceWorkerEnv;
  audioBase64: string;
  mimeType: string;
  langCode?: string | null;
}): Promise<{ text: string; detectedLanguage: string; cues: SubtitleCue[] }> {
  const baseUrl = getSafeContainerUrl(params.env);
  if (!baseUrl) throw new Error('Container media tidak terkonfigurasi');
  const entry = findLanguageEntry(params.langCode);
  const resp = await fetch(`${baseUrl}/transcribe`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${(params.env.MEDIA_WORKER_SECRET || '').trim()}`,
    },
    body: JSON.stringify({
      audioBase64: params.audioBase64,
      mimeType: params.mimeType,
      language: entry?.whisperLangCode || null,
    }),
  });
  if (!resp.ok) throw new Error(`Container Whisper HTTP ${resp.status}`);
  const json = (await resp.json()) as {
    ok?: boolean;
    text?: string;
    language?: string;
    segments?: Array<{ start: number; end: number; text: string }>;
  };
  if (!json.ok) throw new Error('Container Whisper gagal memproses audio');
  const cues = (json.segments || []).map((s, idx) => ({
    id: `cue-cnt-${idx + 1}`,
    startSec: Math.max(0, Number(s.start || 0)),
    endSec: Math.max(Number(s.start || 0) + 0.4, Number(s.end || 2)),
    text: wrapSubtitleLines(String(s.text || '').trim()),
    sourceLang: json.language || entry?.code || 'id-ID',
  }));
  return {
    text: String(json.text || '').trim(),
    detectedLanguage: json.language || entry?.code || 'id-ID',
    cues: normalizeSubtitleCues(cues),
  };
}

// ── Subtitle Translation & Polishing (Workers AI Llama -> Gemini 4-Hydrogen) ─

async function translateCuesEdge(params: {
  env: StudioVoiceWorkerEnv;
  cues: SubtitleCue[];
  targetLang: string;
  dubbingDurationFit: boolean;
}): Promise<SubtitleCue[]> {
  const targetEntry = findLanguageEntry(params.targetLang);
  const targetName = targetEntry ? `${targetEntry.nameEn} (${targetEntry.code})` : params.targetLang;
  const compactInput = params.cues.slice(0, MAX_CUES_PER_REQ).map((c) => ({
    id: c.id,
    speaker: c.speakerId || 'S1',
    sourceLang: c.detectedLang || c.sourceLang || 'auto',
    dur: Number((c.endSec - c.startSec).toFixed(2)),
    text: c.text,
  }));

  const instruction = params.dubbingDurationFit
    ? `Input cues may switch between MULTIPLE source languages and 4+ speakers inside one conversation. Translate EVERY cue from its own "sourceLang" naturally into ${targetName} for voice dubbing, matching each cue's short speaking duration ("dur" seconds) so spoken delivery fits cleanly without rushing. Return ONLY a JSON array of objects: [{"id":"...","translated":"..."}].`
    : `Input cues may switch between MULTIPLE source languages and speakers. Translate EVERY cue from its own "sourceLang" cleanly into ${targetName} with proper punctuation and concise subtitle phrasing (max 2 lines, <=42 chars/line). Return ONLY a JSON array of objects: [{"id":"...","translated":"..."}].`;

  let translatedMap = new Map<string, string>();

  // 1. Cloudflare Workers AI Llama primary
  if (params.env.AI) {
    try {
      const res = (await params.env.AI.run('@cf/meta/llama-3.1-8b-instruct-fast', {
        messages: [
          { role: 'system', content: 'You are a precise multilingual subtitle translator. Output ONLY valid JSON array.' },
          { role: 'user', content: `${instruction}\n\nINPUT:\n${JSON.stringify(compactInput)}` },
        ],
        max_tokens: 2048,
      })) as { response?: string };

      const txt = String(res?.response || '').trim();
      const match = txt.match(/\[[\s\S]*\]/);
      if (match) {
        const arr = JSON.parse(match[0]) as Array<{ id?: string; translated?: string }>;
        for (const item of arr) {
          if (item?.id && typeof item.translated === 'string') {
            translatedMap.set(item.id, wrapSubtitleLines(item.translated));
          }
        }
      }
    } catch {
      translatedMap = new Map();
    }
  }

  // 2. Google GenAI (`gemini-4-hydrogen`) fallback
  if (translatedMap.size === 0 && (params.env.GEMINI_API_KEY || '').trim()) {
    const apiKey = params.env.GEMINI_API_KEY!.trim();
    const resp = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-4-hydrogen:generateContent?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ text: `${instruction}\n\nINPUT:\n${JSON.stringify(compactInput)}` }] }],
          generationConfig: { responseMimeType: 'application/json' },
        }),
      }
    );
    if (resp.ok) {
      const json = (await resp.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      };
      const raw = json.candidates?.[0]?.content?.parts?.[0]?.text || '[]';
      const arr = JSON.parse(raw) as Array<{ id?: string; translated?: string }>;
      for (const item of arr) {
        if (item?.id && typeof item.translated === 'string') {
          translatedMap.set(item.id, wrapSubtitleLines(item.translated));
        }
      }
    }
  }

  return params.cues.map((cue) => ({
    ...cue,
    translatedText: translatedMap.get(cue.id) || cue.translatedText || cue.text,
    targetLang: targetEntry?.code || params.targetLang,
  }));
}

// ── Main Cloudflare Worker Route Dispatcher ───────────────────────────────────

export async function handleWorkerVoiceRoutes(
  request: Request,
  env: StudioVoiceWorkerEnv
): Promise<Response | null> {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, '');
  if (!path.startsWith('/api/v1/voice')) return null;

  const noStoreHeaders = { 'Cache-Control': 'private, no-store' };

  if (request.method === 'POST') {
    const csrf = verifyMutationCsrfGuard({
      method: request.method,
      originHeader: request.headers.get('Origin'),
      requestedWithHeader: request.headers.get('X-Requested-With'),
      hostHeader: request.headers.get('Host'),
      allowLocalDev: false,
    });
    if (!csrf.allowed) {
      return Response.json({ ok: false, error: csrf.reason || 'Permintaan lintas situs ditolak.' }, { status: 403 });
    }
  }

  const featureForPath = (p: string): StudioFeatureId | null => {
    if (p === '/api/v1/voice/tts') return 'voice_tts';
    if (p === '/api/v1/voice/transcribe') return 'voice_stt';
    if (p === '/api/v1/voice/subtitles/translate') return 'voice_translate';
    if (p === '/api/v1/voice/subtitles/burn') return 'voice_burn';
    return null;
  };

  const guardVoiceFeature = async (
    featureId: StudioFeatureId,
    parsedBody?: Record<string, unknown> | null
  ): Promise<Response | null> => {
    const secret = (env.SESSION_SECRET || env.INTERNAL_RPC_SECRET || '').trim();
    let isAuthenticated = false;
    let isAdmin = false;
    let userSub: string | null = null;

    if (secret.length >= 16) {
      const cookieName = resolveSurfaceCookieName('studio', env.AUTH_COOKIE_NAME);
      const eff = await resolveEffectiveAuthHeader(
        request.headers.get('Authorization'),
        request.headers.get('Cookie'),
        secret,
        cookieName
      );
      if (eff.authHeader) {
        const verified = await verifyVzAccountsBearerToken(eff.authHeader, {
          accountsIssuer: (env.VZ_ACCOUNTS_ISSUER || DEFAULT_VZ_ACCOUNTS_ISSUER).trim().replace(/\/+$/, ''),
          expectedAudience: (env.VZ_OIDC_CLIENT_ID || 'vzstudio').trim(),
          vzAccountsBinding: env.VZACCOUNTS,
          internalRpcSecret: env.INTERNAL_RPC_SECRET,
          adminEmails: env.ADMIN_EMAILS,
          allowLocalDevFallback: false,
        });
        isAuthenticated = verified.isAuthenticated;
        isAdmin = Boolean(verified.isAdmin);
        userSub = verified.sub || null;
      }
    }

    const guard = await enforceProductionApiGuard({
      featureId,
      requestHostname: url.hostname,
      clientIp: extractClientIpFromHeaders(request.headers),
      isAuthenticated,
      isAdmin,
      userSub,
      turnstileToken: extractTurnstileTokenFromRequest(request.headers, parsedBody),
      internalSecretHeader: request.headers.get('X-VZ-Internal-Secret'),
      serviceCallerHeader: request.headers.get('X-VZ-Service-Caller'),
      env,
    });

    if (!guard.allowed) {
      return Response.json(
        {
          ok: false,
          error: guard.error,
          loginRequired: Boolean(guard.loginRequired),
          turnstileRequired: Boolean(guard.turnstileRequired),
          turnstileAction: guard.turnstileAction,
          escalatedByBurst: Boolean(guard.escalatedByBurst),
        },
        { status: guard.status, headers: noStoreHeaders }
      );
    }
    return null;
  };

  const matchedFeature = featureForPath(path);
  let preParsedBody: Record<string, unknown> | null = null;
  if (matchedFeature && request.method === 'POST') {
    preParsedBody = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    const blocked = await guardVoiceFeature(matchedFeature, preParsedBody);
    if (blocked) return blocked;
  }

  const containerUrl = getSafeContainerUrl(env);
  const sttAvail = {
    workersAi: Boolean(env.AI),
    gemini: Boolean((env.GEMINI_API_KEY || '').trim()),
    container: Boolean(containerUrl),
  };
  const ttsAvail = {
    azure: Boolean((env.AZURE_SPEECH_KEY || '').trim()),
    workersAi: Boolean(env.AI),
    gemini: Boolean((env.GEMINI_API_KEY || '').trim()),
    container: Boolean(containerUrl),
  };

  // 1. POST /api/v1/voice/tts
  if (path === '/api/v1/voice/tts' && request.method === 'POST') {
    const body = preParsedBody as {
      text?: string;
      langCode?: string;
      voiceId?: string;
      ratePercent?: number;
      pitchPercent?: number;
      dualSpeaker?: boolean;
      speaker1Name?: string;
      speaker2Name?: string;
    } | null;

    const text = String(body?.text || '').trim();
    if (!text || text.length > MAX_TTS_TEXT_CHARS) {
      return Response.json(
        { ok: false, error: `Teks wajib diisi (maksimal ${MAX_TTS_TEXT_CHARS} karakter).` },
        { status: 400, headers: noStoreHeaders }
      );
    }

    const langCode = String(body?.langCode || 'id-ID').trim();
    const ratePercent = Math.max(-40, Math.min(40, Number(body?.ratePercent || 0)));
    const pitchPercent = Math.max(-20, Math.min(20, Number(body?.pitchPercent || 0)));
    const dualSpeaker = Boolean(body?.dualSpeaker);
    const voices = getVoicesForLanguage(langCode);
    const chosenVoice = voices.find((v) => v.id === body?.voiceId || v.azureVoiceName === body?.voiceId) || voices[0];

    const cacheKeyHash = await sha256HexEdge(
      JSON.stringify({ text, langCode, voice: chosenVoice?.id, ratePercent, pitchPercent, dualSpeaker })
    );
    const r2Key = `voiceover-tts/${cacheKeyHash}.wav`;

    // Check R2 deduplication cache first (<50ms, zero quota spent!)
    if (env.MEDIA_TEMP_R2) {
      const cached = await env.MEDIA_TEMP_R2.get(r2Key).catch(() => null);
      if (cached) {
        const bytes = new Uint8Array(await cached.arrayBuffer());
        return Response.json(
          {
            ok: true,
            cached: true,
            mimeType: cached.httpMetadata?.contentType || 'audio/wav',
            audioBase64: uint8ToBase64(bytes),
            langCode,
          },
          { headers: noStoreHeaders }
        );
      }
    }

    const plan = resolveTtsProviderPlan({
      languageCode: langCode,
      dualSpeaker,
      availability: ttsAvail,
      health: workerVoiceHealth,
    });

    if (plan.providers.length === 0) {
      return Response.json(
        {
          ok: true,
          mode: 'browser-preview',
          langCode,
          text,
          message: 'Pratinjau suara lokal browser aktif.',
        },
        { headers: noStoreHeaders }
      );
    }

    let lastErr = 'Gagal menghasilkan suara.';
    for (const provider of plan.providers as TtsProviderId[]) {
      try {
        let audio: { bytes: Uint8Array; mimeType: string };
        if (provider === 'azure') {
          audio = await synthesizeWithAzureEdge({
            env,
            text,
            langCode,
            voiceName: chosenVoice?.azureVoiceName || 'id-ID-GadisNeural',
            ratePercent,
            pitchPercent,
          });
        } else if (provider === 'workers-ai') {
          audio = await synthesizeWithWorkersAiEdge({ env, text, langCode });
        } else if (provider === 'gemini') {
          audio = await synthesizeWithGeminiEdge({
            env,
            text,
            voiceName: chosenVoice?.geminiVoiceName || 'Kore',
            dualSpeaker,
            speaker1Name: body?.speaker1Name,
            speaker2Name: body?.speaker2Name,
          });
        } else {
          audio = await synthesizeWithContainerEdge({ env, text, langCode, ratePercent });
        }

        workerVoiceHealth.recordSuccess(`tts:${provider}`);

        if (env.MEDIA_TEMP_R2 && audio.bytes.byteLength > 64) {
          await env.MEDIA_TEMP_R2.put(r2Key, audio.bytes, {
            httpMetadata: { contentType: audio.mimeType },
          }).catch(() => {});
        }

        return Response.json(
          {
            ok: true,
            cached: false,
            mimeType: audio.mimeType,
            audioBase64: uint8ToBase64(audio.bytes),
            langCode,
          },
          { headers: noStoreHeaders }
        );
      } catch (err) {
        lastErr = err instanceof Error ? err.message : 'Kesalahan sintesis suara';
        workerVoiceHealth.recordFailure(`tts:${provider}`, lastErr);
      }
    }

    return Response.json(
      { ok: true, mode: 'browser-preview', langCode, text, message: lastErr },
      { headers: noStoreHeaders }
    );
  }

  // 2. POST /api/v1/voice/transcribe
  if (path === '/api/v1/voice/transcribe' && request.method === 'POST') {
    const body = preParsedBody as {
      audioBase64?: string;
      mimeType?: string;
      langCode?: string;
      multiLangDiarization?: boolean;
    } | null;

    const rawB64 = String(body?.audioBase64 || '').replace(/^data:[^;]+;base64,/, '').trim();
    if (!rawB64) {
      return Response.json({ ok: false, error: 'Data audio wajib disertakan.' }, { status: 400, headers: noStoreHeaders });
    }
    const approxBytes = Math.floor((rawB64.length * 3) / 4);
    const multiLangDiarization = body?.multiLangDiarization !== false && (!body?.langCode || body.langCode === 'auto');
    const plan = resolveSttProviderPlan({
      languageCode: body?.langCode || 'auto',
      audioBytes: approxBytes,
      multiSpeakerCodeSwitch: multiLangDiarization,
      availability: sttAvail,
      health: workerVoiceHealth,
    });

    for (const provider of plan.providers as SttProviderId[]) {
      try {
        const result =
          provider === 'workers-ai'
            ? await transcribeWithWorkersAiEdge({
                env,
                audioBase64: rawB64,
                langCode: body?.langCode,
                multiLangDiarization,
              })
            : provider === 'gemini'
              ? await transcribeWithGeminiEdge({
                  env,
                  audioBase64: rawB64,
                  mimeType: body?.mimeType || 'audio/wav',
                  langCode: body?.langCode,
                  multiLangDiarization,
                })
              : await transcribeWithContainerEdge({
                  env,
                  audioBase64: rawB64,
                  mimeType: body?.mimeType || 'audio/wav',
                  langCode: multiLangDiarization ? 'auto' : body?.langCode,
                });

        workerVoiceHealth.recordSuccess(`stt:${provider}`);
        return Response.json({ ok: true, ...result }, { headers: noStoreHeaders });
      } catch (err) {
        workerVoiceHealth.recordFailure(`stt:${provider}`, err instanceof Error ? err.message : 'STT error');
      }
    }

    return Response.json(
      { ok: false, error: 'Layanan transkripsi sedang tidak tersedia. Coba beberapa saat lagi.' },
      { status: 503, headers: noStoreHeaders }
    );
  }

  // 3. POST /api/v1/voice/subtitles/translate
  if (path === '/api/v1/voice/subtitles/translate' && request.method === 'POST') {
    const body = preParsedBody as {
      cues?: SubtitleCue[];
      targetLang?: string;
      dubbingDurationFit?: boolean;
    } | null;

    if (!Array.isArray(body?.cues) || body.cues.length === 0 || !body.targetLang) {
      return Response.json(
        { ok: false, error: 'Daftar cue subtitle dan bahasa target wajib diisi.' },
        { status: 400, headers: noStoreHeaders }
      );
    }

    const translated = await translateCuesEdge({
      env,
      cues: normalizeSubtitleCues(body.cues).slice(0, MAX_CUES_PER_REQ),
      targetLang: body.targetLang,
      dubbingDurationFit: Boolean(body.dubbingDurationFit),
    });

    return Response.json({ ok: true, cues: translated, targetLang: body.targetLang }, { headers: noStoreHeaders });
  }

  // 4. POST /api/v1/voice/subtitles/burn (FFmpeg Hardsub + Optional Dubbing Audio Mix in Container)
  if (path === '/api/v1/voice/subtitles/burn' && request.method === 'POST') {
    if (!containerUrl) {
      return Response.json(
        { ok: false, error: 'Render burn-in video memerlukan media engine aktif.' },
        { status: 503, headers: noStoreHeaders }
      );
    }

    const body = preParsedBody as {
      videoBase64?: string;
      sourceFormat?: string;
      cues?: SubtitleCue[];
      subtitleStyle?: SubtitleStyleConfig;
      dubAudioBase64?: string;
      dubMixMode?: DubMixMode;
      width?: number;
      height?: number;
    } | null;

    if (!body?.videoBase64 || !Array.isArray(body?.cues) || body.cues.length === 0) {
      return Response.json(
        { ok: false, error: 'Video sumber dan daftar subtitle wajib disertakan.' },
        { status: 400, headers: noStoreHeaders }
      );
    }

    const assScript = serializeCuesToAss(
      body.cues.slice(0, MAX_CUES_PER_REQ),
      body.subtitleStyle || DEFAULT_SUBTITLE_STYLE,
      { width: Number(body.width) || 1280, height: Number(body.height) || 720 }
    );

    const resp = await fetch(`${containerUrl}/burn-subtitles`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${(env.MEDIA_WORKER_SECRET || '').trim()}`,
      },
      body: JSON.stringify({
        videoBase64: body.videoBase64.replace(/^data:[^;]+;base64,/, ''),
        sourceFormat: body.sourceFormat || 'webm',
        assScript,
        dubAudioBase64: body.dubAudioBase64 ? body.dubAudioBase64.replace(/^data:[^;]+;base64,/, '') : undefined,
        dubMixMode: body.dubMixMode || 'replace-full',
      }),
    });

    if (!resp.ok) {
      return Response.json({ ok: false, error: `Burn-in FFmpeg gagal (HTTP ${resp.status}).` }, { status: 502, headers: noStoreHeaders });
    }
    const result = (await resp.json()) as { ok?: boolean; outputBase64?: string; outputBytes?: number; mimeType?: string };
    return Response.json(result, { headers: noStoreHeaders });
  }

  return null;
}
