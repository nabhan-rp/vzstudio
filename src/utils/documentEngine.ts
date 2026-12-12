/**
 * Pure document & PDF conversion engine (Browser + Node + Cloudflare Workers compatible).
 * Supports: Markdown, HTML, TXT, RTF, DOCX (OOXML read/write), ODT (OpenDocument read/write),
 * and real PDF generation/merge/split/rotate/watermark via pdf-lib.
 */
import JSZip from 'jszip';
import { marked } from 'marked';
import { PDFDocument, StandardFonts, degrees, rgb } from 'pdf-lib';
import {
  resolvePdfDimensionsPt,
  type PdfCustomUnit,
} from './advancedOptionsMatrix';
import { escapeXml, unescapeXml } from './tabularEngine';

export interface OfficeDocMetadata {
  title?: string;
  author?: string;
  subject?: string;
  keywords?: string;
  company?: string;
  description?: string;
}

export interface EpubBookMetadata {
  title?: string;
  author?: string;
  language?: string;
  publisher?: string;
  isbn?: string;
  description?: string;
}

export interface PdfBuildMetadataOptions {
  title?: string;
  author?: string;
  subject?: string;
  keywords?: string;
  creator?: string;
  producer?: string;
  pageSize?: PdfPaperSize;
  pdfCustomWidth?: number;
  pdfCustomHeight?: number;
  pdfCustomUnit?: PdfCustomUnit;
  pageOrientation?: 'auto' | 'portrait' | 'landscape';
  watermark?: string;
}

const MAX_ARCHIVE_ENTRIES = 250;
const MAX_ARCHIVE_UNCOMPRESSED_BYTES = 64 * 1024 * 1024; // 64 MB cap

/**
 * Prevents Zip-Slip path traversal & macOS/system junk entries when unpacking ZIP/.vz* archives.
 */
export function sanitizeArchiveEntryPath(rawPath: string): string | null {
  if (!rawPath || typeof rawPath !== 'string') return null;
  if (rawPath.includes('\0')) return null;
  const normalized = rawPath.replace(/\\/g, '/').trim();
  if (!normalized || normalized.startsWith('/') || /^[a-zA-Z]:/.test(normalized)) {
    return null;
  }
  const parts = normalized.split('/').filter((seg) => seg.length > 0 && seg !== '.');
  if (parts.length === 0) return null;
  if (parts.some((seg) => seg === '..')) return null;
  if (parts[0] === '__MACOSX' || parts[parts.length - 1] === '.DS_Store') return null;
  return parts.join('/');
}

export function assertSafeArchiveLimits(entryCount: number, totalUncompressedBytes: number): void {
  if (entryCount > MAX_ARCHIVE_ENTRIES) {
    throw new Error(`Arsip melebihi batas maksimum ${MAX_ARCHIVE_ENTRIES} berkas.`);
  }
  if (totalUncompressedBytes > MAX_ARCHIVE_UNCOMPRESSED_BYTES) {
    throw new Error('Total ukuran ekstraksi arsip melebihi batas keamanan 64 MB.');
  }
}

