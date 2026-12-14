/**
 * VZ Media Studio — Local Express Backend Parity for Voice (STT, Subtitle/CC, Translation, TTS & Burn-In)
 *
 * Uses official `@google/genai` SDK (`gemini-3.5-transcribe`, `gemini-4-hydrogen`, `gemini-3.8-flash-lite-tts`,
 * `gemini-3.8-flash-tts`), Azure AI Speech Neural REST API, optional Cloudflare Workers AI REST API,
 * and Self-Hosted Container (`MEDIA_WORKER_URL`), plus clean local preview fallback when no API secrets are set.
 */
import crypto from 'node:crypto';
import type { Express, Request, Response } from 'express';
import { GoogleGenAI, Type } from '@google/genai';
import type { DubMixMode, SubtitleCue, SubtitleStyleConfig } from '../types/studio';
import {
  buildAzureSsmlDocument,
  DEFAULT_SUBTITLE_STYLE,
  normalizeSubtitleCues,
  serializeCuesToAss,
  wrapSubtitleLines,
} from './subtitleEngine';
import {
  findLanguageEntry,
  getVoicesForLanguage,
  resolveSttProviderPlan,
  resolveTtsProviderPlan,
  VoiceProviderHealthTracker,
  type SttProviderId,
  type TtsProviderId,
} from './voiceLanguageMatrix';

const localVoiceHealth = new VoiceProviderHealthTracker(120_000);
const localTtsCache = new Map<string, { bytes: Buffer; mimeType: string; cachedAt: number }>();
const MAX_TTS_TEXT_CHARS = 5000;
const MAX_CUES_PER_REQ = 400;

