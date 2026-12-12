import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  computeImageResizePlan,
  formatMediaTimecode,
  parseFirstTimeRange,
  parseSvgDimensions,
  prepareSvgForTargetRaster,
  QUICK_IMAGE_SIZE_PRESETS,
  resolveAspectRatioFloat,
  sanitizeCropRect,
} from './resizeGeometry';
import {
  buildSafeFfmpegArgs,
  getAdvancedOptionsCapabilities,
  sanitizeConversionOptions,
} from './advancedOptionsMatrix';

test('parseSvgDimensions reads viewBox-only SVG without falling back to 150x150', () => {
  const faviconSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="6" fill="#2563EB"/></svg>`;
  const dims = parseSvgDimensions(faviconSvg);
  assert.equal(dims.intrinsicWidth, 32);
  assert.equal(dims.intrinsicHeight, 32);
  assert.deepEqual(dims.viewBox, { minX: 0, minY: 0, width: 32, height: 32 });
  assert.equal(dims.hasExplicitWidthHeight, false);
});

test('prepareSvgForTargetRaster rewrites root SVG to exact target resolution (1024x1024) and supports vector crop', () => {
  const faviconSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><circle cx="32" cy="32" r="28" fill="#2563EB"/></svg>`;
  const prepared = prepareSvgForTargetRaster({
    svgText: faviconSvg,
    targetW: 1024,
    targetH: 1024,
    resizeMode: 'contain',
  });
  assert.match(prepared, /width="1024"/);
  assert.match(prepared, /height="1024"/);
  assert.match(prepared, /viewBox="0 0 64 64"/);
  assert.match(prepared, /preserveAspectRatio="xMidYMid meet"/);

  const cropped = prepareSvgForTargetRaster({
    svgText: faviconSvg,
    targetW: 512,
    targetH: 512,
    resizeMode: 'stretch',
    cropXRatio: 0.25,
    cropYRatio: 0.25,
    cropWRatio: 0.5,
    cropHRatio: 0.5,
  });
  assert.match(cropped, /width="512"/);
  assert.match(cropped, /height="512"/);
  assert.match(cropped, /viewBox="16 16 32 32"/);
  assert.match(cropped, /preserveAspectRatio="none"/);
});

test('computeImageResizePlan supports raster upscaling and downscaling across all 4 fit modes', () => {
  // Upscale 150x150 -> 1024x1024 (previously broken because shrink-only guard ignored targetW > srcW)
  const upscaleSquare = computeImageResizePlan({
    sourceWidth: 150,
    sourceHeight: 150,
    targetExt: 'png',
    options: {
      maxWidth: 1024,
      maxHeight: 1024,
      resizeMode: 'contain',
    },
  });
  assert.equal(upscaleSquare.canvasW, 1024);
  assert.equal(upscaleSquare.canvasH, 1024);
  assert.equal(upscaleSquare.isUpscale, true);
  assert.ok(upscaleSquare.scaleFactor > 6.5);

  // Downscale 4000x3000 -> width 800 only (proportional)
  const downscaleWidth = computeImageResizePlan({
    sourceWidth: 4000,
    sourceHeight: 3000,
    targetExt: 'jpg',
    options: {
      maxWidth: 800,
      resizeMode: 'contain',
    },
  });
  assert.equal(downscaleWidth.canvasW, 800);
  assert.equal(downscaleWidth.canvasH, 600);
  assert.equal(downscaleWidth.isUpscale, false);
  assert.equal(downscaleWidth.isDownscale, true);

  // 1-side height-only upscale 200x100 -> height 1024 => 2048x1024
  const heightOnlyUpscale = computeImageResizePlan({
    sourceWidth: 200,
    sourceHeight: 100,
    targetExt: 'webp',
    options: {
      maxHeight: 1024,
      resizeMode: 'contain',
    },
  });
  assert.equal(heightOnlyUpscale.canvasW, 2048);
  assert.equal(heightOnlyUpscale.canvasH, 1024);
  assert.equal(heightOnlyUpscale.isUpscale, true);

  // Rectangular 200x100 -> 1000x1000 in all 4 modes:
  const containPlan = computeImageResizePlan({
    sourceWidth: 200,
    sourceHeight: 100,
    targetExt: 'png',
    options: {
      maxWidth: 1000,
      maxHeight: 1000,
      resizeMode: 'contain',
    },
  });
  assert.equal(containPlan.canvasW, 1000);
  assert.equal(containPlan.canvasH, 500);

  const coverPlan = computeImageResizePlan({
    sourceWidth: 200,
    sourceHeight: 100,
    targetExt: 'png',
    options: {
      maxWidth: 1000,
      maxHeight: 1000,
      resizeMode: 'cover',
    },
  });
  assert.equal(coverPlan.canvasW, 1000);
  assert.equal(coverPlan.canvasH, 1000);
  assert.equal(coverPlan.cropW, 100);
  assert.equal(coverPlan.cropH, 100);
  assert.equal(coverPlan.cropX, 50);

  const padPlan = computeImageResizePlan({
    sourceWidth: 200,
    sourceHeight: 100,
    targetExt: 'png',
    options: {
      maxWidth: 1000,
      maxHeight: 1000,
      resizeMode: 'pad',
    },
  });
  assert.equal(padPlan.canvasW, 1000);
  assert.equal(padPlan.canvasH, 1000);
  assert.equal(padPlan.drawW, 1000);
  assert.equal(padPlan.drawH, 500);
  assert.equal(padPlan.drawY, 250);

  const stretchPlan = computeImageResizePlan({
    sourceWidth: 200,
    sourceHeight: 100,
    targetExt: 'png',
    options: {
      maxWidth: 1000,
      maxHeight: 1000,
      resizeMode: 'stretch',
    },
  });
  assert.equal(stretchPlan.canvasW, 1000);
  assert.equal(stretchPlan.canvasH, 1000);
  assert.equal(stretchPlan.drawW, 1000);
  assert.equal(stretchPlan.drawH, 1000);
});

