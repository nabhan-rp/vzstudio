/**
 * VZ Media Studio — Union Global Language Matrix & Smart `if / then / else` Auto-Router
 *
 * Covers the complete union of languages supported across:
 *  - Azure AI Speech Neural (Students F0 — 500k chars/mo free)
 *  - Cloudflare Workers AI (Whisper v3 Turbo / Whisper + Llama + Aura / MeloTTS)
 *  - Google GenAI (`gemini-3.5-transcribe`, `gemini-4-hydrogen`, `gemini-3.8-flash-lite-tts` / `gemini-3.8-flash-tts`)
 *  - Self-Hosted Container (`faster-whisper` CPU + `gTTS` + FFmpeg)
 *
 * Explicitly models:
 *  - `both`: languages supported by both STT and TTS (with multi-provider intersection fallback)
 *  - `stt-only`: languages supported only for Speech-to-Text (still selectable for STT & Translate-to-Subtitle!)
 *  - `tts-only`: regional locales/dialects supported only for Text-to-Voice
 *  - Single-provider exclusive languages: routed directly to the sole capable provider without wasted fallback attempts.
 */

export type SttProviderId = 'workers-ai' | 'gemini' | 'container';
export type TtsProviderId = 'azure' | 'workers-ai' | 'gemini' | 'container';
export type LanguageSupportKind = 'both' | 'stt-only' | 'tts-only';
export type LanguageRegionGroup =
  | 'nusantara'
  | 'asia'
  | 'europe'
  | 'middle-east-africa'
  | 'americas-pacific'
  | 'classical-other';

export interface VoiceOptionSpec {
  id: string;
  label: string;
  gender: 'female' | 'male' | 'neutral';
  provider: TtsProviderId;
  azureVoiceName?: string;
  geminiVoiceName?: string;
  workersAiModel?: string;
  workersAiSpeaker?: string;
}

export interface LanguageCapabilityEntry {
  code: string; // BCP-47 primary code (e.g. 'id-ID', 'jv-ID', 'en-US', 'mi', 'zu-ZA')
  iso639: string; // Short ISO 639-1/2 code (e.g. 'id', 'jv', 'en', 'mi', 'zu')
  nameId: string; // Indonesian display name
  nameEn: string; // English display name
  nativeName: string; // Native script name
  countryLabel: string; // Country / region descriptor
  regionGroup: LanguageRegionGroup;
  rtl?: boolean;
  sttProviders: SttProviderId[];
  ttsProviders: TtsProviderId[];
  supportKind: LanguageSupportKind;
  azureVoices: Array<{ name: string; label: string; gender: 'female' | 'male' }>;
  workersAiTts?: { model: string; speaker?: string };
  geminiVoiceDefault?: string;
  gttsLangCode?: string;
  whisperLangCode?: string;
}

interface RawLangRow {
  code: string;
  iso639: string;
  nameId: string;
  nameEn: string;
  nativeName: string;
  countryLabel: string;
  regionGroup: LanguageRegionGroup;
  rtl?: boolean;
  stt: SttProviderId[];
  tts: TtsProviderId[];
  azureVoices?: Array<{ name: string; label: string; gender: 'female' | 'male' }>;
  workersAiTts?: { model: string; speaker?: string };
  geminiVoice?: string;
  gtts?: string;
  whisper?: string;
}

