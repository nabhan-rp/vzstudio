/**
 * Pure TypeScript Adobe & Corel Native Parser / Converter Engine (Browser & Node.js compatible).
 * Zero DOM dependencies — safely executes inside browser Web Workers, Node.js tests, and Edge runtimes.
 *
 * Supported local-instant formats:
 * - Publishing / XML / Forms: .idml (InDesign Markup ZIP), .mif (FrameMaker), .xmp (Adobe XMP RDF),
 *   .xfdf & .fdf (Acrobat Forms Data -> VZ Forms / JSON / CSV / MD / PDF), .prproj (Premiere Pro GZip XML),
 *   .aepx (After Effects XML)
 * - Vector / UI: .xd (Adobe XD ZIP package -> SVG / MD / JSON / PDF), .fxg (Adobe Flash XML Graphics -> SVG / MD / JSON)
 * - Swatches / Palettes / Gradients / Brushes / LUTs: .ase (Adobe Swatch Exchange), .aco (Photoshop Swatch),
 *   .act (Adobe 256-Color Table), .grd (Photoshop Gradient), .abr (Photoshop Brush inspector),
 *   .cube (Adobe/Iridas 3D LUT), .csl (Corel Symbol Library inspector)
 */
import JSZip from 'jszip';

export interface SwatchColorEntry {
  name: string;
  hex: string;
  r: number;
  g: number;
  b: number;
  space: string;
  group?: string;
}

export interface ParsedAdobeCorelArtifact {
  format: string;
  title: string;
  markdown: string;
  plainText: string;
  jsonPayload: Record<string, unknown>;
  svgOutput?: string;
  csvRows?: string[][];
  vzFormFields?: Array<{
    id: string;
    name: string;
    label: string;
    type: 'text' | 'checkbox' | 'radio' | 'dropdown';
    value?: string;
    options?: string[];
  }>;
}

export const LOCAL_ADOBE_COREL_DOC_INPUTS = new Set([
  'idml',
  'mif',
  'xmp',
  'xfdf',
  'fdf',
  'prproj',
  'aepx',
]);

export const LOCAL_ADOBE_COREL_VECTOR_INPUTS = new Set([
  'xd',
  'fxg',
  'csl',
]);

export const LOCAL_ADOBE_COREL_SWATCH_INPUTS = new Set([
  'ase',
  'aco',
  'act',
  'grd',
  'abr',
  'cube',
]);

export function isLocalAdobeCorelFormat(extRaw: string): boolean {
  const ext = extRaw.trim().toLowerCase().replace(/^\.+/, '');
  return (
    LOCAL_ADOBE_COREL_DOC_INPUTS.has(ext) ||
    LOCAL_ADOBE_COREL_VECTOR_INPUTS.has(ext) ||
    LOCAL_ADOBE_COREL_SWATCH_INPUTS.has(ext)
  );
}

function clampByte(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(255, Math.round(n)));
}

function rgbToHex(r: number, g: number, b: number): string {
  const to2 = (v: number) => clampByte(v).toString(16).padStart(2, '0').toUpperCase();
  return `#${to2(r)}${to2(g)}${to2(b)}`;
}

function cmykToRgb(c: number, m: number, y: number, k: number): [number, number, number] {
  const r = clampByte(255 * (1 - c) * (1 - k));
  const g = clampByte(255 * (1 - m) * (1 - k));
  const b = clampByte(255 * (1 - y) * (1 - k));
  return [r, g, b];
}

function labToRgb(l: number, a: number, b: number): [number, number, number] {
  const fy = (l + 16) / 116;
  const fx = a / 500 + fy;
  const fz = fy - b / 200;
  const cube = (t: number) => (t ** 3 > 0.008856 ? t ** 3 : (t - 16 / 116) / 7.787);
  const x = cube(fx) * 0.95047;
  const y = cube(fy) * 1.0;
  const z = cube(fz) * 1.08883;
  const gamma = (u: number) => (u <= 0.0031308 ? 12.92 * u : 1.055 * Math.pow(Math.max(0, u), 1 / 2.4) - 0.055);
  const rr = gamma(x * 3.2406 + y * -1.5372 + z * -0.4986);
  const gg = gamma(x * -0.9689 + y * 1.8758 + z * 0.0415);
  const bb = gamma(x * 0.0557 + y * -0.204 + z * 1.057);
  return [clampByte(rr * 255), clampByte(gg * 255), clampByte(bb * 255)];
}

function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function decodeXmlEntities(text: string): string {
  return text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, dec) => String.fromCharCode(Number(dec)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/&amp;/g, '&');
}

