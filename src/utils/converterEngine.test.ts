import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ALL_FORMATS,
  FORMAT_CATEGORIES,
  detectFormatFromFileName,
  getSupportedTargets,
  resolveDynamicSeoMeta,
  resolveExecutionTier,
  supportsOcrForFormat,
} from '../data/formats';
import {
  buildOdsBytes,
  buildXlsxBytes,
  convertTabularData,
  parseDelimitedText,
  parseOdsBytes,
  parseXlsxBytes,
  serializeDelimitedText,
} from './tabularEngine';
import {
  buildDocxBytes,
  buildOdtBytes,
  buildPdfFromMarkdown,
  buildSamplePptxBytes,
  extractPdfSummary,
  htmlToMarkdown,
  markdownToStandaloneHtml,
  mergePdfDocuments,
  parseDocxToMarkdown,
  parseOdtToMarkdown,
  parsePptxToMarkdown,
  sanitizeArchiveEntryPath,
  splitPdfDocument,
  transformPdfDocument,
} from './documentEngine';
import {
  buildVzDocPackage,
  buildVzSheetPackage,
  inspectVzOrZipArchive,
} from './vzPackageEngine';

test('format catalog covers 245 formats across 12 categories, compound .tar.*, OCR flags, and 4-tier routing', () => {
  assert.equal(FORMAT_CATEGORIES.length, 12);
  assert.ok(ALL_FORMATS.length >= 245);

  assert.equal(detectFormatFromFileName('laporan.DOCX'), 'docx');
  assert.equal(detectFormatFromFileName('produk.jsonl.txt'), 'json');
  assert.equal(detectFormatFromFileName('backup-server.tar.gz'), 'tar.gz');
  assert.equal(detectFormatFromFileName('arsip.tar.bz2'), 'tar.bz2');
  assert.equal(detectFormatFromFileName('dokumen.vzdoc'), 'vzdoc');
  assert.equal(detectFormatFromFileName('backup.vzbk'), 'vzbk');

  assert.equal(supportsOcrForFormat('pdf'), true);
  assert.equal(supportsOcrForFormat('pptx'), true);
  assert.equal(supportsOcrForFormat('ppt'), true);
  assert.equal(supportsOcrForFormat('heic'), true);
  assert.equal(supportsOcrForFormat('djvu'), true);
  assert.equal(supportsOcrForFormat('csv'), false);

  // Tier 1: Local Browser / Edge (keeps everyday docs, SVG, EPUB off cloud containers)
  assert.equal(resolveExecutionTier('md', 'pdf', 1024), 'browser_edge');
  assert.equal(resolveExecutionTier('docx', 'pdf', 2048), 'browser_edge');
  assert.equal(resolveExecutionTier('csv', 'xlsx', 2048), 'browser_edge');
  assert.equal(resolveExecutionTier('pptx', 'txt', 2048, true), 'browser_edge');
  assert.equal(resolveExecutionTier('svg', 'png', 2048), 'browser_edge');
  assert.equal(resolveExecutionTier('epub', 'pdf', 2048), 'browser_edge');

  // Tier 2: Slim Office (basic) & Asset/RAW/Fonts/Archive (lite)
  assert.equal(resolveExecutionTier('pdf', 'docx', 2048, true), 'cf_container');
  assert.equal(resolveExecutionTier('ttf', 'woff2', 2048), 'cf_container');
  assert.equal(resolveExecutionTier('heic', 'webp', 2048), 'cf_container');
  assert.equal(resolveExecutionTier('rar', 'tar.gz', 2048), 'cf_container');

  // Tier 3: Hybrid Media Engine (FFmpeg standard-2 + Optional Azure fallback)
  assert.equal(resolveExecutionTier('vzmotion', 'mp4', 4096), 'azure_media_worker');
  assert.equal(resolveExecutionTier('wav', 'mp3', 4096), 'azure_media_worker');

  // Tier 4: Specialized Niche Container (standard-1 · Calibre + Inkscape + GNU LibreDWG + ezdxf)
  assert.equal(resolveExecutionTier('dwg', 'dxf', 2048), 'cf_niche_container');
  assert.equal(resolveExecutionTier('dxf', 'svg', 2048), 'cf_niche_container');
  assert.equal(resolveExecutionTier('mobi', 'epub', 2048), 'cf_niche_container');
  assert.equal(resolveExecutionTier('azw3', 'pdf', 2048), 'cf_niche_container');
  assert.equal(resolveExecutionTier('docx', 'mobi', 2048), 'cf_niche_container');
  assert.equal(resolveExecutionTier('cdr', 'svg', 2048), 'cf_niche_container');
  assert.equal(resolveExecutionTier('vsd', 'pdf', 2048), 'cf_niche_container');

  const docTargets = getSupportedTargets('vzdoc');
  assert.ok(docTargets.includes('pdf'));
  assert.ok(docTargets.includes('docx'));
  assert.ok(docTargets.includes('odt'));
});

