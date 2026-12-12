/**
 * Pure, zero-CVE tabular & structured data conversion engine.
 * Supports: CSV, TSV, JSON, YAML, XML, Markdown Table, OOXML (.xlsx), and OpenDocument (.ods).
 * Runs identically in Browser, Node.js, and Cloudflare Workers (via JSZip + js-yaml).
 */
import JSZip from 'jszip';
import * as yaml from 'js-yaml';

export type TabularMatrix = string[][];

export interface WorkbookMetadata {
  title?: string;
  author?: string;
  subject?: string;
  keywords?: string;
  company?: string;
  description?: string;
}

export function escapeXml(str: string): string {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function unescapeXml(str: string): string {
  return String(str)
    .replace(/&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&gt;/g, '>')
    .replace(/&lt;/g, '<')
    .replace(/&amp;/g, '&');
}

/**
 * RFC 4180 compliant CSV/TSV parser handling quoted fields, escaped quotes, and multiline cells.
 */
export function parseDelimitedText(input: string, delimiter: ',' | ';' | '\t' = ','): TabularMatrix {
  const rows: TabularMatrix = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  const text = input.replace(/^\uFEFF/, ''); // strip UTF-8 BOM
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const next = text[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        field += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
    } else {
      if (ch === '"') {
        inQuotes = true;
      } else if (ch === delimiter) {
        row.push(field);
        field = '';
      } else if (ch === '\r' && next === '\n') {
        row.push(field);
        rows.push(row);
        row = [];
        field = '';
        i++;
      } else if (ch === '\n' || ch === '\r') {
        row.push(field);
        rows.push(row);
        row = [];
        field = '';
      } else {
        field += ch;
      }
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  // Drop trailing empty line if present
  while (rows.length > 1 && rows[rows.length - 1].length === 1 && rows[rows.length - 1][0] === '') {
    rows.pop();
  }
  return rows;
}

export function serializeDelimitedText(
  matrix: TabularMatrix,
  delimiter: ',' | ';' | '\t' = ','
): string {
  return matrix
    .map((row) =>
      row
        .map((cell) => {
          const val = cell == null ? '' : String(cell);
          const needsQuote =
            val.includes(delimiter) || val.includes('"') || val.includes('\n') || val.includes('\r');
          if (!needsQuote) return val;
          return `"${val.replace(/"/g, '""')}"`;
        })
        .join(delimiter)
    )
    .join('\r\n');
}

export function matrixToObjects(matrix: TabularMatrix): Record<string, unknown>[] {
  if (matrix.length === 0) return [];
  const rawHeaders = matrix[0].map((h, idx) => (h.trim() ? h.trim() : `column_${idx + 1}`));
  return matrix.slice(1).map((row) => {
    const obj: Record<string, unknown> = {};
    rawHeaders.forEach((header, idx) => {
      const rawVal = row[idx] ?? '';
      if (rawVal === '') {
        obj[header] = '';
      } else if (rawVal === 'true') {
        obj[header] = true;
      } else if (rawVal === 'false') {
        obj[header] = false;
      } else if (/^-?\d+(\.\d+)?$/.test(rawVal) && rawVal.length < 16) {
        obj[header] = Number(rawVal);
      } else {
        obj[header] = rawVal;
      }
    });
    return obj;
  });
}

export function dataToMatrix(parsed: unknown): TabularMatrix {
  if (Array.isArray(parsed)) {
    if (parsed.length === 0) return [['value']];
    if (Array.isArray(parsed[0])) {
      return parsed.map((r) => (Array.isArray(r) ? r.map((c) => (c == null ? '' : String(c))) : [String(r)]));
    }
    if (typeof parsed[0] === 'object' && parsed[0] !== null) {
      const keySet = new Set<string>();
      for (const item of parsed) {
        if (item && typeof item === 'object' && !Array.isArray(item)) {
          Object.keys(item as Record<string, unknown>).forEach((k) => keySet.add(k));
        }
      }
      const headers = Array.from(keySet);
      const rows = parsed.map((item) => {
        const rec = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
        return headers.map((h) => {
          const v = rec[h];
          if (v === null || v === undefined) return '';
          return typeof v === 'object' ? JSON.stringify(v) : String(v);
        });
      });
      return [headers, ...rows];
    }
    return [['value'], ...parsed.map((v) => [String(v)])];
  }
  if (parsed && typeof parsed === 'object') {
    const entries = Object.entries(parsed as Record<string, unknown>);
    // If object wraps a single array property (e.g. { records: [...] }), unwrap it
    if (entries.length === 1 && Array.isArray(entries[0][1])) {
      return dataToMatrix(entries[0][1]);
    }
    return [
      ['key', 'value'],
      ...entries.map(([k, v]) => [k, typeof v === 'object' && v !== null ? JSON.stringify(v) : String(v ?? '')]),
    ];
  }
  return [['value'], [String(parsed ?? '')]];
}

export function matrixToMarkdownTable(matrix: TabularMatrix): string {
  if (matrix.length === 0) return '';
  const colCount = Math.max(...matrix.map((r) => r.length), 1);
  const padRow = (r: string[]) =>
    Array.from({ length: colCount }, (_, i) => (r[i] ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' '));
  const header = padRow(matrix[0]);
  const sep = Array.from({ length: colCount }, () => '---');
  const body = matrix.slice(1).map((r) => `| ${padRow(r).join(' | ')} |`);
  return [`| ${header.join(' | ')} |`, `| ${sep.join(' | ')} |`, ...body].join('\n');
}

export function matrixToHtmlTable(matrix: TabularMatrix, title = 'VZ Convert Data Export'): string {
  const safeTitle = escapeXml(title);
  if (matrix.length === 0) {
    return `<!doctype html><html lang="id"><head><meta charset="utf-8"><title>${safeTitle}</title></head><body><p>Empty table</p></body></html>`;
  }
  const head = matrix[0].map((c) => `<th>${escapeXml(c)}</th>`).join('');
  const body = matrix
    .slice(1)
    .map((r) => `<tr>${r.map((c) => `<td>${escapeXml(c)}</td>`).join('')}</tr>`)
    .join('\n');
  return `<!doctype html>
<html lang="id">
<head>
  <meta charset="utf-8" />
  <title>${safeTitle}</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; margin: 24px; color: #0f172a; background: #ffffff; }
    h1 { font-size: 18px; margin-bottom: 12px; }
    table { border-collapse: collapse; width: 100%; font-size: 13px; }
    th, td { border: 1px solid #cbd5e1; padding: 8px 10px; text-align: left; }
    th { background: #f1f5f9; font-weight: 600; }
    tr:nth-child(even) td { background: #f8fafc; }
  </style>
</head>
<body>
  <h1>${safeTitle}</h1>
  <table>
    <thead><tr>${head}</tr></thead>
    <tbody>${body}</tbody>
  </table>
</body>
</html>`;
}

export function matrixToXml(matrix: TabularMatrix, rootName = 'dataset', rowName = 'row'): string {
  if (matrix.length === 0) return `<?xml version="1.0" encoding="UTF-8"?>\n<${rootName}/>`;
  const headers = matrix[0].map((h, i) => {
    const clean = h
      .trim()
      .replace(/[^a-zA-Z0-9_-]/g, '_')
      .replace(/^([^a-zA-Z_])/, '_$1');
    return clean || `col_${i + 1}`;
  });
  const rowsXml = matrix
    .slice(1)
    .map((r) => {
      const fields = headers
        .map((tag, idx) => `    <${tag}>${escapeXml(r[idx] ?? '')}</${tag}>`)
        .join('\n');
      return `  <${rowName}>\n${fields}\n  </${rowName}>`;
    })
    .join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<${rootName}>\n${rowsXml}\n</${rootName}>`;
}

export function parseXmlToMatrix(xmlText: string): TabularMatrix {
  const rowMatches = Array.from(xmlText.matchAll(/<([a-zA-Z_][\w:-]*)[^>]*>([\s\S]*?)<\/\1>/g));
  // Try to locate repeated child elements
  const innerTagRegex = /<([a-zA-Z_][\w:-]*)[^>]*>([^<]*)<\/\1>/g;
  const objects: Record<string, string>[] = [];

  for (const match of rowMatches) {
    const body = match[2];
    if (!body.includes('<')) continue;
    const fields = Array.from(body.matchAll(innerTagRegex));
    if (fields.length > 0) {
      const rec: Record<string, string> = {};
      for (const f of fields) {
        rec[f[1]] = unescapeXml(f[2].trim());
      }
      objects.push(rec);
    }
  }
  if (objects.length > 0) {
    return dataToMatrix(objects);
  }
  // Flat tag fallback
  const flatFields = Array.from(xmlText.matchAll(innerTagRegex));
  if (flatFields.length > 0) {
    return [
      ['element', 'value'],
      ...flatFields.map((f) => [f[1], unescapeXml(f[2].trim())]),
    ];
  }
  return [['xml_content'], [xmlText.trim()]];
}

function columnIndexToLetters(index: number): string {
  let n = index + 1;
  let letters = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    letters = String.fromCharCode(65 + rem) + letters;
    n = Math.floor((n - 1) / 26);
  }
  return letters;
}

function columnLettersToIndex(letters: string): number {
  let res = 0;
  for (let i = 0; i < letters.length; i++) {
    res = res * 26 + (letters.charCodeAt(i) - 64);
  }
  return res - 1;
}

/**
 * Generates a valid, standards-compliant OOXML Excel (.xlsx) workbook using JSZip with Core & App metadata.
 */
export async function buildXlsxBytes(
  matrix: TabularMatrix,
  sheetName = 'Sheet1',
  meta?: WorkbookMetadata
): Promise<Uint8Array> {
  const safeSheet = sheetName.replace(/[\\/?*[\]:]/g, '').slice(0, 31) || 'Sheet1';
  const nowIso = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
  const zip = new JSZip();

  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
  <Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>
  <Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>
</Types>`;

  const rels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>
  <Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/>
</Relationships>`;

  const workbook = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>
    <sheet name="${escapeXml(safeSheet)}" sheetId="1" r:id="rId1"/>
  </sheets>
</workbook>`;

  const wbRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`;

  const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>
  <fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>
  <borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
  <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
  <cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs>
</styleSheet>`;

  const rowsXml = matrix
    .map((row, rIdx) => {
      const rowNum = rIdx + 1;
      const cellsXml = row
        .map((val, cIdx) => {
          const ref = `${columnIndexToLetters(cIdx)}${rowNum}`;
          const styleAttr = rIdx === 0 ? ' s="1"' : '';
          const strVal = val == null ? '' : String(val);
          if (rIdx > 0 && /^-?\d+(\.\d+)?$/.test(strVal) && strVal.length < 15) {
            return `<c r="${ref}"${styleAttr}><v>${strVal}</v></c>`;
          }
          return `<c r="${ref}" t="inlineStr"${styleAttr}><is><t>${escapeXml(strVal)}</t></is></c>`;
        })
        .join('');
      return `<row r="${rowNum}">${cellsXml}</row>`;
    })
    .join('');

  const sheetXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetData>${rowsXml}</sheetData>
</worksheet>`;

  const coreXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
  <dc:title>${escapeXml(meta?.title?.trim() || safeSheet)}</dc:title>
  <dc:creator>${escapeXml(meta?.author?.trim() || 'VZ Convert (convert.vz.gay)')}</dc:creator>
  ${meta?.subject ? `<dc:subject>${escapeXml(meta.subject)}</dc:subject>` : ''}
  ${meta?.keywords ? `<cp:keywords>${escapeXml(meta.keywords)}</cp:keywords>` : ''}
  ${meta?.description ? `<dc:description>${escapeXml(meta.description)}</dc:description>` : ''}
  <dcterms:created xsi:type="dcterms:W3CDTF">${nowIso}</dcterms:created>
  <dcterms:modified xsi:type="dcterms:W3CDTF">${nowIso}</dcterms:modified>
</cp:coreProperties>`;

  const appXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties">
  <Application>VZ Convert (convert.vz.gay)</Application>
  ${meta?.company ? `<Company>${escapeXml(meta.company)}</Company>` : ''}
</Properties>`;

  zip.file('[Content_Types].xml', contentTypes);
  zip.file('_rels/.rels', rels);
  zip.file('xl/workbook.xml', workbook);
  zip.file('xl/_rels/workbook.xml.rels', wbRels);
  zip.file('xl/styles.xml', styles);
  zip.file('xl/worksheets/sheet1.xml', sheetXml);
  zip.file('docProps/core.xml', coreXml);
  zip.file('docProps/app.xml', appXml);

  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

/**
 * Parses an OOXML Excel (.xlsx) buffer into a 2D TabularMatrix (supports sharedStrings, inlineStr, and numeric values).
 */
export async function parseXlsxBytes(bytes: Uint8Array): Promise<TabularMatrix> {
  const zip = await JSZip.loadAsync(bytes);

  const sharedStrings: string[] = [];
  const ssFile = zip.file('xl/sharedStrings.xml');
  if (ssFile) {
    const ssXml = await ssFile.async('string');
    const siMatches = Array.from(ssXml.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g));
    for (const si of siMatches) {
      const tMatches = Array.from(si[1].matchAll(/<t(?:\s+[^>]*)?>([\s\S]*?)<\/t>/g));
      sharedStrings.push(tMatches.map((m) => unescapeXml(m[1])).join(''));
    }
  }

  const sheetFile =
    zip.file('xl/worksheets/sheet1.xml') ||
    Object.values(zip.files).find((f) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(f.name));
  if (!sheetFile) {
    throw new Error('Worksheet XML tidak ditemukan di dalam berkas .xlsx.');
  }

  const sheetXml = await sheetFile.async('string');
  const rows: TabularMatrix = [];
  const rowMatches = Array.from(sheetXml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g));

  for (const rm of rowMatches) {
    const rowBody = rm[1];
    const rowCells: string[] = [];
    const cellMatches = Array.from(rowBody.matchAll(/<c\b([^>]*)>([\s\S]*?)<\/c>/g));
    let nextCol = 0;

    for (const cm of cellMatches) {
      const attrs = cm[1];
      const cellBody = cm[2];
      const refMatch = attrs.match(/\br="([A-Z]+)\d+"/i);
      const colIdx = refMatch ? columnLettersToIndex(refMatch[1].toUpperCase()) : nextCol;
      while (rowCells.length < colIdx) rowCells.push('');

      const typeMatch = attrs.match(/\bt="([^"]+)"/);
      const cellType = typeMatch ? typeMatch[1] : 'n';

      let value = '';
      if (cellType === 's') {
        const vMatch = cellBody.match(/<v>(\d+)<\/v>/);
        const idx = vMatch ? Number(vMatch[1]) : -1;
        value = sharedStrings[idx] ?? '';
      } else if (cellType === 'inlineStr') {
        const tMatches = Array.from(cellBody.matchAll(/<t(?:\s+[^>]*)?>([\s\S]*?)<\/t>/g));
        value = tMatches.map((m) => unescapeXml(m[1])).join('');
      } else {
        const vMatch = cellBody.match(/<v>([\s\S]*?)<\/v>/);
        value = vMatch ? unescapeXml(vMatch[1]) : '';
      }

      rowCells[colIdx] = value;
      nextCol = colIdx + 1;
    }
    if (rowCells.length > 0) rows.push(rowCells);
  }

  return rows;
}

/**
 * Generates an OpenDocument Spreadsheet (.ods) file compatible with LibreOffice Calc & VZ Sheets,
 * including standard `meta.xml`.
 */
export async function buildOdsBytes(
  matrix: TabularMatrix,
  sheetName = 'Sheet1',
  meta?: WorkbookMetadata
): Promise<Uint8Array> {
  const nowIso = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
  const zip = new JSZip();
  zip.file('mimetype', 'application/vnd.oasis.opendocument.spreadsheet', { compression: 'STORE' });

  const manifest = `<?xml version="1.0" encoding="UTF-8"?>
<manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0" manifest:version="1.2">
  <manifest:file-entry manifest:full-path="/" manifest:media-type="application/vnd.oasis.opendocument.spreadsheet"/>
  <manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/>
  <manifest:file-entry manifest:full-path="meta.xml" manifest:media-type="text/xml"/>
</manifest:manifest>`;

  const rowsXml = matrix
    .map((row) => {
      const cellsXml = row
        .map((val) => {
          const s = val == null ? '' : String(val);
          if (/^-?\d+(\.\d+)?$/.test(s) && s.length < 15) {
            return `<table:table-cell office:value-type="float" office:value="${s}"><text:p>${escapeXml(s)}</text:p></table:table-cell>`;
          }
          return `<table:table-cell office:value-type="string"><text:p>${escapeXml(s)}</text:p></table:table-cell>`;
        })
        .join('');
      return `<table:table-row>${cellsXml}</table:table-row>`;
    })
    .join('');

  const keywordsXml = (meta?.keywords || '')
    .split(/[,;]+/)
    .map((k) => k.trim())
    .filter(Boolean)
    .map((k) => `<meta:keyword>${escapeXml(k)}</meta:keyword>`)
    .join('\n    ');

  const metaXml = `<?xml version="1.0" encoding="UTF-8"?>
<office:document-meta xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:meta="urn:oasis:names:tc:opendocument:xmlns:meta:1.0" office:version="1.2">
  <office:meta>
    <meta:generator>VZ Convert (convert.vz.gay)</meta:generator>
    <dc:title>${escapeXml(meta?.title?.trim() || sheetName)}</dc:title>
    <dc:creator>${escapeXml(meta?.author?.trim() || 'VZ Convert (convert.vz.gay)')}</dc:creator>
    ${meta?.subject ? `<dc:subject>${escapeXml(meta.subject)}</dc:subject>` : ''}
    ${meta?.description ? `<dc:description>${escapeXml(meta.description)}</dc:description>` : ''}
    ${keywordsXml}
    ${meta?.company ? `<meta:user-defined meta:name="Company">${escapeXml(meta.company)}</meta:user-defined>` : ''}
    <meta:creation-date>${nowIso}</meta:creation-date>
  </office:meta>
</office:document-meta>`;

  const contentXml = `<?xml version="1.0" encoding="UTF-8"?>
<office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" office:version="1.2">
  <office:body>
    <office:spreadsheet>
      <table:table table:name="${escapeXml(sheetName)}">
        ${rowsXml}
      </table:table>
    </office:spreadsheet>
  </office:body>
</office:document-content>`;

  zip.file('META-INF/manifest.xml', manifest);
  zip.file('meta.xml', metaXml);
  zip.file('content.xml', contentXml);
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

/**
 * Parses an OpenDocument Spreadsheet (.ods) buffer into a TabularMatrix.
 */
export async function parseOdsBytes(bytes: Uint8Array): Promise<TabularMatrix> {
  const zip = await JSZip.loadAsync(bytes);
  const contentFile = zip.file('content.xml');
  if (!contentFile) {
    throw new Error('Berkas content.xml tidak ditemukan di dalam arsip .ods.');
  }
  const xml = await contentFile.async('string');
  const rows: TabularMatrix = [];
  const rowMatches = Array.from(xml.matchAll(/<table:table-row\b[^>]*>([\s\S]*?)<\/table:table-row>/g));

  for (const rm of rowMatches) {
    const rowCells: string[] = [];
    const cellMatches = Array.from(
      rm[1].matchAll(/<table:table-cell\b([^>]*)(?:\/>|>([\s\S]*?)<\/table:table-cell>)/g)
    );
    for (const cm of cellMatches) {
      const attrs = cm[1] || '';
      const body = cm[2] || '';
      const repeatMatch = attrs.match(/table:number-columns-repeated="(\d+)"/);
      const repeat = repeatMatch ? Math.min(Number(repeatMatch[1]), 64) : 1;
      const pMatches = Array.from(body.matchAll(/<text:p[^>]*>([\s\S]*?)<\/text:p>/g));
      const text = pMatches.map((m) => unescapeXml(m[1].replace(/<[^>]+>/g, ''))).join('\n');
      // Avoid exploding trailing empty repeated columns in LibreOffice ODS
      if (!text && repeat > 10) continue;
      for (let i = 0; i < repeat; i++) {
        rowCells.push(text);
      }
    }
    if (rowCells.some((c) => c.trim().length > 0)) {
      rows.push(rowCells);
    }
  }
  return rows;
}

export async function parseStructuredDataToMatrix(
  ext: string,
  bytes: Uint8Array,
  delimiter: ',' | ';' | '\t' = ','
): Promise<{ matrix: TabularMatrix; rawObject?: unknown }> {
  const lower = ext.toLowerCase();
  if (lower === 'xlsx') {
    const matrix = await parseXlsxBytes(bytes);
    return { matrix, rawObject: matrixToObjects(matrix) };
  }
  if (lower === 'ods') {
    const matrix = await parseOdsBytes(bytes);
    return { matrix, rawObject: matrixToObjects(matrix) };
  }
  const text = new TextDecoder('utf-8').decode(bytes);
  if (lower === 'csv') {
    const matrix = parseDelimitedText(text, delimiter);
    return { matrix, rawObject: matrixToObjects(matrix) };
  }
  if (lower === 'tsv') {
    const matrix = parseDelimitedText(text, '\t');
    return { matrix, rawObject: matrixToObjects(matrix) };
  }
  if (lower === 'json') {
    const trimmed = text.trim();
    // Support JSONL (.jsonl.txt) as well as standard JSON
    if (trimmed.includes('\n') && !trimmed.startsWith('[') && !trimmed.startsWith('{')) {
      const lines = trimmed
        .split(/\r?\n/)
        .filter((l) => l.trim().length > 0)
        .map((l) => JSON.parse(l));
      return { matrix: dataToMatrix(lines), rawObject: lines };
    }
    const parsed = JSON.parse(trimmed);
    return { matrix: dataToMatrix(parsed), rawObject: parsed };
  }
  if (lower === 'yaml' || lower === 'yml') {
    const parsed = yaml.load(text);
    return { matrix: dataToMatrix(parsed), rawObject: parsed };
  }
  if (lower === 'xml') {
    const matrix = parseXmlToMatrix(text);
    return { matrix, rawObject: matrixToObjects(matrix) };
  }
  const matrix = parseDelimitedText(text, delimiter);
  return { matrix, rawObject: matrixToObjects(matrix) };
}

export async function convertTabularData(params: {
  sourceExt: string;
  targetExt: string;
  bytes: Uint8Array;
  baseName: string;
  delimiter?: ',' | ';' | '\t';
  prettyJson?: boolean;
  sheetName?: string;
  metadata?: WorkbookMetadata;
}): Promise<{ bytes: Uint8Array; mimeType: string; previewText: string }> {
  const { matrix, rawObject } = await parseStructuredDataToMatrix(
    params.sourceExt,
    params.bytes,
    params.delimiter || ','
  );

  const enc = new TextEncoder();
  const target = params.targetExt.toLowerCase();

  if (target === 'csv') {
    const out = serializeDelimitedText(matrix, params.delimiter || ',');
    return { bytes: enc.encode(out), mimeType: 'text/csv;charset=utf-8', previewText: out };
  }
  if (target === 'tsv') {
    const out = serializeDelimitedText(matrix, '\t');
    return { bytes: enc.encode(out), mimeType: 'text/tab-separated-values;charset=utf-8', previewText: out };
  }
  if (target === 'json') {
    const data =
      params.sourceExt === 'yaml' || params.sourceExt === 'yml'
        ? rawObject ?? matrixToObjects(matrix)
        : matrixToObjects(matrix);
    const out = JSON.stringify(data, null, params.prettyJson !== false ? 2 : 0);
    return { bytes: enc.encode(out), mimeType: 'application/json;charset=utf-8', previewText: out };
  }
  if (target === 'yaml' || target === 'yml') {
    const data =
      params.sourceExt === 'json' ? rawObject ?? matrixToObjects(matrix) : matrixToObjects(matrix);
    const out = yaml.dump(data, { noRefs: true, lineWidth: 100 });
    return { bytes: enc.encode(out), mimeType: 'application/x-yaml;charset=utf-8', previewText: out };
  }
  if (target === 'xml') {
    const out = matrixToXml(matrix, 'vz_dataset', 'record');
    return { bytes: enc.encode(out), mimeType: 'application/xml;charset=utf-8', previewText: out };
  }
  if (target === 'md') {
    const out = `# ${params.baseName}\n\n${matrixToMarkdownTable(matrix)}\n`;
    return { bytes: enc.encode(out), mimeType: 'text/markdown;charset=utf-8', previewText: out };
  }
  if (target === 'html') {
    const out = matrixToHtmlTable(matrix, params.metadata?.title || params.baseName);
    return { bytes: enc.encode(out), mimeType: 'text/html;charset=utf-8', previewText: out };
  }
  if (target === 'xlsx') {
    const outBytes = await buildXlsxBytes(matrix, params.sheetName || params.baseName || 'Sheet1', params.metadata);
    return {
      bytes: outBytes,
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      previewText: matrixToMarkdownTable(matrix.slice(0, 20)),
    };
  }
  if (target === 'ods') {
    const outBytes = await buildOdsBytes(matrix, params.sheetName || params.baseName || 'Sheet1', params.metadata);
    return {
      bytes: outBytes,
      mimeType: 'application/vnd.oasis.opendocument.spreadsheet',
      previewText: matrixToMarkdownTable(matrix.slice(0, 20)),
    };
  }
  throw new Error(`Target data format "${target}" belum didukung pada konverter tabular.`);
}