function decodeUtf16Be(bytes: Uint8Array, offset: number, charCount: number): string {
  const chars: string[] = [];
  for (let i = 0; i < charCount; i++) {
    const pos = offset + i * 2;
    if (pos + 1 >= bytes.length) break;
    const code = (bytes[pos] << 8) | bytes[pos + 1];
    if (code === 0) break;
    chars.push(String.fromCharCode(code));
  }
  return chars.join('');
}

function buildPaletteSvg(title: string, colors: SwatchColorEntry[]): string {
  const safeColors = colors.length > 0 ? colors.slice(0, 128) : [{ name: 'Empty Palette', hex: '#2563EB', r: 37, g: 99, b: 235, space: 'RGB' }];
  const cols = Math.min(8, Math.max(2, Math.ceil(Math.sqrt(safeColors.length))));
  const cardW = 132;
  const cardH = 92;
  const gap = 12;
  const pad = 24;
  const headerH = 44;
  const rows = Math.ceil(safeColors.length / cols);
  const width = pad * 2 + cols * cardW + (cols - 1) * gap;
  const height = pad * 2 + headerH + rows * cardH + (rows - 1) * gap;

  const rects = safeColors.map((swatch, idx) => {
    const col = idx % cols;
    const row = Math.floor(idx / cols);
    const x = pad + col * (cardW + gap);
    const y = pad + headerH + row * (cardH + gap);
    const shortName = (swatch.name || swatch.hex).slice(0, 18);
    return `
      <g transform="translate(${x}, ${y})">
        <rect x="0" y="0" width="${cardW}" height="${cardH}" rx="8" fill="#FFFFFF" stroke="#E2E8F0" stroke-width="1" />
        <rect x="0" y="0" width="${cardW}" height="52" rx="8" fill="${swatch.hex}" />
        <rect x="0" y="42" width="${cardW}" height="10" fill="${swatch.hex}" />
        <text x="8" y="68" font-family="ui-sans-serif, system-ui, sans-serif" font-size="11" font-weight="600" fill="#0F172A">${escapeXml(shortName)}</text>
        <text x="8" y="83" font-family="ui-monospace, monospace" font-size="10" fill="#475569">${escapeXml(swatch.hex)} · ${escapeXml(swatch.space)}</text>
      </g>`;
  });

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
  <rect width="100%" height="100%" fill="#F8FAFC" />
  <text x="${pad}" y="${pad + 18}" font-family="ui-sans-serif, system-ui, sans-serif" font-size="16" font-weight="700" fill="#0F172A">${escapeXml(title)}</text>
  <text x="${pad}" y="${pad + 34}" font-family="ui-sans-serif, system-ui, sans-serif" font-size="11" fill="#64748B">${safeColors.length} swatches · VZ Convert Palette Sheet</text>
  ${rects.join('\n')}
</svg>`;
}

/**
 * Parses Adobe Swatch Exchange (.ase) binary buffer (ASEF v1.0).
 */
export function parseAdobeAseSwatches(bytes: Uint8Array): SwatchColorEntry[] {
  const colors: SwatchColorEntry[] = [];
  if (bytes.length < 12) return colors;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const sig = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
  if (sig !== 'ASEF') return colors;

  const blockCount = view.getUint32(8, false);
  let offset = 12;
  let currentGroup = '';

  for (let i = 0; i < blockCount && offset + 6 <= bytes.length; i++) {
    const blockType = view.getUint16(offset, false);
    const blockLen = view.getUint32(offset + 2, false);
    offset += 6;
    const blockEnd = Math.min(bytes.length, offset + blockLen);

    if (blockType === 0xc001) {
      // Group start
      if (offset + 2 <= blockEnd) {
        const nameLen = view.getUint16(offset, false);
        currentGroup = decodeUtf16Be(bytes, offset + 2, nameLen).trim();
      }
    } else if (blockType === 0xc002) {
      currentGroup = '';
    } else if (blockType === 0x0001 && offset + 2 <= blockEnd) {
      const nameLen = view.getUint16(offset, false);
      let pos = offset + 2;
      const name = decodeUtf16Be(bytes, pos, nameLen).trim() || `Swatch ${colors.length + 1}`;
      pos += nameLen * 2;
      if (pos + 4 <= blockEnd) {
        const model = String.fromCharCode(bytes[pos], bytes[pos + 1], bytes[pos + 2], bytes[pos + 3]).trim();
        pos += 4;
        let r = 0;
        let g = 0;
        let b = 0;
        if (model === 'RGB' && pos + 12 <= blockEnd) {
          r = clampByte(view.getFloat32(pos, false) * 255);
          g = clampByte(view.getFloat32(pos + 4, false) * 255);
          b = clampByte(view.getFloat32(pos + 8, false) * 255);
        } else if (model === 'CMYK' && pos + 16 <= blockEnd) {
          [r, g, b] = cmykToRgb(
            view.getFloat32(pos, false),
            view.getFloat32(pos + 4, false),
            view.getFloat32(pos + 8, false),
            view.getFloat32(pos + 12, false)
          );
        } else if (model === 'LAB' && pos + 12 <= blockEnd) {
          [r, g, b] = labToRgb(
            view.getFloat32(pos, false) * 100,
            view.getFloat32(pos + 4, false),
            view.getFloat32(pos + 8, false)
          );
        } else if (model === 'Gray' && pos + 4 <= blockEnd) {
          const gray = clampByte(view.getFloat32(pos, false) * 255);
          r = gray;
          g = gray;
          b = gray;
        }
        colors.push({
          name,
          hex: rgbToHex(r, g, b),
          r,
          g,
          b,
          space: model || 'RGB',
          group: currentGroup || undefined,
        });
      }
    }
    offset = blockEnd;
  }
  return colors;
}

/**
 * Parses Adobe Photoshop Color Swatch (.aco) binary buffer (Version 1 & Version 2 with names).
 */
export function parseAdobeAcoSwatches(bytes: Uint8Array): SwatchColorEntry[] {
  const colors: SwatchColorEntry[] = [];
  if (bytes.length < 4) return colors;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  let offset = 0;
  const version1 = view.getUint16(offset, false);
  const count1 = view.getUint16(offset + 2, false);
  offset += 4;

  const parseColorTuple = (spaceId: number, w: number, x: number, y: number, z: number): { r: number; g: number; b: number; space: string } => {
    if (spaceId === 0) {
      return { r: clampByte(w / 257), g: clampByte(x / 257), b: clampByte(y / 257), space: 'RGB' };
    }
    if (spaceId === 2) {
      const [r, g, b] = cmykToRgb(1 - w / 65535, 1 - x / 65535, 1 - y / 65535, 1 - z / 65535);
      return { r, g, b, space: 'CMYK' };
    }
    if (spaceId === 8) {
      const gray = clampByte((1 - w / 10000) * 255);
      return { r: gray, g: gray, b: gray, space: 'Gray' };
    }
    return { r: clampByte(w / 257), g: clampByte(x / 257), b: clampByte(y / 257), space: `Space-${spaceId}` };
  };

  if (version1 === 1) {
    const v1End = offset + count1 * 10;
    // Check if version 2 follows immediately (contains swatch names)
    if (v1End + 4 <= bytes.length && view.getUint16(v1End, false) === 2) {
      offset = v1End + 4;
      const count2 = view.getUint16(v1End + 2, false);
      for (let i = 0; i < count2 && offset + 14 <= bytes.length; i++) {
        const spaceId = view.getUint16(offset, false);
        const w = view.getUint16(offset + 2, false);
        const x = view.getUint16(offset + 4, false);
        const y = view.getUint16(offset + 6, false);
        const z = view.getUint16(offset + 8, false);
        const nameLen = view.getUint32(offset + 10, false);
        offset += 14;
        const name = decodeUtf16Be(bytes, offset, nameLen).trim() || `ACO Color ${i + 1}`;
        offset += nameLen * 2;
        const rgb = parseColorTuple(spaceId, w, x, y, z);
        colors.push({ name, hex: rgbToHex(rgb.r, rgb.g, rgb.b), ...rgb });
      }
      return colors;
    }

    for (let i = 0; i < count1 && offset + 10 <= bytes.length; i++) {
      const spaceId = view.getUint16(offset, false);
      const w = view.getUint16(offset + 2, false);
      const x = view.getUint16(offset + 4, false);
      const y = view.getUint16(offset + 6, false);
      const z = view.getUint16(offset + 8, false);
      offset += 10;
      const rgb = parseColorTuple(spaceId, w, x, y, z);
      colors.push({ name: `ACO Color ${i + 1}`, hex: rgbToHex(rgb.r, rgb.g, rgb.b), ...rgb });
    }
  }
  return colors;
}

/**
 * Parses Adobe Color Table (.act) — 768 bytes (256 RGB triplets) or 772 bytes (with color count at offset 768).
 */
export function parseAdobeActPalette(bytes: Uint8Array): SwatchColorEntry[] {
  const colors: SwatchColorEntry[] = [];
  let count = Math.min(256, Math.floor(bytes.length / 3));
  if (bytes.length >= 770) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const declared = view.getUint16(768, false);
    if (declared > 0 && declared <= 256) count = declared;
  }
  for (let i = 0; i < count; i++) {
    const r = bytes[i * 3];
    const g = bytes[i * 3 + 1];
    const b = bytes[i * 3 + 2];
    colors.push({
      name: `Index #${String(i).padStart(3, '0')}`,
      hex: rgbToHex(r, g, b),
      r,
      g,
      b,
      space: 'RGB',
    });
  }
  return colors;
}

