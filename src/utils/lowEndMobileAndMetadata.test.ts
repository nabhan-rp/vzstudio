import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import { PDFDocument } from 'pdf-lib';

import {
  DEFAULT_MULTIPART_CHUNK_BYTES,
  LOW_END_MULTIPART_CHUNK_BYTES,
  clampRequestedMultipartChunkBytes,
  resolveAdaptiveUploadProfile,
} from './r2MultipartAndStream';
import { canExecutePairLocallyInBrowser } from './browserMediaEngine';
import { shouldAutoOpenAuthModal } from './vzAccountsClient';
import {
  buildSafeFfmpegArgs,
  convertLengthToPdfPoints,
  getAdvancedOptionsCapabilities,
  resolvePdfDimensionsPt,
  sanitizeConversionOptions,
} from './advancedOptionsMatrix';
import {
  appendWavInfoMetadata,
  injectJpegExifMetadata,
  injectPngTextMetadata,
  injectWebpExifMetadata,
  readJpegExifMetadata,
  readPngTextMetadata,
  readWavInfoMetadata,
  readWebpExifMetadata,
} from './binaryMetadataEngine';
import {
  buildDocxBytes,
  buildEpubBytes,
  buildOdtBytes,
  buildPdfFromMarkdown,
  readPdfMetadata,
  resizePdfPages,
} from './documentEngine';
import { buildOdsBytes, buildXlsxBytes } from './tabularEngine';

function createMinimalJpeg(): Uint8Array {
  // Minimal valid SOI + APP0 (JFIF) + SOS + EOI structure for binary APP1/COM injection tests
  return new Uint8Array([
    0xff, 0xd8, // SOI
    0xff, 0xe0, 0x00, 0x10, // APP0 length 16
    0x4a, 0x46, 0x49, 0x46, 0x00, // "JFIF\0"
    0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00,
    0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00, // SOS
    0xaa, 0xbb, 0xcc, 0xdd, // dummy scan payload
    0xff, 0xd9, // EOI
  ]);
}

function createMinimalPng(): Uint8Array {
  // Valid 8-byte signature + minimal IHDR + empty IEND
  const ihdrData = new Uint8Array(13);
  ihdrData[3] = 1; // width = 1
  ihdrData[7] = 1; // height = 1
  ihdrData[8] = 8; // bit depth
  ihdrData[9] = 2; // color type RGB

  const makeChunk = (type: string, data: Uint8Array) => {
    const out = new Uint8Array(12 + data.length);
    const dv = new DataView(out.buffer);
    dv.setUint32(0, data.length, false);
    for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
    out.set(data, 8);
    return out;
  };

  const sig = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = makeChunk('IHDR', ihdrData);
  const iend = makeChunk('IEND', new Uint8Array(0));
  const full = new Uint8Array(sig.length + ihdr.length + iend.length);
  full.set(sig, 0);
  full.set(ihdr, sig.length);
  full.set(iend, sig.length + ihdr.length);
  return full;
}

function createMinimalWebp(width = 16, height = 16): Uint8Array {
  // Minimal RIFF WEBP with VP8 chunk (keyframe dimensions encoded at bytes 6..9)
  const vp8Payload = new Uint8Array(10);
  const pdv = new DataView(vp8Payload.buffer);
  pdv.setUint16(6, width & 0x3fff, true);
  pdv.setUint16(8, height & 0x3fff, true);

  const out = new Uint8Array(12 + 8 + vp8Payload.length);
  const dv = new DataView(out.buffer);
  out.set(new TextEncoder().encode('RIFF'), 0);
  dv.setUint32(4, 4 + 8 + vp8Payload.length, true);
  out.set(new TextEncoder().encode('WEBP'), 8);
  out.set(new TextEncoder().encode('VP8 '), 12);
  dv.setUint32(16, vp8Payload.length, true);
  out.set(vp8Payload, 20);
  return out;
}

