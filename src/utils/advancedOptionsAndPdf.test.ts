import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildSafeFfmpegArgs,
  getAdvancedOptionsCapabilities,
  isScannerProbePath,
  sanitizeConversionOptions,
} from './advancedOptionsMatrix';
import {
  computeUploadSpeedAndEta,
  formatEtaDuration,
  formatTransferSpeed,
  resolveQueueItemPublicLifecycle,
} from './r2MultipartAndStream';
import {
  buildPdfFromMarkdown,
  editPdfMetadata,
  mergePdfDocuments,
  optimizePdfLocally,
  readPdfMetadata,
  reorderOrDeletePdfPages,
  resizePdfPages,
  stampPdfPageNumbers,
} from './documentEngine';
import { PDFDocument } from 'pdf-lib';

describe('Output-Driven Advanced Options Capability Matrix', () => {
  it('enables video codecs, bitrate, FPS, rotate, aspect ratio, and thumbnail preview for video outputs', () => {
    const mp4Caps = getAdvancedOptionsCapabilities('mov', 'mp4');
    assert.equal(mp4Caps.hasAdvancedConfigs, true);
    assert.equal(mp4Caps.group, 'video');
    assert.equal(mp4Caps.supportsThumbnailPreview, true);
    assert.ok(mp4Caps.videoCodecs.includes('h264'));
    assert.ok(mp4Caps.videoCodecs.includes('h265'));
    assert.equal(mp4Caps.supportsFps, true);
    assert.equal(mp4Caps.supportsRotate, true);
    assert.equal(mp4Caps.supportsAspectRatio, true);

    const webmCaps = getAdvancedOptionsCapabilities('mov', 'webm');
    assert.equal(webmCaps.hasAdvancedConfigs, true);
    assert.ok(webmCaps.videoCodecs.includes('vp9'));
    assert.ok(!webmCaps.videoCodecs.includes('h264'));

    const threeGpCaps = getAdvancedOptionsCapabilities('mov', '3gp');
    assert.equal(threeGpCaps.hasAdvancedConfigs, true);
    assert.deepEqual(threeGpCaps.videoCodecs, ['auto', 'h264', 'mpeg4']);
  });

  it('enables audio bitrate, compression, sample rate, channels, and tags for audio outputs', () => {
    const mp3Caps = getAdvancedOptionsCapabilities('mov', 'mp3');
    assert.equal(mp3Caps.hasAdvancedConfigs, true);
    assert.equal(mp3Caps.group, 'audio');
    assert.equal(mp3Caps.supportsAudioBitrate, true);
    assert.equal(mp3Caps.supportsAudioMetadata, true);
    assert.equal(mp3Caps.supportsThumbnailPreview, true); // MOV source can still grab lightweight thumbnail

    const flacCaps = getAdvancedOptionsCapabilities('mov', 'flac');
    assert.equal(flacCaps.hasAdvancedConfigs, true);
    assert.equal(flacCaps.supportsAudioBitrate, false); // Lossless FLAC uses compression level, not bitrate
    assert.equal(flacCaps.supportsAudioCompressionLevel, true);
  });

  it('enables photo/image options, PDF security/compression/metadata, and hides panel when unsupported', () => {
    const jpgCaps = getAdvancedOptionsCapabilities('png', 'jpg');
    assert.equal(jpgCaps.hasAdvancedConfigs, true);
    assert.equal(jpgCaps.group, 'image');
    assert.equal(jpgCaps.supportsQuality, true);
    assert.equal(jpgCaps.supportsExifMetadata, true);
    assert.equal(jpgCaps.supportsFlattenBackground, true);

    const pdfCaps = getAdvancedOptionsCapabilities('docx', 'pdf');
    assert.equal(pdfCaps.hasAdvancedConfigs, true);
    assert.equal(pdfCaps.group, 'pdf');
    assert.equal(pdfCaps.supportsPdfSecurity, true);
    assert.equal(pdfCaps.supportsPdfCompression, true);
    assert.equal(pdfCaps.supportsPdfMetadata, true);

    const fontCaps = getAdvancedOptionsCapabilities('ttf', 'woff2');
    assert.equal(fontCaps.hasAdvancedConfigs, false);
    assert.equal(fontCaps.group, 'none');

    const cadCaps = getAdvancedOptionsCapabilities('dwg', 'dxf');
    assert.equal(cadCaps.hasAdvancedConfigs, false);
  });
});