/**
 * Parses Adobe / Iridas 3D LUT (.cube) text format into metadata + sampled color palette.
 */
export function parseAdobeCubeLut(text: string): { title: string; lutSize: number; entriesCount: number; samples: SwatchColorEntry[] } {
  const lines = text.split(/\r?\n/);
  let title = 'Adobe 3D LUT';
  let lutSize = 0;
  const triples: Array<[number, number, number]> = [];
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    if (/^TITLE\s+/i.test(line)) {
      title = line.replace(/^TITLE\s+/i, '').replace(/^["']|["']$/g, '').trim() || title;
      continue;
    }
    const sizeMatch = line.match(/^LUT_(?:3D|1D)_SIZE\s+(\d+)/i);
    if (sizeMatch) {
      lutSize = Number(sizeMatch[1]);
      continue;
    }
    const parts = line.split(/\s+/);
    if (parts.length === 3 && parts.every((p) => /^-?\d+(?:\.\d+)?$/.test(p))) {
      triples.push([Number(parts[0]), Number(parts[1]), Number(parts[2])]);
    }
  }
  const stride = Math.max(1, Math.floor(triples.length / 32));
  const samples: SwatchColorEntry[] = [];
  for (let i = 0; i < triples.length && samples.length < 32; i += stride) {
    const [rf, gf, bf] = triples[i];
    const r = clampByte(rf * 255);
    const g = clampByte(gf * 255);
    const b = clampByte(bf * 255);
    samples.push({ name: `LUT[${i}]`, hex: rgbToHex(r, g, b), r, g, b, space: 'LUT-RGB' });
  }
  return { title, lutSize, entriesCount: triples.length, samples };
}

/**
 * Parses Adobe InDesign Markup Language (.idml) ZIP archive into clean Markdown & structured story JSON.
 */
export async function parseIdmlToArtifact(bytes: Uint8Array, fileName: string): Promise<ParsedAdobeCorelArtifact> {
  const zip = await JSZip.loadAsync(bytes);
  const storyPaths = Object.keys(zip.files)
    .filter((p) => /^Stories\/Story_.*\.xml$/i.test(p) && !zip.files[p].dir)
    .sort();
  const spreadCount = Object.keys(zip.files).filter((p) => /^Spreads\/Spread_.*\.xml$/i.test(p)).length;

  const paragraphs: string[] = [];
  const stories: Array<{ path: string; text: string }> = [];

  for (const path of storyPaths) {
    const xml = await zip.files[path].async('string');
    const contentMatches = [...xml.matchAll(/<Content>([\s\S]*?)<\/Content>/gi)];
    const text = contentMatches
      .map((m) => decodeXmlEntities(m[1]).trim())
      .filter(Boolean)
      .join(' ');
    if (text) {
      stories.push({ path, text });
      paragraphs.push(text);
    }
  }

  const baseTitle = fileName.replace(/\.idml$/i, '') || 'InDesign Document';
  const markdown = [
    `# ${baseTitle}`,
    '',
    `> Extracted from Adobe InDesign Markup Language (.idml) · ${spreadCount} spread(s), ${stories.length} story XML file(s).`,
    '',
    ...(paragraphs.length > 0 ? paragraphs.map((p) => `${p}\n`) : ['*(Tidak ditemukan teks Content di Stories/*.xml)*']),
  ].join('\n');

  return {
    format: 'idml',
    title: baseTitle,
    markdown,
    plainText: paragraphs.join('\n\n') || baseTitle,
    jsonPayload: {
      format: 'idml',
      fileName,
      spreadCount,
      storyCount: stories.length,
      stories,
    },
  };
}

/**
 * Parses Adobe XD (.xd) ZIP package into an SVG artboard summary + Markdown & JSON manifest.
 */
export async function parseAdobeXdToArtifact(bytes: Uint8Array, fileName: string): Promise<ParsedAdobeCorelArtifact> {
  const zip = await JSZip.loadAsync(bytes);
  const baseTitle = fileName.replace(/\.xd$/i, '') || 'Adobe XD Design';
  let manifestJson: Record<string, unknown> = {};
  if (zip.files['manifest']) {
    try {
      manifestJson = JSON.parse(await zip.files['manifest'].async('string')) as Record<string, unknown>;
    } catch {
      manifestJson = {};
    }
  }

  const artboards: Array<{ name: string; width: number; height: number; texts: string[] }> = [];
  const agcPaths = Object.keys(zip.files).filter((p) => /artwork\/.*graphicContent\.agc$/i.test(p));
  for (const p of agcPaths) {
    try {
      const parsed = JSON.parse(await zip.files[p].async('string')) as Record<string, unknown>;
      const rawStr = JSON.stringify(parsed);
      const texts = [...rawStr.matchAll(/"rawText"\s*:\s*"([^"]+)"/g)].map((m) => m[1]);
      artboards.push({
        name: p.split('/').slice(-3, -2)[0] || `Artboard ${artboards.length + 1}`,
        width: 1280,
        height: 720,
        texts,
      });
    } catch {
      // Ignore malformed AGC entries
    }
  }

  const allTexts = artboards.flatMap((a) => a.texts);
  const svgCards = (artboards.length > 0 ? artboards : [{ name: baseTitle, width: 1280, height: 720, texts: [] }])
    .slice(0, 8)
    .map((ab, i) => {
      const y = 72 + i * 116;
      const previewLine = (ab.texts[0] || `${ab.width}×${ab.height}px artboard`).slice(0, 72);
      return `<g transform="translate(24, ${y})">
        <rect x="0" y="0" width="752" height="96" rx="10" fill="#FFFFFF" stroke="#CBD5E1" stroke-width="1.5" />
        <text x="18" y="34" font-family="ui-sans-serif, system-ui, sans-serif" font-size="15" font-weight="700" fill="#0F172A">${escapeXml(ab.name)}</text>
        <text x="18" y="60" font-family="ui-sans-serif, system-ui, sans-serif" font-size="12" fill="#475569">${escapeXml(previewLine)}</text>
        <text x="18" y="80" font-family="ui-monospace, monospace" font-size="10" fill="#2563EB">${ab.texts.length} text node(s)</text>
      </g>`;
    });

  const svgHeight = Math.max(240, 96 + Math.max(1, svgCards.length) * 116);
  const svgOutput = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="800" height="${svgHeight}" viewBox="0 0 800 ${svgHeight}">
  <rect width="100%" height="100%" fill="#F8FAFC" />
  <text x="24" y="36" font-family="ui-sans-serif, system-ui, sans-serif" font-size="18" font-weight="700" fill="#0F172A">${escapeXml(baseTitle)} (.xd)</text>
  <text x="24" y="54" font-family="ui-sans-serif, system-ui, sans-serif" font-size="11" fill="#64748B">Adobe XD Package · ${artboards.length} artboard(s) extracted by VZ Convert</text>
  ${svgCards.join('\n')}
</svg>`;

  const markdown = [
    `# ${baseTitle} (Adobe XD)`,
    '',
    `- **Artboards:** ${artboards.length}`,
    `- **Text Nodes:** ${allTexts.length}`,
    '',
    ...artboards.map((a) => `## ${a.name}\n\n${a.texts.length > 0 ? a.texts.map((t) => `- ${t}`).join('\n') : '_No text layers_'}\n`),
  ].join('\n');

  return {
    format: 'xd',
    title: baseTitle,
    markdown,
    plainText: allTexts.join('\n') || baseTitle,
    svgOutput,
    jsonPayload: {
      format: 'xd',
      fileName,
      manifestName: manifestJson.name || baseTitle,
      artboards,
    },
  };
}