test('computeImageResizePlan handles visual cropRect, custom aspect ratio, rotation, ICO cap, and 64MP safety guard', () => {
  // Custom aspect ratio 16:10
  assert.equal(resolveAspectRatioFloat('custom', 16, 10), 1.6);
  const customAr = computeImageResizePlan({
    sourceWidth: 1000,
    sourceHeight: 1000,
    targetExt: 'png',
    options: {
      aspectRatio: 'custom',
      customAspectWidth: 16,
      customAspectHeight: 10,
    },
  });
  assert.equal(customAr.canvasW, 1000);
  assert.equal(customAr.canvasH, 625);

  // Visual cropRect + 90-degree rotation
  const croppedRotated = computeImageResizePlan({
    sourceWidth: 1000,
    sourceHeight: 500,
    targetExt: 'png',
    options: {
      cropRect: { x: 0.1, y: 0.2, w: 0.5, h: 0.4 },
      rotate: 90,
    },
  });
  // Before rotation: 500x200 -> rotated 90 deg: 200x500
  assert.equal(croppedRotated.canvasW, 200);
  assert.equal(croppedRotated.canvasH, 500);

  // ICO cap to max 256px
  const icoPlan = computeImageResizePlan({
    sourceWidth: 1024,
    sourceHeight: 1024,
    targetExt: 'ico',
    options: {
      maxWidth: 1024,
      maxHeight: 1024,
    },
  });
  assert.equal(icoPlan.canvasW, 256);
  assert.equal(icoPlan.canvasH, 256);

  // 64M-pixel safety guard on extreme browser canvas dimensions
  const huge = computeImageResizePlan({
    sourceWidth: 100,
    sourceHeight: 100,
    targetExt: 'png',
    enforceBrowserCanvasLimit: true,
    options: {
      maxWidth: 10000,
      maxHeight: 10000,
      resizeMode: 'stretch',
    },
  });
  assert.ok(huge.canvasW * huge.canvasH <= 64_000_000);
  assert.equal(huge.clampedByCanvasSafety, true);
});

test('sanitizeCropRect, timecode helpers, and quick presets behave deterministically', () => {
  assert.equal(sanitizeCropRect({ x: 0, y: 0, w: 1, h: 1 }), undefined);
  const rect = sanitizeCropRect({ x: -0.2, y: 0.5, w: 0.9, h: 0.8 });
  assert.ok(rect);
  assert.equal(rect!.x, 0);
  assert.equal(rect!.y, 0.5);
  assert.ok(rect!.x + rect!.w <= 1.0001);
  assert.ok(rect!.y + rect!.h <= 1.0001);

  assert.equal(formatMediaTimecode(65.4), '01:05.40');
  assert.deepEqual(parseFirstTimeRange('00:05.00 - 00:18.50', 60), [5, 18.5]);
  assert.ok(QUICK_IMAGE_SIZE_PRESETS.some((p) => p.width === 1024 && p.height === 1024));
});

