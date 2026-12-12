/**
 * Shared Edge/Node translation handler for `POST /api/v1/translate`.
 * Used by both `server.ts` (Node Express) and `cloudflare/worker-convert.ts` (Cloudflare Workers).
 * - Mode 1 (`free_no_key`): Translates document text via public no-key endpoints (Google GTX free endpoint + MyMemory fallback).
 * - Mode 2 (`byok_custom`): Proxies to user-provided HTTPS endpoint (OpenAI-compatible, Gemini, DeepL, or LibreTranslate)
 *   after strict SSRF validation; NEVER logs or persists the user's API key.
 */
import { validateByokEndpointUrl, type ByokProviderPreset } from './documentTranslateEngine';

export interface ServerTranslateRequest {
  text?: unknown;
  sourceLang?: unknown;
  targetLang?: unknown;
  mode?: unknown;
  byokProvider?: unknown;
  byokEndpointUrl?: unknown;
  byokApiKey?: unknown;
  byokModel?: unknown;
}

export interface ServerTranslateOutcome {
  ok: boolean;
  status: number;
  translatedText?: string;
  engine?: string;
  error?: string;
}

const VALID_LANG_RE = /^[a-zA-Z]{2,3}(?:-[a-zA-Z0-9]{2,4})?$/;

function normalizeLang(raw: unknown, fallback: string): string {
  const s = String(raw || '').trim();
  if (!s || s === 'auto') return fallback;
  return VALID_LANG_RE.test(s) ? s : fallback;
}

async function translateFreeNoKey(text: string, sourceLang: string, targetLang: string): Promise<{ text: string; engine: string }> {
  // Primary free no-key public translation endpoint (Google Translate GTX)
  const gtxUrl = new URL('https://translate.googleapis.com/translate_a/single');
  gtxUrl.searchParams.set('client', 'gtx');
  gtxUrl.searchParams.set('sl', sourceLang || 'auto');
  gtxUrl.searchParams.set('tl', targetLang);
  gtxUrl.searchParams.set('dt', 't');
  gtxUrl.searchParams.set('q', text);

  try {
    const resp = await fetch(gtxUrl.toString(), {
      method: 'GET',
      headers: { Accept: 'application/json' },
    });
    if (resp.ok) {
      const json = (await resp.json()) as unknown[];
      if (Array.isArray(json) && Array.isArray(json[0])) {
        const joined = (json[0] as unknown[])
          .map((seg) => (Array.isArray(seg) && typeof seg[0] === 'string' ? seg[0] : ''))
          .join('');
        if (joined.trim()) {
          return { text: joined.trim(), engine: 'Free Public Translate (GTX · Tanpa API Key)' };
        }
      }
    }
  } catch {
    // Fall through to MyMemory
  }

  // Secondary free no-key fallback (MyMemory public API)
  const srcPair = sourceLang === 'auto' ? 'en' : sourceLang;
  const mmUrl = new URL('https://api.mymemory.translated.net/get');
  mmUrl.searchParams.set('q', text.slice(0, 500));
  mmUrl.searchParams.set('langpair', `${srcPair}|${targetLang}`);
  const mmResp = await fetch(mmUrl.toString(), { headers: { Accept: 'application/json' } });
  if (mmResp.ok) {
    const mmJson = (await mmResp.json()) as { responseData?: { translatedText?: string } };
    const out = mmJson?.responseData?.translatedText?.trim();
    if (out) {
      return { text: out, engine: 'Free Public Translate (MyMemory · Tanpa API Key)' };
    }
  }

  throw new Error('Layanan terjemahan gratis sedang sibuk. Coba lagi sebentar atau gunakan Mode 2 (BYOK).');
}