function createMinimalWav(): Uint8Array {
  // Standard 44-byte RIFF WAVE PCM header + 4 bytes of silent audio
  const out = new Uint8Array(48);
  const dv = new DataView(out.buffer);
  const enc = new TextEncoder();
  out.set(enc.encode('RIFF'), 0);
  dv.setUint32(4, 40, true);
  out.set(enc.encode('WAVE'), 8);
  out.set(enc.encode('fmt '), 12);
  dv.setUint32(16, 16, true);
  dv.setUint16(20, 1, true); // PCM
  dv.setUint16(22, 1, true); // Mono
  dv.setUint32(24, 44100, true);
  dv.setUint32(28, 88200, true);
  dv.setUint16(32, 2, true);
  dv.setUint16(34, 16, true);
  out.set(enc.encode('data'), 36);
  dv.setUint32(40, 4, true);
  return out;
}

describe('Adaptive Low-End Upload Profile & Zero-Copy Cloud Guard', () => {
  it('uses 5 MiB chunking on desktop/laptop with RAM <= 4 GB', () => {
    const profile = resolveAdaptiveUploadProfile({
      deviceMemoryGb: 4,
      hardwareConcurrency: 4,
      viewportWidth: 1366,
      userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/130.0.0.0',
    });
    assert.equal(profile.isLowEndOrMobile, true);
    assert.equal(profile.chunkSizeBytes, LOW_END_MULTIPART_CHUNK_BYTES);
    assert.equal(profile.singlePartMaxBytes, LOW_END_MULTIPART_CHUNK_BYTES);
    assert.equal(profile.deferLargeVideoThumbnail, true);
  });

  it('uses 5 MiB chunking on mobile viewports regardless of RAM', () => {
    const profile = resolveAdaptiveUploadProfile({
      deviceMemoryGb: 8,
      hardwareConcurrency: 8,
      viewportWidth: 390,
      userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Mobile Safari/537.36',
    });
    assert.equal(profile.isLowEndOrMobile, true);
    assert.equal(profile.chunkSizeBytes, LOW_END_MULTIPART_CHUNK_BYTES);
  });

  it('uses 20 MiB chunking on standard desktop (> 4 GB RAM)', () => {
    const profile = resolveAdaptiveUploadProfile({
      deviceMemoryGb: 16,
      hardwareConcurrency: 8,
      viewportWidth: 1440,
      userAgent: 'Mozilla/5.0 (X11; Linux x86_64) Chrome/130.0.0.0',
    });
    assert.equal(profile.isLowEndOrMobile, false);
    assert.equal(profile.chunkSizeBytes, DEFAULT_MULTIPART_CHUNK_BYTES);
    assert.equal(profile.deferLargeVideoThumbnail, false);
  });

  it('clamps worker requested chunk size safely between 5 MiB and 20 MiB', () => {
    assert.equal(clampRequestedMultipartChunkBytes(1024), LOW_END_MULTIPART_CHUNK_BYTES);
    assert.equal(clampRequestedMultipartChunkBytes(LOW_END_MULTIPART_CHUNK_BYTES), LOW_END_MULTIPART_CHUNK_BYTES);
    assert.equal(clampRequestedMultipartChunkBytes(100 * 1024 * 1024), DEFAULT_MULTIPART_CHUNK_BYTES);
  });

  it('prevents local arrayBuffer reads on cloud-routed video pairs', () => {
    assert.equal(canExecutePairLocallyInBrowser('mov', 'mp4', 512 * 1024 * 1024), false);
    assert.equal(canExecutePairLocallyInBrowser('mp4', 'mkv', 200 * 1024 * 1024), false);
    assert.equal(canExecutePairLocallyInBrowser('md', 'docx', 12000), true);
  });
});

describe('Auth0 Modal Auto-Popup Guard', () => {
  it('never auto-opens SSO modal on background init errors without callback error', () => {
    assert.equal(
      shouldAutoOpenAuthModal({ error: 'Web Crypto API unavailable', isCallbackError: false }),
      false
    );
    assert.equal(shouldAutoOpenAuthModal({ error: null, isCallbackError: false }), false);
  });

  it('auto-opens SSO modal ONLY when an explicit OAuth callback error occurred', () => {
    assert.equal(
      shouldAutoOpenAuthModal({ error: 'access_denied', isCallbackError: true }),
      true
    );
  });
});