/**
 * Parses Adobe FrameMaker Maker Interchange Format (.mif) plain-text markup.
 */
export function parseFrameMakerMifToArtifact(text: string, fileName: string): ParsedAdobeCorelArtifact {
  const baseTitle = fileName.replace(/\.mif$/i, '') || 'FrameMaker Document';
  const strings = [...text.matchAll(/<String\s+`([^']*)'>/g)]
    .map((m) => m[1].replace(/\\>/g, '>').replace(/\\t/g, '\t').trim())
    .filter(Boolean);

  const versionMatch = text.match(/<MIFFile\s+([\d.]+)>/i);
  const version = versionMatch ? versionMatch[1] : 'unknown';

  const markdown = [
    `# ${baseTitle}`,
    '',
    `> Extracted from Adobe FrameMaker MIF (version ${version}) · ${strings.length} text segment(s).`,
    '',
    ...(strings.length > 0 ? strings.map((s) => `${s}\n`) : ['*(Tidak ditemukan tag `<String>` di berkas MIF)*']),
  ].join('\n');

  return {
    format: 'mif',
    title: baseTitle,
    markdown,
    plainText: strings.join('\n') || baseTitle,
    jsonPayload: {
      format: 'mif',
      version,
      segmentCount: strings.length,
      segments: strings,
    },
  };
}

/**
 * Parses Adobe Acrobat XFDF (.xfdf) and FDF (.fdf) form data files — bridges cleanly to VZ Forms (.vzform), JSON, CSV, and Markdown.
 */
export function parseAcrobatFormsData(text: string, ext: 'xfdf' | 'fdf', fileName: string): ParsedAdobeCorelArtifact {
  const baseTitle = fileName.replace(/\.(?:xfdf|fdf)$/i, '') || 'Acrobat Form Data';
  const fields: Array<{ name: string; value: string }> = [];

  if (ext === 'xfdf') {
    const matches = [...text.matchAll(/<field\s+name="([^"]+)"[^>]*>[\s\S]*?<value>([\s\S]*?)<\/value>[\s\S]*?<\/field>/gi)];
    for (const m of matches) {
      fields.push({ name: decodeXmlEntities(m[1]), value: decodeXmlEntities(m[2]).trim() });
    }
  } else {
    // FDF dictionary: /T (FieldName) /V (Value)
    const matches = [...text.matchAll(/\/T\s*\(([^)]+)\)\s*\/V\s*\(([^)]*)\)/g)];
    for (const m of matches) {
      fields.push({ name: m[1], value: m[2] });
    }
  }

  const csvRows: string[][] = [['Field Name', 'Value'], ...fields.map((f) => [f.name, f.value])];
  const markdown = [
    `# ${baseTitle} (.${ext.toUpperCase()})`,
    '',
    '| Field Name | Value |',
    '| --- | --- |',
    ...(fields.length > 0 ? fields.map((f) => `| ${f.name} | ${f.value} |`) : ['| *(kosong)* | - |']),
  ].join('\n');

  return {
    format: ext,
    title: baseTitle,
    markdown,
    plainText: fields.map((f) => `${f.name}: ${f.value}`).join('\n') || baseTitle,
    csvRows,
    jsonPayload: {
      format: ext,
      title: baseTitle,
      fieldCount: fields.length,
      fields,
    },
    vzFormFields: fields.map((f, idx) => ({
      id: `field_${idx + 1}`,
      name: f.name,
      label: f.name,
      type: 'text',
      value: f.value,
    })),
  };
}