async function translateWithByok(params: {
  text: string;
  sourceLang: string;
  targetLang: string;
  provider: ByokProviderPreset;
  endpointUrl: string;
  apiKey: string;
  model: string;
}): Promise<{ text: string; engine: string }> {
  const checked = validateByokEndpointUrl(params.endpointUrl);
  if (!checked.ok) {
    throw new Error(checked.error);
  }

  const targetUrl = checked.url;
  const prompt = `Translate the following document text from ${params.sourceLang} to ${params.targetLang}. Preserve line breaks and formatting. Return ONLY the translated text without commentary.\n\n${params.text}`;

  if (params.provider === 'libretranslate') {
    const resp = await fetch(targetUrl.toString(), {
      method: 'POST',
      redirect: 'error',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        q: params.text,
        source: params.sourceLang === 'auto' ? 'auto' : params.sourceLang.split('-')[0],
        target: params.targetLang.split('-')[0],
        format: 'text',
        ...(params.apiKey ? { api_key: params.apiKey } : {}),
      }),
    });
    const data = (await resp.json().catch(() => ({}))) as { translatedText?: string; error?: string };
    if (!resp.ok || !data.translatedText) {
      throw new Error(data.error || `BYOK LibreTranslate gagal (HTTP ${resp.status}).`);
    }
    return { text: data.translatedText, engine: `BYOK LibreTranslate (${targetUrl.hostname})` };
  }

  if (params.provider === 'deepl') {
    if (!params.apiKey) throw new Error('API Key DeepL wajib diisi untuk preset DeepL.');
    const resp = await fetch(targetUrl.toString(), {
      method: 'POST',
      redirect: 'error',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `DeepL-Auth-Key ${params.apiKey}`,
      },
      body: JSON.stringify({
        text: [params.text],
        target_lang: params.targetLang.split('-')[0].toUpperCase(),
        ...(params.sourceLang !== 'auto' ? { source_lang: params.sourceLang.split('-')[0].toUpperCase() } : {}),
      }),
    });
    const data = (await resp.json().catch(() => ({}))) as {
      translations?: Array<{ text?: string }>;
      message?: string;
    };
    const out = data.translations?.[0]?.text;
    if (!resp.ok || !out) {
      throw new Error(data.message || `BYOK DeepL gagal (HTTP ${resp.status}).`);
    }
    return { text: out, engine: `BYOK DeepL (${targetUrl.hostname})` };
  }

  if (params.provider === 'gemini') {
    if (!params.apiKey) throw new Error('API Key Gemini wajib diisi untuk preset Gemini.');
    const urlWithKey = new URL(targetUrl.toString());
    const resp = await fetch(urlWithKey.toString(), {
      method: 'POST',
      redirect: 'error',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': params.apiKey,
      },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
      }),
    });
    const data = (await resp.json().catch(() => ({}))) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      error?: { message?: string };
    };
    const out = data.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('').trim();
    if (!resp.ok || !out) {
      throw new Error(data.error?.message || `BYOK Gemini gagal (HTTP ${resp.status}).`);
    }
    return { text: out, engine: `BYOK Gemini (${params.model || targetUrl.hostname})` };
  }

  // Default: OpenAI-compatible `/v1/chat/completions`
  const resp = await fetch(targetUrl.toString(), {
    method: 'POST',
    redirect: 'error',
    headers: {
      'Content-Type': 'application/json',
      ...(params.apiKey ? { Authorization: `Bearer ${params.apiKey}` } : {}),
    },
    body: JSON.stringify({
      model: params.model || 'gpt-4o-mini',
      temperature: 0.2,
      messages: [
        { role: 'system', content: 'You are a precise document translator. Output only the translated text.' },
        { role: 'user', content: prompt },
      ],
    }),
  });
  const data = (await resp.json().catch(() => ({}))) as {
    choices?: Array<{ message?: { content?: string } }>;
    error?: { message?: string };
  };
  const out = data.choices?.[0]?.message?.content?.trim();
  if (!resp.ok || !out) {
    throw new Error(data.error?.message || `BYOK OpenAI-Compatible gagal (HTTP ${resp.status}).`);
  }
  return { text: out, engine: `BYOK OpenAI-Compat (${targetUrl.hostname})` };
}

export async function handleDocumentTranslateRequest(
  body: ServerTranslateRequest
): Promise<ServerTranslateOutcome> {
  const text = typeof body.text === 'string' ? body.text.trim() : '';
  if (!text) {
    return { ok: false, status: 400, error: 'Teks sumber yang akan diterjemahkan tidak boleh kosong.' };
  }
  if (text.length > 8000) {
    return { ok: false, status: 413, error: 'Panjang potongan teks melebihi batas 8.000 karakter per permintaan.' };
  }

  const sourceLang = normalizeLang(body.sourceLang, 'auto');
  const targetLang = normalizeLang(body.targetLang, 'en');
  const mode = body.mode === 'byok_custom' ? 'byok_custom' : 'free_no_key';

  try {
    if (mode === 'byok_custom') {
      const providerRaw = String(body.byokProvider || 'openai_compat');
      const provider: ByokProviderPreset =
        providerRaw === 'gemini' || providerRaw === 'deepl' || providerRaw === 'libretranslate'
          ? providerRaw
          : 'openai_compat';
      const out = await translateWithByok({
        text,
        sourceLang,
        targetLang,
        provider,
        endpointUrl: String(body.byokEndpointUrl || ''),
        apiKey: String(body.byokApiKey || '').trim(),
        model: String(body.byokModel || '').trim(),
      });
      return { ok: true, status: 200, translatedText: out.text, engine: out.engine };
    }

    const out = await translateFreeNoKey(text, sourceLang, targetLang);
    return { ok: true, status: 200, translatedText: out.text, engine: out.engine };
  } catch (err) {
    return {
      ok: false,
      status: 502,
      error: err instanceof Error ? err.message : 'Terjemahan dokumen gagal diproses.',
    };
  }
}