const RAW_LANGUAGE_CATALOG: RawLangRow[] = [
  // ── 1. Nusantara & Asia Tenggara ──────────────────────────────────────────
  {
    code: 'id-ID',
    iso639: 'id',
    nameId: 'Bahasa Indonesia',
    nameEn: 'Indonesian',
    nativeName: 'Bahasa Indonesia',
    countryLabel: 'Indonesia',
    regionGroup: 'nusantara',
    stt: ['workers-ai', 'gemini', 'container'],
    tts: ['azure', 'gemini', 'container'],
    azureVoices: [
      { name: 'id-ID-GadisNeural', label: 'Gadis (Wanita · Natural)', gender: 'female' },
      { name: 'id-ID-ArdiNeural', label: 'Ardi (Pria · Narator)', gender: 'male' },
    ],
    geminiVoice: 'Kore',
    gtts: 'id',
    whisper: 'id',
  },
  {
    code: 'jv-ID',
    iso639: 'jv',
    nameId: 'Bahasa Jawa',
    nameEn: 'Javanese',
    nativeName: 'Basa Jawa',
    countryLabel: 'Indonesia',
    regionGroup: 'nusantara',
    stt: ['workers-ai', 'gemini', 'container'],
    tts: ['azure', 'container', 'gemini'],
    azureVoices: [
      { name: 'jv-ID-SitiNeural', label: 'Siti (Wanita · Jawa)', gender: 'female' },
      { name: 'jv-ID-DimasNeural', label: 'Dimas (Pria · Jawa)', gender: 'male' },
    ],
    geminiVoice: 'Puck',
    gtts: 'jw',
    whisper: 'jw',
  },
  {
    code: 'su-ID',
    iso639: 'su',
    nameId: 'Bahasa Sunda',
    nameEn: 'Sundanese',
    nativeName: 'Basa Sunda',
    countryLabel: 'Indonesia',
    regionGroup: 'nusantara',
    stt: ['workers-ai', 'gemini', 'container'],
    tts: ['azure', 'container', 'gemini'],
    azureVoices: [
      { name: 'su-ID-TutiNeural', label: 'Tuti (Wanita · Sunda)', gender: 'female' },
      { name: 'su-ID-JajangNeural', label: 'Jajang (Pria · Sunda)', gender: 'male' },
    ],
    geminiVoice: 'Aoede',
    gtts: 'su',
    whisper: 'su',
  },
  {
    code: 'ms-MY',
    iso639: 'ms',
    nameId: 'Bahasa Melayu',
    nameEn: 'Malay',
    nativeName: 'Bahasa Melayu',
    countryLabel: 'Malaysia · Brunei · Singapura',
    regionGroup: 'nusantara',
    stt: ['workers-ai', 'gemini', 'container'],
    tts: ['azure', 'gemini', 'container'],
    azureVoices: [
      { name: 'ms-MY-YasminNeural', label: 'Yasmin (Wanita)', gender: 'female' },
      { name: 'ms-MY-OsmanNeural', label: 'Osman (Pria)', gender: 'male' },
    ],
    geminiVoice: 'Kore',
    gtts: 'ms',
    whisper: 'ms',
  },
  {
    code: 'fil-PH',
    iso639: 'tl',
    nameId: 'Filipino / Tagalog',
    nameEn: 'Filipino (Tagalog)',
    nativeName: 'Wikang Filipino',
    countryLabel: 'Filipina',
    regionGroup: 'nusantara',
    stt: ['workers-ai', 'gemini', 'container'],
    tts: ['azure', 'gemini', 'container'],
    azureVoices: [
      { name: 'fil-PH-BlessicaNeural', label: 'Blessica (Wanita)', gender: 'female' },
      { name: 'fil-PH-AngeloNeural', label: 'Angelo (Pria)', gender: 'male' },
    ],
    geminiVoice: 'Kore',
    gtts: 'tl',
    whisper: 'tl',
  },
  {
    code: 'th-TH',
    iso639: 'th',
    nameId: 'Bahasa Thailand',
    nameEn: 'Thai',
    nativeName: 'ภาษาไทย',
    countryLabel: 'Thailand',
    regionGroup: 'nusantara',
    stt: ['workers-ai', 'gemini', 'container'],
    tts: ['azure', 'gemini', 'container'],
    azureVoices: [
      { name: 'th-TH-PremwadeeNeural', label: 'Premwadee (Wanita)', gender: 'female' },
      { name: 'th-TH-NiwatNeural', label: 'Niwat (Pria)', gender: 'male' },
    ],
    geminiVoice: 'Kore',
    gtts: 'th',
    whisper: 'th',
  },
  {
    code: 'vi-VN',
    iso639: 'vi',
    nameId: 'Bahasa Vietnam',
    nameEn: 'Vietnamese',
    nativeName: 'Tiếng Việt',
    countryLabel: 'Vietnam',
    regionGroup: 'nusantara',
    stt: ['workers-ai', 'gemini', 'container'],
    tts: ['azure', 'gemini', 'container'],
    azureVoices: [
      { name: 'vi-VN-HoaiMyNeural', label: 'HoaiMy (Wanita)', gender: 'female' },
      { name: 'vi-VN-NamMinhNeural', label: 'NamMinh (Pria)', gender: 'male' },
    ],
    geminiVoice: 'Kore',
    gtts: 'vi',
    whisper: 'vi',
  },
  {
    code: 'km-KH',
    iso639: 'km',
    nameId: 'Bahasa Khmer',
    nameEn: 'Khmer',
    nativeName: 'ភាសាខ្មែរ',
    countryLabel: 'Kamboja',
    regionGroup: 'nusantara',
    stt: ['workers-ai', 'gemini', 'container'],
    tts: ['azure', 'container'],
    azureVoices: [
      { name: 'km-KH-SreymomNeural', label: 'Sreymom (Wanita)', gender: 'female' },
      { name: 'km-KH-PisethNeural', label: 'Piseth (Pria)', gender: 'male' },
    ],
    gtts: 'km',
    whisper: 'km',
  },
  {
    code: 'lo-LA',
    iso639: 'lo',
    nameId: 'Bahasa Lao',
    nameEn: 'Lao',
    nativeName: 'ພາສາລາວ',
    countryLabel: 'Laos',
    regionGroup: 'nusantara',
    stt: ['workers-ai', 'gemini', 'container'],
    tts: ['azure'],
    azureVoices: [
      { name: 'lo-LA-KeomanyNeural', label: 'Keomany (Wanita)', gender: 'female' },
      { name: 'lo-LA-ChanthavongNeural', label: 'Chanthavong (Pria)', gender: 'male' },
    ],
    whisper: 'lo',
  },
  {
    code: 'my-MM',
    iso639: 'my',
    nameId: 'Bahasa Myanmar (Burma)',
    nameEn: 'Burmese (Myanmar)',
    nativeName: 'မြန်မာဘာသာ',
    countryLabel: 'Myanmar',
    regionGroup: 'nusantara',
    stt: ['workers-ai', 'gemini', 'container'],
    tts: ['azure', 'container'],
    azureVoices: [
      { name: 'my-MM-NilarNeural', label: 'Nilar (Wanita)', gender: 'female' },
      { name: 'my-MM-ThihaNeural', label: 'Thiha (Pria)', gender: 'male' },
    ],
    gtts: 'my',
    whisper: 'my',
  },

  // ── 2. Global English & Americas / Pacific ────────────────────────────────
  {
    code: 'en-US',
    iso639: 'en',
    nameId: 'Inggris (Amerika Serikat)',
    nameEn: 'English (United States)',
    nativeName: 'English (US)',
    countryLabel: 'Amerika Serikat',
    regionGroup: 'americas-pacific',
    stt: ['workers-ai', 'gemini', 'container'],
    tts: ['azure', 'workers-ai', 'gemini', 'container'],
    azureVoices: [
      { name: 'en-US-JennyNeural', label: 'Jenny (Female · Warm)', gender: 'female' },
      { name: 'en-US-GuyNeural', label: 'Guy (Male · Broadcast)', gender: 'male' },
      { name: 'en-US-AriaNeural', label: 'Aria (Female · Expressive)', gender: 'female' },
    ],
    workersAiTts: { model: '@cf/deepgram/aura-2-en', speaker: 'luna' },
    geminiVoice: 'Kore',
    gtts: 'en',
    whisper: 'en',
  },
  {
    code: 'en-GB',
    iso639: 'en',
    nameId: 'Inggris (Britania Raya)',
    nameEn: 'English (United Kingdom)',
    nativeName: 'English (UK)',
    countryLabel: 'Inggris Raya',
    regionGroup: 'europe',
    stt: ['workers-ai', 'gemini', 'container'],
    tts: ['azure', 'workers-ai', 'gemini', 'container'],
    azureVoices: [
      { name: 'en-GB-SoniaNeural', label: 'Sonia (Female · UK)', gender: 'female' },
      { name: 'en-GB-RyanNeural', label: 'Ryan (Male · UK)', gender: 'male' },
    ],
    workersAiTts: { model: '@cf/deepgram/aura-2-en', speaker: 'athena' },
    geminiVoice: 'Fenrir',
    gtts: 'en',
    whisper: 'en',
  },
  {
    code: 'en-AU',
    iso639: 'en',
    nameId: 'Inggris (Australia)',
    nameEn: 'English (Australia)',
    nativeName: 'English (AU)',
    countryLabel: 'Australia',
    regionGroup: 'americas-pacific',
    stt: ['workers-ai', 'gemini', 'container'],
    tts: ['azure', 'workers-ai', 'gemini', 'container'],
    azureVoices: [
      { name: 'en-AU-NatashaNeural', label: 'Natasha (Female · AU)', gender: 'female' },
      { name: 'en-AU-WilliamNeural', label: 'William (Male · AU)', gender: 'male' },
    ],
    workersAiTts: { model: '@cf/deepgram/aura-2-en', speaker: 'luna' },
    geminiVoice: 'Puck',
    gtts: 'en',
    whisper: 'en',
  },
  {
    code: 'en-SG',
    iso639: 'en',
    nameId: 'Inggris (Singapura)',
    nameEn: 'English (Singapore)',
    nativeName: 'English (SG)',
    countryLabel: 'Singapura',
    regionGroup: 'nusantara',
    stt: ['workers-ai', 'gemini', 'container'],
    tts: ['azure', 'gemini', 'container'],
    azureVoices: [
      { name: 'en-SG-LunaNeural', label: 'Luna (Female · SG)', gender: 'female' },
      { name: 'en-SG-WayneNeural', label: 'Wayne (Male · SG)', gender: 'male' },
    ],
    geminiVoice: 'Kore',
    gtts: 'en',
    whisper: 'en',
  },
  {
    code: 'en-IN',
    iso639: 'en',
    nameId: 'Inggris (India)',
    nameEn: 'English (India)',
    nativeName: 'English (IN)',
    countryLabel: 'India',
    regionGroup: 'asia',
    stt: ['workers-ai', 'gemini', 'container'],
    tts: ['azure', 'gemini', 'container'],
    azureVoices: [
      { name: 'en-IN-NeerjaNeural', label: 'Neerja (Female · IN)', gender: 'female' },
      { name: 'en-IN-PrabhatNeural', label: 'Prabhat (Male · IN)', gender: 'male' },
    ],
    geminiVoice: 'Kore',
    gtts: 'en',
    whisper: 'en',
  },
  {
    code: 'en-IE',
    iso639: 'en',
    nameId: 'Inggris (Irlandia · Aksen TTS)',
    nameEn: 'English (Ireland · TTS Accent)',
    nativeName: 'English (IE)',
    countryLabel: 'Irlandia',
    regionGroup: 'europe',
    stt: [],
    tts: ['azure'],
    azureVoices: [
      { name: 'en-IE-EmilyNeural', label: 'Emily (Female · IE)', gender: 'female' },
      { name: 'en-IE-ConnorNeural', label: 'Connor (Male · IE)', gender: 'male' },
    ],
  },
  {
    code: 'en-NZ',
    iso639: 'en',
    nameId: 'Inggris (Selandia Baru · Aksen TTS)',
    nameEn: 'English (New Zealand · TTS Accent)',
    nativeName: 'English (NZ)',
    countryLabel: 'Selandia Baru',
    regionGroup: 'americas-pacific',
    stt: [],
    tts: ['azure'],
    azureVoices: [
      { name: 'en-NZ-MollyNeural', label: 'Molly (Female · NZ)', gender: 'female' },
      { name: 'en-NZ-MitchellNeural', label: 'Mitchell (Male · NZ)', gender: 'male' },
    ],
  },
  {
    code: 'es-ES',
    iso639: 'es',
    nameId: 'Spanyol (Spanyol)',
    nameEn: 'Spanish (Spain)',
    nativeName: 'Español (España)',
    countryLabel: 'Spanyol',
    regionGroup: 'europe',
    stt: ['workers-ai', 'gemini', 'container'],
    tts: ['azure', 'workers-ai', 'gemini', 'container'],
    azureVoices: [
      { name: 'es-ES-ElviraNeural', label: 'Elvira (Wanita)', gender: 'female' },
      { name: 'es-ES-AlvaroNeural', label: 'Alvaro (Pria)', gender: 'male' },
    ],
    workersAiTts: { model: '@cf/deepgram/aura-2-es', speaker: 'celeste' },
    geminiVoice: 'Aoede',
    gtts: 'es',
    whisper: 'es',
  },
  {
    code: 'es-MX',
    iso639: 'es',
    nameId: 'Spanyol (Meksiko)',
    nameEn: 'Spanish (Mexico)',
    nativeName: 'Español (México)',
    countryLabel: 'Meksiko',
    regionGroup: 'americas-pacific',
    stt: ['workers-ai', 'gemini', 'container'],
    tts: ['azure', 'workers-ai', 'gemini', 'container'],
    azureVoices: [
      { name: 'es-MX-DaliaNeural', label: 'Dalia (Wanita)', gender: 'female' },
      { name: 'es-MX-JorgeNeural', label: 'Jorge (Pria)', gender: 'male' },
    ],
    workersAiTts: { model: '@cf/deepgram/aura-2-es', speaker: 'estrella' },
    geminiVoice: 'Puck',
    gtts: 'es',
    whisper: 'es',
  },
  {
    code: 'es-AR',
    iso639: 'es',
    nameId: 'Spanyol (Argentina)',
    nameEn: 'Spanish (Argentina)',
    nativeName: 'Español (Argentina)',
    countryLabel: 'Argentina',
    regionGroup: 'americas-pacific',
    stt: ['workers-ai', 'gemini', 'container'],
    tts: ['azure', 'gemini', 'container'],
    azureVoices: [
      { name: 'es-AR-ElenaNeural', label: 'Elena (Wanita)', gender: 'female' },
      { name: 'es-AR-TomasNeural', label: 'Tomas (Pria)', gender: 'male' },
    ],
    geminiVoice: 'Aoede',
    gtts: 'es',
    whisper: 'es',
  },
  {
    code: 'es-CO',
    iso639: 'es',
    nameId: 'Spanyol (Kolombia · Aksen TTS)',
    nameEn: 'Spanish (Colombia · TTS Accent)',
    nativeName: 'Español (Colombia)',
    countryLabel: 'Kolombia',
    regionGroup: 'americas-pacific',
    stt: [],
    tts: ['azure'],
    azureVoices: [
      { name: 'es-CO-SalomeNeural', label: 'Salome (Wanita)', gender: 'female' },
      { name: 'es-CO-GonzaloNeural', label: 'Gonzalo (Pria)', gender: 'male' },
    ],
  },
  {
    code: 'pt-BR',
    iso639: 'pt',
    nameId: 'Portugis (Brasil)',
    nameEn: 'Portuguese (Brazil)',
    nativeName: 'Português (Brasil)',
    countryLabel: 'Brasil',
    regionGroup: 'americas-pacific',
    stt: ['workers-ai', 'gemini', 'container'],
    tts: ['azure', 'gemini', 'container'],
    azureVoices: [
      { name: 'pt-BR-FranciscaNeural', label: 'Francisca (Wanita)', gender: 'female' },
      { name: 'pt-BR-AntonioNeural', label: 'Antonio (Pria)', gender: 'male' },
    ],
    geminiVoice: 'Kore',
    gtts: 'pt',
    whisper: 'pt',
  },
  {
    code: 'pt-PT',
    iso639: 'pt',
    nameId: 'Portugis (Portugal)',
    nameEn: 'Portuguese (Portugal)',
    nativeName: 'Português (Portugal)',
    countryLabel: 'Portugal',
    regionGroup: 'europe',
    stt: ['workers-ai', 'gemini', 'container'],
    tts: ['azure', 'gemini', 'container'],
    azureVoices: [
      { name: 'pt-PT-RaquelNeural', label: 'Raquel (Wanita)', gender: 'female' },
      { name: 'pt-PT-DuarteNeural', label: 'Duarte (Pria)', gender: 'male' },
    ],
    geminiVoice: 'Fenrir',
    gtts: 'pt',
    whisper: 'pt',
  },
  {
    code: 'fr-CA',
    iso639: 'fr',
    nameId: 'Prancis (Kanada)',
    nameEn: 'French (Canada)',
    nativeName: 'Français (Canada)',
    countryLabel: 'Kanada',
    regionGroup: 'americas-pacific',
    stt: ['workers-ai', 'gemini', 'container'],
    tts: ['azure', 'workers-ai', 'gemini', 'container'],
    azureVoices: [
      { name: 'fr-CA-SylvieNeural', label: 'Sylvie (Wanita)', gender: 'female' },
      { name: 'fr-CA-JeanNeural', label: 'Jean (Pria)', gender: 'male' },
    ],
    workersAiTts: { model: '@cf/myshell-ai/melotts' },
    geminiVoice: 'Aoede',
    gtts: 'fr',
    whisper: 'fr',
  },

  // ── 3. Asia Timur & Asia Selatan ──────────────────────────────────────────
  {
    code: 'ja-JP',
    iso639: 'ja',
    nameId: 'Bahasa Jepang',
    nameEn: 'Japanese',
    nativeName: '日本語',
    countryLabel: 'Jepang',
    regionGroup: 'asia',
    stt: ['workers-ai', 'gemini', 'container'],
    tts: ['azure', 'workers-ai', 'gemini', 'container'],
    azureVoices: [
      { name: 'ja-JP-NanamiNeural', label: 'Nanami (Wanita)', gender: 'female' },
      { name: 'ja-JP-KeitaNeural', label: 'Keita (Pria)', gender: 'male' },
    ],
    workersAiTts: { model: '@cf/myshell-ai/melotts' },
    geminiVoice: 'Kore',
    gtts: 'ja',
    whisper: 'ja',
  },
  {
    code: 'ko-KR',
    iso639: 'ko',
    nameId: 'Bahasa Korea',
    nameEn: 'Korean',
    nativeName: '한국어',
    countryLabel: 'Korea Selatan',
    regionGroup: 'asia',
    stt: ['workers-ai', 'gemini', 'container'],
    tts: ['azure', 'workers-ai', 'gemini', 'container'],
    azureVoices: [
      { name: 'ko-KR-SunHiNeural', label: 'SunHi (Wanita)', gender: 'female' },
      { name: 'ko-KR-InJoonNeural', label: 'InJoon (Pria)', gender: 'male' },
    ],
    workersAiTts: { model: '@cf/myshell-ai/melotts' },
    geminiVoice: 'Kore',
    gtts: 'ko',
    whisper: 'ko',
  },
  {
    code: 'zh-CN',
    iso639: 'zh',
    nameId: 'Mandarin (Tiongkok)',
    nameEn: 'Chinese (Mandarin Simplified)',
    nativeName: '中文 (简体)',
    countryLabel: 'Tiongkok',
    regionGroup: 'asia',
    stt: ['workers-ai', 'gemini', 'container'],
    tts: ['azure', 'workers-ai', 'gemini', 'container'],
    azureVoices: [
      { name: 'zh-CN-XiaoxiaoNeural', label: 'Xiaoxiao (Wanita)', gender: 'female' },
      { name: 'zh-CN-YunxiNeural', label: 'Yunxi (Pria)', gender: 'male' },
    ],
    workersAiTts: { model: '@cf/myshell-ai/melotts' },
    geminiVoice: 'Kore',
    gtts: 'zh-CN',
    whisper: 'zh',
  },
  {
    code: 'zh-TW',
    iso639: 'zh',
    nameId: 'Mandarin (Taiwan)',
    nameEn: 'Chinese (Traditional Taiwan)',
    nativeName: '中文 (繁體台灣)',
    countryLabel: 'Taiwan',
    regionGroup: 'asia',
    stt: ['workers-ai', 'gemini', 'container'],
    tts: ['azure', 'gemini', 'container'],
    azureVoices: [
      { name: 'zh-TW-HsiaoChenNeural', label: 'HsiaoChen (Wanita)', gender: 'female' },
      { name: 'zh-TW-YunJheNeural', label: 'YunJhe (Pria)', gender: 'male' },
    ],
    geminiVoice: 'Aoede',
    gtts: 'zh-TW',
    whisper: 'zh',
  },
  {
    code: 'yue-HK',
    iso639: 'yue',
    nameId: 'Kanton (Hong Kong)',
    nameEn: 'Cantonese (Hong Kong)',
    nativeName: '廣東話 (香港)',
    countryLabel: 'Hong Kong',
    regionGroup: 'asia',
    stt: ['workers-ai', 'gemini', 'container'],
    tts: ['azure', 'gemini'],
    azureVoices: [
      { name: 'zh-HK-HiuMaanNeural', label: 'HiuMaan (Wanita)', gender: 'female' },
      { name: 'zh-HK-WanLungNeural', label: 'WanLung (Pria)', gender: 'male' },
    ],
    geminiVoice: 'Kore',
    whisper: 'yue',
  },
  {
    code: 'wuu-CN',
    iso639: 'wuu',
    nameId: 'Bahasa Wu / Shanghai (TTS)',
    nameEn: 'Wu Chinese / Shanghainese (TTS)',
    nativeName: '吴语 (上海话)',
    countryLabel: 'Tiongkok Timur',
    regionGroup: 'asia',
    stt: [],
    tts: ['azure'],
    azureVoices: [
      { name: 'wuu-CN-XiaotongNeural', label: 'Xiaotong (Wanita)', gender: 'female' },
      { name: 'wuu-CN-YunzheNeural', label: 'Yunzhe (Pria)', gender: 'male' },
    ],
  },
  {
    code: 'hi-IN',
    iso639: 'hi',
    nameId: 'Bahasa Hindi',
    nameEn: 'Hindi',
    nativeName: 'हिन्दी',
    countryLabel: 'India',
    regionGroup: 'asia',
    stt: ['workers-ai', 'gemini', 'container'],
    tts: ['azure', 'gemini', 'container'],
    azureVoices: [
      { name: 'hi-IN-SwaraNeural', label: 'Swara (Wanita)', gender: 'female' },
      { name: 'hi-IN-MadhurNeural', label: 'Madhur (Pria)', gender: 'male' },
    ],
    geminiVoice: 'Kore',
    gtts: 'hi',
    whisper: 'hi',
  },
  {
    code: 'bn-IN',
    iso639: 'bn',
    nameId: 'Bahasa Bengali',
    nameEn: 'Bengali',
    nativeName: 'বাংলা',
    countryLabel: 'Bangladesh · India',
    regionGroup: 'asia',
    stt: ['workers-ai', 'gemini', 'container'],
    tts: ['azure', 'gemini', 'container'],
    azureVoices: [
      { name: 'bn-BD-NabanitaNeural', label: 'Nabanita (Wanita)', gender: 'female' },
      { name: 'bn-BD-PradeepNeural', label: 'Pradeep (Pria)', gender: 'male' },
    ],
    geminiVoice: 'Aoede',
    gtts: 'bn',
    whisper: 'bn',
  },
  {
    code: 'ta-IN',
    iso639: 'ta',
    nameId: 'Bahasa Tamil',
    nameEn: 'Tamil',
    nativeName: 'தமிழ்',
    countryLabel: 'India · Sri Lanka · Singapura',
    regionGroup: 'asia',
    stt: ['workers-ai', 'gemini', 'container'],
    tts: ['azure', 'gemini', 'container'],
    azureVoices: [
      { name: 'ta-IN-PallaviNeural', label: 'Pallavi (Wanita)', gender: 'female' },
      { name: 'ta-IN-ValluvarNeural', label: 'Valluvar (Pria)', gender: 'male' },
    ],
    geminiVoice: 'Kore',
    gtts: 'ta',
    whisper: 'ta',
  },
  {
    code: 'te-IN',
    iso639: 'te',
    nameId: 'Bahasa Telugu',
    nameEn: 'Telugu',
    nativeName: 'తెలుగు',
    countryLabel: 'India',
    regionGroup: 'asia',
    stt: ['workers-ai', 'gemini', 'container'],
    tts: ['azure', 'gemini', 'container'],
    azureVoices: [
      { name: 'te-IN-ShrutiNeural', label: 'Shruti (Wanita)', gender: 'female' },
      { name: 'te-IN-MohanNeural', label: 'Mohan (Pria)', gender: 'male' },
    ],
    geminiVoice: 'Kore',
    gtts: 'te',
    whisper: 'te',
  },
  {
    code: 'mr-IN',
    iso639: 'mr',
    nameId: 'Bahasa Marathi',
    nameEn: 'Marathi',
    nativeName: 'मराठी',
    countryLabel: 'India',
    regionGroup: 'asia',
    stt: ['workers-ai', 'gemini', 'container'],
    tts: ['azure', 'gemini', 'container'],
    azureVoices: [
      { name: 'mr-IN-AarohiNeural', label: 'Aarohi (Wanita)', gender: 'female' },
      { name: 'mr-IN-ManoharNeural', label: 'Manohar (Pria)', gender: 'male' },
    ],
    geminiVoice: 'Kore',
    gtts: 'mr',
    whisper: 'mr',
  },
  {
    code: 'gu-IN',
    iso639: 'gu',
    nameId: 'Bahasa Gujarati',
    nameEn: 'Gujarati',
    nativeName: 'ગુજરાતી',
    countryLabel: 'India',
    regionGroup: 'asia',
    stt: ['workers-ai', 'gemini', 'container'],
    tts: ['azure', 'container'],
    azureVoices: [
      { name: 'gu-IN-DhwaniNeural', label: 'Dhwani (Wanita)', gender: 'female' },
      { name: 'gu-IN-NiranjanNeural', label: 'Niranjan (Pria)', gender: 'male' },
    ],
    gtts: 'gu',
    whisper: 'gu',
  },
  {
    code: 'kn-IN',
    iso639: 'kn',
    nameId: 'Bahasa Kannada',
    nameEn: 'Kannada',
    nativeName: 'ಕನ್ನಡ',
    countryLabel: 'India',
    regionGroup: 'asia',
    stt: ['workers-ai', 'gemini', 'container'],
    tts: ['azure', 'container'],
    azureVoices: [
      { name: 'kn-IN-SapnaNeural', label: 'Sapna (Wanita)', gender: 'female' },
      { name: 'kn-IN-GaganNeural', label: 'Gagan (Pria)', gender: 'male' },
    ],
    gtts: 'kn',
    whisper: 'kn',
  },
  {
    code: 'ml-IN',
    iso639: 'ml',
    nameId: 'Bahasa Malayalam',
    nameEn: 'Malayalam',
    nativeName: 'മലയാളം',
    countryLabel: 'India',
    regionGroup: 'asia',
    stt: ['workers-ai', 'gemini', 'container'],
    tts: ['azure', 'container'],
    azureVoices: [
      { name: 'ml-IN-SobhanaNeural', label: 'Sobhana (Wanita)', gender: 'female' },
      { name: 'ml-IN-MidhunNeural', label: 'Midhun (Pria)', gender: 'male' },
    ],
    gtts: 'ml',
    whisper: 'ml',
  },
  {
    code: 'pa-IN',
    iso639: 'pa',
    nameId: 'Bahasa Punjabi',
    nameEn: 'Punjabi',
    nativeName: 'ਪੰਜਾਬੀ',
    countryLabel: 'India · Pakistan',
    regionGroup: 'asia',
    stt: ['workers-ai', 'gemini', 'container'],
    tts: ['azure', 'container'],
    azureVoices: [
      { name: 'pa-IN-VaaniNeural', label: 'Vaani (Wanita)', gender: 'female' },
      { name: 'pa-IN-OjasNeural', label: 'Ojas (Pria)', gender: 'male' },
    ],
    gtts: 'pa',
    whisper: 'pa',
  },
  {
    code: 'ur-PK',
    iso639: 'ur',
    nameId: 'Bahasa Urdu',
    nameEn: 'Urdu',
    nativeName: 'اردو',
    countryLabel: 'Pakistan · India',
    regionGroup: 'asia',
    rtl: true,
    stt: ['workers-ai', 'gemini', 'container'],
    tts: ['azure', 'gemini', 'container'],
    azureVoices: [
      { name: 'ur-PK-UzmaNeural', label: 'Uzma (Wanita)', gender: 'female' },
      { name: 'ur-PK-AsadNeural', label: 'Asad (Pria)', gender: 'male' },
    ],
    geminiVoice: 'Kore',
    gtts: 'ur',
    whisper: 'ur',
  },
  {
    code: 'ne-NP',
    iso639: 'ne',
    nameId: 'Bahasa Nepali',
    nameEn: 'Nepali',
    nativeName: 'नेपाली',
    countryLabel: 'Nepal',
    regionGroup: 'asia',
    stt: ['workers-ai', 'gemini', 'container'],
    tts: ['azure', 'container'],
    azureVoices: [
      { name: 'ne-NP-HemkalaNeural', label: 'Hemkala (Wanita)', gender: 'female' },
      { name: 'ne-NP-SagarNeural', label: 'Sagar (Pria)', gender: 'male' },
    ],
    gtts: 'ne',
    whisper: 'ne',
  },
  {
    code: 'si-LK',
    iso639: 'si',
    nameId: 'Bahasa Sinhala',
    nameEn: 'Sinhala',
    nativeName: 'සිංහල',
    countryLabel: 'Sri Lanka',
    regionGroup: 'asia',
    stt: ['workers-ai', 'gemini', 'container'],
    tts: ['azure', 'container'],
    azureVoices: [
      { name: 'si-LK-ThiliniNeural', label: 'Thilini (Wanita)', gender: 'female' },
      { name: 'si-LK-SameeraNeural', label: 'Sameera (Pria)', gender: 'male' },
    ],
    gtts: 'si',
    whisper: 'si',
  },
  {
    code: 'mn-MN',
    iso639: 'mn',
    nameId: 'Bahasa Mongolia',
    nameEn: 'Mongolian',
    nativeName: 'Монгол хэл',
    countryLabel: 'Mongolia',
    regionGroup: 'asia',
    stt: ['workers-ai', 'gemini', 'container'],
    tts: ['azure'],
    azureVoices: [
      { name: 'mn-MN-YesuiNeural', label: 'Yesui (Wanita)', gender: 'female' },
      { name: 'mn-MN-BataaNeural', label: 'Bataa (Pria)', gender: 'male' },
    ],
    whisper: 'mn',
  },
  {
    code: 'kk-KZ',
    iso639: 'kk',
    nameId: 'Bahasa Kazakh',
    nameEn: 'Kazakh',
    nativeName: 'Қазақ тілі',
    countryLabel: 'Kazakhstan',
    regionGroup: 'asia',
    stt: ['workers-ai', 'gemini', 'container'],
    tts: ['azure'],
    azureVoices: [
      { name: 'kk-KZ-AigulNeural', label: 'Aigul (Wanita)', gender: 'female' },
      { name: 'kk-KZ-DauletNeural', label: 'Daulet (Pria)', gender: 'male' },
    ],
    whisper: 'kk',
  },
  {
    code: 'uz-UZ',
    iso639: 'uz',
    nameId: 'Bahasa Uzbek',
    nameEn: 'Uzbek',
    nativeName: 'Oʻzbek tili',
    countryLabel: 'Uzbekistan',
    regionGroup: 'asia',
    stt: ['workers-ai', 'gemini', 'container'],
    tts: ['azure'],
    azureVoices: [
      { name: 'uz-UZ-MadinaNeural', label: 'Madina (Wanita)', gender: 'female' },
      { name: 'uz-UZ-SardorNeural', label: 'Sardor (Pria)', gender: 'male' },
    ],
    whisper: 'uz',
  },
  {
    code: 'az-AZ',
    iso639: 'az',
    nameId: 'Bahasa Azerbaijan',
    nameEn: 'Azerbaijani',
    nativeName: 'Azərbaycan dili',
    countryLabel: 'Azerbaijan',
    regionGroup: 'asia',
    stt: ['workers-ai', 'gemini', 'container'],
    tts: ['azure'],
    azureVoices: [
      { name: 'az-AZ-BanuNeural', label: 'Banu (Wanita)', gender: 'female' },
      { name: 'az-AZ-BabekNeural', label: 'Babek (Pria)', gender: 'male' },
    ],
    whisper: 'az',
  },
  {
    code: 'ka-GE',
    iso639: 'ka',
    nameId: 'Bahasa Georgia',
    nameEn: 'Georgian',
    nativeName: 'ქართული',
    countryLabel: 'Georgia',
    regionGroup: 'asia',
    stt: ['workers-ai', 'gemini', 'container'],
    tts: ['azure'],
    azureVoices: [
      { name: 'ka-GE-EkaNeural', label: 'Eka (Wanita)', gender: 'female' },
      { name: 'ka-GE-GiorgiNeural', label: 'Giorgi (Pria)', gender: 'male' },
    ],
    whisper: 'ka',
  },
  {
    code: 'hy-AM',
    iso639: 'hy',
    nameId: 'Bahasa Armenia',
    nameEn: 'Armenian',
    nativeName: 'Հայերեն',
    countryLabel: 'Armenia',
    regionGroup: 'asia',
    stt: ['workers-ai', 'gemini', 'container'],
    tts: ['azure'],
    azureVoices: [
      { name: 'hy-AM-AnahitNeural', label: 'Anahit (Wanita)', gender: 'female' },
      { name: 'hy-AM-HaykNeural', label: 'Hayk (Pria)', gender: 'male' },
    ],
    whisper: 'hy',
  },

  // ── 4. Eropa ──────────────────────────────────────────────────────────────
  {
    code: 'fr-FR',
    iso639: 'fr',
    nameId: 'Bahasa Prancis',
    nameEn: 'French (France)',
    nativeName: 'Français',
    countryLabel: 'Prancis',
    regionGroup: 'europe',
    stt: ['workers-ai', 'gemini', 'container'],
    tts: ['azure', 'workers-ai', 'gemini', 'container'],
    azureVoices: [
      { name: 'fr-FR-DeniseNeural', label: 'Denise (Wanita)', gender: 'female' },
      { name: 'fr-FR-HenriNeural', label: 'Henri (Pria)', gender: 'male' },
    ],
    workersAiTts: { model: '@cf/myshell-ai/melotts' },
    geminiVoice: 'Aoede',
    gtts: 'fr',
    whisper: 'fr',
  },
  {
    code: 'de-DE',
    iso639: 'de',
    nameId: 'Bahasa Jerman',
    nameEn: 'German',
    nativeName: 'Deutsch',
    countryLabel: 'Jerman · Austria · Swiss',
    regionGroup: 'europe',
    stt: ['workers-ai', 'gemini', 'container'],
    tts: ['azure', 'gemini', 'container'],
    azureVoices: [
      { name: 'de-DE-KatjaNeural', label: 'Katja (Wanita)', gender: 'female' },
      { name: 'de-DE-ConradNeural', label: 'Conrad (Pria)', gender: 'male' },
    ],
    geminiVoice: 'Fenrir',
    gtts: 'de',
    whisper: 'de',
  },
  {
    code: 'it-IT',
    iso639: 'it',
    nameId: 'Bahasa Italia',
    nameEn: 'Italian',
    nativeName: 'Italiano',
    countryLabel: 'Italia',
    regionGroup: 'europe',
    stt: ['workers-ai', 'gemini', 'container'],
    tts: ['azure', 'gemini', 'container'],
    azureVoices: [
      { name: 'it-IT-ElsaNeural', label: 'Elsa (Wanita)', gender: 'female' },
      { name: 'it-IT-DiegoNeural', label: 'Diego (Pria)', gender: 'male' },
    ],
    geminiVoice: 'Aoede',
    gtts: 'it',
    whisper: 'it',
  },
  {
    code: 'nl-NL',
    iso639: 'nl',
    nameId: 'Bahasa Belanda',
    nameEn: 'Dutch',
    nativeName: 'Nederlands',
    countryLabel: 'Belanda · Belgia',
    regionGroup: 'europe',
    stt: ['workers-ai', 'gemini', 'container'],
    tts: ['azure', 'gemini', 'container'],
    azureVoices: [
      { name: 'nl-NL-ColetteNeural', label: 'Colette (Wanita)', gender: 'female' },
      { name: 'nl-NL-MaartenNeural', label: 'Maarten (Pria)', gender: 'male' },
    ],
    geminiVoice: 'Kore',
    gtts: 'nl',
    whisper: 'nl',
  },
  {
    code: 'ru-RU',
    iso639: 'ru',
    nameId: 'Bahasa Rusia',
    nameEn: 'Russian',
    nativeName: 'Русский',
    countryLabel: 'Rusia',
    regionGroup: 'europe',
    stt: ['workers-ai', 'gemini', 'container'],
    tts: ['azure', 'gemini', 'container'],
    azureVoices: [
      { name: 'ru-RU-SvetlanaNeural', label: 'Svetlana (Wanita)', gender: 'female' },
      { name: 'ru-RU-DmitryNeural', label: 'Dmitry (Pria)', gender: 'male' },
    ],
    geminiVoice: 'Charon',
    gtts: 'ru',
    whisper: 'ru',
  },
  {
    code: 'uk-UA',
    iso639: 'uk',
    nameId: 'Bahasa Ukraina',
    nameEn: 'Ukrainian',
    nativeName: 'Українська',
    countryLabel: 'Ukraina',
    regionGroup: 'europe',
    stt: ['workers-ai', 'gemini', 'container'],
    tts: ['azure', 'gemini', 'container'],
    azureVoices: [
      { name: 'uk-UA-PolinaNeural', label: 'Polina (Wanita)', gender: 'female' },
      { name: 'uk-UA-OstapNeural', label: 'Ostap (Pria)', gender: 'male' },
    ],
    geminiVoice: 'Kore',
    gtts: 'uk',
    whisper: 'uk',
  },
  {
    code: 'pl-PL',
    iso639: 'pl',
    nameId: 'Bahasa Polandia',
    nameEn: 'Polish',
    nativeName: 'Polski',
    countryLabel: 'Polandia',
    regionGroup: 'europe',
    stt: ['workers-ai', 'gemini', 'container'],
    tts: ['azure', 'gemini', 'container'],
    azureVoices: [
      { name: 'pl-PL-ZofiaNeural', label: 'Zofia (Wanita)', gender: 'female' },
      { name: 'pl-PL-MarekNeural', label: 'Marek (Pria)', gender: 'male' },
    ],
    geminiVoice: 'Kore',
    gtts: 'pl',
    whisper: 'pl',
  },
  {
    code: 'tr-TR',
    iso639: 'tr',
    nameId: 'Bahasa Turki',
    nameEn: 'Turkish',
    nativeName: 'Türkçe',
    countryLabel: 'Turki',
    regionGroup: 'europe',
    stt: ['workers-ai', 'gemini', 'container'],
    tts: ['azure', 'gemini', 'container'],
    azureVoices: [
      { name: 'tr-TR-EmelNeural', label: 'Emel (Wanita)', gender: 'female' },
      { name: 'tr-TR-AhmetNeural', label: 'Ahmet (Pria)', gender: 'male' },
    ],
    geminiVoice: 'Kore',
    gtts: 'tr',
    whisper: 'tr',
  },
  {
    code: 'sv-SE',
    iso639: 'sv',
    nameId: 'Bahasa Swedia',
    nameEn: 'Swedish',
    nativeName: 'Svenska',
    countryLabel: 'Swedia',
    regionGroup: 'europe',
    stt: ['workers-ai', 'gemini', 'container'],
    tts: ['azure', 'gemini', 'container'],
    azureVoices: [
      { name: 'sv-SE-SofieNeural', label: 'Sofie (Wanita)', gender: 'female' },
      { name: 'sv-SE-MattiasNeural', label: 'Mattias (Pria)', gender: 'male' },
    ],
    geminiVoice: 'Kore',
    gtts: 'sv',
    whisper: 'sv',
  },
  {
    code: 'nb-NO',
    iso639: 'no',
    nameId: 'Bahasa Norwegia',
    nameEn: 'Norwegian',
    nativeName: 'Norsk',
    countryLabel: 'Norwegia',
    regionGroup: 'europe',
    stt: ['workers-ai', 'gemini', 'container'],
    tts: ['azure', 'gemini', 'container'],
    azureVoices: [
      { name: 'nb-NO-PernilleNeural', label: 'Pernille (Wanita)', gender: 'female' },
      { name: 'nb-NO-FinnNeural', label: 'Finn (Pria)', gender: 'male' },
    ],
    geminiVoice: 'Kore',
    gtts: 'no',
    whisper: 'no',
  },
  {
    code: 'da-DK',
    iso639: 'da',
    nameId: 'Bahasa Denmark',
    nameEn: 'Danish',
    nativeName: 'Dansk',
    countryLabel: 'Denmark',
    regionGroup: 'europe',
    stt: ['workers-ai', 'gemini', 'container'],
    tts: ['azure', 'gemini', 'container'],
    azureVoices: [
      { name: 'da-DK-ChristelNeural', label: 'Christel (Wanita)', gender: 'female' },
      { name: 'da-DK-JeppeNeural', label: 'Jeppe (Pria)', gender: 'male' },
    ],
    geminiVoice: 'Kore',
    gtts: 'da',
    whisper: 'da',
  },
  {
    code: 'fi-FI',
    iso639: 'fi',
    nameId: 'Bahasa Finlandia',
    nameEn: 'Finnish',
    nativeName: 'Suomi',
    countryLabel: 'Finlandia',
    regionGroup: 'europe',
    stt: ['workers-ai', 'gemini', 'container'],
    tts: ['azure', 'gemini', 'container'],
    azureVoices: [
      { name: 'fi-FI-NooraNeural', label: 'Noora (Wanita)', gender: 'female' },
      { name: 'fi-FI-HarriNeural', label: 'Harri (Pria)', gender: 'male' },
    ],
    geminiVoice: 'Kore',
    gtts: 'fi',
    whisper: 'fi',
  },
  {
    code: 'cs-CZ',
    iso639: 'cs',
    nameId: 'Bahasa Ceko',
    nameEn: 'Czech',
    nativeName: 'Čeština',
    countryLabel: 'Ceko',
    regionGroup: 'europe',
    stt: ['workers-ai', 'gemini', 'container'],
    tts: ['azure', 'gemini', 'container'],
    azureVoices: [
      { name: 'cs-CZ-VlastaNeural', label: 'Vlasta (Wanita)', gender: 'female' },
      { name: 'cs-CZ-AntoninNeural', label: 'Antonin (Pria)', gender: 'male' },
    ],
    geminiVoice: 'Kore',
    gtts: 'cs',
    whisper: 'cs',
  },
  {
    code: 'sk-SK',
    iso639: 'sk',
    nameId: 'Bahasa Slovakia',
    nameEn: 'Slovak',
    nativeName: 'Slovenčina',
    countryLabel: 'Slovakia',
    regionGroup: 'europe',
    stt: ['workers-ai', 'gemini', 'container'],
    tts: ['azure', 'container'],
    azureVoices: [
      { name: 'sk-SK-ViktoriaNeural', label: 'Viktoria (Wanita)', gender: 'female' },
      { name: 'sk-SK-LukasNeural', label: 'Lukas (Pria)', gender: 'male' },
    ],
    gtts: 'sk',
    whisper: 'sk',
  },
  {
    code: 'hu-HU',
    iso639: 'hu',
    nameId: 'Bahasa Hongaria',
    nameEn: 'Hungarian',
    nativeName: 'Magyar',
    countryLabel: 'Hongaria',
    regionGroup: 'europe',
    stt: ['workers-ai', 'gemini', 'container'],
    tts: ['azure', 'gemini', 'container'],
    azureVoices: [
      { name: 'hu-HU-NoemiNeural', label: 'Noemi (Wanita)', gender: 'female' },
      { name: 'hu-HU-TamasNeural', label: 'Tamas (Pria)', gender: 'male' },
    ],
    geminiVoice: 'Kore',
    gtts: 'hu',
    whisper: 'hu',
  },
  {
    code: 'ro-RO',
    iso639: 'ro',
    nameId: 'Bahasa Rumania',
    nameEn: 'Romanian',
    nativeName: 'Română',
    countryLabel: 'Rumania',
    regionGroup: 'europe',
    stt: ['workers-ai', 'gemini', 'container'],
    tts: ['azure', 'gemini', 'container'],
    azureVoices: [
      { name: 'ro-RO-AlinaNeural', label: 'Alina (Wanita)', gender: 'female' },
      { name: 'ro-RO-EmilNeural', label: 'Emil (Pria)', gender: 'male' },
    ],
    geminiVoice: 'Kore',
    gtts: 'ro',
    whisper: 'ro',
  },
  {
    code: 'el-GR',
    iso639: 'el',
    nameId: 'Bahasa Yunani',
    nameEn: 'Greek',
    nativeName: 'Ελληνικά',
    countryLabel: 'Yunani',
    regionGroup: 'europe',
    stt: ['workers-ai', 'gemini', 'container'],
    tts: ['azure', 'gemini', 'container'],
    azureVoices: [
      { name: 'el-GR-AthinaNeural', label: 'Athina (Wanita)', gender: 'female' },
      { name: 'el-GR-NestorasNeural', label: 'Nestoras (Pria)', gender: 'male' },
    ],
    geminiVoice: 'Kore',
    gtts: 'el',
    whisper: 'el',
  },
  {
    code: 'bg-BG',
    iso639: 'bg',
    nameId: 'Bahasa Bulgaria',
    nameEn: 'Bulgarian',
    nativeName: 'Български',
    countryLabel: 'Bulgaria',
    regionGroup: 'europe',
    stt: ['workers-ai', 'gemini', 'container'],
    tts: ['azure', 'container'],
    azureVoices: [
      { name: 'bg-BG-KalinaNeural', label: 'Kalina (Wanita)', gender: 'female' },
      { name: 'bg-BG-BorislavNeural', label: 'Borislav (Pria)', gender: 'male' },
    ],
    gtts: 'bg',
    whisper: 'bg',
  },
  {
    code: 'hr-HR',
    iso639: 'hr',
    nameId: 'Bahasa Kroasia',
    nameEn: 'Croatian',
    nativeName: 'Hrvatski',
    countryLabel: 'Kroasia',
    regionGroup: 'europe',
    stt: ['workers-ai', 'gemini', 'container'],
    tts: ['azure', 'container'],
    azureVoices: [
      { name: 'hr-HR-GabrijelaNeural', label: 'Gabrijela (Wanita)', gender: 'female' },
      { name: 'hr-HR-SreckoNeural', label: 'Srecko (Pria)', gender: 'male' },
    ],
    gtts: 'hr',
    whisper: 'hr',
  },
  {
    code: 'sr-RS',
    iso639: 'sr',
    nameId: 'Bahasa Serbia',
    nameEn: 'Serbian',
    nativeName: 'Српски',
    countryLabel: 'Serbia',
    regionGroup: 'europe',
    stt: ['workers-ai', 'gemini', 'container'],
    tts: ['azure', 'container'],
    azureVoices: [
      { name: 'sr-RS-SophieNeural', label: 'Sophie (Wanita)', gender: 'female' },
      { name: 'sr-RS-NicholasNeural', label: 'Nicholas (Pria)', gender: 'male' },
    ],
    gtts: 'sr',
    whisper: 'sr',
  },
  {
    code: 'bs-BA',
    iso639: 'bs',
    nameId: 'Bahasa Bosnia',
    nameEn: 'Bosnian',
    nativeName: 'Bosanski',
    countryLabel: 'Bosnia & Herzegovina',
    regionGroup: 'europe',
    stt: ['workers-ai', 'gemini', 'container'],
    tts: ['azure', 'container'],
    azureVoices: [
      { name: 'bs-BA-VesnaNeural', label: 'Vesna (Wanita)', gender: 'female' },
      { name: 'bs-BA-GoranNeural', label: 'Goran (Pria)', gender: 'male' },
    ],
    gtts: 'bs',
    whisper: 'bs',
  },
  {
    code: 'sl-SI',
    iso639: 'sl',
    nameId: 'Bahasa Slovenia',
    nameEn: 'Slovenian',
    nativeName: 'Slovenščina',
    countryLabel: 'Slovenia',
    regionGroup: 'europe',
    stt: ['workers-ai', 'gemini', 'container'],
    tts: ['azure'],
    azureVoices: [
      { name: 'sl-SI-PetraNeural', label: 'Petra (Wanita)', gender: 'female' },
      { name: 'sl-SI-RokNeural', label: 'Rok (Pria)', gender: 'male' },
    ],
    whisper: 'sl',
  },
  {
    code: 'ca-ES',
    iso639: 'ca',
    nameId: 'Bahasa Katalan',
    nameEn: 'Catalan',
    nativeName: 'Català',
    countryLabel: 'Spanyol (Katalonia)',
    regionGroup: 'europe',
    stt: ['workers-ai', 'gemini', 'container'],
    tts: ['azure', 'container'],
    azureVoices: [
      { name: 'ca-ES-JoanaNeural', label: 'Joana (Wanita)', gender: 'female' },
      { name: 'ca-ES-EnricNeural', label: 'Enric (Pria)', gender: 'male' },
    ],
    gtts: 'ca',
    whisper: 'ca',
  },
  {
    code: 'eu-ES',
    iso639: 'eu',
    nameId: 'Bahasa Basque',
    nameEn: 'Basque',
    nativeName: 'Euskara',
    countryLabel: 'Spanyol · Prancis',
    regionGroup: 'europe',
    stt: ['workers-ai', 'gemini', 'container'],
    tts: ['azure'],
    azureVoices: [
      { name: 'eu-ES-AinhoaNeural', label: 'Ainhoa (Wanita)', gender: 'female' },
      { name: 'eu-ES-AnderNeural', label: 'Ander (Pria)', gender: 'male' },
    ],
    whisper: 'eu',
  },
  {
    code: 'gl-ES',
    iso639: 'gl',
    nameId: 'Bahasa Galisia',
    nameEn: 'Galician',
    nativeName: 'Galego',
    countryLabel: 'Spanyol',
    regionGroup: 'europe',
    stt: ['workers-ai', 'gemini', 'container'],
    tts: ['azure'],
    azureVoices: [
      { name: 'gl-ES-SabelaNeural', label: 'Sabela (Wanita)', gender: 'female' },
      { name: 'gl-ES-RoiNeural', label: 'Roi (Pria)', gender: 'male' },
    ],
    whisper: 'gl',
  },
  {
    code: 'et-EE',
    iso639: 'et',
    nameId: 'Bahasa Estonia',
    nameEn: 'Estonian',
    nativeName: 'Eesti',
    countryLabel: 'Estonia',
    regionGroup: 'europe',
    stt: ['workers-ai', 'gemini', 'container'],
    tts: ['azure', 'container'],
    azureVoices: [
      { name: 'et-EE-AnuNeural', label: 'Anu (Wanita)', gender: 'female' },
      { name: 'et-EE-KertNeural', label: 'Kert (Pria)', gender: 'male' },
    ],
    gtts: 'et',
    whisper: 'et',
  },
  {
    code: 'lv-LV',
    iso639: 'lv',
    nameId: 'Bahasa Latvia',
    nameEn: 'Latvian',
    nativeName: 'Latviešu',
    countryLabel: 'Latvia',
    regionGroup: 'europe',
    stt: ['workers-ai', 'gemini', 'container'],
    tts: ['azure', 'container'],
    azureVoices: [
      { name: 'lv-LV-EveritaNeural', label: 'Everita (Wanita)', gender: 'female' },
      { name: 'lv-LV-NilsNeural', label: 'Nils (Pria)', gender: 'male' },
    ],
    gtts: 'lv',
    whisper: 'lv',
  },
  {
    code: 'lt-LT',
    iso639: 'lt',
    nameId: 'Bahasa Lituania',
    nameEn: 'Lithuanian',
    nativeName: 'Lietuvių',
    countryLabel: 'Lituania',
    regionGroup: 'europe',
    stt: ['workers-ai', 'gemini', 'container'],
    tts: ['azure'],
    azureVoices: [
      { name: 'lt-LT-OnaNeural', label: 'Ona (Wanita)', gender: 'female' },
      { name: 'lt-LT-LeonasNeural', label: 'Leonas (Pria)', gender: 'male' },
    ],
    whisper: 'lt',
  },
  {
    code: 'is-IS',
    iso639: 'is',
    nameId: 'Bahasa Islandia',
    nameEn: 'Icelandic',
    nativeName: 'Íslenska',
    countryLabel: 'Islandia',
    regionGroup: 'europe',
    stt: ['workers-ai', 'gemini', 'container'],
    tts: ['azure', 'container'],
    azureVoices: [
      { name: 'is-IS-GudrunNeural', label: 'Gudrun (Wanita)', gender: 'female' },
      { name: 'is-IS-GunnarNeural', label: 'Gunnar (Pria)', gender: 'male' },
    ],
    gtts: 'is',
    whisper: 'is',
  },
  {
    code: 'sq-AL',
    iso639: 'sq',
    nameId: 'Bahasa Albania',
    nameEn: 'Albanian',
    nativeName: 'Shqip',
    countryLabel: 'Albania',
    regionGroup: 'europe',
    stt: ['workers-ai', 'gemini', 'container'],
    tts: ['azure', 'container'],
    azureVoices: [
      { name: 'sq-AL-AnilaNeural', label: 'Anila (Wanita)', gender: 'female' },
      { name: 'sq-AL-IlirNeural', label: 'Ilir (Pria)', gender: 'male' },
    ],
    gtts: 'sq',
    whisper: 'sq',
  },
  {
    code: 'mk-MK',
    iso639: 'mk',
    nameId: 'Bahasa Makedonia',
    nameEn: 'Macedonian',
    nativeName: 'Македонски',
    countryLabel: 'Makedonia Utara',
    regionGroup: 'europe',
    stt: ['workers-ai', 'gemini', 'container'],
    tts: ['azure'],
    azureVoices: [
      { name: 'mk-MK-MarijaNeural', label: 'Marija (Wanita)', gender: 'female' },
      { name: 'mk-MK-AleksandarNeural', label: 'Aleksandar (Pria)', gender: 'male' },
    ],
    whisper: 'mk',
  },
  {
    code: 'cy-GB',
    iso639: 'cy',
    nameId: 'Bahasa Wales (Welsh)',
    nameEn: 'Welsh',
    nativeName: 'Cymraeg',
    countryLabel: 'Wales (UK)',
    regionGroup: 'europe',
    stt: ['workers-ai', 'gemini', 'container'],
    tts: ['azure'],
    azureVoices: [
      { name: 'cy-GB-NiaNeural', label: 'Nia (Wanita)', gender: 'female' },
      { name: 'cy-GB-AledNeural', label: 'Aled (Pria)', gender: 'male' },
    ],
    whisper: 'cy',
  },
  {
    code: 'ga-IE',
    iso639: 'ga',
    nameId: 'Bahasa Irlandia (Gaelic)',
    nameEn: 'Irish',
    nativeName: 'Gaeilge',
    countryLabel: 'Irlandia',
    regionGroup: 'europe',
    stt: ['gemini'],
    tts: ['azure'],
    azureVoices: [
      { name: 'ga-IE-OrlaNeural', label: 'Orla (Wanita)', gender: 'female' },
      { name: 'ga-IE-ColmNeural', label: 'Colm (Pria)', gender: 'male' },
    ],
  },
  {
    code: 'mt-MT',
    iso639: 'mt',
    nameId: 'Bahasa Malta',
    nameEn: 'Maltese',
    nativeName: 'Malti',
    countryLabel: 'Malta',
    regionGroup: 'europe',
    stt: ['workers-ai', 'gemini', 'container'],
    tts: ['azure'],
    azureVoices: [
      { name: 'mt-MT-GraceNeural', label: 'Grace (Wanita)', gender: 'female' },
      { name: 'mt-MT-JosephNeural', label: 'Joseph (Pria)', gender: 'male' },
    ],
    whisper: 'mt',
  },

  // ── 5. Timur Tengah & Afrika ──────────────────────────────────────────────
  {
    code: 'ar-SA',
    iso639: 'ar',
    nameId: 'Bahasa Arab (Arab Saudi)',
    nameEn: 'Arabic (Saudi Arabia)',
    nativeName: 'العربية (السعودية)',
    countryLabel: 'Arab Saudi',
    regionGroup: 'middle-east-africa',
    rtl: true,
    stt: ['workers-ai', 'gemini', 'container'],
    tts: ['azure', 'gemini', 'container'],
    azureVoices: [
      { name: 'ar-SA-ZariyahNeural', label: 'Zariyah (Wanita)', gender: 'female' },
      { name: 'ar-SA-HamedNeural', label: 'Hamed (Pria)', gender: 'male' },
    ],
    geminiVoice: 'Kore',
    gtts: 'ar',
    whisper: 'ar',
  },
  {
    code: 'ar-EG',
    iso639: 'ar',
    nameId: 'Bahasa Arab (Mesir)',
    nameEn: 'Arabic (Egypt)',
    nativeName: 'العربية (مصر)',
    countryLabel: 'Mesir',
    regionGroup: 'middle-east-africa',
    rtl: true,
    stt: ['workers-ai', 'gemini', 'container'],
    tts: ['azure', 'gemini', 'container'],
    azureVoices: [
      { name: 'ar-EG-SalmaNeural', label: 'Salma (Wanita)', gender: 'female' },
      { name: 'ar-EG-ShakirNeural', label: 'Shakir (Pria)', gender: 'male' },
    ],
    geminiVoice: 'Charon',
    gtts: 'ar',
    whisper: 'ar',
  },
  {
    code: 'ar-AE',
    iso639: 'ar',
    nameId: 'Bahasa Arab (UEA)',
    nameEn: 'Arabic (UAE)',
    nativeName: 'العربية (الإمارات)',
    countryLabel: 'Uni Emirat Arab',
    regionGroup: 'middle-east-africa',
    rtl: true,
    stt: ['workers-ai', 'gemini', 'container'],
    tts: ['azure', 'gemini', 'container'],
    azureVoices: [
      { name: 'ar-AE-FatimaNeural', label: 'Fatima (Wanita)', gender: 'female' },
      { name: 'ar-AE-HamdanNeural', label: 'Hamdan (Pria)', gender: 'male' },
    ],
    geminiVoice: 'Kore',
    gtts: 'ar',
    whisper: 'ar',
  },
  {
    code: 'he-IL',
    iso639: 'he',
    nameId: 'Bahasa Ibrani',
    nameEn: 'Hebrew',
    nativeName: 'עברית',
    countryLabel: 'Israel',
    regionGroup: 'middle-east-africa',
    rtl: true,
    stt: ['workers-ai', 'gemini', 'container'],
    tts: ['azure', 'gemini', 'container'],
    azureVoices: [
      { name: 'he-IL-HilaNeural', label: 'Hila (Wanita)', gender: 'female' },
      { name: 'he-IL-AvriNeural', label: 'Avri (Pria)', gender: 'male' },
    ],
    geminiVoice: 'Kore',
    gtts: 'iw',
    whisper: 'he',
  },
  {
    code: 'fa-IR',
    iso639: 'fa',
    nameId: 'Bahasa Persia (Farsi)',
    nameEn: 'Persian (Farsi)',
    nativeName: 'فارسی',
    countryLabel: 'Iran',
    regionGroup: 'middle-east-africa',
    rtl: true,
    stt: ['workers-ai', 'gemini', 'container'],
    tts: ['azure', 'gemini'],
    azureVoices: [
      { name: 'fa-IR-DilaraNeural', label: 'Dilara (Wanita)', gender: 'female' },
      { name: 'fa-IR-FaridNeural', label: 'Farid (Pria)', gender: 'male' },
    ],
    geminiVoice: 'Aoede',
    whisper: 'fa',
  },
  {
    code: 'ps-AF',
    iso639: 'ps',
    nameId: 'Bahasa Pashto',
    nameEn: 'Pashto',
    nativeName: 'پښتو',
    countryLabel: 'Afganistan · Pakistan',
    regionGroup: 'middle-east-africa',
    rtl: true,
    stt: ['workers-ai', 'gemini', 'container'],
    tts: ['azure'],
    azureVoices: [
      { name: 'ps-AF-LatifaNeural', label: 'Latifa (Wanita)', gender: 'female' },
      { name: 'ps-AF-GulNawazNeural', label: 'GulNawaz (Pria)', gender: 'male' },
    ],
    whisper: 'ps',
  },
  {
    code: 'sw-KE',
    iso639: 'sw',
    nameId: 'Bahasa Swahili',
    nameEn: 'Swahili',
    nativeName: 'Kiswahili',
    countryLabel: 'Kenya · Tanzania',
    regionGroup: 'middle-east-africa',
    stt: ['workers-ai', 'gemini', 'container'],
    tts: ['azure', 'container'],
    azureVoices: [
      { name: 'sw-KE-ZuriNeural', label: 'Zuri (Wanita)', gender: 'female' },
      { name: 'sw-KE-RafikiNeural', label: 'Rafiki (Pria)', gender: 'male' },
    ],
    gtts: 'sw',
    whisper: 'sw',
  },
  {
    code: 'af-ZA',
    iso639: 'af',
    nameId: 'Bahasa Afrikaans',
    nameEn: 'Afrikaans',
    nativeName: 'Afrikaans',
    countryLabel: 'Afrika Selatan',
    regionGroup: 'middle-east-africa',
    stt: ['workers-ai', 'gemini', 'container'],
    tts: ['azure', 'container'],
    azureVoices: [
      { name: 'af-ZA-AdriNeural', label: 'Adri (Wanita)', gender: 'female' },
      { name: 'af-ZA-WillemNeural', label: 'Willem (Pria)', gender: 'male' },
    ],
    gtts: 'af',
    whisper: 'af',
  },
  {
    code: 'am-ET',
    iso639: 'am',
    nameId: 'Bahasa Amharic',
    nameEn: 'Amharic',
    nativeName: 'አማርኛ',
    countryLabel: 'Etiopia',
    regionGroup: 'middle-east-africa',
    stt: ['workers-ai', 'gemini', 'container'],
    tts: ['azure'],
    azureVoices: [
      { name: 'am-ET-MekdesNeural', label: 'Mekdes (Wanita)', gender: 'female' },
      { name: 'am-ET-AmehaNeural', label: 'Ameha (Pria)', gender: 'male' },
    ],
    whisper: 'am',
  },
  {
    code: 'so-SO',
    iso639: 'so',
    nameId: 'Bahasa Somali',
    nameEn: 'Somali',
    nativeName: 'Soomaali',
    countryLabel: 'Somalia',
    regionGroup: 'middle-east-africa',
    stt: ['workers-ai', 'gemini', 'container'],
    tts: ['azure'],
    azureVoices: [
      { name: 'so-SO-UbaxNeural', label: 'Ubax (Wanita)', gender: 'female' },
      { name: 'so-SO-MuuseNeural', label: 'Muuse (Pria)', gender: 'male' },
    ],
    whisper: 'so',
  },
  {
    code: 'zu-ZA',
    iso639: 'zu',
    nameId: 'Bahasa Zulu (TTS Eksklusif)',
    nameEn: 'Zulu (TTS Exclusive)',
    nativeName: 'isiZulu',
    countryLabel: 'Afrika Selatan',
    regionGroup: 'middle-east-africa',
    stt: [],
    tts: ['azure'],
    azureVoices: [
      { name: 'zu-ZA-ThandoNeural', label: 'Thando (Wanita)', gender: 'female' },
      { name: 'zu-ZA-ThembaNeural', label: 'Themba (Pria)', gender: 'male' },
    ],
  },
  {
    code: 'iu-Cans-CA',
    iso639: 'iu',
    nameId: 'Bahasa Inuktitut (TTS Eksklusif)',
    nameEn: 'Inuktitut (TTS Exclusive)',
    nativeName: 'ᐃᓄᒃᑎᑐᑦ',
    countryLabel: 'Kanada Utara',
    regionGroup: 'americas-pacific',
    stt: [],
    tts: ['azure'],
    azureVoices: [
      { name: 'iu-Cans-CA-SiqiniqNeural', label: 'Siqiniq (Wanita)', gender: 'female' },
      { name: 'iu-Cans-CA-TaqqiqNeural', label: 'Taqqiq (Pria)', gender: 'male' },
    ],
  },

  // ── 6. Bahasa Khusus / Klasik / Eksklusif 1 Penyedia (STT-Only & TTS-Only) ─
  {
    code: 'la',
    iso639: 'la',
    nameId: 'Bahasa Latin',
    nameEn: 'Latin',
    nativeName: 'Latina',
    countryLabel: 'Klasik · Vatikan',
    regionGroup: 'classical-other',
    stt: ['workers-ai', 'container', 'gemini'],
    tts: ['container'],
    gtts: 'la',
    whisper: 'la',
  },
  {
    code: 'mi',
    iso639: 'mi',
    nameId: 'Bahasa Maori (STT Saja)',
    nameEn: 'Maori (STT Only)',
    nativeName: 'Te Reo Māori',
    countryLabel: 'Selandia Baru',
    regionGroup: 'americas-pacific',
    stt: ['workers-ai', 'container', 'gemini'],
    tts: [],
    whisper: 'mi',
  },
  {
    code: 'haw',
    iso639: 'haw',
    nameId: 'Bahasa Hawaii (STT Saja)',
    nameEn: 'Hawaiian (STT Only)',
    nativeName: 'ʻŌlelo Hawaiʻi',
    countryLabel: 'Hawaii (AS)',
    regionGroup: 'americas-pacific',
    stt: ['workers-ai', 'container'],
    tts: [],
    whisper: 'haw',
  },
  {
    code: 'bo',
    iso639: 'bo',
    nameId: 'Bahasa Tibet (STT Saja)',
    nameEn: 'Tibetan (STT Only)',
    nativeName: 'བོད་ཡིག',
    countryLabel: 'Tibet · Himalaya',
    regionGroup: 'asia',
    stt: ['workers-ai', 'container'],
    tts: [],
    whisper: 'bo',
  },
  {
    code: 'sa',
    iso639: 'sa',
    nameId: 'Bahasa Sanskerta (STT Saja)',
    nameEn: 'Sanskrit (STT Only)',
    nativeName: 'संस्कृतम्',
    countryLabel: 'India · Klasik',
    regionGroup: 'classical-other',
    stt: ['workers-ai', 'container', 'gemini'],
    tts: [],
    whisper: 'sa',
  },
  {
    code: 'br',
    iso639: 'br',
    nameId: 'Bahasa Breton (STT Saja)',
    nameEn: 'Breton (STT Only)',
    nativeName: 'Brezhoneg',
    countryLabel: 'Prancis (Bretagne)',
    regionGroup: 'europe',
    stt: ['workers-ai', 'container'],
    tts: [],
    whisper: 'br',
  },
  {
    code: 'fo',
    iso639: 'fo',
    nameId: 'Bahasa Faroe (STT Saja)',
    nameEn: 'Faroese (STT Only)',
    nativeName: 'Føroyskt',
    countryLabel: 'Kepulauan Faroe',
    regionGroup: 'europe',
    stt: ['workers-ai', 'container'],
    tts: [],
    whisper: 'fo',
  },
  {
    code: 'oc',
    iso639: 'oc',
    nameId: 'Bahasa Occitan (STT Saja)',
    nameEn: 'Occitan (STT Only)',
    nativeName: 'Occitan',
    countryLabel: 'Prancis Selatan',
    regionGroup: 'europe',
    stt: ['workers-ai', 'container'],
    tts: [],
    whisper: 'oc',
  },
  {
    code: 'yi',
    iso639: 'yi',
    nameId: 'Bahasa Yiddish (STT Saja)',
    nameEn: 'Yiddish (STT Only)',
    nativeName: 'ייִדיש',
    countryLabel: 'Eropa Timur · Global',
    regionGroup: 'classical-other',
    rtl: true,
    stt: ['workers-ai', 'container'],
    tts: [],
    whisper: 'yi',
  },
  {
    code: 'ha',
    iso639: 'ha',
    nameId: 'Bahasa Hausa (STT Saja)',
    nameEn: 'Hausa (STT Only)',
    nativeName: 'Hausa',
    countryLabel: 'Nigeria · Niger',
    regionGroup: 'middle-east-africa',
    stt: ['workers-ai', 'container', 'gemini'],
    tts: [],
    whisper: 'ha',
  },
  {
    code: 'yo',
    iso639: 'yo',
    nameId: 'Bahasa Yoruba (STT Saja)',
    nameEn: 'Yoruba (STT Only)',
    nativeName: 'Yorùbá',
    countryLabel: 'Nigeria · Benin',
    regionGroup: 'middle-east-africa',
    stt: ['workers-ai', 'container', 'gemini'],
    tts: [],
    whisper: 'yo',
  },
  {
    code: 'mg',
    iso639: 'mg',
    nameId: 'Bahasa Malagasi (STT Saja)',
    nameEn: 'Malagasy (STT Only)',
    nativeName: 'Malagasy',
    countryLabel: 'Madagaskar',
    regionGroup: 'middle-east-africa',
    stt: ['workers-ai', 'container'],
    tts: [],
    whisper: 'mg',
  },
  {
    code: 'sn',
    iso639: 'sn',
    nameId: 'Bahasa Shona (STT Saja)',
    nameEn: 'Shona (STT Only)',
    nativeName: 'chiShona',
    countryLabel: 'Zimbabwe',
    regionGroup: 'middle-east-africa',
    stt: ['workers-ai', 'container'],
    tts: [],
    whisper: 'sn',
  },
  {
    code: 'ln',
    iso639: 'ln',
    nameId: 'Bahasa Lingala (STT Saja)',
    nameEn: 'Lingala (STT Only)',
    nativeName: 'Lingála',
    countryLabel: 'Kongo',
    regionGroup: 'middle-east-africa',
    stt: ['workers-ai', 'container'],
    tts: [],
    whisper: 'ln',
  },
  {
    code: 'tt',
    iso639: 'tt',
    nameId: 'Bahasa Tatar (STT Saja)',
    nameEn: 'Tatar (STT Only)',
    nativeName: 'Татар теле',
    countryLabel: 'Tatarstan',
    regionGroup: 'asia',
    stt: ['workers-ai', 'container'],
    tts: [],
    whisper: 'tt',
  },
  {
    code: 'ba',
    iso639: 'ba',
    nameId: 'Bahasa Bashkir (STT Saja)',
    nameEn: 'Bashkir (STT Only)',
    nativeName: 'Башҡорт теле',
    countryLabel: 'Bashkortostan',
    regionGroup: 'asia',
    stt: ['workers-ai', 'container'],
    tts: [],
    whisper: 'ba',
  },
  {
    code: 'tk',
    iso639: 'tk',
    nameId: 'Bahasa Turkmen (STT Saja)',
    nameEn: 'Turkmen (STT Only)',
    nativeName: 'Türkmençe',
    countryLabel: 'Turkmenistan',
    regionGroup: 'asia',
    stt: ['workers-ai', 'container'],
    tts: [],
    whisper: 'tk',
  },
  {
    code: 'tg',
    iso639: 'tg',
    nameId: 'Bahasa Tajik (STT Saja)',
    nameEn: 'Tajik (STT Only)',
    nativeName: 'Тоҷикӣ',
    countryLabel: 'Tajikistan',
    regionGroup: 'asia',
    stt: ['workers-ai', 'container'],
    tts: [],
    whisper: 'tg',
  },
  {
    code: 'sd',
    iso639: 'sd',
    nameId: 'Bahasa Sindhi (STT Saja)',
    nameEn: 'Sindhi (STT Only)',
    nativeName: 'سنڌي',
    countryLabel: 'Pakistan · India',
    regionGroup: 'asia',
    rtl: true,
    stt: ['workers-ai', 'container'],
    tts: [],
    whisper: 'sd',
  },
  {
    code: 'as',
    iso639: 'as',
    nameId: 'Bahasa Assam (STT Saja)',
    nameEn: 'Assamese (STT Only)',
    nativeName: 'অসমীয়া',
    countryLabel: 'India Timur Laut',
    regionGroup: 'asia',
    stt: ['workers-ai', 'container'],
    tts: [],
    whisper: 'as',
  },
  {
    code: 'ht',
    iso639: 'ht',
    nameId: 'Kreol Haiti (STT Saja)',
    nameEn: 'Haitian Creole (STT Only)',
    nativeName: 'Kreyòl ayisyen',
    countryLabel: 'Haiti',
    regionGroup: 'americas-pacific',
    stt: ['workers-ai', 'container', 'gemini'],
    tts: [],
    whisper: 'ht',
  },
  {
    code: 'lb',
    iso639: 'lb',
    nameId: 'Bahasa Luksemburg (STT Saja)',
    nameEn: 'Luxembourgish (STT Only)',
    nativeName: 'Lëtzebuergesch',
    countryLabel: 'Luksemburg',
    regionGroup: 'europe',
    stt: ['workers-ai', 'container'],
    tts: [],
    whisper: 'lb',
  },
  {
    code: 'nn',
    iso639: 'nn',
    nameId: 'Norwegia Nynorsk (STT Saja)',
    nameEn: 'Norwegian Nynorsk (STT Only)',
    nativeName: 'Nynorsk',
    countryLabel: 'Norwegia',
    regionGroup: 'europe',
    stt: ['workers-ai', 'container'],
    tts: [],
    whisper: 'nn',
  },
  {
    code: 'be',
    iso639: 'be',
    nameId: 'Bahasa Belarus (STT Saja)',
    nameEn: 'Belarusian (STT Only)',
    nativeName: 'Беларуская',
    countryLabel: 'Belarus',
    regionGroup: 'europe',
    stt: ['workers-ai', 'container', 'gemini'],
    tts: [],
    whisper: 'be',
  },
  {
    code: 'eo',
    iso639: 'eo',
    nameId: 'Bahasa Esperanto (STT Saja)',
    nameEn: 'Esperanto (STT Only)',
    nativeName: 'Esperanto',
    countryLabel: 'Internasional',
    regionGroup: 'classical-other',
    stt: ['gemini'],
    tts: [],
  },
];