/**
 * Parses Adobe XMP (.xmp) XML/RDF metadata sidecar.
 */
export function parseAdobeXmpToArtifact(text: string, fileName: string): ParsedAdobeCorelArtifact {
  const baseTitle = fileName.replace(/\.xmp$/i, '') || 'Adobe XMP Sidecar';
  const pairs: Array<{ key: string; value: string }> = [];

  const attrMatches = [...text.matchAll(/\s([a-zA-Z0-9_-]+:[a-zA-Z0-9_-]+)="([^"]+)"/g)];
  for (const m of attrMatches) {
    if (!m[1].startsWith('xmlns:')) {
      pairs.push({ key: m[1], value: decodeXmlEntities(m[2]) });
    }
  }
  const tagMatches = [...text.matchAll(/<([a-zA-Z0-9_-]+:[a-zA-Z0-9_-]+)>([^<]+)<\/\1>/g)];
  for (const m of tagMatches) {
    const val = decodeXmlEntities(m[2]).trim();
    if (val) pairs.push({ key: m[1], value: val });
  }

  const markdown = [
    `# ${baseTitle} (Adobe XMP Metadata)`,
    '',
    '| XMP Property | Value |',
    '| --- | --- |',
    ...(pairs.length > 0 ? pairs.map((p) => `| \`${p.key}\` | ${p.value} |`) : ['| *(no XMP tags)* | - |']),
  ].join('\n');

  return {
    format: 'xmp',
    title: baseTitle,
    markdown,
    plainText: pairs.map((p) => `${p.key}: ${p.value}`).join('\n') || text.slice(0, 4000),
    csvRows: [['Property', 'Value'], ...pairs.map((p) => [p.key, p.value])],
    jsonPayload: {
      format: 'xmp',
      fileName,
      propertyCount: pairs.length,
      properties: pairs,
    },
  };
}