describe('FFmpeg Slow Motion Mode, 120 FPS & Extended Metadata Args', () => {
  it('builds setpts & chained atempo for 0.25x slow motion and disables stream copy', () => {
    const args = buildSafeFfmpegArgs('/tmp/in.mov', '/tmp/out.mp4', 'mov', 'mp4', {
      videoCodec: 'copy',
      audioCodec: 'copy',
      videoFps: 120,
      videoSlowMotion: '0.25x',
      metaTitle: 'Aksi Slow-Mo',
      metaArtist: 'VZ Studio',
      metaTrack: '2/10',
      metaCopyright: '2026 VZ',
      metaComposer: 'Nabhan',
      metaLanguage: 'ind',
    });

    assert.ok(args.includes('-vf'), 'expected -vf for video slow motion');
    const vfVal = args[args.indexOf('-vf') + 1];
    assert.match(vfVal, /setpts=4\.0\*PTS/);

    assert.ok(args.includes('-af'), 'expected -af for audio slow motion');
    const afVal = args[args.indexOf('-af') + 1];
    assert.equal(afVal, 'atempo=0.5,atempo=0.5');

    // Stream copy must NOT be passed when slow motion filters are active
    const cVIdx = args.indexOf('-c:v');
    assert.ok(cVIdx >= 0 && args[cVIdx + 1] !== 'copy');
    const cAIdx = args.indexOf('-c:a');
    assert.ok(cAIdx >= 0 && args[cAIdx + 1] !== 'copy');

    // 120 FPS and extended tags
    assert.equal(args[args.indexOf('-r') + 1], '120');
    assert.ok(args.includes('track=2/10'));
    assert.ok(args.includes('copyright=2026 VZ'));
    assert.ok(args.includes('composer=Nabhan'));
    const langIdx = args.indexOf('-metadata:s:a:0');
    assert.ok(langIdx >= 0 && args[langIdx + 1] === 'language=ind');
  });

  it('sanitizes new Office, GPS, slow-motion, and custom PDF options cleanly', () => {
    const clean = sanitizeConversionOptions({
      videoSlowMotion: '0.5x',
      videoFps: 120,
      exifGpsLat: -6.2088,
      exifGpsLng: 106.8456,
      exifLocationName: 'Jakarta, Indonesia',
      pageSize: 'custom',
      pdfCustomWidth: 10,
      pdfCustomHeight: 15,
      pdfCustomUnit: 'cm',
      docCompany: 'VZ Ecosystem',
      ebookIsbn: '978-602-123456-7',
    });
    assert.equal(clean.videoSlowMotion, '0.5x');
    assert.equal(clean.videoFps, 120);
    assert.equal(clean.exifGpsLat, -6.2088);
    assert.equal(clean.exifGpsLng, 106.8456);
    assert.equal(clean.pdfCustomUnit, 'cm');
    assert.equal(clean.docCompany, 'VZ Ecosystem');
    assert.equal(clean.ebookIsbn, '978-602-123456-7');

    // Capabilities matrix is output-driven: target DOCX exposes Office group & target XLSX exposes Office metadata
    const docxCaps = getAdvancedOptionsCapabilities('md', 'docx');
    assert.equal(docxCaps.group, 'office');
    assert.equal(docxCaps.supportsOfficeMetadata, true);
    const xlsxCaps = getAdvancedOptionsCapabilities('csv', 'xlsx');
    assert.equal(xlsxCaps.supportsOfficeMetadata, true);
  });
});