function computeSupportKind(stt: SttProviderId[], tts: TtsProviderId[]): LanguageSupportKind {
  if (stt.length > 0 && tts.length > 0) return 'both';
  if (stt.length > 0) return 'stt-only';
  return 'tts-only';
}

export const GLOBAL_LANGUAGE_CATALOG: ReadonlyArray<LanguageCapabilityEntry> = RAW_LANGUAGE_CATALOG.map((row) => ({
  code: row.code,
  iso639: row.iso639,
  nameId: row.nameId,
  nameEn: row.nameEn,
  nativeName: row.nativeName,
  countryLabel: row.countryLabel,
  regionGroup: row.regionGroup,
  rtl: row.rtl,
  sttProviders: row.stt,
  ttsProviders: row.tts,
  supportKind: computeSupportKind(row.stt, row.tts),
  azureVoices: row.azureVoices || [],
  workersAiTts: row.workersAiTts,
  geminiVoiceDefault: row.geminiVoice || 'Kore',
  gttsLangCode: row.gtts,
  whisperLangCode: row.whisper,
}));

export const LANGUAGE_REGION_LABELS: Record<LanguageRegionGroup, { id: string; en: string }> = {
  nusantara: { id: 'Indonesia & Asia Tenggara', en: 'Indonesia & Southeast Asia' },
  asia: { id: 'Asia Timur, Selatan & Tengah', en: 'East, South & Central Asia' },
  europe: { id: 'Eropa', en: 'Europe' },
  'middle-east-africa': { id: 'Timur Tengah & Afrika', en: 'Middle East & Africa' },
  'americas-pacific': { id: 'Amerika & Pasifik', en: 'Americas & Pacific' },
  'classical-other': { id: 'Klasik & Lainnya', en: 'Classical & Other' },
};