describe('CLI Option Sanitizer & Format-Safe FFmpeg Builder', () => {
  it('rejects shell metacharacters, invalid codecs, and out-of-range values', () => {
    const sanitized = sanitizeConversionOptions({
      videoCodec: 'h264; rm -rf /',
      videoBitrate: '999999k',
      videoCrf: 999,
      videoFps: 1000,
      rotate: 45,
      quality: -50,
      pdfCompression: 'evil',
      metaTitle: 'Hello\x00World\nInjected',
      metaYear: '2026',
    });
    assert.equal(sanitized.videoCodec, undefined);
    assert.equal(sanitized.videoBitrate, undefined);
    assert.equal(sanitized.videoCrf, 42);
    assert.equal(sanitized.videoFps, undefined);
    assert.equal(sanitized.rotate, undefined);
    assert.equal(sanitized.quality, 1);
    assert.equal(sanitized.pdfCompression, undefined);
    assert.equal(sanitized.metaTitle, 'HelloWorldInjected');
    assert.equal(sanitized.metaYear, '2026');
  });

  it('builds safe FFmpeg codecs for MOV -> 3GP, MOV -> AVI, and MOV -> FLAC (preventing 1080p H.263 crash)', () => {
    const args3gp = buildSafeFfmpegArgs('/tmp/in.mov', '/tmp/out.3gp', 'mov', '3gp');
    assert.ok(args3gp.includes('libx264'));
    assert.ok(args3gp.includes('yuv420p'));
    assert.ok(args3gp.includes('aac'));
    assert.ok(args3gp.includes('44100'));
    assert.ok(args3gp.includes('+faststart'));

    const argsAvi = buildSafeFfmpegArgs('/tmp/in.mov', '/tmp/out.avi', 'mov', 'avi');
    assert.ok(argsAvi.includes('mpeg4'));
    assert.ok(argsAvi.includes('libmp3lame'));

    const argsFlac = buildSafeFfmpegArgs('/tmp/in.mov', '/tmp/out.flac', 'mov', 'flac', {
      audioCompressionLevel: 8,
      metaArtist: 'VZ Studio',
      metaTitle: 'Demo Track',
    });
    assert.ok(argsFlac.includes('-vn'));
    assert.ok(argsFlac.includes('flac'));
    assert.ok(argsFlac.includes('-compression_level'));
    assert.ok(argsFlac.includes('8'));
    assert.ok(argsFlac.includes('artist=VZ Studio'));
    assert.ok(argsFlac.includes('title=Demo Track'));
  });

  it('applies user H.265, FPS, rotate, aspect ratio, and metadata strip options cleanly', () => {
    const args = buildSafeFfmpegArgs('/tmp/in.mov', '/tmp/out.mp4', 'mov', 'mp4', {
      videoCodec: 'h265',
      videoFps: 30,
      rotate: 90,
      aspectRatio: '9:16',
      stripMetadata: true,
    });
    assert.ok(args.includes('libx265'));
    assert.ok(args.includes('-r'));
    assert.ok(args.includes('30'));
    const vfIdx = args.indexOf('-vf');
    assert.ok(vfIdx > 0);
    assert.ok(args[vfIdx + 1].includes('transpose=1'));
    assert.ok(args[vfIdx + 1].includes('crop='));
    assert.ok(args.includes('-map_metadata'));
    assert.ok(args.includes('-1'));
  });
});

describe('Bot Scanner Fast-404 & Cloudflare Container Lifecycle Safety', () => {
  it('blocks vulnerability scanner probes while allowing real VZ Convert routes', () => {
    assert.equal(isScannerProbePath('/smtp/phpinfo.php'), true);
    assert.equal(isScannerProbePath('/webmail/phpinfo.php'), true);
    assert.equal(isScannerProbePath('/.env'), true);
    assert.equal(isScannerProbePath('/wp-login.php'), true);
    assert.equal(isScannerProbePath('/.git/config'), true);
    assert.equal(isScannerProbePath('/phpmyadmin/index.php'), true);

    assert.equal(isScannerProbePath('/'), false);
    assert.equal(isScannerProbePath('/pdf-studio'), false);
    assert.equal(isScannerProbePath('/docx-ke-pdf'), false);
    assert.equal(isScannerProbePath('/api/v1/convert/jobs'), false);
    assert.equal(isScannerProbePath('/assets/index.js'), false);
  });

  it('verifies Cloudflare Worker BaseVzContainer passes numeric sleepAfterMs and enableInternet: true', () => {
    const workerSrc = fs.readFileSync(path.resolve(process.cwd(), 'cloudflare/worker-convert.ts'), 'utf8');
    assert.ok(workerSrc.includes('readonly sleepAfterMs: number = 60_000'), 'BaseVzContainer must use numeric sleepAfterMs');
    assert.ok(workerSrc.includes('enableInternet: true'), 'container.start must enable internet for R2 streaming');
    assert.ok(!workerSrc.includes("readonly sleepAfter: string = '1m'"), 'Old string sleepAfter must be removed');
    assert.ok(workerSrc.includes('isScannerProbePath(url.pathname)'), 'Worker fetch must fast-404 scanner probes');
  });
});