describe('Real Binary Metadata Round-Trip Verification (JPEG, PNG, WebP, WAV)', () => {
  it('writes and reads back JPEG APP1 EXIF, write-only GPS, and Location COM, then strips cleanly', () => {
    const base = createMinimalJpeg();
    const withMeta = injectJpegExifMetadata(base, {
      artist: 'Nabhan RP',
      copyright: '© 2026 VZ Convert',
      description: 'Uji Akurasi EXIF JPEG',
      software: 'VZ Convert Web',
      dateTime: '2026-12-07 14:30:00',
      gpsLat: -6.2088,
      gpsLng: 106.8456,
      locationName: 'Jakarta Pusat',
    });

    const parsed = readJpegExifMetadata(withMeta);
    assert.equal(parsed.artist, 'Nabhan RP');
    assert.equal(parsed.copyright, '© 2026 VZ Convert');
    assert.equal(parsed.description, 'Uji Akurasi EXIF JPEG');
    assert.equal(parsed.software, 'VZ Convert Web');
    assert.equal(parsed.dateTime, '2026:12:07 14:30:00');
    assert.ok(Math.abs((parsed.gpsLat ?? 0) - -6.2088) < 0.001);
    assert.ok(Math.abs((parsed.gpsLng ?? 0) - 106.8456) < 0.001);
    assert.equal(parsed.locationName, 'Jakarta Pusat');

    // Strip verification
    const stripped = injectJpegExifMetadata(withMeta, {});
    const afterStrip = readJpegExifMetadata(stripped);
    assert.equal(afterStrip.artist, undefined);
    assert.equal(afterStrip.gpsLat, undefined);
    assert.equal(afterStrip.locationName, undefined);
  });

  it('writes and verifies CRC-32 PNG tEXt chunks round-trip', () => {
    const base = createMinimalPng();
    const withMeta = injectPngTextMetadata(base, {
      artist: 'Studio VZ',
      copyright: '2026 Galbay',
      description: 'Banner Uji PNG',
      software: 'VZ Convert',
      dateTime: '2026:12:07 09:00:00',
      gpsLat: 35.6762,
      gpsLng: 139.6503,
      locationName: 'Tokyo',
    });

    const tags = readPngTextMetadata(withMeta);
    assert.equal(tags['Author'], 'Studio VZ');
    assert.equal(tags['Copyright'], '2026 Galbay');
    assert.equal(tags['Description'], 'Banner Uji PNG');
    assert.equal(tags['Software'], 'VZ Convert');
    assert.equal(tags['Creation Time'], '2026:12:07 09:00:00');
    assert.equal(tags['Location'], 'Tokyo');
    assert.equal(tags['GPS'], '35.676200, 139.650300');
  });

  it('writes and reads back WebP RIFF EXIF (auto-promoting to VP8X) with GPS', () => {
    const base = createMinimalWebp(32, 24);
    const withMeta = injectWebpExifMetadata(base, {
      artist: 'WebP Creator',
      software: 'VZ WebP Engine',
      gpsLat: -7.7956,
      gpsLng: 110.3695,
    });

    const parsed = readWebpExifMetadata(withMeta);
    assert.equal(parsed.artist, 'WebP Creator');
    assert.equal(parsed.software, 'VZ WebP Engine');
    assert.ok(Math.abs((parsed.gpsLat ?? 0) - -7.7956) < 0.001);
    assert.ok(Math.abs((parsed.gpsLng ?? 0) - 110.3695) < 0.001);
  });

  it('writes and reads back WAV RIFF LIST/INFO metadata tags', () => {
    const base = createMinimalWav();
    const withInfo = appendWavInfoMetadata(base, {
      title: 'Rekaman Studio',
      artist: 'VZ Audio',
      album: 'Album 2026',
      year: '2026',
      genre: 'Podcast',
      comment: 'Master lokal',
      copyright: '2026 VZ',
      track: '1/5',
      composer: 'Tim VZ',
      language: 'ind',
    });

    const parsed = readWavInfoMetadata(withInfo);
    assert.equal(parsed.title, 'Rekaman Studio');
    assert.equal(parsed.artist, 'VZ Audio');
    assert.equal(parsed.album, 'Album 2026');
    assert.equal(parsed.year, '2026');
    assert.equal(parsed.genre, 'Podcast');
    assert.equal(parsed.comment, 'Master lokal');
    assert.equal(parsed.copyright, '2026 VZ');
    assert.equal(parsed.track, '1/5');
    assert.equal(parsed.composer, 'Tim VZ');
    assert.equal(parsed.language, 'ind');
  });
});