const BY_CODE = new Map<string, LanguageCapabilityEntry>();
const BY_ISO = new Map<string, LanguageCapabilityEntry>();

for (const entry of GLOBAL_LANGUAGE_CATALOG) {
  BY_CODE.set(entry.code.toLowerCase(), entry);
  if (!BY_ISO.has(entry.iso639.toLowerCase())) {
    BY_ISO.set(entry.iso639.toLowerCase(), entry);
  }
}

export function findLanguageEntry(codeOrIso: string | null | undefined): LanguageCapabilityEntry | null {
  const clean = (codeOrIso || '').trim().toLowerCase();
  if (!clean || clean === 'auto') return null;
  const exact = BY_CODE.get(clean);
  if (exact) return exact;
  const short = clean.split('-')[0];
  return BY_ISO.get(short) || null;
}

export function listLanguagesForCapability(
  filter: 'all' | 'stt' | 'tts' | 'both' | 'stt-only' | 'tts-only' = 'all',
  searchQuery = ''
): LanguageCapabilityEntry[] {
  const q = searchQuery.trim().toLowerCase();
  return GLOBAL_LANGUAGE_CATALOG.filter((entry) => {
    if (filter === 'stt' && entry.sttProviders.length === 0) return false;
    if (filter === 'tts' && entry.ttsProviders.length === 0) return false;
    if (filter === 'both' && entry.supportKind !== 'both') return false;
    if (filter === 'stt-only' && entry.supportKind !== 'stt-only') return false;
    if (filter === 'tts-only' && entry.supportKind !== 'tts-only') return false;
    if (!q) return true;
    const hay = `${entry.code} ${entry.iso639} ${entry.nameId} ${entry.nameEn} ${entry.nativeName} ${entry.countryLabel}`.toLowerCase();
    return hay.includes(q);
  });
}