/**
 * Parses Adobe Flash XML Graphics (.fxg) into standard SVG 1.1 vector graphics.
 */
export function parseAdobeFxgToArtifact(text: string, fileName: string): ParsedAdobeCorelArtifact {
  const baseTitle = fileName.replace(/\.fxg$/i, '') || 'Adobe FXG Vector';
  const widthMatch = text.match(/viewWidth="(\d+(?:\.\d+)?)"/i);
  const heightMatch = text.match(/viewHeight="(\d+(?:\.\d+)?)"/i);
  const width = widthMatch ? Number(widthMatch[1]) : 800;
  const height = heightMatch ? Number(heightMatch[1]) : 600;

  const paths = [...text.matchAll(/<Path[^>]*data="([^"]+)"[^>]*>/gi)].map((m) => m[1]);
  const rects = [...text.matchAll(/<Rect([^>]*)>/gi)].map((m) => {
    const attrs = m[1];
    const x = attrs.match(/x="([^"]+)"/i)?.[1] || '0';
    const y = attrs.match(/y="([^"]+)"/i)?.[1] || '0';
    const w = attrs.match(/width="([^"]+)"/i)?.[1] || '120';
    const h = attrs.match(/height="([^"]+)"/i)?.[1] || '80';
    const fill = attrs.match(/color="([^"]+)"/i)?.[1] || '#2563EB';
    return `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${fill}" />`;
  });

  const svgOutput = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
  <rect width="100%" height="100%" fill="#FFFFFF" />
  ${rects.join('\n  ')}
  ${paths.map((d) => `<path d="${escapeXml(d)}" fill="none" stroke="#0F172A" stroke-width="2" />`).join('\n  ')}