function getGeminiClients(): { ai: GoogleGenAI; ttsAi: GoogleGenAI } | null {
  const key = (process.env.GEMINI_API_KEY || '').trim();
  if (!key) return null;
  const ai = new GoogleGenAI({ apiKey: key });
  const ttsAi = new GoogleGenAI({
    apiKey: key,
    apiVersion: 'v1beta',
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
  return { ai, ttsAi };
}

function getSafeContainerBaseUrl(): string | null {
  const raw = (process.env.MEDIA_WORKER_URL || '').trim().replace(/\/+$/, '');
  const secret = (process.env.MEDIA_WORKER_SECRET || '').trim();
  if (!raw || !secret) return null;
  try {
    const u = new URL(raw);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    return u.origin + u.pathname.replace(/\/+$/, '');
  } catch {
    return null;
  }
}

async function runAzureTtsNode(params: {
  text: string;
  langCode: string;
  voiceName: string;
  ratePercent: number;
  pitchPercent: number;
}): Promise<{ bytes: Buffer; mimeType: string }> {
  const key = (process.env.AZURE_SPEECH_KEY || '').trim();
  const region = (process.env.AZURE_SPEECH_REGION || 'southeastasia').trim().toLowerCase();
  if (!key || !/^[a-z0-9-]+$/.test(region)) {
    throw new Error('Azure Speech key missing');
  }
  const ssml = buildAzureSsmlDocument(params);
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
  if (!resp.ok) throw new Error(`Azure TTS HTTP ${resp.status}`);
  const ab = await resp.arrayBuffer();
  if (ab.byteLength < 64) throw new Error('Empty Azure audio');
  return { bytes: Buffer.from(ab), mimeType: 'audio/wav' };
}

async function runGeminiTtsNode(params: {
  text: string;
  voiceName: string;
  dualSpeaker?: boolean;
  speaker1Name?: string;
  speaker2Name?: string;
}): Promise<{ bytes: Buffer; mimeType: string }> {
  const clients = getGeminiClients();
  if (!clients) throw new Error('Gemini API key missing');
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

  const response = await clients.ttsAi.models.generateContent({
    model,
    contents: params.text,
    config: {
      responseModalities: ['AUDIO'],
      speechConfig,
    },
  });

  const inline = response.candidates?.[0]?.content?.parts?.[0]?.inlineData;
  if (!inline?.data) throw new Error('Gemini TTS returned no audio');
  return {
    bytes: Buffer.from(inline.data, 'base64'),
    mimeType: inline.mimeType || 'audio/wav',
  };
}

async function runContainerTtsNode(params: {
  text: string;
  langCode: string;
  ratePercent: number;
}): Promise<{ bytes: Buffer; mimeType: string }> {
  const base = getSafeContainerBaseUrl();
  if (!base) throw new Error('Container not configured');
  const entry = findLanguageEntry(params.langCode);
  const resp = await fetch(`${base}/tts`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${(process.env.MEDIA_WORKER_SECRET || '').trim()}`,
    },
    body: JSON.stringify({
      text: params.text,
      lang: entry?.gttsLangCode || entry?.iso639 || 'id',
      slow: params.ratePercent <= -20,
    }),
  });
  if (!resp.ok) throw new Error(`Container gTTS HTTP ${resp.status}`);
  const json = (await resp.json()) as { ok?: boolean; audioBase64?: string; mimeType?: string };
  if (!json.ok || !json.audioBase64) throw new Error('Container gTTS empty output');
  return { bytes: Buffer.from(json.audioBase64, 'base64'), mimeType: json.mimeType || 'audio/wav' };
}

async function runGeminiSttNode(params: {
  audioBase64: string;
  mimeType: string;
  langCode?: string | null;
  multiLangDiarization?: boolean;
}): Promise<{ text: string; detectedLanguage: string; cues: SubtitleCue[] }> {
  const clients = getGeminiClients();
  if (!clients) throw new Error('Gemini API key missing');
  const entry = findLanguageEntry(params.langCode);
  const hint = params.multiLangDiarization
    ? 'This audio may contain MULTIPLE languages switching rapidly across short utterances and 4+ distinct speakers. Detect the EXACT spoken BCP-47 language AND speakerId (S1, S2, S3, S4, S5...) + speakerGender (female/male) PER UTTERANCE without translating.'
    : entry
      ? `Expected spoken language: ${entry.nameEn} (${entry.code}).`
      : 'Auto-detect spoken language per segment.';

  const response = await clients.ai.models.generateContent({
    model: 'gemini-3.5-transcribe',
    contents: [
      {
        inlineData: {
          mimeType: params.mimeType || 'audio/wav',
          data: params.audioBase64,
        },
      },
      {
        text: `Transcribe this audio verbatim in its original spoken language(s) with timestamps even for short 1-2s turns. ${hint} Return JSON with language, full text, and segments.`,
      },
    ],
    config: {
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          language: { type: Type.STRING },
          text: { type: Type.STRING },
          segments: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                start: { type: Type.NUMBER },
                end: { type: Type.NUMBER },
                language: { type: Type.STRING },
                speakerId: { type: Type.STRING },
                speakerGender: { type: Type.STRING },
                text: { type: Type.STRING },
              },
              required: ['start', 'end', 'text'],
            },
          },
        },
        required: ['text', 'segments'],
      },
    },
  });

  const parsed = JSON.parse(response.text || '{}') as {
    language?: string;
    text?: string;
    segments?: Array<{
      start: number;
      end: number;
      language?: string;
      speakerId?: string;
      speakerGender?: 'female' | 'male' | 'neutral';
      text: string;
    }>;
  };
  const detectedLanguage = parsed.language || entry?.code || 'id-ID';
  const cues: SubtitleCue[] = (parsed.segments || []).map((seg, idx) => {
    const segLang = seg.language || detectedLanguage;
    const sid = seg.speakerId || 'S1';
    const num = sid.replace(/\D/g, '') || '1';
    return {
      id: `cue-gem-${idx + 1}`,
      startSec: Math.max(0, Number(seg.start || 0)),
      endSec: Math.max(Number(seg.start || 0) + 0.35, Number(seg.end || Number(seg.start || 0) + 2.2)),
      text: wrapSubtitleLines(String(seg.text || '').trim()),
      sourceLang: segLang,
      detectedLang: segLang,
      speakerId: sid,
      speaker: `Pembicara ${num}`,
      speakerGender: seg.speakerGender === 'female' || seg.speakerGender === 'male' ? seg.speakerGender : 'neutral',
    };
  });

  return {
    text: String(parsed.text || cues.map((c) => c.text).join(' ')).trim(),
    detectedLanguage,
    cues: normalizeSubtitleCues(cues),
  };
}

function buildDeterministicPreviewTranslation(cues: SubtitleCue[], targetLang: string): SubtitleCue[] {
  const entry = findLanguageEntry(targetLang);
  const code = entry?.code || targetLang;
  const iso = (entry?.iso639 || code.split('-')[0]).toLowerCase();

  // Helpful local preview phrasebook covering both single-speaker and 5-speaker multi-language turns
  const phraseMap: Record<string, Record<string, string>> = {
    id: {
      'Halo tim, sesi kolaborasi lintas negara kita mulai sekarang!':
        'Halo tim, sesi kolaborasi lintas negara kita mulai sekarang!',
      'Sure, audio looks crisp on my end!': 'Siap, audionya terdengar sangat jernih di sini!',
      '東京からも準備できていますよ。': 'Dari Tokyo juga sudah siap, lho.',
      'Mantap rek, monggo dilanjutke bareng-bareng.': 'Mantap kawan, silakan dilanjutkan bersama-sama.',
      'ممتاز، لنبدأ التسجيل الآن.': 'Luar biasa, mari mulai rekaman sekarang.',
      'Oke semua siap, kita langsung render subtitle dan sulih suaranya!':
        'Oke semua siap, kita langsung render subtitle dan sulih suaranya!',
    },
    en: {
      'Selamat datang di VZ Media Studio.': 'Welcome to VZ Media Studio.',
      'Sekarang Anda dapat mentranskripsi suara dan membuat subtitle otomatis.':
        'Now you can transcribe voice and generate automatic subtitles.',
      'Aktifkan sulih suara cerdas agar musik latar tetap terdengar jernih.':
        'Enable smart dubbing so background music stays crystal clear.',
      'Halo tim, sesi kolaborasi lintas negara kita mulai sekarang!':
        'Hey team, our international collaboration session starts now!',
      'Sure, audio looks crisp on my end!': 'Sure, audio looks crisp on my end!',
      '東京からも準備できていますよ。': 'We are all set from Tokyo too.',
      'Mantap rek, monggo dilanjutke bareng-bareng.': 'Awesome folks, let us continue together.',
      'ممتاز، لنبدأ التسجيل الآن.': 'Excellent, let us start recording now.',
      'Oke semua siap, kita langsung render subtitle dan sulih suaranya!':
        'All set everyone, let us render the subtitles and dubbing now!',
    },
    ja: {
      'Selamat datang di VZ Media Studio.': 'VZメディアスタジオへようこそ。',
      'Sekarang Anda dapat mentranskripsi suara dan membuat subtitle otomatis.':
        '音声の文字起こしと自動字幕作成ができるようになりました。',
      'Aktifkan sulih suara cerdas agar musik latar tetap terdengar jernih.':
        'スマート吹き替えでBGMをクリアなまま保てます。',
      'Halo tim, sesi kolaborasi lintas negara kita mulai sekarang!':
        '皆さん、国際コラボセッションを始めましょう！',
      'Sure, audio looks crisp on my end!': 'はい、こちらの音声もクリアです！',
      '東京からも準備できていますよ。': '東京からも準備できていますよ。',
      'Mantap rek, monggo dilanjutke bareng-bareng.': 'いいですね、みんなで続けましょう。',
      'ممتاز، لنبدأ التسجيل الآن.': '素晴らしい、今すぐ録音を始めましょう。',
    },
    jv: {
      'Selamat datang di VZ Media Studio.': 'Sugeng rawuh ing VZ Media Studio.',
      'Sekarang Anda dapat mentranskripsi suara dan membuat subtitle otomatis.':
        'Saiki panjenengan saged nggawe transkripsi swara lan subtitle otomatis.',
      'Aktifkan sulih suara cerdas agar musik latar tetap terdengar jernih.':
        'Aktifaken sulih swara pinter supados musik latar tetep bening.',
    },
    ar: {
      'Selamat datang di VZ Media Studio.': 'مرحباً بكم في استوديو VZ للوسائط.',
      'Sekarang Anda dapat mentranskripsi suara dan membuat subtitle otomatis.':
        'يمكنك الآن نسخ الصوت وإنشاء الترجمة تلقائياً.',
      'Aktifkan sulih suara cerdas agar musik latar tetap terdengar jernih.':
        'فعّل الدبلجة الذكية للحفاظ على وضوح الموسيقى الخلفية.',
    },
  };

  return cues.map((cue) => {
    const clean = cue.text.replace(/\n/g, ' ').trim();
    const mapped = phraseMap[iso]?.[clean];
    return {
      ...cue,
      translatedText: wrapSubtitleLines(mapped || `[${entry?.nativeName || code}] ${clean}`),
      targetLang: code,
    };
  });
}

export function mountStudioVoiceExpressRoutes(app: Express): void {
  // 1. POST /api/v1/voice/tts
  app.post('/api/v1/voice/tts', async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'private, no-store');
    const body = (req.body || {}) as {
      text?: string;
      langCode?: string;
      voiceId?: string;
      ratePercent?: number;
      pitchPercent?: number;
      dualSpeaker?: boolean;
      speaker1Name?: string;
      speaker2Name?: string;
    };

    const text = String(body.text || '').trim();
    if (!text || text.length > MAX_TTS_TEXT_CHARS) {
      res.status(400).json({ ok: false, error: `Teks wajib diisi (maksimal ${MAX_TTS_TEXT_CHARS} karakter).` });
      return;
    }

    const langCode = String(body.langCode || 'id-ID').trim();
    const ratePercent = Math.max(-40, Math.min(40, Number(body.ratePercent || 0)));
    const pitchPercent = Math.max(-20, Math.min(20, Number(body.pitchPercent || 0)));
    const dualSpeaker = Boolean(body.dualSpeaker);
    const voices = getVoicesForLanguage(langCode);
    const chosenVoice = voices.find((v) => v.id === body.voiceId || v.azureVoiceName === body.voiceId) || voices[0];

    const cacheKey = crypto
      .createHash('sha256')
      .update(JSON.stringify({ text, langCode, voice: chosenVoice?.id, ratePercent, pitchPercent, dualSpeaker }))
      .digest('hex');

    const cached = localTtsCache.get(cacheKey);
    if (cached && Date.now() - cached.cachedAt < 3 * 60 * 60_000) {
      res.json({
        ok: true,
        cached: true,
        mimeType: cached.mimeType,
        audioBase64: cached.bytes.toString('base64'),
        langCode,
      });
      return;
    }

    const plan = resolveTtsProviderPlan({
      languageCode: langCode,
      dualSpeaker,
      availability: {
        azure: Boolean((process.env.AZURE_SPEECH_KEY || '').trim()),
        workersAi: false, // edge binding runs on Cloudflare Workers
        gemini: Boolean((process.env.GEMINI_API_KEY || '').trim()),
        container: Boolean(getSafeContainerBaseUrl()),
      },
      health: localVoiceHealth,
    });

    if (plan.providers.length === 0) {
      res.json({
        ok: true,
        mode: 'browser-preview',
        langCode,
        text,
        message: 'Mode pratinjau suara browser aktif.',
      });
      return;
    }

    for (const provider of plan.providers as TtsProviderId[]) {
      try {
        let out: { bytes: Buffer; mimeType: string };
        if (provider === 'azure') {
          out = await runAzureTtsNode({
            text,
            langCode,
            voiceName: chosenVoice?.azureVoiceName || 'id-ID-GadisNeural',
            ratePercent,
            pitchPercent,
          });
        } else if (provider === 'gemini') {
          out = await runGeminiTtsNode({
            text,
            voiceName: chosenVoice?.geminiVoiceName || 'Kore',
            dualSpeaker,
            speaker1Name: body.speaker1Name,
            speaker2Name: body.speaker2Name,
          });
        } else {
          out = await runContainerTtsNode({ text, langCode, ratePercent });
        }

        localVoiceHealth.recordSuccess(`tts:${provider}`);
        localTtsCache.set(cacheKey, { bytes: out.bytes, mimeType: out.mimeType, cachedAt: Date.now() });

        res.json({
          ok: true,
          cached: false,
          mimeType: out.mimeType,
          audioBase64: out.bytes.toString('base64'),
          langCode,
        });
        return;
      } catch (err) {
        localVoiceHealth.recordFailure(`tts:${provider}`, err instanceof Error ? err.message : 'TTS error');
      }
    }

    res.json({
      ok: true,
      mode: 'browser-preview',
      langCode,
      text,
      message: 'Pratinjau suara lokal browser digunakan.',
    });
  });

  // 2. POST /api/v1/voice/transcribe
  app.post('/api/v1/voice/transcribe', async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'private, no-store');
    const body = (req.body || {}) as {
      audioBase64?: string;
      mimeType?: string;
      langCode?: string;
      multiLangDiarization?: boolean;
      demoPreset?: 'standard' | 'multi-speaker-5';
    };

    const rawB64 = String(body.audioBase64 || '').replace(/^data:[^;]+;base64,/, '').trim();
    if (!rawB64) {
      res.status(400).json({ ok: false, error: 'Data audio wajib disertakan.' });
      return;
    }

    const approxBytes = Math.floor((rawB64.length * 3) / 4);
    const multiLangDiarization = body.multiLangDiarization !== false && (!body.langCode || body.langCode === 'auto');
    const plan = resolveSttProviderPlan({
      languageCode: body.langCode || 'auto',
      audioBytes: approxBytes,
      multiSpeakerCodeSwitch: multiLangDiarization,
      availability: {
        workersAi: false,
        gemini: Boolean((process.env.GEMINI_API_KEY || '').trim()),
        container: Boolean(getSafeContainerBaseUrl()),
      },
      health: localVoiceHealth,
    });

    for (const provider of plan.providers as SttProviderId[]) {
      try {
        if (provider === 'gemini') {
          const result = await runGeminiSttNode({
            audioBase64: rawB64,
            mimeType: body.mimeType || 'audio/wav',
            langCode: body.langCode,
            multiLangDiarization,
          });
          localVoiceHealth.recordSuccess('stt:gemini');
          res.json({ ok: true, ...result });
          return;
        }
        if (provider === 'container') {
          const base = getSafeContainerBaseUrl()!;
          const resp = await fetch(`${base}/transcribe`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${(process.env.MEDIA_WORKER_SECRET || '').trim()}`,
            },
            body: JSON.stringify({
              audioBase64: rawB64,
              mimeType: body.mimeType || 'audio/wav',
              language: multiLangDiarization ? null : findLanguageEntry(body.langCode)?.whisperLangCode || null,
            }),
          });
          if (!resp.ok) throw new Error(`Container Whisper HTTP ${resp.status}`);
          const json = (await resp.json()) as {
            ok?: boolean;
            text?: string;
            language?: string;
            segments?: Array<{ start: number; end: number; text: string }>;
          };
          const cues: SubtitleCue[] = (json.segments || []).map((s, idx) => ({
            id: `cue-cnt-${idx + 1}`,
            startSec: Math.max(0, Number(s.start || 0)),
            endSec: Math.max(Number(s.start || 0) + 0.4, Number(s.end || 2.5)),
            text: wrapSubtitleLines(String(s.text || '').trim()),
            sourceLang: json.language || body.langCode || 'id-ID',
            detectedLang: json.language || body.langCode || 'id-ID',
            speakerId: 'S1',
            speaker: 'Pembicara 1',
          }));
          localVoiceHealth.recordSuccess('stt:container');
          res.json({
            ok: true,
            text: String(json.text || '').trim(),
            detectedLanguage: json.language || body.langCode || 'id-ID',
            cues: normalizeSubtitleCues(cues),
          });
          return;
        }
      } catch (err) {
        localVoiceHealth.recordFailure(`stt:${provider}`, err instanceof Error ? err.message : 'STT error');
      }
    }

    // Local preview fallback: supports BOTH standard sample AND 5-speaker rapid multi-language code-switching sample!
    if (body.demoPreset === 'multi-speaker-5' || multiLangDiarization) {
      const multiCues: SubtitleCue[] = [
        {
          id: 'cue-ms-1',
          startSec: 0.3,
          endSec: 2.3,
          text: 'Halo tim, sesi kolaborasi lintas negara kita mulai sekarang!',
          sourceLang: 'id-ID',
          detectedLang: 'id-ID',
          langConfidence: 0.98,
          speakerId: 'S1',
          speaker: 'Pembicara 1',
          speakerGender: 'female',
        },
        {
          id: 'cue-ms-2',
          startSec: 2.45,
          endSec: 4.1,
          text: 'Sure, audio looks crisp on my end!',
          sourceLang: 'en-US',
          detectedLang: 'en-US',
          langConfidence: 0.97,
          speakerId: 'S2',
          speaker: 'Pembicara 2',
          speakerGender: 'male',
        },
        {
          id: 'cue-ms-3',
          startSec: 4.25,
          endSec: 5.9,
          text: '東京からも準備できていますよ。',
          sourceLang: 'ja-JP',
          detectedLang: 'ja-JP',
          langConfidence: 0.96,
          speakerId: 'S3',
          speaker: 'Pembicara 3',
          speakerGender: 'female',
        },
        {
          id: 'cue-ms-4',
          startSec: 6.05,
          endSec: 7.8,
          text: 'Mantap rek, monggo dilanjutke bareng-bareng.',
          sourceLang: 'jv-ID',
          detectedLang: 'jv-ID',
          langConfidence: 0.95,
          speakerId: 'S4',
          speaker: 'Pembicara 4',
          speakerGender: 'male',
        },
        {
          id: 'cue-ms-5',
          startSec: 7.95,
          endSec: 9.4,
          text: 'ممتاز، لنبدأ التسجيل الآن.',
          sourceLang: 'ar-SA',
          detectedLang: 'ar-SA',
          langConfidence: 0.96,
          speakerId: 'S5',
          speaker: 'Pembicara 5',
          speakerGender: 'male',
        },
        {
          id: 'cue-ms-6',
          startSec: 9.55,
          endSec: 11.4,
          text: 'Oke semua siap, kita langsung render subtitle dan sulih suaranya!',
          sourceLang: 'id-ID',
          detectedLang: 'id-ID',
          langConfidence: 0.98,
          speakerId: 'S1',
          speaker: 'Pembicara 1',
          speakerGender: 'female',
        },
      ];
      res.json({
        ok: true,
        mode: 'local-preview',
        detectedLanguage: 'multi',
        text: multiCues.map((c) => `[${c.speaker}] ${c.text}`).join(' '),
        cues: multiCues,
      });
      return;
    }

    const fallbackLang = findLanguageEntry(body.langCode)?.code || 'id-ID';
    const sampleCues: SubtitleCue[] = [
      {
        id: 'cue-preview-1',
        startSec: 0.4,
        endSec: 3.1,
        text: 'Selamat datang di VZ Media Studio.',
        sourceLang: fallbackLang,
        detectedLang: fallbackLang,
        speakerId: 'S1',
        speaker: 'Pembicara 1',
        speakerGender: 'female',
      },
      {
        id: 'cue-preview-2',
        startSec: 3.3,
        endSec: 6.6,
        text: 'Sekarang Anda dapat mentranskripsi suara dan membuat subtitle otomatis.',
        sourceLang: fallbackLang,
        detectedLang: fallbackLang,
        speakerId: 'S1',
        speaker: 'Pembicara 1',
        speakerGender: 'female',
      },
      {
        id: 'cue-preview-3',
        startSec: 6.9,
        endSec: 10.2,
        text: 'Aktifkan sulih suara cerdas agar musik latar tetap terdengar jernih.',
        sourceLang: fallbackLang,
        detectedLang: fallbackLang,
        speakerId: 'S1',
        speaker: 'Pembicara 1',
        speakerGender: 'female',
      },
    ];
    res.json({
      ok: true,
      mode: 'local-preview',
      detectedLanguage: fallbackLang,
      text: sampleCues.map((c) => c.text).join(' '),
      cues: sampleCues,
    });
  });

  // 3. POST /api/v1/voice/subtitles/translate
  app.post('/api/v1/voice/subtitles/translate', async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'private, no-store');
    const body = (req.body || {}) as {
      cues?: SubtitleCue[];
      targetLang?: string;
      dubbingDurationFit?: boolean;
    };

    if (!Array.isArray(body.cues) || body.cues.length === 0 || !body.targetLang) {
      res.status(400).json({ ok: false, error: 'Daftar cue subtitle dan bahasa target wajib diisi.' });
      return;
    }

    const cleanCues = normalizeSubtitleCues(body.cues).slice(0, MAX_CUES_PER_REQ);
    const targetEntry = findLanguageEntry(body.targetLang);
    const clients = getGeminiClients();

    if (clients) {
      try {
        const targetLabel = targetEntry ? `${targetEntry.nameEn} (${targetEntry.code})` : body.targetLang;
        const compactInput = cleanCues.map((c) => ({
          id: c.id,
          speaker: c.speakerId || 'S1',
          sourceLang: c.detectedLang || c.sourceLang || 'auto',
          dur: Number((c.endSec - c.startSec).toFixed(2)),
          text: c.text,
        }));
        const prompt = body.dubbingDurationFit
          ? `Input cues may switch rapidly between MULTIPLE source languages and 4+ speakers. Translate EVERY cue from its own "sourceLang" naturally into ${targetLabel} for voice dubbing, matching each cue's short speaking duration ("dur" seconds). Return JSON array.`
          : `Input cues may switch between MULTIPLE source languages and speakers. Translate EVERY cue from its own "sourceLang" cleanly into ${targetLabel} with concise subtitle phrasing (max 2 lines, <=42 chars/line). Return JSON array.`;

        const response = await clients.ai.models.generateContent({
          model: 'gemini-4-hydrogen',
          contents: `${prompt}\n\nINPUT:\n${JSON.stringify(compactInput)}`,
          config: {
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  id: { type: Type.STRING },
                  translated: { type: Type.STRING },
                },
                required: ['id', 'translated'],
              },
            },
          },
        });

        const arr = JSON.parse(response.text || '[]') as Array<{ id: string; translated: string }>;
        const map = new Map<string, string>();
        for (const item of arr) {
          if (item?.id && item.translated) map.set(item.id, wrapSubtitleLines(item.translated));
        }
        const out = cleanCues.map((c) => ({
          ...c,
          translatedText: map.get(c.id) || c.translatedText || c.text,
          targetLang: targetEntry?.code || body.targetLang,
        }));
        res.json({ ok: true, cues: out, targetLang: targetEntry?.code || body.targetLang });
        return;
      } catch {
        // Fall through to deterministic local preview translator
      }
    }

    res.json({
      ok: true,
      mode: 'local-preview',
      cues: buildDeterministicPreviewTranslation(cleanCues, body.targetLang),
      targetLang: targetEntry?.code || body.targetLang,
    });
  });

  // 4. POST /api/v1/voice/subtitles/burn
  app.post('/api/v1/voice/subtitles/burn', async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'private, no-store');
    const body = (req.body || {}) as {
      videoBase64?: string;
      sourceFormat?: string;
      cues?: SubtitleCue[];
      subtitleStyle?: SubtitleStyleConfig;
      dubAudioBase64?: string;
      dubMixMode?: DubMixMode;
      width?: number;
      height?: number;
    };

    if (!body.videoBase64 || !Array.isArray(body.cues) || body.cues.length === 0) {
      res.status(400).json({ ok: false, error: 'Video sumber dan daftar subtitle wajib disertakan.' });
      return;
    }

    const base = getSafeContainerBaseUrl();
    const assScript = serializeCuesToAss(
      body.cues.slice(0, MAX_CUES_PER_REQ),
      body.subtitleStyle || DEFAULT_SUBTITLE_STYLE,
      { width: Number(body.width) || 1280, height: Number(body.height) || 720 }
    );

    if (!base) {
      res.status(503).json({
        ok: false,
        fallbackToCanvasBurnIn: true,
        assScript,
        error: 'Render burn-in langsung di kanvas browser siap digunakan.',
      });
      return;
    }

    try {
      const resp = await fetch(`${base}/burn-subtitles`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${(process.env.MEDIA_WORKER_SECRET || '').trim()}`,
        },
        body: JSON.stringify({
          videoBase64: body.videoBase64.replace(/^data:[^;]+;base64,/, ''),
          sourceFormat: body.sourceFormat || 'webm',
          assScript,
          dubAudioBase64: body.dubAudioBase64 ? body.dubAudioBase64.replace(/^data:[^;]+;base64,/, '') : undefined,
          dubMixMode: body.dubMixMode || 'replace-full',
        }),
      });
      const json = (await resp.json()) as Record<string, unknown>;
      res.status(resp.ok ? 200 : 502).json(json);
    } catch {
      res.status(503).json({
        ok: false,
        fallbackToCanvasBurnIn: true,
        assScript,
        error: 'Mengalihkan ke render burn-in langsung di browser.',
      });
    }
  });
}