export function getVoicesForLanguage(codeOrIso: string): VoiceOptionSpec[] {
  const entry = findLanguageEntry(codeOrIso) || findLanguageEntry('id-ID')!;
  const out: VoiceOptionSpec[] = [];

  for (const az of entry.azureVoices) {
    out.push({
      id: `azure:${az.name}`,
      label: az.label,
      gender: az.gender,
      provider: 'azure',
      azureVoiceName: az.name,
      geminiVoiceName: az.gender === 'male' ? 'Puck' : 'Kore',
    });
  }

  if (out.length === 0) {
    // Languages without Azure voices (e.g. gTTS-exclusive or Gemini-only) still expose clean Studio voice options
    out.push(
      {
        id: `auto:${entry.code}:female`,
        label: `${entry.nativeName} (Suara Alami 1)`,
        gender: 'female',
        provider: entry.ttsProviders[0] || 'container',
        geminiVoiceName: entry.geminiVoiceDefault || 'Kore',
      },
      {
        id: `auto:${entry.code}:male`,
        label: `${entry.nativeName} (Suara Alami 2)`,
        gender: 'male',
        provider: entry.ttsProviders[0] || 'container',
        geminiVoiceName: 'Puck',
      }
    );
  }

  return out;
}

// ── Health Circuit Breaker (adopted from vzgames workerTtsHealthTracker) ──────