</svg>`;

  return {
    format: 'fxg',
    title: baseTitle,
    markdown: `# ${baseTitle} (.fxg)\n\n- Canvas: ${width}×${height}\n- Paths: ${paths.length}\n- Rects: ${rects.length}\n`,
    plainText: `${baseTitle} (${width}x${height}) — ${paths.length} paths, ${rects.length} rects`,
    svgOutput,
    jsonPayload: { format: 'fxg', width, height, pathCount: paths.length, rectCount: rects.length },
  };
}

/**
 * Parses Adobe Premiere Pro (.prproj, plain XML or GZip-compressed XML) and After Effects XML (.aepx).
 */
export async function parseAdobeVideoProjectToArtifact(
  bytes: Uint8Array,
  ext: 'prproj' | 'aepx',
  fileName: string
): Promise<ParsedAdobeCorelArtifact> {
  const baseTitle = fileName.replace(/\.(?:prproj|aepx)$/i, '') || 'Adobe Project';
  let xmlText = '';

  // Detect GZip header (0x1F 0x8B) used by .prproj
  if (bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b && typeof DecompressionStream !== 'undefined') {
    try {
      const ds = new DecompressionStream('gzip');
      const writer = ds.writable.getWriter();
      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);
      await writer.write(copy);
      await writer.close();
      const resp = new Response(ds.readable);
      xmlText = await resp.text();
    } catch {
      xmlText = new TextDecoder().decode(bytes);
    }
  } else {
    xmlText = new TextDecoder().decode(bytes);
  }

  const names = [...xmlText.matchAll(/<Name>([^<]{1,120})<\/Name>/gi)]
    .map((m) => decodeXmlEntities(m[1]).trim())
    .filter(Boolean);
  const uniqueNames = Array.from(new Set(names)).slice(0, 80);
  const mediaRefs = [...xmlText.matchAll(/<(?:ActualMediaFilePath|FilePath)>([^<]+)<\/(?:ActualMediaFilePath|FilePath)>/gi)]
    .map((m) => decodeXmlEntities(m[1]).trim())
    .filter(Boolean);

  const label = ext === 'prproj' ? 'Adobe Premiere Pro Project' : 'Adobe After Effects XML Project';
  const markdown = [
    `# ${baseTitle} (${label})`,
    '',
    `- **Items / Sequences / Layers Found:** ${uniqueNames.length}`,
    `- **Referenced Media Clips:** ${mediaRefs.length}`,
    '',
    '## Sequences, Compositions & Items',
    ...(uniqueNames.length > 0 ? uniqueNames.map((n) => `- ${n}`) : ['- *(no named sequences found)*']),
    '',
    ...(mediaRefs.length > 0 ? ['## Referenced Media Paths', ...mediaRefs.slice(0, 50).map((m) => `- \`${m}\``)] : []),
  ].join('\n');

  return {
    format: ext,
    title: baseTitle,
    markdown,
    plainText: uniqueNames.join('\n') || baseTitle,
    jsonPayload: {
      format: ext,
      title: baseTitle,
      items: uniqueNames,
      mediaRefs: mediaRefs.slice(0, 50),
    },
  };
}

/**
 * Unified local parser for all browser-capable Adobe & Corel formats.
 */