test('PPTX slide extraction parses OOXML slides cleanly with OCR flag', async () => {
  const pptxBytes = await buildSamplePptxBytes('Uji Slide', [
    { heading: 'Judul Slide Pertama', bullets: ['Poin A', 'Poin B'] },
    { heading: 'Judul Slide Kedua', bullets: ['Retensi 1 jam'] },
  ]);
  const parsed = await parsePptxToMarkdown(pptxBytes, { ocrEnabled: true, ocrLanguage: 'ind+eng' });
  assert.equal(parsed.slideCount, 2);
  assert.match(parsed.markdown, /Judul Slide Pertama/);
  assert.match(parsed.markdown, /Retensi 1 jam/);
  assert.match(parsed.markdown, /Mode OCR aktif/i);
});

test('dynamic SEO route resolver handles format pairs including compound extensions for Cloudflare HTMLRewriter', () => {
  const pairMeta = resolveDynamicSeoMeta('/vzdoc-ke-pdf');
  assert.equal(pairMeta.sourceExt, 'vzdoc');
  assert.equal(pairMeta.targetExt, 'pdf');
  assert.match(pairMeta.title, /VZDOC ke PDF/i);

  const tarPair = resolveDynamicSeoMeta('/tar.gz-ke-zip');
  assert.equal(tarPair.sourceExt, 'tar.gz');
  assert.equal(tarPair.targetExt, 'zip');

  const rootMeta = resolveDynamicSeoMeta('/');
  assert.equal(rootMeta.canonicalPath, '/');
  assert.match(rootMeta.title, /VZ Convert/);
});

test('tabular engine round-trips CSV <-> XLSX <-> ODS <-> JSON <-> YAML <-> XML accurately', async () => {
  const csv = 'layanan,domain,aktif\nVZ Desk,desk.vz.gay,true\n"VZ Convert, Hub",convert.vz.gay,true';
  const matrix = parseDelimitedText(csv, ',');
  assert.equal(matrix.length, 3);
  assert.equal(matrix[2][0], 'VZ Convert, Hub');
  assert.equal(serializeDelimitedText(matrix, ',').includes('"VZ Convert, Hub"'), true);

  const xlsxBytes = await buildXlsxBytes(matrix, 'Ekosistem');
  const parsedXlsx = await parseXlsxBytes(xlsxBytes);
  assert.deepEqual(parsedXlsx, matrix);

  const odsBytes = await buildOdsBytes(matrix, 'Ekosistem');
  const parsedOds = await parseOdsBytes(odsBytes);
  assert.deepEqual(parsedOds, matrix);

  const enc = new TextEncoder();
  const toYaml = await convertTabularData({
    sourceExt: 'csv',
    targetExt: 'yaml',
    bytes: enc.encode(csv),
    baseName: 'ekosistem',
  });
  assert.match(toYaml.previewText, /desk\.vz\.gay/);

  const backToJson = await convertTabularData({
    sourceExt: 'yaml',
    targetExt: 'json',
    bytes: toYaml.bytes,
    baseName: 'ekosistem',
  });
  const jsonRows = JSON.parse(new TextDecoder().decode(backToJson.bytes));
  assert.equal(jsonRows.length, 2);
  assert.equal(jsonRows[0].domain, 'desk.vz.gay');
});