export interface ProviderHealthEntry {
  provider: string;
  consecutiveFailures: number;
  cooldownUntilMs: number;
  lastError: string | null;
}

export class VoiceProviderHealthTracker {
  private readonly state = new Map<string, ProviderHealthEntry>();
  private readonly defaultCooldownMs: number;

  constructor(defaultCooldownMs = 120_000) {
    this.defaultCooldownMs = defaultCooldownMs;
  }

  isHealthy(provider: string, nowMs = Date.now()): boolean {
    const rec = this.state.get(provider);
    if (!rec) return true;
    return nowMs >= rec.cooldownUntilMs;
  }

  recordSuccess(provider: string): void {
    this.state.delete(provider);
  }

  recordFailure(provider: string, errorMessage: string, cooldownOverrideMs?: number, nowMs = Date.now()): void {
    const prev = this.state.get(provider);
    const failures = (prev?.consecutiveFailures || 0) + 1;
    const backoff = Math.min(10 * 60_000, (cooldownOverrideMs ?? this.defaultCooldownMs) * Math.min(4, failures));
    this.state.set(provider, {
      provider,
      consecutiveFailures: failures,
      cooldownUntilMs: nowMs + backoff,
      lastError: errorMessage.slice(0, 180),
    });
  }

  snapshot(nowMs = Date.now()): ProviderHealthEntry[] {
    const list: ProviderHealthEntry[] = [];
    for (const rec of this.state.values()) {
      if (nowMs < rec.cooldownUntilMs) list.push(rec);
    }
    return list;
  }

