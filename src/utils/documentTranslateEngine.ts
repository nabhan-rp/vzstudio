/**
 * 2-Mode Document / PDF Text Translation Engine:
 * - Mode 1 (`free_no_key`): Free text-only translation without any paid API key via `/api/v1/translate`.
 * - Mode 2 (`byok_custom`): Bring Your Own Key (OpenAI-compatible, Gemini, DeepL, or LibreTranslate)
 *   kept strictly in volatile React memory (never persisted to localStorage) with strict HTTPS SSRF validation.
 */
import { buildDocxBytes, buildPdfFromMarkdown } from './documentEngine';

export type TranslateMode = 'free_no_key' | 'byok_custom';
export type ByokProviderPreset = 'openai_compat' | 'gemini' | 'deepl' | 'libretranslate';

export interface TranslateLanguageOption {
  code: string;
  labelId: string;
  labelEn: string;
}

export const TRANSLATE_LANGUAGES: TranslateLanguageOption[] = [
  { code: 'id', labelId: 'Bahasa Indonesia (id)', labelEn: 'Indonesian (id)' },
  { code: 'en', labelId: 'Bahasa Inggris (en)', labelEn: 'English (en)' },
  { code: 'ja', labelId: 'Bahasa Jepang (ja)', labelEn: 'Japanese (ja)' },
  { code: 'ar', labelId: 'Bahasa Arab (ar)', labelEn: 'Arabic (ar)' },
  { code: 'zh-CN', labelId: 'Mandarin Sederhana (zh-CN)', labelEn: 'Chinese Simplified (zh-CN)' },
  { code: 'ko', labelId: 'Bahasa Korea (ko)', labelEn: 'Korean (ko)' },
  { code: 'fr', labelId: 'Bahasa Prancis (fr)', labelEn: 'French (fr)' },
  { code: 'de', labelId: 'Bahasa Jerman (de)', labelEn: 'German (de)' },
  { code: 'es', labelId: 'Bahasa Spanyol (es)', labelEn: 'Spanish (es)' },
  { code: 'ms', labelId: 'Bahasa Melayu (ms)', labelEn: 'Malay (ms)' },
];

export const BYOK_PROVIDER_DEFAULTS: Record<
  ByokProviderPreset,
  { label: string; endpointUrl: string; defaultModel: string }
> = {
  openai_compat: {
    label: 'OpenAI-Compatible (/v1/chat/completions)',
    endpointUrl: 'https://api.openai.com/v1/chat/completions',
    defaultModel: 'gpt-4o-mini',
  },
  gemini: {
    label: 'Google Gemini API (generateContent)',
    endpointUrl: 'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent',
    defaultModel: 'gemini-2.0-flash',
  },
  deepl: {
    label: 'DeepL API (/v2/translate)',
    endpointUrl: 'https://api-free.deepl.com/v2/translate',
    defaultModel: '',
  },
  libretranslate: {
    label: 'LibreTranslate Self-Hosted (/translate)',
    endpointUrl: 'https://libretranslate.com/translate',
    defaultModel: '',
  },
};

/**
 * Splits long document text into paragraph-aware chunks suitable for translation APIs.
 */
export function splitTextIntoTranslationChunks(text: string, maxChars = 1400): string[] {
  const normalized = text.replace(/\r\n/g, '\n').trim();
  if (!normalized) return [];
  const cap = Math.max(200, Math.min(maxChars, 8000));
  const paragraphs = normalized.split(/\n{2,}/);
  const chunks: string[] = [];
  let current = '';

  const flushCurrent = () => {
    if (current.trim()) chunks.push(current.trim());
    current = '';
  };

  for (const para of paragraphs) {
    const trimmed = para.trim();
    if (!trimmed) continue;

    if (trimmed.length > cap) {
      flushCurrent();
      // Split oversized paragraph by sentence/line boundary
      const sentences = trimmed.split(/(?<=[.!?])\s+|\n+/);
      let sub = '';
      for (const s of sentences) {
        if (s.length > cap) {
          if (sub.trim()) chunks.push(sub.trim());
          sub = '';
          for (let i = 0; i < s.length; i += cap) {
            chunks.push(s.slice(i, i + cap).trim());
          }
        } else if ((sub + ' ' + s).trim().length > cap) {
          if (sub.trim()) chunks.push(sub.trim());
          sub = s;
        } else {
          sub = sub ? `${sub} ${s}` : s;
        }
      }
      if (sub.trim()) chunks.push(sub.trim());
      continue;
    }

    if ((current ? `${current}\n\n${trimmed}` : trimmed).length > cap) {
      flushCurrent();
      current = trimmed;
    } else {
      current = current ? `${current}\n\n${trimmed}` : trimmed;
    }
  }
  flushCurrent();
  return chunks;
}

/**
 * Strict SSRF validator for Mode 2 BYOK external endpoint URLs:
 * - Only HTTPS allowed
 * - Rejects localhost, loopback, link-local metadata IPs (169.254.*), RFC1918 private IPs, and IPv6 local literals.
 */
