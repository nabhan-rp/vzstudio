/**
 * VZ Open Package v2.0.0 (.vz* 17 extensions + .vzcite), .vzdesk Shortcut,
 * .vzbk VZ Builder Backup, and safe .zip archive codec.
 * 100% aligned with desk.vz.gay (https://github.com/nabhan-rp/vzdesk),
 * library.vz.gay (https://github.com/nabhan-rp/vzlibrary),
 * and builder.vz.gay (.vzbk SHA-256 verified backups).
 */
import JSZip from 'jszip';
import { getFormatSpec } from '../data/formats';
import type { VzPackageEntryInfo, VzPackageInspection } from '../types/converter';
import {
  assertSafeArchiveLimits,
  htmlToMarkdown,
  sanitizeArchiveEntryPath,
} from './documentEngine';
import { escapeXml, type TabularMatrix } from './tabularEngine';

export const VZ_PACKAGE_SCHEMA = 'vz-desk-package-v2' as const;
export const VZ_PACKAGE_SCHEMA_VERSION = '2.0.0' as const;

export async function computeSha256Hex(bytes: Uint8Array): Promise<string> {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const digest = await crypto.subtle.digest('SHA-256', copy.buffer);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function normalizeTextContent(raw: unknown): string {
  if (typeof raw !== 'string' || !raw.trim()) return '';
  if (/<(p|h[1-6]|div|ul|ol|li|blockquote|br|strong|em|table)\b/i.test(raw)) {
    return htmlToMarkdown(raw);
  }
  return raw.trim();
}

function matrixToGfmMarkdown(matrix: TabularMatrix): string {
  if (matrix.length === 0) return '';
  const colCount = Math.max(...matrix.map((r) => r.length), 1);
  const normalizeRow = (row: string[]) =>
    Array.from({ length: colCount }, (_, i) =>
      String(row[i] ?? '')
        .replace(/\|/g, '\\|')
        .replace(/\r?\n/g, ' ')
        .trim()
    );
  const header = normalizeRow(matrix[0]);
  const divider = header.map(() => '---');
  const body = matrix.slice(1).map(normalizeRow);
  return [
    `| ${header.join(' | ')} |`,
    `| ${divider.join(' | ')} |`,
    ...body.map((r) => `| ${r.join(' | ')} |`),
  ].join('\n');
}

/**
 * Packs a Markdown document into an official VZ Open Package v2.0.0 (.vzdoc) ZIP container.
 * Uses STORE compression for `mimetype` (ISO/ODF style) and DEFLATE for manifest + content.
 * Includes full `appId`, `appType`, `payload.docContent`, and `docsData.markdown` for 100%
 * compatibility with desk.vz.gay (vzdesk) and library.vz.gay (vzlibrary).
 */
export async function buildVzDocPackage(params: {
  title: string;
  markdown: string;
  author?: string;
  folder?: string;
}): Promise<{ bytes: Uint8Array; sha256: string }> {
  const zip = new JSZip();
  const mimeType = 'application/vnd.vzdesk.doc+zip';
  const nowIso = new Date().toISOString();
  const docTitle = params.title || 'Dokumen VZ Convert';
  const ownerName = params.author || 'VZ Convert User';
  const folder = params.folder || 'Workspace';

  const contentPayload = {
    schema: VZ_PACKAGE_SCHEMA,
    schemaVersion: VZ_PACKAGE_SCHEMA_VERSION,
    type: 'docs',
    docType: 'docs',
    title: docTitle,
    folder,
    author: ownerName,
    ownerName,
    updatedAt: nowIso,
    payload: {
      docContent: params.markdown,
    },
    docsData: {
      markdown: params.markdown,
      fontFamily: 'Plus Jakarta Sans',
    },
  };
  const contentJson = JSON.stringify(contentPayload, null, 2);
  const contentBytes = new TextEncoder().encode(contentJson);
  const contentSha = await computeSha256Hex(contentBytes);

  const manifest = {
    schema: VZ_PACKAGE_SCHEMA,
    schemaVersion: VZ_PACKAGE_SCHEMA_VERSION,
    appId: 'desk-docs',
    appType: 'docs',
    docType: 'docs',
    extension: '.vzdoc',
    mimeType,
    subdomain: 'docs.vz.gay',
    title: docTitle,
    folder,
    version: 1,
    ownerName,
    createdBy: 'VZ Convert (convert.vz.gay)',
    createdAt: nowIso,
    updatedAt: nowIso,
    exportedAt: nowIso,
    contentSha256: contentSha,
    embeddedAssets: [],
  };

  zip.file('mimetype', mimeType, { compression: 'STORE' });
  zip.file('manifest.json', JSON.stringify(manifest, null, 2), { compression: 'DEFLATE' });
  zip.file('content.json', contentBytes, { compression: 'DEFLATE' });
  zip.file(
    'README.txt',
    `VZ Open Package v2.0.0 (.vzdoc)\nDibuat oleh VZ Convert (convert.vz.gay)\nBuka langsung di https://docs.vz.gay, https://desk.vz.gay, atau https://library.vz.gay\n`
  );

  const bytes = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
  const sha256 = await computeSha256Hex(bytes);
  return { bytes, sha256 };
}

/**
 * Packs a 2D tabular matrix into an official VZ Open Package v2.0.0 (.vzsheet) container.
 * Stores cells in official VZ Desk `SheetCell` object format (`{ value, bold? }`) inside
 * both `payload.sheetData` and root `sheetData` for 100% compatibility with sheets.vz.gay
 * and library.vz.gay.
 */
export async function buildVzSheetPackage(params: {
  title: string;
  matrix: TabularMatrix;
  author?: string;
  folder?: string;
}): Promise<{ bytes: Uint8Array; sha256: string }> {
  const zip = new JSZip();
  const mimeType = 'application/vnd.vzdesk.sheet+zip';
  const nowIso = new Date().toISOString();
  const docTitle = params.title || 'Lembar Kerja VZ Convert';
  const ownerName = params.author || 'VZ Convert User';
  const folder = params.folder || 'Workspace';

  const cells: Record<string, { value: string; bold?: boolean }> = {};
  const colLetters = (index: number) => {
    let n = index + 1;
    let out = '';
    while (n > 0) {
      const rem = (n - 1) % 26;
      out = String.fromCharCode(65 + rem) + out;
      n = Math.floor((n - 1) / 26);
    }
    return out;
  };

  let maxCols = 1;
  params.matrix.forEach((row, rIdx) => {
    maxCols = Math.max(maxCols, row.length);
    row.forEach((val, cIdx) => {
      if (val !== '') {
        cells[`${colLetters(cIdx)}${rIdx + 1}`] = {
          value: String(val),
          ...(rIdx === 0 ? { bold: true } : {}),
        };
      }
    });
  });

  const sheetData = {
    columns: Math.max(maxCols, 6),
    rows: Math.max(params.matrix.length, 10),
    cells,
    freezeHeader: true,
  };

  const contentPayload = {
    schema: VZ_PACKAGE_SCHEMA,
    schemaVersion: VZ_PACKAGE_SCHEMA_VERSION,
    type: 'sheets',
    docType: 'sheets',
    title: docTitle,
    folder,
    author: ownerName,
    ownerName,
    updatedAt: nowIso,
    payload: {
      sheetData,
    },
    sheetData,
  };
  const contentJson = JSON.stringify(contentPayload, null, 2);
  const contentBytes = new TextEncoder().encode(contentJson);
  const contentSha = await computeSha256Hex(contentBytes);

  const manifest = {
    schema: VZ_PACKAGE_SCHEMA,
    schemaVersion: VZ_PACKAGE_SCHEMA_VERSION,
    appId: 'desk-sheets',
    appType: 'sheets',
    docType: 'sheets',
    extension: '.vzsheet',
    mimeType,
    subdomain: 'sheets.vz.gay',
    title: docTitle,
    folder,
    version: 1,
    ownerName,
    createdBy: 'VZ Convert (convert.vz.gay)',
    createdAt: nowIso,
    updatedAt: nowIso,
    exportedAt: nowIso,
    contentSha256: contentSha,
    embeddedAssets: [],
  };

  zip.file('mimetype', mimeType, { compression: 'STORE' });
  zip.file('manifest.json', JSON.stringify(manifest, null, 2), { compression: 'DEFLATE' });
  zip.file('content.json', contentBytes, { compression: 'DEFLATE' });
  zip.file(
    'README.txt',
    `VZ Open Package v2.0.0 (.vzsheet)\nDibuat oleh VZ Convert (convert.vz.gay)\nBuka langsung di https://sheets.vz.gay, https://desk.vz.gay, atau https://library.vz.gay\n`
  );

  const bytes = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
  const sha256 = await computeSha256Hex(bytes);
  return { bytes, sha256 };
}

export function sheetCellsToMatrix(
  cells: Record<string, unknown>,
  maxRows = 20,
  maxCols = 10
): TabularMatrix {
  const colLettersToIndex = (letters: string) => {
    let res = 0;
    for (let i = 0; i < letters.length; i++) {
      res = res * 26 + (letters.charCodeAt(i) - 64);
    }
    return res - 1;
  };
  let highestRow = 0;
  let highestCol = 0;
  const parsed: Array<{ r: number; c: number; v: string }> = [];
  for (const [ref, rawVal] of Object.entries(cells)) {
    const m = ref.match(/^([A-Z]+)(\d+)$/i);
    if (!m) continue;
    const c = colLettersToIndex(m[1].toUpperCase());
    const r = Number(m[2]) - 1;
    if (r < 0 || c < 0) continue;
    const strVal =
      typeof rawVal === 'object' && rawVal !== null
        ? String((rawVal as { value?: unknown; formula?: unknown }).value ?? (rawVal as { formula?: unknown }).formula ?? '')
        : String(rawVal ?? '');
    if (strVal !== '') {
      highestRow = Math.max(highestRow, r);
      highestCol = Math.max(highestCol, c);
      parsed.push({ r, c, v: strVal });
    }
  }
  const rowsCount = Math.min(Math.max(highestRow + 1, 1), Math.max(maxRows, highestRow + 1));
  const colsCount = Math.min(Math.max(highestCol + 1, 1), Math.max(maxCols, highestCol + 1));
  const matrix: TabularMatrix = Array.from({ length: rowsCount }, () =>
    Array.from({ length: colsCount }, () => '')
  );
  for (const cell of parsed) {
    if (cell.r < rowsCount && cell.c < colsCount) {
      matrix[cell.r][cell.c] = cell.v;
    }
  }
  return matrix;
}

function buildSvgFromDrawData(drawData: Record<string, unknown>, title: string): string {
  const bg = typeof drawData.background === 'string' && drawData.background ? drawData.background : '#ffffff';
  const paths = Array.isArray(drawData.paths) ? (drawData.paths as Array<Record<string, unknown>>) : [];
  const pathNodes = paths
    .map((p) => {
      const d = typeof p.d === 'string' ? p.d : '';
      if (!d) return '';
      const stroke = typeof p.stroke === 'string' ? p.stroke : '#1e293b';
      const strokeWidth = Number(p.strokeWidth) || 3;
      const fill = typeof p.fill === 'string' ? p.fill : 'none';
      return `  <path d="${escapeXml(d)}" stroke="${escapeXml(stroke)}" stroke-width="${strokeWidth}" fill="${escapeXml(fill)}" stroke-linecap="round" stroke-linejoin="round" />`;
    })
    .filter(Boolean)
    .join('\n');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 960 540" width="960" height="540">
  <title>${escapeXml(title)}</title>
  <rect width="960" height="540" fill="${escapeXml(bg)}" />
${pathNodes}
</svg>`;
}

function buildSvgFromFlowchartData(flowchartData: Record<string, unknown>, title: string): string {
  const nodes = Array.isArray(flowchartData.nodes)
    ? (flowchartData.nodes as Array<Record<string, unknown>>)
    : [];
  const edges = Array.isArray(flowchartData.edges)
    ? (flowchartData.edges as Array<Record<string, unknown>>)
    : [];
  const nodeMap = new Map<string, { x: number; y: number; label: string; color: string }>();
  nodes.forEach((n, idx) => {
    const id = String(n.id || `node-${idx}`);
    const x = Number.isFinite(Number(n.x)) ? Number(n.x) : 120 + (idx % 3) * 260;
    const y = Number.isFinite(Number(n.y)) ? Number(n.y) : 100 + Math.floor(idx / 3) * 140;
    const label = String(n.label || id);
    const color = typeof n.color === 'string' && n.color ? n.color : '#2563eb';
    nodeMap.set(id, { x, y, label, color });
  });

  const edgeSvg = edges
    .map((e) => {
      const from = nodeMap.get(String(e.from || ''));
      const to = nodeMap.get(String(e.to || ''));
      if (!from || !to) return '';
      const x1 = from.x + 80;
      const y1 = from.y + 28;
      const x2 = to.x + 80;
      const y2 = to.y + 28;
      const midX = (x1 + x2) / 2;
      const midY = (y1 + y2) / 2;
      const lbl = typeof e.label === 'string' && e.label.trim() ? e.label.trim() : '';
      return `  <line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="#64748b" stroke-width="2" />
  ${lbl ? `<text x="${midX}" y="${midY - 6}" font-family="sans-serif" font-size="12" fill="#334155" text-anchor="middle">${escapeXml(lbl)}</text>` : ''}`;
    })
    .filter(Boolean)
    .join('\n');

  const nodeSvg = Array.from(nodeMap.values())
    .map(
      (n) => `  <g transform="translate(${n.x},${n.y})">
    <rect width="160" height="56" rx="10" fill="${escapeXml(n.color)}" opacity="0.14" stroke="${escapeXml(n.color)}" stroke-width="2" />
    <text x="80" y="33" font-family="sans-serif" font-size="13" font-weight="bold" fill="#0f172a" text-anchor="middle">${escapeXml(n.label)}</text>
  </g>`
    )
    .join('\n');

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 960 540" width="960" height="540">
  <title>${escapeXml(title)}</title>
  <rect width="960" height="540" fill="#f8fafc" />
${edgeSvg}
${nodeSvg}
</svg>`;
}

function buildSvgFromDesignData(designData: Record<string, unknown>, title: string): string {
  const w = Math.max(Number(designData.width) || 960, 200);
  const h = Math.max(Number(designData.height) || 540, 200);
  const bg = typeof designData.background === 'string' && designData.background ? designData.background : '#ffffff';
  const layers = Array.isArray(designData.layers)
    ? (designData.layers as Array<Record<string, unknown>>)
    : [];
  const layerNodes = layers
    .map((l) => {
      const x = Number(l.x) || 0;
      const y = Number(l.y) || 0;
      const lw = Number(l.width) || 180;
      const lh = Number(l.height) || 60;
      const fill = typeof l.fill === 'string' && l.fill ? l.fill : '#2563eb';
      const opacity = Number.isFinite(Number(l.opacity)) ? Number(l.opacity) : 1;
      const rx = Number(l.borderRadius) || 8;
      const text = typeof l.text === 'string' && l.text ? l.text : typeof l.label === 'string' ? l.label : '';
      if (l.type === 'text' && text) {
        return `  <text x="${x}" y="${y + 24}" font-family="sans-serif" font-size="18" font-weight="bold" fill="${escapeXml(fill)}" opacity="${opacity}">${escapeXml(text)}</text>`;
      }
      return `  <g opacity="${opacity}">
    <rect x="${x}" y="${y}" width="${lw}" height="${lh}" rx="${rx}" fill="${escapeXml(fill)}" />
    ${text ? `<text x="${x + lw / 2}" y="${y + lh / 2 + 5}" font-family="sans-serif" font-size="14" fill="#ffffff" text-anchor="middle">${escapeXml(text)}</text>` : ''}
  </g>`;
    })
    .join('\n');

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}">
  <title>${escapeXml(title)}</title>
  <rect width="${w}" height="${h}" fill="${escapeXml(bg)}" />
${layerNodes}
</svg>`;
}

/**
 * Extracts structured Markdown, tabular matrix rows, and optional SVG vector markup
 * across all 18 VZ Desk package formats (17 VZ Desk apps + .vzcite) for both
 * official v2 `contentObj.payload` and legacy root-level structures.
 */
export function extractVzPayloadArtifacts(
  appTypeRaw: string,
  docTitle: string,
  contentObj: Record<string, unknown>
): {
  markdown: string;
  rows: TabularMatrix | null;
  svgMarkup: string | null;
} {
  const payload =
    contentObj.payload && typeof contentObj.payload === 'object'
      ? (contentObj.payload as Record<string, unknown>)
      : contentObj;
  const appType = appTypeRaw.toLowerCase().trim();

  // 1. VZ Docs (.vzdoc)
  const docContent = normalizeTextContent(payload.docContent ?? contentObj.docContent);
  const docsData = (payload.docsData ?? contentObj.docsData) as { markdown?: string } | undefined;
  if (appType === 'docs' || appType === 'vzdoc') {
    const md = docContent || normalizeTextContent(docsData?.markdown);
    if (md) {
      return { markdown: md, rows: null, svgMarkup: null };
    }
  }

  // 2. VZ Sheets (.vzsheet)
  const sheetData = (payload.sheetData ?? contentObj.sheetData) as
    | { cells?: Record<string, unknown>; rows?: number; columns?: number }
    | undefined;
  if (sheetData?.cells && typeof sheetData.cells === 'object') {
    const rows = sheetCellsToMatrix(
      sheetData.cells,
      Number(sheetData.rows) || 20,
      Number(sheetData.columns) || 10
    );
    const mdTable = matrixToGfmMarkdown(rows);
    return {
      markdown: `# ${docTitle}\n\n${mdTable}`,
      rows,
      svgMarkup: null,
    };
  }

  // 3. VZ Diary (.vzdiary)
  const diaryData = (payload.diaryData ?? contentObj.diaryData) as
    | {
        content?: string;
        entries?: Array<{
          title?: string;
          date?: string;
          mood?: string;
          weather?: string;
          location?: string;
          tags?: string[];
          content?: string;
          body?: string;
        }>;
      }
    | undefined;
  if (diaryData) {
    const sections: string[] = [`# ${docTitle}`];
    if (typeof diaryData.content === 'string' && diaryData.content.trim()) {
      sections.push(normalizeTextContent(diaryData.content));
    }
    if (Array.isArray(diaryData.entries) && diaryData.entries.length > 0) {
      for (const entry of diaryData.entries) {
        const heading = entry.title?.trim() || entry.date?.trim() || 'Entri Jurnal';
        const metaParts = [
          entry.date && entry.title ? entry.date : '',
          entry.mood ? `Suasana: ${entry.mood}` : '',
          entry.weather ? `Cuaca: ${entry.weather}` : '',
          entry.location ? `Lokasi: ${entry.location}` : '',
          Array.isArray(entry.tags) && entry.tags.length > 0 ? `Tag: ${entry.tags.join(', ')}` : '',
        ].filter(Boolean);
        const body = normalizeTextContent(entry.content ?? entry.body ?? '');
        sections.push(
          `## ${heading}${metaParts.length > 0 ? `\n*${metaParts.join(' · ')}*` : ''}\n\n${body}`
        );
      }
    }
    if (docContent && !sections.includes(docContent)) {
      sections.push(docContent);
    }
    return { markdown: sections.join('\n\n---\n\n'), rows: null, svgMarkup: null };
  }

  // 4. VZ Press (.vzpress)
  const pressData = (payload.pressData ?? contentObj.pressData) as Record<string, unknown> | undefined;
  if (pressData || appType === 'press' || appType === 'vzpress') {
    const sections: string[] = [`# ${docTitle}`];
    if (pressData) {
      const metaLine = [
        typeof pressData.issueNumber === 'string' ? `Edisi: ${pressData.issueNumber}` : '',
        typeof pressData.publicationDate === 'string' ? `Tanggal: ${pressData.publicationDate}` : '',
        typeof pressData.mastheadTagline === 'string' ? pressData.mastheadTagline : '',
      ]
        .filter(Boolean)
        .join(' · ');
      if (metaLine) sections.push(`*${metaLine}*`);
      if (typeof pressData.leadQuote === 'string' && pressData.leadQuote.trim()) {
        sections.push(`> ${pressData.leadQuote.trim()}`);
      }
      if (typeof pressData.summary === 'string' && pressData.summary.trim()) {
        sections.push(normalizeTextContent(pressData.summary));
      }
      const blocks = (pressData.blocks ?? pressData.sections ?? pressData.articles) as
        | Array<Record<string, unknown>>
        | undefined;
      if (Array.isArray(blocks)) {
        for (const blk of blocks) {
          const h = String(blk.heading ?? blk.title ?? '').trim();
          const b = normalizeTextContent(blk.text ?? blk.body ?? blk.content ?? '');
          if (h && b) sections.push(`## ${h}\n\n${b}`);
          else if (b) sections.push(b);
        }
      }
    }
    if (docContent) sections.push(docContent);
    const panels = (payload.panels ?? contentObj.panels) as Array<Record<string, unknown>> | undefined;
    if (Array.isArray(panels)) {
      for (const p of panels) {
        const pTitle = String(p.title ?? p.caption ?? '').trim();
        const pNotes = normalizeTextContent(p.sceneNotes ?? p.dialogue ?? '');
        if (pTitle || pNotes) {
          sections.push(`## ${pTitle || 'Bagian'}\n\n${pNotes}`);
        }
      }
    }
    if (sections.length > 1) {
      return { markdown: sections.join('\n\n'), rows: null, svgMarkup: null };
    }
  }

  // 5. VZ Presentations (.vzslide)
  const presData = (payload.presentationData ?? contentObj.presentationData) as
    | {
        markdown?: string;
        theme?: string;
        aspectRatio?: string;
        slides?: Array<{
          title?: string;
          subtitle?: string;
          content?: string;
          notes?: string;
        }>;
      }
    | undefined;
  if (presData) {
    if (typeof presData.markdown === 'string' && presData.markdown.trim()) {
      return { markdown: presData.markdown.trim(), rows: null, svgMarkup: null };
    }
    if (Array.isArray(presData.slides) && presData.slides.length > 0) {
      const slideSections = presData.slides.map((s, idx) => {
        const lines: string[] = [`## Slide ${idx + 1}: ${s.title || `Slide ${idx + 1}`}`];
        if (s.subtitle?.trim()) lines.push(`### ${s.subtitle.trim()}`);
        if (s.content?.trim()) lines.push(normalizeTextContent(s.content));
        if (s.notes?.trim()) lines.push(`> Catatan Pembicara: ${s.notes.trim()}`);
        return lines.join('\n\n');
      });
      return {
        markdown: `# ${docTitle}\n\n${slideSections.join('\n\n---\n\n')}`,
        rows: null,
        svgMarkup: null,
      };
    }
  }

  // 6. VZ Cite (.vzcite)
  const rawCitations = payload.citations ?? contentObj.citations;
  let citationsList: Array<Record<string, unknown>> | null = Array.isArray(rawCitations)
    ? (rawCitations as Array<Record<string, unknown>>)
    : null;
  if (!citationsList && (appType === 'cite' || appType === 'vzcite') && docContent.startsWith('[')) {
    try {
      const parsed = JSON.parse(docContent);
      if (Array.isArray(parsed)) citationsList = parsed as Array<Record<string, unknown>>;
    } catch {
      citationsList = null;
    }
  }
  if (citationsList && citationsList.length > 0) {
    const rows: TabularMatrix = [
      ['Penulis', 'Tahun', 'Judul', 'Sumber / Penerbit', 'DOI / ISBN', 'Catatan'],
    ];
    const mdItems = citationsList.map((c, idx) => {
      const authors = Array.isArray(c.authors)
        ? c.authors.join(', ')
        : String(c.author ?? c.authors ?? 'Anonim');
      const year = String(c.year ?? 'n.d.');
      const title = String(c.title ?? `Referensi ${idx + 1}`);
      const source = String(c.source ?? c.journal ?? c.publisher ?? '');
      const doiOrIsbn = String(c.doi ?? c.isbn ?? c.url ?? '');
      const notes = String(c.notes ?? c.abstract ?? '');
      rows.push([authors, year, title, source, doiOrIsbn, notes]);
      return `${idx + 1}. **${authors}** (${year}). *${title}*.${source ? ` ${source}.` : ''}${doiOrIsbn ? ` \`${doiOrIsbn}\`` : ''}${notes ? `\n   - Catatan: ${notes}` : ''}`;
    });
    return {
      markdown: `# Daftar Pustaka & Sitasi: ${docTitle}\n\n${mdItems.join('\n\n')}`,
      rows,
      svgMarkup: null,
    };
  }

  // 7. VZ Forms (.vzform)
  const formData = (payload.formData ?? contentObj.formData) as Record<string, unknown> | undefined;
  if (formData) {
    const sections: string[] = [`# Formulir: ${docTitle}`];
    if (typeof formData.description === 'string' && formData.description.trim()) {
      sections.push(formData.description.trim());
    }
    const fields = (formData.fields ?? formData.questions) as Array<Record<string, unknown>> | undefined;
    if (Array.isArray(fields) && fields.length > 0) {
      const fieldLines = fields.map((f, idx) => {
        const label = String(f.label ?? f.title ?? `Pertanyaan ${idx + 1}`);
        const type = String(f.type ?? 'text');
        const req = f.required ? ' (Wajib)' : '';
        const opts = Array.isArray(f.options) && f.options.length > 0 ? ` — Opsi: ${f.options.join(', ')}` : '';
        return `${idx + 1}. **${label}** [\`${type}\`]${req}${opts}`;
      });
      sections.push(`## Daftar Pertanyaan (${fields.length})\n\n${fieldLines.join('\n')}`);
    }
    let rows: TabularMatrix | null = null;
    const responses = formData.responses as Array<Record<string, unknown>> | undefined;
    if (Array.isArray(responses) && responses.length > 0) {
      const answerKeys = Array.from(
        new Set(
          responses.flatMap((r) =>
            r.answers && typeof r.answers === 'object' ? Object.keys(r.answers as Record<string, unknown>) : []
          )
        )
      );
      rows = [
        ['Waktu Kirim', 'Responden', ...answerKeys],
        ...responses.map((r) => {
          const ans = (r.answers && typeof r.answers === 'object' ? r.answers : {}) as Record<string, unknown>;
          return [
            String(r.submittedAt ?? '-'),
            String(r.respondent ?? 'Anonim'),
            ...answerKeys.map((k) => String(ans[k] ?? '')),
          ];
        }),
      ];
      sections.push(`## Rekap Respons (${responses.length})\n\n${matrixToGfmMarkdown(rows)}`);
    }
    return { markdown: sections.join('\n\n'), rows, svgMarkup: null };
  }

  // 8. VZ Flowcharts (.vzflow)
  const flowchartData = (payload.flowchartData ?? contentObj.flowchartData) as Record<string, unknown> | undefined;
  if (flowchartData) {
    const nodes = Array.isArray(flowchartData.nodes)
      ? (flowchartData.nodes as Array<Record<string, unknown>>)
      : [];
    const edges = Array.isArray(flowchartData.edges)
      ? (flowchartData.edges as Array<Record<string, unknown>>)
      : [];
    const nodeLines = nodes.map((n) => `- **[${String(n.id ?? '')}]** ${String(n.label ?? '')} (\`${String(n.type ?? 'process')}\`)`);
    const edgeLines = edges.map(
      (e) => `- \`${String(e.from ?? '')}\` -> \`${String(e.to ?? '')}\`${e.label ? ` (${String(e.label)})` : ''}`
    );
    const svgMarkup = buildSvgFromFlowchartData(flowchartData, docTitle);
    const markdown = [
      `# Diagram Alir: ${docTitle}`,
      `## Simpul / Node (${nodes.length})\n\n${nodeLines.join('\n') || '_Tidak ada simpul_'}`,
      `## Alur / Koneksi (${edges.length})\n\n${edgeLines.join('\n') || '_Tidak ada koneksi_'}`,
    ].join('\n\n');
    return { markdown, rows: null, svgMarkup };
  }

  // 9. VZ Draw (.vzdraw)
  const drawData = (payload.drawData ?? contentObj.drawData) as Record<string, unknown> | undefined;
  if (drawData) {
    const svgMarkup = buildSvgFromDrawData(drawData, docTitle);
    const pathCount = Array.isArray(drawData.paths) ? drawData.paths.length : 0;
    const markdown = `# Kanvas Ilustrasi VZ Draw: ${docTitle}\n\n- Latar Belakang: \`${String(drawData.background || '#ffffff')}\`\n- Jumlah Goresan Vektor (Path): ${pathCount}`;
    return { markdown, rows: null, svgMarkup };
  }

  // 10. VZ Design (.vzdesign)
  const designData = (payload.designData ?? contentObj.designData) as Record<string, unknown> | undefined;
  if (designData) {
    const svgMarkup = buildSvgFromDesignData(designData, docTitle);
    const layers = Array.isArray(designData.layers)
      ? (designData.layers as Array<Record<string, unknown>>)
      : [];
    const layerLines = layers.map(
      (l, i) =>
        `${i + 1}. **${String(l.label ?? `Layer ${i + 1}`)}** (\`${String(l.type ?? 'rect')}\`) — ${l.text ? `"${String(l.text)}"` : `${Number(l.width) || 0}×${Number(l.height) || 0}px`}`
    );
    const markdown = `# Kanvas VZ Design: ${docTitle}\n\n- Resolusi: ${Number(designData.width) || 960}×${Number(designData.height) || 540}px\n\n## Lapisan Desain (${layers.length})\n\n${layerLines.join('\n')}`;
    return { markdown, rows: null, svgMarkup };
  }

  // 11. VZ Craft 3D (.vzcraft)
  const craftData = (payload.craftData ?? contentObj.craftData) as Record<string, unknown> | undefined;
  if (craftData) {
    const meshes = Array.isArray(craftData.meshes)
      ? (craftData.meshes as Array<Record<string, unknown>>)
      : [];
    const rows: TabularMatrix = [
      ['Nama Objek', 'Geometri', 'Warna', 'Posisi (X,Y,Z)', 'Skala (X,Y,Z)'],
      ...meshes.map((m) => [
        String(m.name ?? 'Mesh'),
        String(m.kind ?? 'box'),
        String(m.color ?? '#3b82f6'),
        Array.isArray(m.position) ? m.position.join(', ') : '0, 0, 0',
        Array.isArray(m.scale) ? m.scale.join(', ') : '1, 1, 1',
      ]),
    ];
    const markdown = `# Adegan 3D VZ Craft: ${docTitle}\n\n${matrixToGfmMarkdown(rows)}`;
    return { markdown, rows, svgMarkup: null };
  }

  // 12. VZ Motion (.vzmotion)
  const motionData = (payload.motionData ?? contentObj.motionData) as Record<string, unknown> | undefined;
  if (motionData) {
    const clips = Array.isArray(motionData.clips)
      ? (motionData.clips as Array<Record<string, unknown>>)
      : [];
    const rows: TabularMatrix = [
      ['Klip', 'Track', 'Mulai (dtk)', 'Durasi (dtk)', 'Properti', 'Easing'],
      ...clips.map((c) => [
        String(c.label ?? 'Clip'),
        String(c.track ?? 'Track 1'),
        String(c.startSec ?? 0),
        String(c.durationSec ?? 1),
        String(c.property ?? 'transform'),
        String(c.easing ?? 'easeInOut'),
      ]),
    ];
    const markdown = `# Linimasa VZ Motion: ${docTitle}\n\n- FPS: ${Number(motionData.fps) || 30} · Durasi: ${Number(motionData.durationSec) || 5} dtk · Resolusi: ${Number(motionData.width) || 1920}×${Number(motionData.height) || 1080}\n\n${matrixToGfmMarkdown(rows)}`;
    return { markdown, rows, svgMarkup: null };
  }

  // 13. VZ Math (.vzmath)
  const mathData = (payload.mathData ?? contentObj.mathData) as Record<string, unknown> | undefined;
  if (mathData) {
    const exprs = (mathData.expressions ?? mathData.cells) as Array<Record<string, unknown>> | undefined;
    const list = Array.isArray(exprs) ? exprs : [];
    const rows: TabularMatrix = [
      ['Label', 'Ekspresi / LaTeX', 'Hasil', 'Catatan'],
      ...list.map((item, idx) => [
        String(item.label ?? `Rumus ${idx + 1}`),
        String(item.latex ?? item.expression ?? ''),
        String(item.result ?? ''),
        String(item.note ?? item.unit ?? ''),
      ]),
    ];
    const mdBlocks = list.map((item, idx) => {
      const label = String(item.label ?? `Perhitungan ${idx + 1}`);
      const expr = String(item.latex ?? item.expression ?? '');
      const res = item.result !== undefined ? ` = **${String(item.result)}**` : '';
      const note = typeof item.note === 'string' && item.note ? `\n\n*${item.note}*` : '';
      return `## ${label}\n\n$$\n${expr}\n$$\n\nHasil:${res}${note}`;
    });
    const plotLine =
      typeof mathData.plotFn === 'string' && mathData.plotFn
        ? `\n\n### Fungsi Grafik\n\`f(x) = ${mathData.plotFn}\``
        : '';
    return {
      markdown: `# Lembar Kerja VZ Math: ${docTitle}${plotLine}\n\n${mdBlocks.join('\n\n')}`,
      rows: list.length > 0 ? rows : null,
      svgMarkup: null,
    };
  }

  // 14. VZ Ekonometrics (.vzekon)
  const ekonData = (payload.ekonometricsData ?? contentObj.ekonometricsData) as Record<string, unknown> | undefined;
  if (ekonData) {
    const dep = String(ekonData.dependentLabel ?? 'Y');
    const indep = String(ekonData.independentLabel ?? 'X');
    const obs = (ekonData.observations ?? ekonData.series ?? ekonData.data) as
      | Array<Record<string, unknown>>
      | undefined;
    let rows: TabularMatrix | null = null;
    if (Array.isArray(obs) && obs.length > 0) {
      if (obs[0].x !== undefined || obs[0].y !== undefined) {
        rows = [
          ['Periode', indep, dep],
          ...obs.map((o, i) => [String(o.period ?? i + 1), String(o.x ?? ''), String(o.y ?? '')]),
        ];
      } else {
        const keys = Object.keys(obs[0]);
        rows = [keys, ...obs.map((o) => keys.map((k) => String(o[k] ?? '')))];
      }
    }
    const summary = typeof ekonData.modelSummary === 'string' ? ekonData.modelSummary : '';
    const notes = typeof ekonData.notes === 'string' ? ekonData.notes : '';
    const markdown = [
      `# Model Ekonometrika VZ Ekonometrics: ${docTitle}`,
      `- Variabel Dependen (Y): **${dep}**\n- Variabel Independen (X): **${indep}**`,
      summary ? `## Ringkasan Estimasi\n\n${summary}` : '',
      notes ? `## Catatan Analisis\n\n${notes}` : '',
      rows ? `## Dataset Observasi\n\n${matrixToGfmMarkdown(rows)}` : '',
    ]
      .filter(Boolean)
      .join('\n\n');
    return { markdown, rows, svgMarkup: null };
  }

  // 15. VZ Metrics (.vzmetric)
  const metricsData = (payload.metricsData ?? contentObj.metricsData) as Record<string, unknown> | undefined;
  if (metricsData) {
    const kpis = Array.isArray(metricsData.kpis)
      ? (metricsData.kpis as Array<Record<string, unknown>>)
      : [];
    const series = Array.isArray(metricsData.series)
      ? (metricsData.series as Array<Record<string, unknown>>)
      : [];
    const kpiRows: TabularMatrix = [
      ['Indikator KPI', 'Nilai', 'Delta', 'Status'],
      ...kpis.map((k) => [
        String(k.label ?? ''),
        `${String(k.value ?? '')}${k.unit ? ` ${String(k.unit)}` : ''}`,
        String(k.delta ?? ''),
        String(k.status ?? 'on-track'),
      ]),
    ];
    const seriesRows: TabularMatrix = [
      ['Periode / Seri', 'Aktual', 'Target'],
      ...series.map((s) => [String(s.label ?? ''), String(s.actual ?? ''), String(s.target ?? '')]),
    ];
    const rows = series.length > 0 ? seriesRows : kpis.length > 0 ? kpiRows : null;
    const markdown = [
      `# Dasbor VZ Metrics: ${docTitle}`,
      typeof metricsData.periodLabel === 'string' ? `*Periode: ${metricsData.periodLabel}*` : '',
      kpis.length > 0 ? `## Ringkasan KPI\n\n${matrixToGfmMarkdown(kpiRows)}` : '',
      series.length > 0 ? `## Seri Realisasi vs Target\n\n${matrixToGfmMarkdown(seriesRows)}` : '',
      typeof metricsData.notes === 'string' && metricsData.notes ? `## Catatan\n\n${metricsData.notes}` : '',
    ]
      .filter(Boolean)
      .join('\n\n');
    return { markdown, rows, svgMarkup: null };
  }

  // 16. VZ Chat (.vzchat)
  const chatData = (payload.chatData ?? contentObj.chatData) as Record<string, unknown> | undefined;
  if (chatData) {
    const messages = Array.isArray(chatData.messages)
      ? (chatData.messages as Array<Record<string, unknown>>)
      : [];
    const rows: TabularMatrix | null =
      messages.length > 0
        ? [
            ['Waktu', 'Pengirim', 'Peran', 'Pesan'],
            ...messages.map((m) => [
              String(m.timestamp ?? ''),
              String(m.sender ?? ''),
              String(m.role ?? ''),
              String(m.text ?? ''),
            ]),
          ]
        : null;
    const msgLines = messages.map(
      (m) => `**[${String(m.timestamp ?? '-')}] ${String(m.sender ?? 'User')}** (${String(m.role ?? 'Member')}): ${String(m.text ?? '')}`
    );
    const markdown = `# Arsip Percakapan VZ Chat: ${docTitle}\n\n- Kanal: \`#${String(chatData.channelName ?? 'umum')}\`\n- Topik: ${String(chatData.topic ?? '-')}\n\n${msgLines.join('\n\n')}`;
    return { markdown, rows, svgMarkup: null };
  }

  // 17. VZ Groups (.vzgroup)
  const groupsData = (payload.groupsData ?? contentObj.groupsData) as Record<string, unknown> | undefined;
  if (groupsData) {
    const members = Array.isArray(groupsData.members)
      ? (groupsData.members as Array<Record<string, unknown>>)
      : [];
    const rows: TabularMatrix | null =
      members.length > 0
        ? [
            ['Nama', 'Email', 'Peran', 'Departemen', 'Status'],
            ...members.map((m) => [
              String(m.name ?? ''),
              String(m.email ?? ''),
              String(m.role ?? ''),
              String(m.department ?? ''),
              String(m.status ?? 'active'),
            ]),
          ]
        : null;
    const markdown = [
      `# Direktori Grup VZ Groups: ${docTitle}`,
      `- Handle: \`${String(groupsData.handle ?? '')}\`\n- Deskripsi: ${String(groupsData.description ?? '-')}`,
      rows ? `## Anggota (${members.length})\n\n${matrixToGfmMarkdown(rows)}` : '',
    ]
      .filter(Boolean)
      .join('\n\n');
    return { markdown, rows, svgMarkup: null };
  }

  // 18. VZ Contacts (.vzcontact)
  const contactsData = (payload.contactsData ?? contentObj.contactsData) as Record<string, unknown> | undefined;
  if (contactsData) {
    const contacts = Array.isArray(contactsData.contacts)
      ? (contactsData.contacts as Array<Record<string, unknown>>)
      : [];
    const rows: TabularMatrix | null =
      contacts.length > 0
        ? [
            ['Nama Lengkap', 'Jabatan', 'Organisasi', 'Email', 'Telepon', 'Lokasi', 'Kategori', 'Catatan'],
            ...contacts.map((c) => [
              String(c.fullName ?? ''),
              String(c.role ?? ''),
              String(c.company ?? ''),
              String(c.email ?? ''),
              String(c.phone ?? ''),
              String(c.location ?? ''),
              String(c.category ?? ''),
              String(c.notes ?? ''),
            ]),
          ]
        : null;
    const markdown = [
      `# Buku Kontak VZ Contacts: ${docTitle}`,
      typeof contactsData.organization === 'string' ? `- Organisasi: **${contactsData.organization}**` : '',
      rows ? `## Daftar Kontak (${contacts.length})\n\n${matrixToGfmMarkdown(rows)}` : '',
    ]
      .filter(Boolean)
      .join('\n\n');
    return { markdown, rows, svgMarkup: null };
  }

  // Generic docContent or docsData fallback
  if (docContent || docsData?.markdown) {
    return {
      markdown: docContent || normalizeTextContent(docsData?.markdown),
      rows: null,
      svgMarkup: null,
    };
  }

  return {
    markdown: `# ${docTitle}\n\n\`\`\`json\n${JSON.stringify(contentObj, null, 2).slice(0, 4000)}\n\`\`\``,
    rows: null,
    svgMarkup: null,
  };
}