  reset(): void {
    this.state.clear();
  }
}

// ── Deterministic `if / then / else` Auto-Router Matrix ───────────────────────

export interface SttAvailabilityFlags {
  workersAi: boolean;
  gemini: boolean;
  container: boolean;
}

export interface TtsAvailabilityFlags {
  azure: boolean;
  workersAi: boolean;
  gemini: boolean;
  container: boolean;
}

export interface SttRoutePlan {
  languageCode: string;
  isAutoDetect: boolean;
  routeStrategy:
    | 'large-file-container'
    | 'multi-speaker-codeswitch'
    | 'exclusive-single'
    | 'intersection-fallback'
    | 'unsupported';
  providers: SttProviderId[];
  skippedProviders: Array<{ provider: SttProviderId; reason: string }>;
}

export interface TtsRoutePlan {
  languageCode: string;
  routeStrategy: 'dual-speaker' | 'exclusive-single' | 'intersection-fallback' | 'unsupported';
  providers: TtsProviderId[];
  skippedProviders: Array<{ provider: TtsProviderId; reason: string }>;
}

export const WORKER_DIRECT_STT_MAX_BYTES = 25 * 1024 * 1024; // 25 MB Cloudflare Worker safe cap

/**
 * Deterministic `if / then / else` STT provider planner:
 * - IF audioBytes > 25 MB AND container is available -> route straight to container (`faster-whisper`)
 * - ELSE IF multiSpeakerCodeSwitch is true (1 file with multiple languages & 4+ rapid short-utterance speakers):
 *     prioritize `gemini` (audio-native diarization + per-turn language ID) -> `workers-ai` (Whisper + Llama tagging) -> `container` (VAD chunks)
 * - ELSE evaluate intersection/exclusive language capability × availability × circuit-breaker health
 *   in priority order: `workers-ai` -> `gemini` -> `container`
 */