test('advancedOptionsMatrix supports audio thumbnail previews, resize/upscale options, custom AR, and FFmpeg upscaling/crop', () => {
  const audioCaps = getAdvancedOptionsCapabilities('mp3', 'wav');
  assert.equal(audioCaps.supportsThumbnailPreview, true);

  const sanitized = sanitizeConversionOptions({
    resizeMode: 'cover',
    upscaleMode: 'pixel',
    aspectRatio: 'custom',
    customAspectWidth: 21,
    customAspectHeight: 9,
    cropRect: { x: 0.1, y: 0.1, w: 0.8, h: 0.8 },
    videoScaleFilter: 'neighbor',
  });
  assert.equal(sanitized.resizeMode, 'cover');
  assert.equal(sanitized.upscaleMode, 'pixel');
  assert.equal(sanitized.aspectRatio, 'custom');
  assert.equal(sanitized.customAspectWidth, 21);
  assert.equal(sanitized.customAspectHeight, 9);
  assert.deepEqual(sanitized.cropRect, { x: 0.1, y: 0.1, w: 0.8, h: 0.8 });
  assert.equal(sanitized.videoScaleFilter, 'neighbor');

  // FFmpeg upscaling must NOT use shrink-only min(1080,ih)
  const ffArgs = buildSafeFfmpegArgs(
    'in.mp4',
    'out.mp4',
    'mp4',
    'mp4',
    sanitizeConversionOptions({
      resolution: '1080p',
      videoScaleFilter: 'lanczos',
      cropRect: { x: 0.1, y: 0.1, w: 0.8, h: 0.8 },
    })
  );
  const vfIdx = ffArgs.indexOf('-vf');
  assert.ok(vfIdx !== -1);
  const vf = ffArgs[vfIdx + 1];
  assert.ok(!vf.includes('min('), `Expected no shrink-only min() clamp in FFmpeg vf: ${vf}`);
  assert.match(
    vf,
    /crop='max\(2,trunc\(iw\*0\.8\/2\)\*2\)':'max\(2,trunc\(ih\*0\.8\/2\)\*2\)':'trunc\(iw\*0\.1\/2\)\*2':'trunc\(ih\*0\.1\/2\)\*2'/
  );
  assert.match(vf, /scale=-2:1080:flags=lanczos/);

  // FFmpeg custom WxH cover mode + pixel-art neighbor filter
  const ffCover = buildSafeFfmpegArgs(
    'in.mp4',
    'out.mp4',
    'mp4',
    'mp4',
    sanitizeConversionOptions({
      resolution: 'custom',
      videoCustomWidth: 1080,
      videoCustomHeight: 1920,
      resizeMode: 'cover',
      videoScaleFilter: 'neighbor',
    })
  );
  const vfCover = ffCover[ffCover.indexOf('-vf') + 1];
  assert.match(vfCover, /force_original_aspect_ratio=increase:flags=neighbor,crop=1080:1920/);
});

test('server container Dockerfiles removed shrink-only blockers and support vector/upscale/crop', () => {
  const root = process.cwd();
  const assetDocker = fs.readFileSync(
    path.join(root, 'containers/media-raw-archive/Dockerfile'),
    'utf8'
  );
  assert.ok(
    !assetDocker.includes('`${maxWidth}x${maxHeight}>`') &&
      !assetDocker.includes('`${maxWidth}x>`'),
    'Asset container must not use shrink-only > flag in ImageMagick -resize'
  );
  assert.match(assetDocker, /rsvg-convert/);
  assert.match(assetDocker, /-unsharp/);
  assert.match(assetDocker, /cropRect/);

  const ffmpegDocker = fs.readFileSync(
    path.join(root, 'containers/motion-ffmpeg/Dockerfile'),
    'utf8'
  );
  assert.ok(
    !ffmpegDocker.includes("min('${RES_H}',ih)"),
    'FFmpeg container must allow intentional video upscaling without min(RES_H, ih)'
  );
  assert.match(ffmpegDocker, /opts\.cropRect/);
  assert.match(ffmpegDocker, /vResizeMode/);

  const nicheDocker = fs.readFileSync(
    path.join(root, 'containers/niche-ebook-vector-cad/Dockerfile'),
    'utf8'
  );
  assert.match(nicheDocker, /--export-width/);
  assert.match(nicheDocker, /--export-height/);
});