export function validateByokEndpointUrl(rawUrl: string): { ok: true; url: URL } | { ok: false; error: string } {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { ok: false, error: 'URL endpoint BYOK wajib diisi.' };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: 'Format URL endpoint BYOK tidak valid.' };
  }
  if (parsed.protocol !== 'https:') {
    return { ok: false, error: 'Endpoint BYOK wajib menggunakan protokol HTTPS yang aman.' };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: 'URL endpoint tidak boleh menyertakan kredensial user:pass.' };
  }
  const host = parsed.hostname.toLowerCase();
  const forbiddenHosts = new Set([
    'localhost',
    'localhost.localdomain',
    'ip6-localhost',
    'metadata.google.internal',
    'metadata',
  ]);
  if (forbiddenHosts.has(host) || host.endsWith('.local') || host.endsWith('.internal')) {
    return { ok: false, error: `Host internal "${host}" diblokir demi keamanan SSRF.` };
  }
  // IPv6 loopback / private literal check
  if (host.startsWith('[') || host.includes(':')) {
    const bare = host.replace(/^\[|\]$/g, '');
    if (
      bare === '::1' ||
      bare === '::' ||
      bare.startsWith('fc') ||
      bare.startsWith('fd') ||
      bare.startsWith('fe80') ||
      bare.startsWith('::ffff:127.') ||
      bare.startsWith('::ffff:10.') ||
      bare.startsWith('::ffff:169.254.') ||
      bare.startsWith('::ffff:192.168.')
    ) {
      return { ok: false, error: 'Alamat IPv6 lokal/privat diblokir demi keamanan SSRF.' };
    }
  }
  // IPv4 private / loopback / metadata range check
  const ipv4Match = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4Match) {
    const [a, b] = [Number(ipv4Match[1]), Number(ipv4Match[2])];
    if (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127)
    ) {
      return { ok: false, error: `Alamat IP privat/metadata (${host}) diblokir demi keamanan SSRF.` };
    }
  }
  return { ok: true, url: parsed };
}

export interface TranslateDocumentParams {
  text: string;
  sourceLang: string; // 'auto' or ISO code
  targetLang: string;
  mode: TranslateMode;
  byokProvider?: ByokProviderPreset;
  byokEndpointUrl?: string;
  byokApiKey?: string;
  byokModel?: string;
  onChunkProgress?: (done: number, total: number) => void;
  apiBasePath?: string;
}

export async function translateDocumentText(
  params: TranslateDocumentParams
): Promise<{
  translatedText: string;
  chunksProcessed: number;
  engineLabel: string;
}> {
  const chunks = splitTextIntoTranslationChunks(params.text, params.mode === 'free_no_key' ? 950 : 2200);
  if (chunks.length === 0) {
    throw new Error('Tidak ada teks dokumen yang dapat diterjemahkan.');
  }

  if (params.mode === 'byok_custom') {
    const checked = validateByokEndpointUrl(params.byokEndpointUrl || '');
    if (!checked.ok) throw new Error(checked.error);
  }

  const endpoint = params.apiBasePath || '/api/v1/translate';
  const translatedChunks: string[] = [];
  let engineLabel = params.mode === 'free_no_key' ? 'Mesin Gratis Tanpa API Key' : `BYOK (${params.byokProvider || 'custom'})`;

  for (let i = 0; i < chunks.length; i++) {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        text: chunks[i],
        sourceLang: params.sourceLang || 'auto',
        targetLang: params.targetLang,
        mode: params.mode,
        ...(params.mode === 'byok_custom'
          ? {
              byokProvider: params.byokProvider || 'openai_compat',
              byokEndpointUrl: params.byokEndpointUrl,
              byokApiKey: params.byokApiKey || '',
              byokModel: params.byokModel || '',
            }
          : {}),
      }),
    });
    const data = (await res.json().catch(() => ({}))) as {
      translatedText?: string;
      engine?: string;
      error?: string;
    };
    if (!res.ok || !data.translatedText) {
      throw new Error(
        data.error || `Gagal menerjemahkan bagian ${i + 1}/${chunks.length} (HTTP ${res.status}).`
      );
    }
    translatedChunks.push(data.translatedText);
    if (data.engine) engineLabel = data.engine;
    params.onChunkProgress?.(i + 1, chunks.length);
  }

  return {
    translatedText: translatedChunks.join('\n\n'),
    chunksProcessed: chunks.length,
    engineLabel,
  };
}

/**
 * Exports translated text into PDF, DOCX, Markdown, or plain TXT.
 */
export async function exportTranslatedDocument(
  translatedText: string,
  format: 'pdf' | 'docx' | 'md' | 'txt',
  title = 'Dokumen Terjemahan'
): Promise<{ bytes: Uint8Array; mimeType: string; extension: string }> {
  const enc = new TextEncoder();
  if (format === 'txt') {
    return {
      bytes: enc.encode(translatedText),
      mimeType: 'text/plain;charset=utf-8',
      extension: 'txt',
    };
  }
  if (format === 'md') {
    const md = `# ${title}\n\n${translatedText}`;
    return {
      bytes: enc.encode(md),
      mimeType: 'text/markdown;charset=utf-8',
      extension: 'md',
    };
  }
  if (format === 'docx') {
    const bytes = await buildDocxBytes(`# ${title}\n\n${translatedText}`, {
      title,
      author: 'VZ Convert Document Translate',
    });
    return {
      bytes,
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      extension: 'docx',
    };
  }
  const bytes = await buildPdfFromMarkdown(`# ${title}\n\n${translatedText}`, {
    title,
    author: 'VZ Convert Document Translate',
  });
  return {
    bytes,
    mimeType: 'application/pdf',
    extension: 'pdf',
  };
}