export function resolveSttProviderPlan(params: {
  languageCode?: string | null;
  audioBytes?: number;
  multiSpeakerCodeSwitch?: boolean;
  availability: SttAvailabilityFlags;
  health?: VoiceProviderHealthTracker;
  nowMs?: number;
}): SttRoutePlan {
  const nowMs = params.nowMs ?? Date.now();
  const isAuto = !params.languageCode || params.languageCode.trim().toLowerCase() === 'auto';
  const entry = isAuto ? null : findLanguageEntry(params.languageCode);
  const skipped: Array<{ provider: SttProviderId; reason: string }> = [];

  const isAvail = (p: SttProviderId) =>
    p === 'workers-ai'
      ? params.availability.workersAi
      : p === 'gemini'
        ? params.availability.gemini
        : params.availability.container;

  const isHealthy = (p: SttProviderId) => !params.health || params.health.isHealthy(`stt:${p}`, nowMs);

  // Rule 1: Large media (>25 MB) routes directly to Self-Hosted Container (`faster-whisper`)
  if ((params.audioBytes || 0) > WORKER_DIRECT_STT_MAX_BYTES) {
    if (isAvail('container') && isHealthy('container')) {
      return {
        languageCode: entry?.code || 'auto',
        isAutoDetect: isAuto,
        routeStrategy: 'large-file-container',
        providers: ['container'],
        skippedProviders: [
          { provider: 'workers-ai', reason: 'exceeds_25mb_worker_limit' },
          { provider: 'gemini', reason: 'exceeds_25mb_inline_limit' },
        ],
      };
    }
  }

  // Rule 2: Multi-speaker (4+) & rapid short-utterance code-switching priority order
  const baseOrder: SttProviderId[] =
    params.multiSpeakerCodeSwitch && isAuto
      ? ['gemini', 'workers-ai', 'container']
      : ['workers-ai', 'gemini', 'container'];

  const capable: SttProviderId[] = [];

  if (isAuto) {
    capable.push(...baseOrder);
  } else if (!entry || entry.sttProviders.length === 0) {
    return {
      languageCode: params.languageCode || 'unknown',
      isAutoDetect: false,
      routeStrategy: 'unsupported',
      providers: [],
      skippedProviders: baseOrder.map((p) => ({ provider: p, reason: 'language_stt_unsupported' })),
    };
  } else {
    for (const p of baseOrder) {
      if (entry.sttProviders.includes(p)) {
        capable.push(p);
      } else {
        skipped.push({ provider: p, reason: 'language_not_supported' });
      }
    }
  }

  // Rule 3: Filter by configured availability & circuit-breaker health
  const eligible: SttProviderId[] = [];
  for (const p of capable) {
    if (!isAvail(p)) {
      skipped.push({ provider: p, reason: 'not_configured' });
      continue;
    }
    if (!isHealthy(p)) {
      skipped.push({ provider: p, reason: 'circuit_cooldown' });
      continue;
    }
    eligible.push(p);
  }

  // If every capable provider is in cooldown, retry the capable configured providers as last-resort
  if (eligible.length === 0) {
    for (const p of capable) {
      if (isAvail(p)) eligible.push(p);
    }
  }

  const strategy =
    eligible.length === 0
      ? 'unsupported'
      : params.multiSpeakerCodeSwitch && isAuto
        ? 'multi-speaker-codeswitch'
        : capable.length === 1
          ? 'exclusive-single'
          : 'intersection-fallback';

  return {
    languageCode: entry?.code || 'auto',
    isAutoDetect: isAuto,
    routeStrategy: strategy,
    providers: eligible,
    skippedProviders: skipped,
  };
}

/**
 * Deterministic `if / then / else` TTS provider planner:
 * - Priority order (single-speaker): `azure` -> `workers-ai` -> `gemini` -> `container`
 * - Priority order (dual-speaker dialog): `gemini` -> `azure` -> `container`
 * - Exclusive 1-provider languages route straight to that single provider.
 * - Multi-provider intersection languages build an ordered failover chain filtered by availability & health.
 */
export function resolveTtsProviderPlan(params: {
  languageCode: string;
  dualSpeaker?: boolean;
  availability: TtsAvailabilityFlags;
  health?: VoiceProviderHealthTracker;
  nowMs?: number;
}): TtsRoutePlan {
  const nowMs = params.nowMs ?? Date.now();
  const entry = findLanguageEntry(params.languageCode);
  const skipped: Array<{ provider: TtsProviderId; reason: string }> = [];

  const baseOrder: TtsProviderId[] = params.dualSpeaker
    ? ['gemini', 'azure', 'container']
    : ['azure', 'workers-ai', 'gemini', 'container'];

  if (!entry || entry.ttsProviders.length === 0) {
    return {
      languageCode: params.languageCode,
      routeStrategy: 'unsupported',
      providers: [],
      skippedProviders: baseOrder.map((p) => ({ provider: p, reason: 'language_tts_unsupported' })),
    };
  }

  const isAvail = (p: TtsProviderId) =>
    p === 'azure'
      ? params.availability.azure
      : p === 'workers-ai'
        ? params.availability.workersAi
        : p === 'gemini'
          ? params.availability.gemini
          : params.availability.container;

  const isHealthy = (p: TtsProviderId) => !params.health || params.health.isHealthy(`tts:${p}`, nowMs);

  const capable: TtsProviderId[] = [];
  for (const p of baseOrder) {
    if (entry.ttsProviders.includes(p)) {
      capable.push(p);
    } else {
      skipped.push({ provider: p, reason: 'language_not_supported' });
    }
  }

  const eligible: TtsProviderId[] = [];
  for (const p of capable) {
    if (!isAvail(p)) {
      skipped.push({ provider: p, reason: 'not_configured' });
      continue;
    }
    if (!isHealthy(p)) {
      skipped.push({ provider: p, reason: 'circuit_cooldown' });
      continue;
    }
    eligible.push(p);
  }

  if (eligible.length === 0) {
    for (const p of capable) {
      if (isAvail(p)) eligible.push(p);
    }
  }

  const strategy =
    eligible.length === 0
      ? 'unsupported'
      : params.dualSpeaker
        ? 'dual-speaker'
        : capable.length === 1
          ? 'exclusive-single'
          : 'intersection-fallback';

  return {
    languageCode: entry.code,
    routeStrategy: strategy,
    providers: eligible,
    skippedProviders: skipped,
  };
}