describe('PDF Custom Page Units (mm/cm/in/ft), Info Dictionary & Office/E-book Metadata Round-Trip', () => {
  it('converts mm, cm, in, and ft accurately to PDF points (72 pt/in)', () => {
    assert.ok(Math.abs(convertLengthToPdfPoints(25.4, 'mm') - 72) < 0.01);
    assert.ok(Math.abs(convertLengthToPdfPoints(2.54, 'cm') - 72) < 0.01);
    assert.ok(Math.abs(convertLengthToPdfPoints(1, 'in') - 72) < 0.01);
    assert.ok(Math.abs(convertLengthToPdfPoints(1, 'ft') - 864) < 0.01);

    const [wPt, hPt] = resolvePdfDimensionsPt({
      pageSize: 'custom',
      orientation: 'landscape',
      customWidth: 1,
      customHeight: 2,
      customUnit: 'ft',
    });
    assert.equal(wPt, 1728);
    assert.equal(hPt, 864);
  });

  it('writes custom cm/in PDF dimensions and all 6 PDF Info Dictionary tags accurately', async () => {
    const pdfBytes = await buildPdfFromMarkdown('# Laporan Kustom\n\nIsi dokumen uji.', {
      pageSize: 'custom',
      pdfCustomWidth: 10,
      pdfCustomHeight: 15,
      pdfCustomUnit: 'cm',
      title: 'Laporan Akhir 2026',
      author: 'Nabhan RP',
      subject: 'Audit Metadata',
      keywords: 'vz, pdf, audit',
      creator: 'VZ Desk',
      producer: 'VZ Convert PDF Engine',
    });

    const info = await readPdfMetadata(pdfBytes);
    assert.equal(info.title, 'Laporan Akhir 2026');
    assert.equal(info.author, 'Nabhan RP');
    assert.equal(info.subject, 'Audit Metadata');
    assert.match(info.keywords, /vz/);
    assert.equal(info.creator, 'VZ Desk');
    assert.equal(info.producer, 'VZ Convert PDF Engine');

    const doc = await PDFDocument.load(pdfBytes);
    const { width, height } = doc.getPage(0).getSize();
    assert.ok(Math.abs(width - convertLengthToPdfPoints(10, 'cm')) < 1);
    assert.ok(Math.abs(height - convertLengthToPdfPoints(15, 'cm')) < 1);

    // Resize to 1 x 2 feet in landscape
    const resized = await resizePdfPages(pdfBytes, 'custom', 'landscape', {
      width: 1,
      height: 2,
      unit: 'ft',
    });
    const resizedDoc = await PDFDocument.load(resized.bytes);
    const rSize = resizedDoc.getPage(0).getSize();
    assert.ok(Math.abs(rSize.width - 1728) < 1);
    assert.ok(Math.abs(rSize.height - 864) < 1);
  });

  it('embeds full docProps/core.xml + app.xml in DOCX and meta.xml in ODT', async () => {
    const docxBytes = await buildDocxBytes('# Judul DOCX\n\nParagraf uji.', {
      title: 'Dokumen Resmi DOCX',
      author: 'Tim VZ',
      subject: 'Proposal Teknis',
      keywords: 'docx, metadata, vz',
      company: 'Galbay VZ',
      description: 'Ringkasan proposal teknis.',
    });
    const docxZip = await JSZip.loadAsync(docxBytes);
    const coreXml = await docxZip.file('docProps/core.xml')!.async('string');
    const appXml = await docxZip.file('docProps/app.xml')!.async('string');
    assert.match(coreXml, /<dc:title>Dokumen Resmi DOCX<\/dc:title>/);
    assert.match(coreXml, /<dc:creator>Tim VZ<\/dc:creator>/);
    assert.match(coreXml, /<dc:subject>Proposal Teknis<\/dc:subject>/);
    assert.match(coreXml, /<cp:keywords>docx, metadata, vz<\/cp:keywords>/);
    assert.match(coreXml, /<dc:description>Ringkasan proposal teknis\.<\/dc:description>/);
    assert.match(appXml, /<Company>Galbay VZ<\/Company>/);

    const odtBytes = await buildOdtBytes('# Judul ODT\n\nParagraf uji.', {
      title: 'Dokumen ODT',
      author: 'Penulis ODT',
      subject: 'Subjek ODT',
      keywords: 'odt, open',
      company: 'Organisasi VZ',
      description: 'Deskripsi ODT',
    });
    const odtZip = await JSZip.loadAsync(odtBytes);
    const odtMeta = await odtZip.file('meta.xml')!.async('string');
    const odtManifest = await odtZip.file('META-INF/manifest.xml')!.async('string');
    assert.match(odtManifest, /manifest:full-path="meta\.xml"/);
    assert.match(odtMeta, /<dc:title>Dokumen ODT<\/dc:title>/);
    assert.match(odtMeta, /<dc:creator>Penulis ODT<\/dc:creator>/);
    assert.match(odtMeta, /<dc:subject>Subjek ODT<\/dc:subject>/);
    assert.match(odtMeta, /<meta:keyword>odt<\/meta:keyword>/);
    assert.match(odtMeta, /Organisasi VZ/);
  });

  it('embeds full metadata in XLSX and ODS workbooks', async () => {
    const matrix = [
      ['Produk', 'Harga'],
      ['VZ Pro', '100'],
    ];
    const xlsxBytes = await buildXlsxBytes(matrix, 'Katalog', {
      title: 'Katalog Produk 2026',
      author: 'Finance VZ',
      subject: 'Harga',
      keywords: 'xlsx, katalog',
      company: 'VZ Corp',
      description: 'Daftar harga produk.',
    });
    const xlsxZip = await JSZip.loadAsync(xlsxBytes);
    const xCore = await xlsxZip.file('docProps/core.xml')!.async('string');
    const xApp = await xlsxZip.file('docProps/app.xml')!.async('string');
    assert.match(xCore, /<dc:title>Katalog Produk 2026<\/dc:title>/);
    assert.match(xCore, /<dc:creator>Finance VZ<\/dc:creator>/);
    assert.match(xApp, /<Company>VZ Corp<\/Company>/);

    const odsBytes = await buildOdsBytes(matrix, 'Katalog', {
      title: 'Spreadsheet ODS',
      author: 'Analis VZ',
      company: 'VZ Corp',
    });
    const odsZip = await JSZip.loadAsync(odsBytes);
    const odsMeta = await odsZip.file('meta.xml')!.async('string');
    assert.match(odsMeta, /<dc:title>Spreadsheet ODS<\/dc:title>/);
    assert.match(odsMeta, /<dc:creator>Analis VZ<\/dc:creator>/);
    assert.match(odsMeta, /VZ Corp/);
  });

  it('embeds full Dublin Core metadata (title, creator, language, publisher, ISBN, description) in EPUB', async () => {
    const epubBytes = await buildEpubBytes('# Bab 1\n\nHalo dunia.', {
      title: 'Panduan VZ Convert',
      author: 'Nabhan RP',
      language: 'id',
      publisher: 'Penerbit VZ',
      isbn: '978-602-999999-1',
      description: 'Buku panduan konversi berkas modern.',
    });
    const epubZip = await JSZip.loadAsync(epubBytes);
    const opf = await epubZip.file('OEBPS/content.opf')!.async('string');
    assert.match(opf, /<dc:title>Panduan VZ Convert<\/dc:title>/);
    assert.match(opf, /<dc:creator>Nabhan RP<\/dc:creator>/);
    assert.match(opf, /<dc:language>id<\/dc:language>/);
    assert.match(opf, /<dc:publisher>Penerbit VZ<\/dc:publisher>/);
    assert.match(opf, /urn:isbn:978-602-999999-1/);
    assert.match(opf, /<dc:description>Buku panduan konversi berkas modern\.<\/dc:description>/);
  });
});
