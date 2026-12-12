/**
 * Safe API JSON response parser that prevents raw SyntaxError crashes
 * ("Unexpected token '<', \"<!DOCTYPE \"... is not valid JSON") whenever
 * an upstream proxy, CDN, or Worker returns an HTML error page instead of JSON.
 */

export interface ParsedApiJson<T = Record<string, unknown>> {
  ok: boolean;
  status: number;
  data: T | null;
  errorMessage: string | null;
  isHtmlFallback: boolean;
}

export async function parseApiJsonResponse<T = Record<string, unknown>>(
  res: Pick<Response, 'ok' | 'status' | 'headers' | 'text'>,
  lang: 'id' | 'en' = 'id'
): Promise<ParsedApiJson<T>> {
  const rawText = await res.text();
  const trimmed = rawText.trim();
  const contentType = (res.headers.get('content-type') || '').toLowerCase();

  if (trimmed.length > 0 && (contentType.includes('application/json') || trimmed.startsWith('{') || trimmed.startsWith('['))) {
    try {
      const parsed = JSON.parse(trimmed) as T;
      const errField =
        parsed && typeof parsed === 'object' && 'error' in parsed && typeof (parsed as { error?: unknown }).error === 'string'
          ? (parsed as { error: string }).error
          : null;
      return {
        ok: res.ok,
        status: res.status,
        data: parsed,
        errorMessage: res.ok ? null : errField || `HTTP ${res.status}`,
        isHtmlFallback: false,
      };
    } catch {
      // Fall through to structured error message below
    }
  }

  const looksLikeHtml =
    contentType.includes('text/html') ||
    /^<!doctype\s+html/i.test(trimmed) ||
    /^<html/i.test(trimmed);

  const fallbackMessage = looksLikeHtml
    ? lang === 'id'
      ? `Server cloud mengembalikan halaman galat HTML (HTTP ${res.status}) alih-alih JSON. Berkas Anda tidak rusak — layanan backend sedang mengalami kendala sementara.`
      : `Cloud server returned an HTML error page (HTTP ${res.status}) instead of JSON. Your file is not corrupt — the backend service encountered a temporary error.`
    : trimmed.slice(0, 220) ||
      (lang === 'id'
        ? `Respons server tidak valid (HTTP ${res.status}).`
        : `Invalid server response (HTTP ${res.status}).`);

  return {
    ok: false,
    status: res.status,
    data: null,
    errorMessage: fallbackMessage,
    isHtmlFallback: looksLikeHtml,
  };
}