test('document engine round-trips Markdown <-> DOCX <-> ODT <-> HTML <-> PDF cleanly', async () => {
  const md = '# Judul Utama\n\nParagraf pembuka **VZ Convert**.\n\n## Subjudul\n\n- Poin pertama';
  const html = markdownToStandaloneHtml(md, 'Uji Dokumen');
  assert.match(html, /<h1>Judul Utama<\/h1>/);
  assert.ok(!html.includes('<script>'));

  const backMd = htmlToMarkdown(html);
  assert.match(backMd, /# Judul Utama/);

  const docxBytes = await buildDocxBytes(md, 'Uji DOCX');
  const parsedDocx = await parseDocxToMarkdown(docxBytes);
  assert.match(parsedDocx, /# Judul Utama/);
  assert.match(parsedDocx, /Paragraf pembuka VZ Convert/);

  const odtBytes = await buildOdtBytes(md, 'Uji ODT');
  const parsedOdt = await parseOdtToMarkdown(odtBytes);
  assert.match(parsedOdt, /# Judul Utama/);
  assert.match(parsedOdt, /## Subjudul/);

  const pdfBytes = await buildPdfFromMarkdown(md, { title: 'Uji PDF', watermark: 'DRAFT' });
  const summary = await extractPdfSummary(pdfBytes);
  assert.equal(summary.pageCount, 1);
  assert.equal(summary.title, 'Uji PDF');
});

test('PDF Studio merges, splits, rotates, and watermarks PDFs accurately', async () => {
  const pdf1 = await buildPdfFromMarkdown('# Dokumen Satu\n\nIsi pertama', { title: 'Doc1' });
  const pdf2 = await buildPdfFromMarkdown('# Dokumen Dua\n\nIsi kedua', { title: 'Doc2' });

  const merged = await mergePdfDocuments([pdf1, pdf2]);
  assert.equal(merged.pageCount, 2);

  const split = await splitPdfDocument(merged.bytes, '2');
  assert.equal(split.pageCount, 1);
  assert.deepEqual(split.selectedPages, [2]);

  const transformed = await transformPdfDocument(merged.bytes, {
    rotateDeg: 90,
    watermarkText: 'CONFIDENTIAL',
  });
  assert.equal(transformed.pageCount, 2);
});

test('VZ Open Package v2.0.0 (.vzdoc & .vzsheet) builder, inspector, and Zip-Slip sanitizer work securely', async () => {
  // Zip-Slip rejection checks
  assert.equal(sanitizeArchiveEntryPath('../etc/passwd'), null);
  assert.equal(sanitizeArchiveEntryPath('/absolute/path.txt'), null);
  assert.equal(sanitizeArchiveEntryPath('folder/../../evil.sh'), null);
  assert.equal(sanitizeArchiveEntryPath('__MACOSX/._file'), null);
  assert.equal(sanitizeArchiveEntryPath('src/index.html'), 'src/index.html');

  // Build & inspect .vzdoc
  const vzdoc = await buildVzDocPackage({
    title: 'Naskah Resmi VZ',
    markdown: '# Naskah Resmi\n\nKonten terverifikasi SHA-256.',
  });
  assert.equal(vzdoc.sha256.length, 64);

  const inspectedDoc = await inspectVzOrZipArchive('naskah.vzdoc', vzdoc.bytes);
  assert.equal(inspectedDoc.packageKind, 'vz-open-package-v2');
  assert.equal(inspectedDoc.mimeType, 'application/vnd.vzdesk.doc+zip');
  assert.equal(inspectedDoc.docTitle, 'Naskah Resmi VZ');
  assert.match(inspectedDoc.extractedMarkdown, /Naskah Resmi/);

  // Build & inspect .vzsheet
  const vzsheet = await buildVzSheetPackage({
    title: 'Anggaran 2026',
    matrix: [
      ['Pos', 'Nominal'],
      ['Workers Paid', '5'],
    ],
  });
  const inspectedSheet = await inspectVzOrZipArchive('anggaran.vzsheet', vzsheet.bytes);
  assert.equal(inspectedSheet.packageKind, 'vz-open-package-v2');
  assert.equal(inspectedSheet.mimeType, 'application/vnd.vzdesk.sheet+zip');
  assert.ok(inspectedSheet.extractedRows && inspectedSheet.extractedRows.length >= 2);
  assert.equal(inspectedSheet.extractedRows?.[1][0], 'Workers Paid');
});

test('exhaustive 286-format N->M routing has zero local-vs-cloud deadlocks (including Adobe/Corel, docx->epub and archive->zip)', async () => {
  const {
    LOCAL_BROWSER_ADOBE_ASSET_INPUTS,
    LOCAL_BROWSER_ADOBE_ASSET_OUTPUTS,
    LOCAL_BROWSER_AUDIO_INPUTS,
    LOCAL_BROWSER_DATA_INPUTS,
    LOCAL_BROWSER_DATA_OUTPUTS,
    LOCAL_BROWSER_DOC_INPUTS,
    LOCAL_BROWSER_DOC_OUTPUTS,
    LOCAL_BROWSER_IMAGE_INPUTS,
    LOCAL_BROWSER_IMAGE_OUTPUTS,
    LOCAL_BROWSER_VZ_DOC_OUTPUTS,
    LOCAL_BROWSER_VZ_SHEET_INPUTS,
    LOCAL_BROWSER_VZ_SHEET_OUTPUTS,
    getFormatSpec,
  } = await import('../data/formats');

  // Regression checks for local browser vs cloud container routing
  assert.equal(resolveExecutionTier('docx', 'epub', 14100), 'browser_edge');
  assert.equal(resolveExecutionTier('docx', 'doc', 14100), 'cf_container');
  assert.equal(resolveExecutionTier('docx', 'rst', 14100), 'cf_container');
  assert.equal(resolveExecutionTier('docx', 'tex', 14100), 'cf_container');
  assert.equal(resolveExecutionTier('docx', 'djvu', 14100), 'cf_container');
  assert.equal(resolveExecutionTier('docx', 'png', 14100), 'cf_container');
  assert.equal(resolveExecutionTier('vzdoc', 'epub', 14100), 'browser_edge');
  assert.equal(resolveExecutionTier('vzbk', '7z', 14100), 'cf_container');
  assert.equal(resolveExecutionTier('vzdraw', 'png', 14100), 'browser_edge');
  assert.equal(resolveExecutionTier('rar', 'zip', 14100), 'cf_container');
  assert.equal(resolveExecutionTier('7z', 'zip', 14100), 'cf_container');
  assert.equal(resolveExecutionTier('tar.gz', 'zip', 14100), 'cf_container');
  assert.equal(resolveExecutionTier('idml', 'md', 14100), 'browser_edge');
  assert.equal(resolveExecutionTier('ase', 'json', 14100), 'browser_edge');
  assert.equal(resolveExecutionTier('indd', 'pdf', 14100), 'cf_niche_container');
  assert.equal(resolveExecutionTier('cdt', 'svg', 14100), 'cf_niche_container');

  const { isLocalAdobeCorelFormat } = await import('./adobeCorelEngine');

  // Exhaustive matrix check across ALL 286 formats x all supported targets
  let checkedPairs = 0;
  const deadlocks: string[] = [];
  for (const fmt of ALL_FORMATS) {
    const src = fmt.ext;
    const srcSpec = getFormatSpec(src);
    for (const tgt of getSupportedTargets(src)) {
      checkedPairs++;
      const tier = resolveExecutionTier(src, tgt, 4096, false);
      if (tier === 'browser_edge' || tier === 'cf_worker') {
        const isProvablySupportedLocally =
          (tgt === 'zip' && srcSpec?.category !== 'archive') ||
          (src === 'pdf' && tgt === 'vzform') ||
          (isLocalAdobeCorelFormat(src) &&
            (LOCAL_BROWSER_ADOBE_ASSET_OUTPUTS.has(tgt) || LOCAL_BROWSER_DOC_OUTPUTS.has(tgt) || tgt === 'vzform')) ||
          (LOCAL_BROWSER_ADOBE_ASSET_INPUTS.has(src) && LOCAL_BROWSER_ADOBE_ASSET_OUTPUTS.has(tgt)) ||
          (LOCAL_BROWSER_VZ_SHEET_INPUTS.has(src) && LOCAL_BROWSER_VZ_SHEET_OUTPUTS.has(tgt)) ||
          (srcSpec?.category === 'vz_native' && LOCAL_BROWSER_VZ_DOC_OUTPUTS.has(tgt)) ||
          ((src === 'pptx' || src === 'epub') && LOCAL_BROWSER_DOC_OUTPUTS.has(tgt)) ||
          (LOCAL_BROWSER_DOC_INPUTS.has(src) && LOCAL_BROWSER_DOC_OUTPUTS.has(tgt) && !(src === 'pdf' && tgt === 'docx')) ||
          (LOCAL_BROWSER_DATA_INPUTS.has(src) && LOCAL_BROWSER_DATA_OUTPUTS.has(tgt)) ||
          (LOCAL_BROWSER_IMAGE_INPUTS.has(src) && LOCAL_BROWSER_IMAGE_OUTPUTS.has(tgt)) ||
          (src === 'zip' && ['json', 'txt', 'html'].includes(tgt)) ||
          (LOCAL_BROWSER_AUDIO_INPUTS.has(src) && tgt === 'wav');

        if (!isProvablySupportedLocally) {
          deadlocks.push(`${src}->${tgt} (${tier})`);
        }
      }
    }
  }

  assert.ok(checkedPairs > 1500, `Expected >1500 N->M conversion pairs, checked ${checkedPairs}`);
  assert.deepEqual(deadlocks, [], `Found local-vs-cloud routing deadlocks: ${deadlocks.join(', ')}`);
});

test('VZ Desk (nabhan-rp/vzdesk) and VZ Library (nabhan-rp/vzlibrary) full v2 schema parity and SHA-256 tamper protection', async () => {
  const JSZip = (await import('jszip')).default;
  const { buildEpubBytes, parseEpubToMarkdown } = await import('./documentEngine');
  const { computeSha256Hex } = await import('./vzPackageEngine');

  // 1. Verify buildVzDocPackage outputs exact desk.vz.gay & library.vz.gay fields
  const docPkg = await buildVzDocPackage({
    title: 'Naskah Publikasi VZ Library',
    markdown: '# Bab 1: Pendahuluan\n\nKompatibilitas penuh antara `convert.vz.gay`, `desk.vz.gay`, dan `library.vz.gay`.',
    author: 'Nabhan',
  });
  const docZip = await JSZip.loadAsync(docPkg.bytes);
  const docManifest = JSON.parse(await docZip.file('manifest.json')!.async('string'));
  const docContentBytes = await docZip.file('content.json')!.async('uint8array');
  const docContent = JSON.parse(new TextDecoder().decode(docContentBytes));

  assert.equal(docManifest.schema, 'vz-desk-package-v2');
  assert.equal(docManifest.appId, 'desk-docs');
  assert.equal(docManifest.appType, 'docs');
  assert.equal(docManifest.contentSha256, await computeSha256Hex(docContentBytes));
  assert.ok(Array.isArray(docManifest.embeddedAssets));
  assert.equal(docContent.type, 'docs');
  assert.match(docContent.payload.docContent, /Bab 1: Pendahuluan/);

  // 2. Verify buildVzSheetPackage stores SheetCell objects ({ value, bold }) inside payload.sheetData
  const sheetPkg = await buildVzSheetPackage({
    title: 'Neraca Keuangan',
    matrix: [
      ['Kuartal', 'Pendapatan'],
      ['Q1 2026', '150000000'],
    ],
  });
  const sheetZip = await JSZip.loadAsync(sheetPkg.bytes);
  const sheetManifest = JSON.parse(await sheetZip.file('manifest.json')!.async('string'));
  const sheetContent = JSON.parse(await sheetZip.file('content.json')!.async('string'));
  assert.equal(sheetManifest.appId, 'desk-sheets');
  assert.equal(sheetManifest.appType, 'sheets');
  assert.equal(sheetContent.payload.sheetData.cells.A1.value, 'Kuartal');
  assert.equal(sheetContent.payload.sheetData.cells.A1.bold, true);
  assert.equal(sheetContent.payload.sheetData.cells.B2.value, '150000000');

  // 3. Simulate real desk.vz.gay v2 packages (payload.docContent HTML, payload.pressData, payload.presentationData.slides, payload.citations, payload.drawData)
  async function makeRealVzDeskZip(
    appType: string,
    ext: string,
    mime: string,
    title: string,
    payload: Record<string, unknown>,
    tamperSha = false
  ): Promise<Uint8Array> {
    const z = new JSZip();
    const contentJson = JSON.stringify({
      schema: 'vz-desk-package-v2',
      schemaVersion: '2.0.0',
      type: appType,
      title,
      folder: 'Workspace',
      payload,
    });
    const contentBytes = new TextEncoder().encode(contentJson);
    const sha = tamperSha
      ? '0000000000000000000000000000000000000000000000000000000000000000'
      : await computeSha256Hex(contentBytes);
    z.file('mimetype', mime, { compression: 'STORE' });
    z.file(
      'manifest.json',
      JSON.stringify({
        schema: 'vz-desk-package-v2',
        schemaVersion: '2.0.0',
        appId: `desk-${appType}`,
        appType,
        extension: `.${ext}`,
        mimeType: mime,
        subdomain: `${appType}.vz.gay`,
        title,
        contentSha256: sha,
        embeddedAssets: [],
      })
    );
    z.file('content.json', contentBytes);
    return z.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
  }

  // Real VZ Docs with HTML docContent
  const htmlVzDoc = await makeRealVzDeskZip('docs', 'vzdoc', 'application/vnd.vzdesk.doc+zip', 'Riset AI', {
    docContent: '<h1>Riset AI Terbuka</h1><p>Paragraf dengan <strong>teks tebal</strong> dari VZ Docs.</p>',
  });
  const inspectedHtmlDoc = await inspectVzOrZipArchive('riset.vzdoc', htmlVzDoc);
  assert.equal(inspectedHtmlDoc.contentSha256Verified, true);
  assert.match(inspectedHtmlDoc.extractedMarkdown, /# Riset AI Terbuka/);
  assert.match(inspectedHtmlDoc.extractedMarkdown, /\*\*teks tebal\*\*/);

  // Real VZ Press (.vzpress)
  const pressBytes = await makeRealVzDeskZip('press', 'vzpress', 'application/vnd.vzdesk.press+zip', 'Buletin Galbay', {
    pressData: {
      issueNumber: 'Vol. 12',
      publicationDate: '2026-12-07',
      leadQuote: 'Literasi terbuka untuk semua.',
      blocks: [{ heading: 'Editorial Utama', text: 'Peluncuran integrasi VZ Library dan VZ Convert.' }],
    },
  });
  const inspectedPress = await inspectVzOrZipArchive('buletin.vzpress', pressBytes);
  assert.match(inspectedPress.extractedMarkdown, /Editorial Utama/);
  assert.match(inspectedPress.extractedMarkdown, /Peluncuran integrasi VZ Library/);

  // Real VZ Cite (.vzcite)
  const citeBytes = await makeRealVzDeskZip('cite', 'vzcite', 'application/vnd.vzdesk.cite+zip', 'Sitasi Skripsi', {
    citations: [
      {
        authors: ['Yuwana, N.', 'Galbay Research'],
        year: '2026',
        title: 'Arsitektur Cloud Hybrid Tanpa Egress',
        publisher: 'VZ Press',
        doi: '10.1234/vz.2026.01',
      },
    ],
  });
  const inspectedCite = await inspectVzOrZipArchive('sitasi.vzcite', citeBytes);
  assert.match(inspectedCite.extractedMarkdown, /Arsitektur Cloud Hybrid Tanpa Egress/);
  assert.equal(inspectedCite.extractedRows?.[1][2], 'Arsitektur Cloud Hybrid Tanpa Egress');

  // Real VZ Draw (.vzdraw) -> SVG extraction
  const drawBytes = await makeRealVzDeskZip('draw', 'vzdraw', 'application/vnd.vzdesk.draw+zip', 'Sketsa Vektor', {
    drawData: {
      background: '#ffffff',
      paths: [{ id: 'p1', d: 'M 40 40 L 200 180', stroke: '#2563eb', strokeWidth: 4, fill: 'none' }],
    },
  });
  const inspectedDraw = await inspectVzOrZipArchive('sketsa.vzdraw', drawBytes);
  assert.ok(inspectedDraw.extractedSvg && inspectedDraw.extractedSvg.includes('<svg'));
  assert.match(inspectedDraw.extractedSvg!, /M 40 40 L 200 180/);

  // Real VZ Ekonometrics (.vzekon) -> Tabular rows + Markdown
  const ekonBytes = await makeRealVzDeskZip('ekonometrics', 'vzekon', 'application/vnd.vzdesk.ekon+zip', 'Regresi PDB', {
    ekonometricsData: {
      dependentLabel: 'PDB_Riil',
      independentLabel: 'Investasi',
      modelSummary: 'R2 = 0.94, p < 0.001',
      observations: [
        { period: '2025-Q1', x: 12.4, y: 5.1 },
        { period: '2025-Q2', x: 14.1, y: 5.4 },
      ],
    },
  });
  const inspectedEkon = await inspectVzOrZipArchive('pdb.vzekon', ekonBytes);
  assert.equal(inspectedEkon.extractedRows?.length, 3);
  assert.equal(inspectedEkon.extractedRows?.[0][2], 'PDB_Riil');

  // Tampered SHA-256 must be rejected
  const tamperedBytes = await makeRealVzDeskZip(
    'docs',
    'vzdoc',
    'application/vnd.vzdesk.doc+zip',
    'Dokumen Palsu',
    { docContent: 'Isi telah diubah tanpa memperbarui checksum' },
    true
  );
  await assert.rejects(
    () => inspectVzOrZipArchive('palsu.vzdoc', tamperedBytes),
    /checksum SHA-256 content\.json tidak cocok/i
  );

  // EPUB 3.0 round-trip from extracted VZ Markdown
  const epubBytes = await buildEpubBytes(inspectedPress.extractedMarkdown, inspectedPress.docTitle, 'Galbay');
  const parsedEpubMd = await parseEpubToMarkdown(epubBytes);
  assert.match(parsedEpubMd, /Editorial Utama/);
});

test('wrangler.toml configures Cloudflare Workers Observability (logs, traces, issue_detection)', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const toml = fs.readFileSync(path.resolve(process.cwd(), 'wrangler.toml'), 'utf8');

  assert.match(toml, /\[observability\.logs\][\s\S]*enabled\s*=\s*true[\s\S]*head_sampling_rate\s*=\s*1[\s\S]*invocation_logs\s*=\s*true[\s\S]*persist\s*=\s*true/);
  assert.match(toml, /\[observability\.traces\][\s\S]*enabled\s*=\s*true[\s\S]*head_sampling_rate\s*=\s*1[\s\S]*persist\s*=\s*true/);
  assert.match(toml, /\[observability\.issue_detection\][\s\S]*enabled\s*=\s*true/);
});