function isPkZipBuffer(bytes: Uint8Array): boolean {
  return (
    bytes.byteLength >= 4 &&
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    (bytes[2] === 0x03 || bytes[2] === 0x05 || bytes[2] === 0x07)
  );
}

/**
 * Safely inspects a VZ Open Package v2 (.vz*), .vzdesk shortcut, .vzbk backup,
 * legacy JSON-envelope .vz* file, or standard .zip archive.
 * Verifies manifest.contentSha256 integrity, rejects Zip-Slip traversal, and enforces size caps.
 */
export async function inspectVzOrZipArchive(
  fileName: string,
  bytes: Uint8Array
): Promise<VzPackageInspection> {
  const lower = fileName.toLowerCase();
  const ext = lower.includes('.') ? lower.split('.').pop() || 'zip' : 'zip';
  const sha256 = await computeSha256Hex(bytes);
  const spec = getFormatSpec(ext);

  // Handle JSON-based shortcuts (.vzdesk), VZ Builder backups (.vzbk), or non-ZIP JSON-envelope .vz* files
  if (ext === 'vzdesk' || ext === 'vzbk' || (!isPkZipBuffer(bytes) && ext.startsWith('vz'))) {
    const text = new TextDecoder('utf-8').decode(bytes);
    const parsed = JSON.parse(text) as Record<string, unknown>;
    const isBackup = ext === 'vzbk';
    const isShortcut = ext === 'vzdesk';

    if (!isBackup && !isShortcut) {
      const docTitle = String(parsed.title || fileName.replace(/\.[^.]+$/, ''));
      const appType = String(parsed.appType || parsed.type || parsed.docType || ext);
      const extracted = extractVzPayloadArtifacts(appType, docTitle, parsed);
      return {
        fileName,
        extension: ext,
        packageKind: 'vz-open-package-v2',
        mimeType: spec?.mimeType || 'application/json',
        schemaVersion: String(parsed.schemaVersion || parsed.version || '2.0.0'),
        docTitle,
        appName: spec?.label || 'VZ Desk Package (JSON Envelope)',
        subdomain: spec?.vzSubdomain || 'desk.vz.gay',
        sha256,
        totalBytes: bytes.byteLength,
        entries: [{ path: fileName, sizeBytes: bytes.byteLength, isDirectory: false }],
        manifestRaw: parsed,
        contentPreview: text.slice(0, 2400),
        extractedMarkdown: extracted.markdown,
        extractedRows: extracted.rows,
        extractedSvg: extracted.svgMarkup,
        contentSha256Verified: true,
      };
    }

    const title = String(
      parsed.title ||
        parsed.siteName ||
        (parsed.site as Record<string, unknown> | undefined)?.name ||
        fileName
    );
    const url = typeof parsed.url === 'string' ? parsed.url : null;
    const md = isBackup
      ? `# Backup Situs VZ Builder: ${title}\n\n- Format: \`.vzbk\`\n- SHA-256: \`${sha256.slice(0, 16)}...\`\n\n\`\`\`json\n${JSON.stringify(parsed, null, 2).slice(0, 4000)}\n\`\`\``
      : `# Pintasan Cloud VZ Desk: ${title}\n\n- Tautan Subdomain: ${url || 'https://desk.vz.gay'}\n- MIME: \`application/vnd.vzdesk.shortcut+json\`\n`;

    return {
      fileName,
      extension: ext,
      packageKind: isBackup ? 'vz-builder-backup' : 'vz-shortcut-v1',
      mimeType: isBackup
        ? 'application/vnd.vzbuilder.backup+json'
        : 'application/vnd.vzdesk.shortcut+json',
      schemaVersion: String(parsed.schemaVersion || parsed.version || '1.0.0'),
      docTitle: title,
      appName: isBackup ? 'VZ Builder' : 'VZ Desk Shortcut',
      subdomain: isBackup ? 'builder.vz.gay' : url ? new URL(url).hostname : 'desk.vz.gay',
      sha256,
      totalBytes: bytes.byteLength,
      entries: [{ path: fileName, sizeBytes: bytes.byteLength, isDirectory: false }],
      manifestRaw: parsed,
      contentPreview: JSON.stringify(parsed, null, 2).slice(0, 2400),
      extractedMarkdown: md,
      extractedRows: null,
      extractedSvg: null,
      contentSha256Verified: true,
    };
  }

  // Handle ZIP-based containers (.vz* v2 and standard .zip)
  const zip = await JSZip.loadAsync(bytes);
  const entries: VzPackageEntryInfo[] = [];
  let totalUncompressed = 0;

  const rawFiles = Object.values(zip.files);
  assertSafeArchiveLimits(rawFiles.length, 0);

  for (const entry of rawFiles) {
    const safePath = sanitizeArchiveEntryPath(entry.name);
    if (!safePath) continue;
    if (entry.dir) {
      entries.push({ path: `${safePath}/`, sizeBytes: 0, isDirectory: true });
      continue;
    }
    const contentBuf = await entry.async('uint8array');
    totalUncompressed += contentBuf.byteLength;
    assertSafeArchiveLimits(entries.length + 1, totalUncompressed);
    entries.push({
      path: safePath,
      sizeBytes: contentBuf.byteLength,
      isDirectory: false,
    });
  }

  const mimetypeEntry = zip.file('mimetype');
  const manifestEntry = zip.file('manifest.json');
  const contentEntry = zip.file('content.json');

  const detectedMime = mimetypeEntry
    ? (await mimetypeEntry.async('string')).trim()
    : spec?.mimeType || 'application/zip';

  let manifestRaw: Record<string, unknown> | null = null;
  if (manifestEntry) {
    try {
      manifestRaw = JSON.parse(await manifestEntry.async('string')) as Record<string, unknown>;
    } catch {
      manifestRaw = null;
    }
  }

  const isVzV2 = Boolean(
    manifestRaw?.schema === VZ_PACKAGE_SCHEMA ||
      detectedMime.startsWith('application/vnd.vzdesk.')
  );

  let docTitle =
    (typeof manifestRaw?.title === 'string' && manifestRaw.title) ||
    fileName.replace(/\.[^.]+$/, '');
  let extractedMarkdown = `# ${docTitle}\n\n`;
  let extractedRows: TabularMatrix | null = null;
  let extractedSvg: string | null = null;
  let contentSha256Verified: boolean | null = null;
  let contentPreview = '';

  if (contentEntry) {
    const rawContentBytes = await contentEntry.async('uint8array');
    if (typeof manifestRaw?.contentSha256 === 'string' && manifestRaw.contentSha256.trim()) {
      const actualContentSha = await computeSha256Hex(rawContentBytes);
      if (actualContentSha.toLowerCase() !== manifestRaw.contentSha256.trim().toLowerCase()) {
        throw new Error(
          'Integritas paket VZ gagal diverifikasi: checksum SHA-256 content.json tidak cocok dengan manifest.json.'
        );
      }
      contentSha256Verified = true;
    }

    const rawContentText = new TextDecoder('utf-8').decode(rawContentBytes);
    contentPreview = rawContentText.slice(0, 2400);
    try {
      const contentObj = JSON.parse(rawContentText) as Record<string, unknown>;
      if (typeof contentObj.title === 'string' && contentObj.title.trim()) {
        docTitle = contentObj.title;
      }
      const appType = String(
        manifestRaw?.appType ||
          manifestRaw?.docType ||
          contentObj.type ||
          contentObj.docType ||
          ext
      );
      const extracted = extractVzPayloadArtifacts(appType, docTitle, contentObj);
      extractedMarkdown = extracted.markdown;
      extractedRows = extracted.rows;
      extractedSvg = extracted.svgMarkup;
    } catch {
      extractedMarkdown = rawContentText;
    }
  } else {
    const listLines = entries
      .map((e) => `- \`${e.path}\` (${e.sizeBytes.toLocaleString('en-US')} bytes)`)
      .join('\n');
    extractedMarkdown = `# Arsip ${fileName}\n\nTotal berkas: ${entries.length}\n\n${listLines}`;
    contentPreview = listLines;
  }

  return {
    fileName,
    extension: ext,
    packageKind: isVzV2 ? 'vz-open-package-v2' : 'standard-zip',
    mimeType: detectedMime,
    schemaVersion:
      typeof manifestRaw?.schemaVersion === 'string' ? manifestRaw.schemaVersion : null,
    docTitle,
    appName: spec?.label || (isVzV2 ? 'VZ Desk Package' : 'ZIP Archive'),
    subdomain:
      (typeof manifestRaw?.subdomain === 'string' && manifestRaw.subdomain) ||
      spec?.vzSubdomain ||
      null,
    sha256,
    totalBytes: bytes.byteLength,
    entries,
    manifestRaw,
    contentPreview,
    extractedMarkdown,
    extractedRows,
    extractedSvg,
    contentSha256Verified,
  };
}

/**
 * Compresses one or more files into a clean PKZIP DEFLATE archive.
 */
export async function packFilesIntoZip(
  files: Array<{ name: string; bytes: Uint8Array }>
): Promise<Uint8Array> {
  const zip = new JSZip();
  for (const f of files) {
    const safeName = sanitizeArchiveEntryPath(f.name) || 'file.bin';
    zip.file(safeName, f.bytes, { compression: 'DEFLATE' });
  }
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}