export async function parseAdobeCorelFile(
  bytes: Uint8Array,
  extRaw: string,
  fileName: string
): Promise<ParsedAdobeCorelArtifact> {
  const ext = extRaw.trim().toLowerCase().replace(/^\.+/, '');
  const baseTitle = fileName.replace(/\.[^/.]+$/, '') || `AdobeCorel_${ext.toUpperCase()}`;

  if (ext === 'idml') {
    return parseIdmlToArtifact(bytes, fileName);
  }
  if (ext === 'xd') {
    return parseAdobeXdToArtifact(bytes, fileName);
  }
  if (ext === 'mif') {
    return parseFrameMakerMifToArtifact(new TextDecoder().decode(bytes), fileName);
  }
  if (ext === 'xfdf' || ext === 'fdf') {
    return parseAcrobatFormsData(new TextDecoder().decode(bytes), ext, fileName);
  }
  if (ext === 'xmp') {
    return parseAdobeXmpToArtifact(new TextDecoder().decode(bytes), fileName);
  }
  if (ext === 'fxg') {
    return parseAdobeFxgToArtifact(new TextDecoder().decode(bytes), fileName);
  }
  if (ext === 'prproj' || ext === 'aepx') {
    return parseAdobeVideoProjectToArtifact(bytes, ext, fileName);
  }
  if (ext === 'ase' || ext === 'aco' || ext === 'act') {
    const swatches =
      ext === 'ase'
        ? parseAdobeAseSwatches(bytes)
        : ext === 'aco'
          ? parseAdobeAcoSwatches(bytes)
          : parseAdobeActPalette(bytes);
    const svgOutput = buildPaletteSvg(`${baseTitle} (.${ext.toUpperCase()})`, swatches);
    const csvRows = [
      ['Name', 'Hex', 'R', 'G', 'B', 'Space', 'Group'],
      ...swatches.map((s) => [s.name, s.hex, String(s.r), String(s.g), String(s.b), s.space, s.group || '']),
    ];
    const markdown = [
      `# ${baseTitle} (.${ext.toUpperCase()} Palette)`,
      '',
      '| Swatch Name | HEX | RGB | Color Space |',
      '| --- | --- | --- | --- |',
      ...(swatches.length > 0
        ? swatches.map((s) => `| ${s.name} | \`${s.hex}\` | ${s.r}, ${s.g}, ${s.b} | ${s.space} |`)
        : ['| *(empty swatch)* | `#000000` | 0, 0, 0 | RGB |']),
    ].join('\n');

    return {
      format: ext,
      title: baseTitle,
      markdown,
      plainText: swatches.map((s) => `${s.name}: ${s.hex} (${s.r},${s.g},${s.b})`).join('\n') || baseTitle,
      svgOutput,
      csvRows,
      jsonPayload: { format: ext, title: baseTitle, swatchCount: swatches.length, swatches },
    };
  }
  if (ext === 'cube') {
    const lut = parseAdobeCubeLut(new TextDecoder().decode(bytes));
    const svgOutput = buildPaletteSvg(`${lut.title} (3D LUT ${lut.lutSize}³)`, lut.samples);
    const csvRows = [
      ['Index', 'Hex', 'R', 'G', 'B'],
      ...lut.samples.map((s) => [s.name, s.hex, String(s.r), String(s.g), String(s.b)]),
    ];
    return {
      format: 'cube',
      title: lut.title,
      markdown: `# ${lut.title} (.cube 3D LUT)\n\n- **LUT Grid Size:** ${lut.lutSize}\n- **Total Color Entries:** ${lut.entriesCount}\n- **Sampled Swatches:** ${lut.samples.length}\n`,
      plainText: `${lut.title} | LUT Size: ${lut.lutSize} | Entries: ${lut.entriesCount}`,
      svgOutput,
      csvRows,
      jsonPayload: { format: 'cube', ...lut },
    };
  }

  // Binary header inspector for .grd (8BGR), .abr (Photoshop Brush), and .csl (Corel Symbol Library)
  const magic = String.fromCharCode(...Array.from(bytes.slice(0, Math.min(8, bytes.length)))).replace(/[^\x20-\x7e]/g, '.');
  const view = bytes.length >= 4 ? new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength) : null;
  const version = view ? view.getUint16(0, false) : 0;
  const subVersion = view ? view.getUint16(2, false) : 0;
  const labelMap: Record<string, string> = {
    grd: 'Adobe Photoshop Gradient (.grd)',
    abr: 'Adobe Photoshop Brush (.abr)',
    csl: 'Corel Symbol Library (.csl)',
  };
  const label = labelMap[ext] || ext.toUpperCase();
  const svgOutput = buildPaletteSvg(`${baseTitle} (${label})`, [
    { name: 'Primary', hex: '#2563EB', r: 37, g: 99, b: 235, space: 'RGB' },
    { name: 'Accent', hex: '#0F172A', r: 15, g: 23, b: 42, space: 'RGB' },
  ]);

  return {
    format: ext,
    title: baseTitle,
    markdown: [
      `# ${baseTitle} (${label})`,
      '',
      `- **Format:** \`.${ext}\``,
      `- **Binary Header Signature:** \`${magic}\``,
      `- **Header Version:** ${version}.${subVersion}`,
      `- **Byte Size:** ${bytes.byteLength} bytes`,
    ].join('\n'),
    plainText: `${baseTitle} (${label}) | Header: ${magic} | Version: ${version}.${subVersion} | Bytes: ${bytes.byteLength}`,
    svgOutput,
    jsonPayload: {
      format: ext,
      label,
      headerMagic: magic,
      version,
      subVersion,
      byteLength: bytes.byteLength,
    },
  };
}