export function htmlToPlainText(html: string): string {
  const withoutScripts = html
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '');
  const withBreaks = withoutScripts
    .replace(/<\/(p|div|h[1-6]|li|tr|blockquote|section|article)>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<li[^>]*>/gi, '- ')
    .replace(/<[^>]+>/g, '');
  return unescapeXml(withBreaks)
    .replace(/&nbsp;/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function htmlToMarkdown(html: string): string {
  let md = html
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '');
  md = md
    .replace(/<h1[^>]*>([\s\S]*?)<\/h1>/gi, '\n# $1\n\n')
    .replace(/<h2[^>]*>([\s\S]*?)<\/h2>/gi, '\n## $1\n\n')
    .replace(/<h3[^>]*>([\s\S]*?)<\/h3>/gi, '\n### $1\n\n')
    .replace(/<h4[^>]*>([\s\S]*?)<\/h4>/gi, '\n#### $1\n\n')
    .replace(/<(?:strong|b)[^>]*>([\s\S]*?)<\/(?:strong|b)>/gi, '**$1**')
    .replace(/<(?:em|i)[^>]*>([\s\S]*?)<\/(?:em|i)>/gi, '*$1*')
    .replace(/<code[^>]*>([\s\S]*?)<\/code>/gi, '`$1`')
    .replace(/<li[^>]*>([\s\S]*?)<\/li>/gi, '- $1\n')
    .replace(/<blockquote[^>]*>([\s\S]*?)<\/blockquote>/gi, '> $1\n\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n\n')
    .replace(/<[^>]+>/g, '');
  return unescapeXml(md)
    .replace(/&nbsp;/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function markdownToStandaloneHtml(markdown: string, title = 'VZ Convert Document'): string {
  const renderedBody = marked.parse(markdown, { async: false }) as string;
  // Strip raw <script> tags to keep exported standalone HTML safe
  const safeBody = renderedBody.replace(/<script[\s\S]*?<\/script>/gi, '');
  return `<!doctype html>
<html lang="id">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeXml(title)}</title>
  <style>
    body { font-family: 'DM Sans', system-ui, -apple-system, sans-serif; line-height: 1.65; color: #0f172a; max-width: 780px; margin: 36px auto; padding: 0 20px; background: #ffffff; }
    h1, h2, h3 { font-family: 'Plus Jakarta Sans', system-ui, sans-serif; color: #0f172a; margin-top: 1.5em; }
    pre { background: #f8fafc; border: 1px solid #e2e8f0; padding: 12px 14px; border-radius: 8px; overflow-x: auto; }
    code { font-family: 'JetBrains Mono', ui-monospace, monospace; font-size: 0.9em; }
    table { border-collapse: collapse; width: 100%; margin: 16px 0; }
    th, td { border: 1px solid #cbd5e1; padding: 8px 10px; text-align: left; }
    th { background: #f1f5f9; }
    blockquote { border-left: 3px solid #2563eb; margin: 16px 0; padding: 6px 14px; color: #475569; background: #f8fafc; }
  </style>
</head>
<body>
${safeBody}
</body>
</html>`;
}

export function markdownToPlainText(markdown: string): string {
  return markdown
    .replace(/```[\s\S]*?```/g, (m) => m.replace(/```[^\n]*\n?/, '').replace(/```$/, ''))
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/\*\*(.*?)\*\*/g, '$1')
    .replace(/\*(.*?)\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function textToRtf(plainText: string): string {
  const escaped = plainText
    .replace(/\\/g, '\\\\')
    .replace(/\{/g, '\\{')
    .replace(/\}/g, '\\}')
    .replace(/\r?\n/g, '\\par\n');
  return `{\\rtf1\\ansi\\deff0{\\fonttbl{\\f0 Arial;}}\\fs22 ${escaped}}`;
}

export function rtfToPlainText(rtf: string): string {
  return rtf
    .replace(/\{\\[^{}]*\}/g, '')
    .replace(/\\par[d]?/g, '\n')
    .replace(/\\'([0-9a-fA-F]{2})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/\\[a-z]+-?\d*\s?/g, '')
    .replace(/[{}]/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Extracts structured Markdown text from a .docx (OOXML ZIP) binary.
 */
export async function parseDocxToMarkdown(bytes: Uint8Array): Promise<string> {
  const zip = await JSZip.loadAsync(bytes);
  const docFile = zip.file('word/document.xml');
  if (!docFile) {
    throw new Error('Struktur word/document.xml tidak ditemukan pada berkas .docx.');
  }
  const xml = await docFile.async('string');
  const paragraphs: string[] = [];
  const pMatches = Array.from(xml.matchAll(/<w:p\b[^>]*>([\s\S]*?)<\/w:p>/g));

  for (const pm of pMatches) {
    const body = pm[1];
    const styleMatch = body.match(/<w:pStyle\s+w:val="([^"]+)"/);
    const style = styleMatch ? styleMatch[1] : '';
    const textRuns = Array.from(body.matchAll(/<w:t(?:\s+[^>]*)?>([\s\S]*?)<\/w:t>/g)).map((m) =>
      unescapeXml(m[1])
    );
    const line = textRuns.join('').trim();
    if (!line) continue;

    if (/Heading1|Title/i.test(style)) {
      paragraphs.push(`# ${line}`);
    } else if (/Heading2|Subtitle/i.test(style)) {
      paragraphs.push(`## ${line}`);
    } else if (/Heading3/i.test(style)) {
      paragraphs.push(`### ${line}`);
    } else if (body.includes('<w:numPr>')) {
      paragraphs.push(`- ${line}`);
    } else {
      paragraphs.push(line);
    }
  }
  return paragraphs.join('\n\n');
}

/**
 * Builds a valid Microsoft Word (.docx) OOXML package from Markdown/plain text with full Core & App metadata.
 */
export async function buildDocxBytes(
  markdown: string,
  titleOrMeta: string | OfficeDocMetadata = 'VZ Convert Document'
): Promise<Uint8Array> {
  const meta: OfficeDocMetadata =
    typeof titleOrMeta === 'string' ? { title: titleOrMeta } : titleOrMeta || {};
  const title = meta.title?.trim() || 'VZ Convert Document';
  const author = meta.author?.trim() || 'VZ Convert (convert.vz.gay)';
  const nowIso = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');

  const zip = new JSZip();

  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>
  <Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>
</Types>`;

  const rels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>
  <Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/>
</Relationships>`;

  const lines = markdown.split(/\r?\n/);
  const bodyParagraphs = lines
    .map((rawLine) => {
      const line = rawLine.trim();
      if (!line) return '<w:p/>';
      if (line.startsWith('# ')) {
        return `<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:rPr><w:b/><w:sz w:val="36"/></w:rPr><w:t xml:space="preserve">${escapeXml(line.slice(2))}</w:t></w:r></w:p>`;
      }
      if (line.startsWith('## ')) {
        return `<w:p><w:pPr><w:pStyle w:val="Heading2"/></w:pPr><w:r><w:rPr><w:b/><w:sz w:val="28"/></w:rPr><w:t xml:space="preserve">${escapeXml(line.slice(3))}</w:t></w:r></w:p>`;
      }
      if (line.startsWith('### ')) {
        return `<w:p><w:pPr><w:pStyle w:val="Heading3"/></w:pPr><w:r><w:rPr><w:b/><w:sz w:val="24"/></w:rPr><w:t xml:space="preserve">${escapeXml(line.slice(4))}</w:t></w:r></w:p>`;
      }
      const clean = line.replace(/\*\*(.*?)\*\*/g, '$1').replace(/\*(.*?)\*/g, '$1');
      return `<w:p><w:r><w:rPr><w:sz w:val="22"/></w:rPr><w:t xml:space="preserve">${escapeXml(clean)}</w:t></w:r></w:p>`;
    })
    .join('\n    ');

  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    ${bodyParagraphs}
    <w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/></w:sectPr>
  </w:body>
</w:document>`;

  const coreXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
  <dc:title>${escapeXml(title)}</dc:title>
  <dc:creator>${escapeXml(author)}</dc:creator>
  ${meta.subject ? `<dc:subject>${escapeXml(meta.subject)}</dc:subject>` : ''}
  ${meta.keywords ? `<cp:keywords>${escapeXml(meta.keywords)}</cp:keywords>` : ''}
  ${meta.description ? `<dc:description>${escapeXml(meta.description)}</dc:description>` : ''}
  <dcterms:created xsi:type="dcterms:W3CDTF">${nowIso}</dcterms:created>
  <dcterms:modified xsi:type="dcterms:W3CDTF">${nowIso}</dcterms:modified>
</cp:coreProperties>`;

  const appXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties">
  <Application>VZ Convert (convert.vz.gay)</Application>
  ${meta.company ? `<Company>${escapeXml(meta.company)}</Company>` : ''}
</Properties>`;

  zip.file('[Content_Types].xml', contentTypes);
  zip.file('_rels/.rels', rels);
  zip.file('word/document.xml', documentXml);
  zip.file('docProps/core.xml', coreXml);
  zip.file('docProps/app.xml', appXml);

  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

/**
 * Extracts Markdown text from an OpenDocument Text (.odt) archive.
 */
export async function parseOdtToMarkdown(bytes: Uint8Array): Promise<string> {
  const zip = await JSZip.loadAsync(bytes);
  const contentFile = zip.file('content.xml');
  if (!contentFile) {
    throw new Error('Berkas content.xml tidak ditemukan di dalam arsip .odt.');
  }
  const xml = (await contentFile.async('string')).replace(/<text:(?:h|p)\b[^>]*\/>/g, '');
  const blocks: string[] = [];
  const matches = Array.from(xml.matchAll(/<text:(h|p)\b([^>]*)>([\s\S]*?)<\/text:\1>/g));
  for (const m of matches) {
    const tag = m[1];
    const attrs = m[2] || '';
    const inner = unescapeXml(m[3].replace(/<[^>]+>/g, '')).trim();
    if (!inner) continue;
    if (tag === 'h') {
      const levelMatch = attrs.match(/text:outline-level="(\d+)"/);
      const level = Math.min(Math.max(Number(levelMatch?.[1] || 1), 1), 4);
      blocks.push(`${'#'.repeat(level)} ${inner}`);
    } else {
      blocks.push(inner);
    }
  }
  return blocks.join('\n\n');
}

/**
 * Builds an OpenDocument Text (.odt) file compatible with LibreOffice Writer & VZ Docs,
 * including a standards-compliant `meta.xml` registered in `META-INF/manifest.xml`.
 */
export async function buildOdtBytes(
  markdown: string,
  titleOrMeta: string | OfficeDocMetadata = 'VZ Convert Document'
): Promise<Uint8Array> {
  const meta: OfficeDocMetadata =
    typeof titleOrMeta === 'string' ? { title: titleOrMeta } : titleOrMeta || {};
  const title = meta.title?.trim() || 'VZ Convert Document';
  const author = meta.author?.trim() || 'VZ Convert (convert.vz.gay)';
  const nowIso = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');

  const zip = new JSZip();
  zip.file('mimetype', 'application/vnd.oasis.opendocument.text', { compression: 'STORE' });

  const manifest = `<?xml version="1.0" encoding="UTF-8"?>
<manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0" manifest:version="1.2">
  <manifest:file-entry manifest:full-path="/" manifest:media-type="application/vnd.oasis.opendocument.text"/>
  <manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/>
  <manifest:file-entry manifest:full-path="meta.xml" manifest:media-type="text/xml"/>
</manifest:manifest>`;

  const lines = markdown.split(/\r?\n/);
  const nodesXml = lines
    .map((raw) => {
      const line = raw.trim();
      if (!line) return '<text:p/>';
      if (line.startsWith('# ')) {
        return `<text:h text:outline-level="1">${escapeXml(line.slice(2))}</text:h>`;
      }
      if (line.startsWith('## ')) {
        return `<text:h text:outline-level="2">${escapeXml(line.slice(3))}</text:h>`;
      }
      if (line.startsWith('### ')) {
        return `<text:h text:outline-level="3">${escapeXml(line.slice(4))}</text:h>`;
      }
      const clean = line.replace(/\*\*(.*?)\*\*/g, '$1').replace(/\*(.*?)\*/g, '$1');
      return `<text:p>${escapeXml(clean)}</text:p>`;
    })
    .join('\n      ');

  const keywordsXml = (meta.keywords || '')
    .split(/[,;]+/)
    .map((k) => k.trim())
    .filter(Boolean)
    .map((k) => `<meta:keyword>${escapeXml(k)}</meta:keyword>`)
    .join('\n    ');

  const metaXml = `<?xml version="1.0" encoding="UTF-8"?>
<office:document-meta xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:meta="urn:oasis:names:tc:opendocument:xmlns:meta:1.0" office:version="1.2">
  <office:meta>
    <meta:generator>VZ Convert (convert.vz.gay)</meta:generator>
    <dc:title>${escapeXml(title)}</dc:title>
    <meta:initial-creator>${escapeXml(author)}</meta:initial-creator>
    <dc:creator>${escapeXml(author)}</dc:creator>
    ${meta.subject ? `<dc:subject>${escapeXml(meta.subject)}</dc:subject>` : ''}
    ${meta.description ? `<dc:description>${escapeXml(meta.description)}</dc:description>` : ''}
    ${keywordsXml}
    ${meta.company ? `<meta:user-defined meta:name="Company">${escapeXml(meta.company)}</meta:user-defined>` : ''}
    <meta:creation-date>${nowIso}</meta:creation-date>
    <dc:date>${nowIso}</dc:date>
  </office:meta>
</office:document-meta>`;

  const contentXml = `<?xml version="1.0" encoding="UTF-8"?>
<office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:dc="http://purl.org/dc/elements/1.1/" office:version="1.2">
  <office:body>
    <office:text>
      ${nodesXml}
    </office:text>
  </office:body>
</office:document-content>`;

  zip.file('META-INF/manifest.xml', manifest);
  zip.file('meta.xml', metaXml);
  zip.file('content.xml', contentXml);
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

function sanitizePdfWinAnsi(input: string): string {
  // Standard PDF Helvetica font uses WinAnsi encoding; replace unsupported glyphs cleanly
  return input
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\u2022/g, '*')
    .replace(/\u2192/g, '->')
    .replace(/\u2194/g, '<->')
    .replace(/\u00A0/g, ' ')
    .replace(/[^\x20-\x7E\xA0-\xFF\n\r\t]/g, '?');
}

/**
 * Generates a real, multi-page PDF document from Markdown/Text using pdf-lib,
 * supporting standard & custom dimensions (mm/cm/in/ft), orientation, and all 6 PDF Info Dictionary tags.
 */
export async function buildPdfFromMarkdown(
  markdown: string,
  options?: PdfBuildMetadataOptions
): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.create();
  pdfDoc.setTitle(sanitizePdfWinAnsi(options?.title || 'VZ Convert Document'));
  if (options?.author) pdfDoc.setAuthor(sanitizePdfWinAnsi(options.author));
  if (options?.subject) pdfDoc.setSubject(sanitizePdfWinAnsi(options.subject));
  if (options?.keywords) {
    const kwList = options.keywords
      .split(/[,;]+/)
      .map((k) => sanitizePdfWinAnsi(k.trim()))
      .filter(Boolean);
    if (kwList.length > 0) pdfDoc.setKeywords(kwList);
  }
  pdfDoc.setCreator(sanitizePdfWinAnsi(options?.creator || 'VZ Convert — convert.vz.gay'));
  pdfDoc.setProducer(sanitizePdfWinAnsi(options?.producer || 'pdf-lib (vz.gay ecosystem)'));

  const regularFont = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const boldFont = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  const [pageWidth, pageHeight] = resolvePdfDimensionsPt({
    pageSize: options?.pageSize || 'A4',
    customWidth: options?.pdfCustomWidth,
    customHeight: options?.pdfCustomHeight,
    customUnit: options?.pdfCustomUnit,
    orientation: options?.pageOrientation,
  });
  const marginX = Math.min(52, Math.max(16, pageWidth * 0.08));
  const marginTop = Math.min(56, Math.max(20, pageHeight * 0.07));
  const marginBottom = Math.min(52, Math.max(20, pageHeight * 0.06));
  const maxLineWidth = Math.max(40, pageWidth - marginX * 2);

  let page = pdfDoc.addPage([pageWidth, pageHeight]);
  let cursorY = pageHeight - marginTop;

  const ensureSpace = (needed: number) => {
    if (cursorY - needed < marginBottom) {
      page = pdfDoc.addPage([pageWidth, pageHeight]);
      cursorY = pageHeight - marginTop;
    }
  };

  const wrapAndDraw = (text: string, size: number, isBold: boolean, colorRgb: [number, number, number]) => {
    const font = isBold ? boldFont : regularFont;
    const safeText = sanitizePdfWinAnsi(text);
    const words = safeText.split(/\s+/);
    let currentLine = '';

    for (const word of words) {
      const candidate = currentLine ? `${currentLine} ${word}` : word;
      const width = font.widthOfTextAtSize(candidate, size);
      if (width > maxLineWidth && currentLine) {
        ensureSpace(size * 1.45);
        page.drawText(currentLine, {
          x: marginX,
          y: cursorY,
          size,
          font,
          color: rgb(colorRgb[0], colorRgb[1], colorRgb[2]),
        });
        cursorY -= size * 1.45;
        currentLine = word;
      } else {
        currentLine = candidate;
      }
    }
    if (currentLine) {
      ensureSpace(size * 1.45);
      page.drawText(currentLine, {
        x: marginX,
        y: cursorY,
        size,
        font,
        color: rgb(colorRgb[0], colorRgb[1], colorRgb[2]),
      });
      cursorY -= size * 1.45;
    }
  };

  const lines = markdown.split(/\r?\n/);
  for (const raw of lines) {
    const trimmed = raw.trim();
    if (!trimmed) {
      cursorY -= 8;
      continue;
    }
    if (trimmed.startsWith('# ')) {
      cursorY -= 6;
      wrapAndDraw(trimmed.slice(2), 18, true, [0.06, 0.09, 0.16]);
      cursorY -= 4;
    } else if (trimmed.startsWith('## ')) {
      cursorY -= 5;
      wrapAndDraw(trimmed.slice(3), 14, true, [0.12, 0.25, 0.68]);
      cursorY -= 3;
    } else if (trimmed.startsWith('### ')) {
      cursorY -= 4;
      wrapAndDraw(trimmed.slice(4), 12, true, [0.15, 0.2, 0.28]);
      cursorY -= 2;
    } else {
      const cleaned = markdownToPlainText(trimmed);
      wrapAndDraw(cleaned, 10.5, false, [0.15, 0.19, 0.25]);
    }
  }

  // Footer & optional diagonal watermark on every page
  const pages = pdfDoc.getPages();
  pages.forEach((p, idx) => {
    const footer = `VZ Convert (convert.vz.gay) · Halaman ${idx + 1} / ${pages.length}`;
    p.drawText(sanitizePdfWinAnsi(footer), {
      x: marginX,
      y: 24,
      size: 8.5,
      font: regularFont,
      color: rgb(0.45, 0.5, 0.58),
    });

    if (options?.watermark && options.watermark.trim()) {
      p.drawText(sanitizePdfWinAnsi(options.watermark.trim()), {
        x: pageWidth * 0.2,
        y: pageHeight * 0.45,
        size: 36,
        font: boldFont,
        color: rgb(0.82, 0.85, 0.9),
        rotate: degrees(35),
        opacity: 0.35,
      });
    }
  });

  return pdfDoc.save();
}

function decodePdfHexLiteral(hex: string): string {
  const clean = hex.replace(/\s+/g, '');
  const out: number[] = [];
  for (let i = 0; i + 1 < clean.length; i += 2) {
    const code = parseInt(clean.slice(i, i + 2), 16);
    if (Number.isFinite(code) && code >= 32 && code <= 126) {
      out.push(code);
    } else if (code === 9 || code === 10 || code === 13) {
      out.push(32);
    }
  }
  return String.fromCharCode(...out).trim();
}

async function tryInflateFlateStream(rawBytes: Uint8Array): Promise<string | null> {
  if (typeof DecompressionStream === 'undefined') return null;
  try {
    const ds = new DecompressionStream('deflate');
    const blob = new Blob([rawBytes as unknown as BlobPart]);
    const decompressedStream = blob.stream().pipeThrough(ds);
    const ab = await new Response(decompressedStream).arrayBuffer();
    return new TextDecoder('latin1').decode(new Uint8Array(ab));
  } catch {
    return null;
  }
}

function collectPdfTextOperators(streamText: string, bucket: string[]): void {
  const regex = /(?:\(([\x20-\x7E\\]{2,220})\)|<([0-9A-Fa-f\s]{4,440})>)\s*Tj/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(streamText)) !== null) {
    if (match[1]) {
      const lit = match[1].replace(/\\([()\\])/g, '$1').trim();
      if (lit) bucket.push(lit);
    } else if (match[2]) {
      const hexDecoded = decodePdfHexLiteral(match[2]);
      if (hexDecoded) bucket.push(hexDecoded);
    }
    if (bucket.length >= 160) break;
  }
}

/**
 * Lightweight PDF text metadata & content string extractor for browser/edge preview.
 */
export async function extractPdfSummary(bytes: Uint8Array): Promise<{
  pageCount: number;
  title: string;
  author: string;
  extractedText: string;
}> {
  const pdfDoc = await PDFDocument.load(bytes, { ignoreEncryption: true });
  const title = pdfDoc.getTitle() || 'Untitled PDF';
  const author = pdfDoc.getAuthor() || 'Unknown';
  const pageCount = pdfDoc.getPageCount();

  const literalMatches: string[] = [];

  // 1. Best-effort lightweight ASCII & Hex literal extraction from uncompressed streams
  const rawLatin = new TextDecoder('latin1').decode(bytes);
  collectPdfTextOperators(rawLatin, literalMatches);

  // 2. Also inspect FlateDecode streams inside pdfDoc context (e.g. pdf-lib generated PDFs)
  if (literalMatches.length === 0) {
    try {
      const entries = pdfDoc.context.enumerateIndirectObjects();
      for (const [, obj] of entries) {
        const anyObj = obj as { contents?: Uint8Array; dict?: { entries?: () => Iterable<[unknown, unknown]> } };
        if (anyObj && anyObj.contents instanceof Uint8Array && anyObj.contents.byteLength > 0) {
          const inflated = await tryInflateFlateStream(anyObj.contents);
          if (inflated) {
            collectPdfTextOperators(inflated, literalMatches);
            if (literalMatches.length >= 160) break;
          }
        }
      }
    } catch {
      // Fallback gracefully if stream enumeration or decompression is unavailable
    }
  }

  const extractedText =
    literalMatches.length > 0
      ? literalMatches.join('\n')
      : `[Dokumen PDF: ${title} · ${pageCount} halaman. Ekstraksi teks kompleks & OCR penuh diproses melalui Cloudflare Containers (Poppler/LibreOffice).]`;

  return { pageCount, title, author, extractedText };
}

/**
 * PDF Studio: Merge multiple PDFs into one PDF.
 */
export async function mergePdfDocuments(pdfBuffers: Uint8Array[]): Promise<{
  bytes: Uint8Array;
  pageCount: number;
}> {
  if (pdfBuffers.length === 0) throw new Error('Minimal 1 berkas PDF diperlukan untuk penggabungan.');
  const merged = await PDFDocument.create();
  merged.setCreator('VZ Convert PDF Studio — convert.vz.gay');
  for (const buf of pdfBuffers) {
    const src = await PDFDocument.load(buf);
    const copied = await merged.copyPages(src, src.getPageIndices());
    copied.forEach((p) => merged.addPage(p));
  }
  const bytes = await merged.save();
  return { bytes, pageCount: merged.getPageCount() };
}

/**
 * PDF Studio: Split a PDF by 1-indexed page range (e.g. "1-2, 4").
 */
export async function splitPdfDocument(
  pdfBytes: Uint8Array,
  rangeSpec: string
): Promise<{ bytes: Uint8Array; pageCount: number; selectedPages: number[] }> {
  const src = await PDFDocument.load(pdfBytes);
  const total = src.getPageCount();
  const indices = new Set<number>();

  const parts = rangeSpec
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);

  for (const part of parts) {
    if (part.includes('-')) {
      const [aRaw, bRaw] = part.split('-').map((n) => Number(n.trim()));
      if (!Number.isFinite(aRaw) || !Number.isFinite(bRaw)) continue;
      const start = Math.max(1, Math.min(aRaw, bRaw));
      const end = Math.min(total, Math.max(aRaw, bRaw));
      for (let i = start; i <= end; i++) indices.add(i - 1);
    } else {
      const num = Number(part);
      if (Number.isFinite(num) && num >= 1 && num <= total) {
        indices.add(num - 1);
      }
    }
  }

  const ordered = Array.from(indices).sort((a, b) => a - b);
  if (ordered.length === 0) {
    throw new Error(`Rentang halaman "${rangeSpec}" tidak valid (total halaman: ${total}).`);
  }

  const out = await PDFDocument.create();
  const pages = await out.copyPages(src, ordered);
  pages.forEach((p) => out.addPage(p));
  return {
    bytes: await out.save(),
    pageCount: out.getPageCount(),
    selectedPages: ordered.map((i) => i + 1),
  };
}

/**
 * PDF Studio: Rotate all pages and/or apply diagonal watermark text.
 */
export async function transformPdfDocument(
  pdfBytes: Uint8Array,
  opts: { rotateDeg?: 0 | 90 | 180 | 270; watermarkText?: string }
): Promise<{ bytes: Uint8Array; pageCount: number }> {
  const pdfDoc = await PDFDocument.load(pdfBytes);
  const boldFont = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const pages = pdfDoc.getPages();

  for (const p of pages) {
    if (opts.rotateDeg) {
      const current = p.getRotation().angle;
      p.setRotation(degrees((current + opts.rotateDeg) % 360));
    }
    if (opts.watermarkText && opts.watermarkText.trim()) {
      const { width, height } = p.getSize();
      p.drawText(sanitizePdfWinAnsi(opts.watermarkText.trim()), {
        x: width * 0.16,
        y: height * 0.45,
        size: 38,
        font: boldFont,
        color: rgb(0.15, 0.38, 0.92),
        rotate: degrees(32),
        opacity: 0.24,
      });
    }
  }

  return { bytes: await pdfDoc.save(), pageCount: pages.length };
}

/**
 * PDF Studio / Converter: Embed one or more PNG/JPG images into a PDF document with custom page size & full Info metadata.
 */
export async function imagesToPdfDocument(
  images: Array<{ bytes: Uint8Array; format: 'png' | 'jpg'; name: string }>,
  options?: PdfBuildMetadataOptions
): Promise<{ bytes: Uint8Array; pageCount: number }> {
  if (images.length === 0) throw new Error('Minimal 1 gambar diperlukan untuk membuat PDF.');
  const pdfDoc = await PDFDocument.create();
  if (options?.title) pdfDoc.setTitle(sanitizePdfWinAnsi(options.title));
  if (options?.author) pdfDoc.setAuthor(sanitizePdfWinAnsi(options.author));
  if (options?.subject) pdfDoc.setSubject(sanitizePdfWinAnsi(options.subject));
  if (options?.keywords) {
    const kwList = options.keywords
      .split(/[,;]+/)
      .map((k) => sanitizePdfWinAnsi(k.trim()))
      .filter(Boolean);
    if (kwList.length > 0) pdfDoc.setKeywords(kwList);
  }
  pdfDoc.setCreator(sanitizePdfWinAnsi(options?.creator || 'VZ Convert — convert.vz.gay'));
  pdfDoc.setProducer(sanitizePdfWinAnsi(options?.producer || 'pdf-lib (vz.gay ecosystem)'));

  const [baseW, baseH] = resolvePdfDimensionsPt({
    pageSize: options?.pageSize || 'A4',
    customWidth: options?.pdfCustomWidth,
    customHeight: options?.pdfCustomHeight,
    customUnit: options?.pdfCustomUnit,
    orientation: options?.pageOrientation,
  });

  for (const img of images) {
    const embedded =
      img.format === 'png'
        ? await pdfDoc.embedPng(img.bytes)
        : await pdfDoc.embedJpg(img.bytes);
    const autoLandscape =
      options?.pageOrientation === 'auto' && embedded.width > embedded.height && baseW < baseH;
    const pageWidth = autoLandscape ? baseH : baseW;
    const pageHeight = autoLandscape ? baseW : baseH;
    const margin = Math.min(36, Math.min(pageWidth, pageHeight) * 0.08);
    const maxW = Math.max(20, pageWidth - margin * 2);
    const maxH = Math.max(20, pageHeight - margin * 2);
    const scale = Math.min(maxW / embedded.width, maxH / embedded.height, 1);
    const drawW = embedded.width * scale;
    const drawH = embedded.height * scale;

    const page = pdfDoc.addPage([pageWidth, pageHeight]);
    page.drawImage(embedded, {
      x: (pageWidth - drawW) / 2,
      y: (pageHeight - drawH) / 2,
      width: drawW,
      height: drawH,
    });
  }

  return { bytes: await pdfDoc.save(), pageCount: pdfDoc.getPageCount() };
}

/**
 * Extracts structured slide text from an OOXML PowerPoint (.pptx) archive.
 * Reads ppt/slides/slide*.xml in numerical slide order and extracts DrawingML <a:t> runs.
 */
export async function parsePptxToMarkdown(
  bytes: Uint8Array,
  options?: { ocrEnabled?: boolean; ocrLanguage?: string }
): Promise<{ markdown: string; slideCount: number }> {
  const zip = await JSZip.loadAsync(bytes);
  const slidePaths = Object.keys(zip.files)
    .filter((name) => /^ppt\/slides\/slide\d+\.xml$/i.test(name))
    .sort((a, b) => {
      const na = Number(a.match(/slide(\d+)\.xml/i)?.[1] || 0);
      const nb = Number(b.match(/slide(\d+)\.xml/i)?.[1] || 0);
      return na - nb;
    });

  if (slidePaths.length === 0) {
    throw new Error('Tidak ditemukan berkas slide (ppt/slides/slide*.xml) di dalam arsip .pptx.');
  }

  const sections: string[] = [];
  if (options?.ocrEnabled) {
    sections.push(
      `> Mode OCR aktif (${options.ocrLanguage || 'ind+eng'}): lapisan teks slide diekstrak langsung; gambar raster di dalam slide diproses lewat Tier 2 Tesseract OCR pada Cloudflare Container.`
    );
  }

  for (let i = 0; i < slidePaths.length; i++) {
    const entry = zip.file(slidePaths[i]);
    if (!entry) continue;
    const xml = await entry.async('string');
    const paragraphs = Array.from(xml.matchAll(/<a:p\b[^>]*>([\s\S]*?)<\/a:p>/g))
      .map((m) =>
        Array.from(m[1].matchAll(/<a:t[^>]*>([\s\S]*?)<\/a:t>/g))
          .map((t) => unescapeXml(t[1]))
          .join('')
          .trim()
      )
      .filter(Boolean);

    const slideBody =
      paragraphs.length > 0
        ? paragraphs.join('\n\n')
        : '_Slide berisi objek visual/gambar (aktifkan OCR untuk mengekstrak teks dari gambar slide)._';
    sections.push(`## Slide ${i + 1}\n\n${slideBody}`);
  }

  return {
    markdown: sections.join('\n\n'),
    slideCount: slidePaths.length,
  };
}

/**
 * Generates a valid minimal OOXML PowerPoint (.pptx) archive for testing slide extraction & OCR flows.
 */
export async function buildSamplePptxBytes(
  title: string,
  slides: Array<{ heading: string; bullets: string[] }>
): Promise<Uint8Array> {
  const zip = new JSZip();

  const slideContentTypes = slides
    .map(
      (_, i) =>
        `  <Override PartName="/ppt/slides/slide${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`
    )
    .join('\n');

  zip.file(
    '[Content_Types].xml',
    `<?xml version="1.0" encoding="UTF-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>
${slideContentTypes}
</Types>`
  );

  zip.file(
    '_rels/.rels',
    `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="ppt/presentation.xml"/>
</Relationships>`
  );

  zip.file(
    'ppt/presentation.xml',
    `<?xml version="1.0" encoding="UTF-8"?>
<p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:sldIdLst>${slides.map((_, i) => `<p:sldId id="${256 + i}"/>`).join('')}</p:sldIdLst>
</p:presentation>`
  );

  slides.forEach((slide, idx) => {
    const paragraphsXml = [
      `<a:p><a:r><a:t>${escapeXml(slide.heading)}</a:t></a:r></a:p>`,
      ...slide.bullets.map((b) => `<a:p><a:r><a:t>- ${escapeXml(b)}</a:t></a:r></a:p>`),
    ].join('\n');

    zip.file(
      `ppt/slides/slide${idx + 1}.xml`,
      `<?xml version="1.0" encoding="UTF-8"?>
<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:cSld>
    <p:spTree>
      <p:sp>
        <p:txBody>
          <a:bodyPr/>
          <a:lstStyle/>
          ${paragraphsXml}
        </p:txBody>
      </p:sp>
    </p:spTree>
  </p:cSld>
</p:sld>`
    );
  });

  zip.file('docProps/core.xml', `<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${escapeXml(title)}</dc:title></cp:coreProperties>`);

  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

/**
 * Extracts chapter text safely from an EPUB (.epub) archive with Anti-Zip-Slip validation.
 */
export async function parseEpubToMarkdown(bytes: Uint8Array): Promise<string> {
  const zip = await JSZip.loadAsync(bytes);
  const htmlFiles = Object.values(zip.files)
    .filter((f) => !f.dir && /\.(x?html?|htm)$/i.test(f.name))
    .sort((a, b) => a.name.localeCompare(b.name));

  assertSafeArchiveLimits(htmlFiles.length, bytes.byteLength);
  const parts: string[] = [];
  for (const file of htmlFiles.slice(0, 60)) {
    const safePath = sanitizeArchiveEntryPath(file.name);
    if (!safePath) continue;
    const rawHtml = await file.async('string');
    const md = htmlToMarkdown(rawHtml).trim();
    if (md) parts.push(md);
  }
  if (parts.length === 0) {
    throw new Error('Tidak ada bab HTML/XHTML yang dapat diekstrak dari berkas .epub.');
  }
  return parts.join('\n\n---\n\n');
}

/**
 * Builds a valid EPUB 3.0 archive (.epub) from Markdown text with full Dublin Core metadata,
 * ready for e-readers and VZ Library.
 */
export async function buildEpubBytes(
  markdown: string,
  titleOrMeta: string | EpubBookMetadata = 'VZ Convert Document',
  legacyAuthor = 'VZ Convert (convert.vz.gay)'
): Promise<Uint8Array> {
  const meta: EpubBookMetadata =
    typeof titleOrMeta === 'string'
      ? { title: titleOrMeta, author: legacyAuthor }
      : titleOrMeta || {};
  const title = meta.title?.trim() || 'VZ Convert Document';
  const author = meta.author?.trim() || 'VZ Convert (convert.vz.gay)';
  const language = (meta.language || 'id').trim();
  const publisher = meta.publisher?.trim();
  const isbn = meta.isbn?.trim();
  const description = meta.description?.trim();

  const zip = new JSZip();
  zip.file('mimetype', 'application/epub+zip', { compression: 'STORE' });

  zip.file(
    'META-INF/container.xml',
    `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`
  );

  const renderedBody = (marked.parse(markdown, { async: false }) as string)
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<(br|hr|img)\b([^>]*?)(?<!\/)>/gi, '<$1$2 />');

  const safeTitle = escapeXml(title);
  const safeAuthor = escapeXml(author);
  const safeLang = escapeXml(language);
  const modifiedIso = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
  const bookId = isbn ? `urn:isbn:${isbn.replace(/\s+/g, '')}` : `urn:vzconvert:${Date.now()}`;

  zip.file(
    'OEBPS/content.opf',
    `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="bookid">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="bookid">${escapeXml(bookId)}</dc:identifier>
    <dc:title>${safeTitle}</dc:title>
    <dc:creator>${safeAuthor}</dc:creator>
    <dc:language>${safeLang}</dc:language>
    ${publisher ? `<dc:publisher>${escapeXml(publisher)}</dc:publisher>` : ''}
    ${description ? `<dc:description>${escapeXml(description)}</dc:description>` : ''}
    <meta property="dcterms:modified">${modifiedIso}</meta>
  </metadata>
  <manifest>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
    <item id="chapter1" href="chapter1.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine>
    <itemref idref="chapter1"/>
  </spine>
</package>`
  );

  zip.file(
    'OEBPS/nav.xhtml',
    `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" lang="${safeLang}">
<head><meta charset="utf-8" /><title>${safeTitle}</title></head>
<body>
  <nav epub:type="toc" id="toc">
    <h1>${safeTitle}</h1>
    <ol><li><a href="chapter1.xhtml">${safeTitle}</a></li></ol>
  </nav>
</body>
</html>`
  );

  zip.file(
    'OEBPS/chapter1.xhtml',
    `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" lang="${safeLang}">
<head>
  <meta charset="utf-8" />
  <title>${safeTitle}</title>
  <style>
    body { font-family: Georgia, serif; line-height: 1.65; color: #0f172a; margin: 1.5em; }
    h1, h2, h3 { font-family: sans-serif; color: #0f172a; }
    pre, code { font-family: monospace; background: #f8fafc; }
    table { border-collapse: collapse; width: 100%; margin: 1em 0; }
    th, td { border: 1px solid #cbd5e1; padding: 6px 8px; }
  </style>
</head>
<body>
${renderedBody}
</body>
</html>`
  );

  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

export interface ClassicPdfMetadata {
  title: string;
  author: string;
  subject: string;
  keywords: string;
  creator: string;
  producer: string;
  pageCount: number;
}

export type PdfPaperSize = 'A4' | 'Letter' | 'Legal' | 'A3' | 'A5' | 'F4' | 'custom';

export const PDF_PAPER_DIMENSIONS_PT: Record<Exclude<PdfPaperSize, 'custom'>, [number, number]> = {
  A4: [595.28, 841.89],
  Letter: [612, 792],
  Legal: [612, 1008],
  A3: [841.89, 1190.55],
  A5: [419.53, 595.28],
  F4: [612, 936],
};

/**
 * Reads classic PDF Info Dictionary metadata (Title, Author, Subject, Keywords, Creator, Producer)
 * just like classic Windows/SourceForge PDF metadata editors (BeCyPDFMetaEdit / PDFInfoGUI).
 */
export async function readPdfMetadata(pdfBytes: Uint8Array): Promise<ClassicPdfMetadata> {
  const doc = await PDFDocument.load(pdfBytes, { ignoreEncryption: true, updateMetadata: false });
  return {
    title: doc.getTitle() || '',
    author: doc.getAuthor() || '',
    subject: doc.getSubject() || '',
    keywords: doc.getKeywords() || '',
    creator: doc.getCreator() || '',
    producer: doc.getProducer() || '',
    pageCount: doc.getPageCount(),
  };
}

/**
 * Updates classic PDF Info Dictionary metadata in-place locally without re-encoding page content.
 */
export async function editPdfMetadata(
  pdfBytes: Uint8Array,
  meta: Partial<Omit<ClassicPdfMetadata, 'pageCount'>>
): Promise<{ bytes: Uint8Array; pageCount: number }> {
  const doc = await PDFDocument.load(pdfBytes, { ignoreEncryption: true, updateMetadata: false });
  if (meta.title !== undefined) doc.setTitle(meta.title);
  if (meta.author !== undefined) doc.setAuthor(meta.author);
  if (meta.subject !== undefined) doc.setSubject(meta.subject);
  if (meta.keywords !== undefined) {
    const kwList = meta.keywords
      .split(/[,;]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    doc.setKeywords(kwList);
  }
  if (meta.creator !== undefined) doc.setCreator(meta.creator);
  if (meta.producer !== undefined) doc.setProducer(meta.producer);
  doc.setModificationDate(new Date());
  const outBytes = await doc.save({ useObjectStreams: true });
  return { bytes: new Uint8Array(outBytes), pageCount: doc.getPageCount() };
}

/**
 * Resizes and centers every page of a PDF onto a standard or custom paper size (A4..F4 or custom mm/cm/in/ft).
 */
export async function resizePdfPages(
  pdfBytes: Uint8Array,
  pageSize: PdfPaperSize = 'A4',
  orientation: 'auto' | 'portrait' | 'landscape' = 'auto',
  customDims?: { width?: number; height?: number; unit?: PdfCustomUnit }
): Promise<{ bytes: Uint8Array; pageCount: number }> {
  const srcDoc = await PDFDocument.load(pdfBytes, { ignoreEncryption: true });
  const dstDoc = await PDFDocument.create();
  const [baseW, baseH] = resolvePdfDimensionsPt({
    pageSize,
    customWidth: customDims?.width,
    customHeight: customDims?.height,
    customUnit: customDims?.unit,
    orientation: 'auto',
  });
  const pageIndices = srcDoc.getPageIndices();
  const embeddedPages = await dstDoc.embedPages(srcDoc.getPages());

  for (let i = 0; i < pageIndices.length; i++) {
    const emb = embeddedPages[i];
    const srcIsLandscape = emb.width > emb.height;
    const useLandscape =
      orientation === 'landscape' || (orientation === 'auto' && pageSize !== 'custom' && srcIsLandscape);
    const targetW = useLandscape && baseW < baseH ? baseH : orientation === 'portrait' && baseW > baseH ? baseH : baseW;
    const targetH = useLandscape && baseW < baseH ? baseW : orientation === 'portrait' && baseW > baseH ? baseW : baseH;
    const page = dstDoc.addPage([targetW, targetH]);
    const scale = Math.min(targetW / Math.max(1, emb.width), targetH / Math.max(1, emb.height));
    const drawW = emb.width * scale;
    const drawH = emb.height * scale;
    page.drawPage(emb, {
      x: (targetW - drawW) / 2,
      y: (targetH - drawH) / 2,
      width: drawW,
      height: drawH,
    });
  }

  const outBytes = await dstDoc.save({ useObjectStreams: true });
  return { bytes: new Uint8Array(outBytes), pageCount: dstDoc.getPageCount() };
}

/**
 * Reorders or deletes pages according to a 1-indexed sequence string (e.g. "2, 1, 4-5").
 */
export async function reorderOrDeletePdfPages(
  pdfBytes: Uint8Array,
  orderSpec: string
): Promise<{ bytes: Uint8Array; pageCount: number; selectedPages: number[] }> {
  const srcDoc = await PDFDocument.load(pdfBytes, { ignoreEncryption: true });
  const total = srcDoc.getPageCount();
  const selected: number[] = [];

  for (const rawPart of orderSpec.split(',')) {
    const part = rawPart.trim();
    if (!part) continue;
    const rangeMatch = part.match(/^(\d+)\s*-\s*(\d+)$/);
    if (rangeMatch) {
      const a = Math.max(1, Math.min(total, Number(rangeMatch[1])));
      const b = Math.max(1, Math.min(total, Number(rangeMatch[2])));
      const step = a <= b ? 1 : -1;
      for (let p = a; step > 0 ? p <= b : p >= b; p += step) {
        selected.push(p);
      }
    } else if (/^\d+$/.test(part)) {
      const n = Number(part);
      if (n >= 1 && n <= total) selected.push(n);
    }
  }

  if (selected.length === 0) {
    throw new Error(`Urutan halaman tidak valid. Dokumen memiliki ${total} halaman (contoh: 1, 2 atau 2, 1).`);
  }

  const dstDoc = await PDFDocument.create();
  const copied = await dstDoc.copyPages(
    srcDoc,
    selected.map((p) => p - 1)
  );
  for (const page of copied) {
    dstDoc.addPage(page);
  }
  const outBytes = await dstDoc.save({ useObjectStreams: true });
  return { bytes: new Uint8Array(outBytes), pageCount: dstDoc.getPageCount(), selectedPages: selected };
}

/**
 * Stamps page numbers (and optional footer/header note) onto every page of a PDF.
 */
export async function stampPdfPageNumbers(
  pdfBytes: Uint8Array,
  opts: {
    position?: 'bottom-center' | 'bottom-right' | 'top-right';
    prefix?: string;
    startNumber?: number;
  } = {}
): Promise<{ bytes: Uint8Array; pageCount: number }> {
  const doc = await PDFDocument.load(pdfBytes, { ignoreEncryption: true });
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const pages = doc.getPages();
  const total = pages.length;
  const startNum = Number.isFinite(opts.startNumber) ? Math.max(1, Math.round(opts.startNumber!)) : 1;
  const prefix = (opts.prefix || '').trim();
  const position = opts.position || 'bottom-center';

  pages.forEach((page, idx) => {
    const { width, height } = page.getSize();
    const label = prefix
      ? `${prefix} ${startNum + idx} / ${startNum + total - 1}`
      : `${startNum + idx} / ${startNum + total - 1}`;
    const fontSize = 10;
    const textWidth = font.widthOfTextAtSize(label, fontSize);
    const x =
      position === 'bottom-center'
        ? Math.max(24, (width - textWidth) / 2)
        : Math.max(24, width - textWidth - 32);
    const y = position === 'top-right' ? Math.max(24, height - 28) : 22;

    page.drawText(label, {
      x,
      y,
      size: fontSize,
      font,
      color: rgb(0.35, 0.4, 0.48),
    });
  });

  const outBytes = await doc.save({ useObjectStreams: true });
  return { bytes: new Uint8Array(outBytes), pageCount: total };
}

/**
 * Rebuilds a PDF using compressed object streams (and optionally strips Info metadata)
 * for instant local size optimization without uploading to any server.
 */
export async function optimizePdfLocally(
  pdfBytes: Uint8Array,
  stripMetadata = false
): Promise<{ bytes: Uint8Array; pageCount: number }> {
  const srcDoc = await PDFDocument.load(pdfBytes, { ignoreEncryption: true });
  const dstDoc = await PDFDocument.create();
  const copied = await dstDoc.copyPages(srcDoc, srcDoc.getPageIndices());
  for (const page of copied) dstDoc.addPage(page);
  if (!stripMetadata) {
    if (srcDoc.getTitle()) dstDoc.setTitle(srcDoc.getTitle()!);
    if (srcDoc.getAuthor()) dstDoc.setAuthor(srcDoc.getAuthor()!);
  }
  const outBytes = await dstDoc.save({ useObjectStreams: true });
  return { bytes: new Uint8Array(outBytes), pageCount: dstDoc.getPageCount() };
}