describe('Live Upload Speed & ETA Formatting', () => {
  it('computes smoothed speed and formats MB/s + ETA cleanly inside public lifecycle', () => {
    const res = computeUploadSpeedAndEta({
      deltaBytes: 10 * 1024 * 1024,
      deltaMs: 2000,
      uploadedBytes: 100 * 1024 * 1024,
      totalBytes: 200 * 1024 * 1024,
    });
    assert.equal(Math.round(res.speedBps / (1024 * 1024)), 5);
    assert.equal(res.etaSeconds, 20);
    assert.equal(formatTransferSpeed(res.speedBps), '5.00 MB/s');
    assert.equal(formatEtaDuration(85, 'id'), '1m 25d');
    assert.equal(formatEtaDuration(85, 'en'), '1m 25s');

    const lifecycle = resolveQueueItemPublicLifecycle(
      {
        status: 'converting',
        lifecyclePhase: 'uploading',
        progress: 50,
        uploadedBytes: 100 * 1024 * 1024,
        totalUploadBytes: 200 * 1024 * 1024,
        uploadSpeedBps: 5 * 1024 * 1024,
        uploadEtaSeconds: 20,
        file: new File([new Uint8Array(10)], 'video.mov'),
      },
      undefined,
      'id'
    );
    assert.equal(lifecycle.label, 'Sedang diunggah');
    assert.ok(lifecycle.detail?.includes('5.00 MB/s'));
    assert.ok(lifecycle.detail?.includes('~20 dtk'));
  });
});

describe('PDF Studio Classic Metadata, Resize, Reorder & Page Numbers', () => {
  it('round-trips classic PDF metadata, resizes to F4/A4, reorders pages, stamps page numbers, and optimizes locally', async () => {
    const p1 = await buildPdfFromMarkdown('# Halaman 1\n\nKonten satu.', { title: 'Awal 1' });
    const p2 = await buildPdfFromMarkdown('# Halaman 2\n\nKonten dua.', { title: 'Awal 2' });
    const merged = await mergePdfDocuments([p1, p2]);
    assert.equal(merged.pageCount, 2);

    const edited = await editPdfMetadata(merged.bytes, {
      title: 'Laporan Akhir 2026',
      author: 'Tim VZ Convert',
      subject: 'Uji Metadata PDF Klasik',
      keywords: 'pdf, metadata, vz',
      creator: 'VZ Desk',
      producer: 'VZ Convert PDF Studio',
    });
    const readBack = await readPdfMetadata(edited.bytes);
    assert.equal(readBack.title, 'Laporan Akhir 2026');
    assert.equal(readBack.author, 'Tim VZ Convert');
    assert.equal(readBack.subject, 'Uji Metadata PDF Klasik');
    assert.equal(readBack.creator, 'VZ Desk');
    assert.equal(readBack.producer, 'VZ Convert PDF Studio');
    assert.equal(readBack.pageCount, 2);

    const resized = await resizePdfPages(edited.bytes, 'F4', 'portrait');
    const resizedDoc = await PDFDocument.load(resized.bytes);
    const { width, height } = resizedDoc.getPage(0).getSize();
    assert.equal(Math.round(width), 612);
    assert.equal(Math.round(height), 936);

    const reordered = await reorderOrDeletePdfPages(resized.bytes, '2, 1');
    assert.deepEqual(reordered.selectedPages, [2, 1]);
    assert.equal(reordered.pageCount, 2);

    const stamped = await stampPdfPageNumbers(reordered.bytes, {
      position: 'bottom-center',
      prefix: 'Hal.',
    });
    assert.equal(stamped.pageCount, 2);

    const optimized = await optimizePdfLocally(stamped.bytes, false);
    assert.equal(optimized.pageCount, 2);
    assert.ok(optimized.bytes.byteLength > 100);
  });
});
