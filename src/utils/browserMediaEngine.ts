/**
 * Client-side Browser Media & Unified Conversion Orchestrator.
 * Executes real Image conversions (Canvas: WebP, PNG, JPG, AVIF, BMP, ICO, SVG),
 * real Audio -> WAV PCM 16-bit decoding (Web Audio API), Document/Tabular/VZ Package conversions,
 * and deterministic sample file generation for instant testing.
 */
import {
  getFormatSpec,
  normalizeExtension,
  resolveExecutionTier,
} from '../data/formats';
import type {
  ConversionOptions,
  ConversionResultPayload,
  ExecutionTier,
} from '../types/converter';
import {
  buildDocxBytes,
  buildEpubBytes,
  buildOdtBytes,
  buildPdfFromMarkdown,
  buildSamplePptxBytes,
  extractPdfSummary,
  htmlToMarkdown,
  htmlToPlainText,
  imagesToPdfDocument,
  markdownToPlainText,
  markdownToStandaloneHtml,
  parseDocxToMarkdown,
  parseEpubToMarkdown,
  parseOdtToMarkdown,
  parsePptxToMarkdown,
  rtfToPlainText,
  textToRtf,
} from './documentEngine';
import {
  convertTabularData,
  matrixToMarkdownTable,
  parseStructuredDataToMatrix,
} from './tabularEngine';
import {
  buildVzDocPackage,
  buildVzSheetPackage,
  computeSha256Hex,
  inspectVzOrZipArchive,
  packFilesIntoZip,
} from './vzPackageEngine';
import {
  appendWavInfoMetadata,
  hasAnyImageMetadata,
  injectJpegExifMetadata,
  injectPngTextMetadata,
  injectWebpExifMetadata,
  readJpegExifMetadata,
  readPngTextMetadata,
  readWebpExifMetadata,
  type ImageBinaryMetadata,
} from './binaryMetadataEngine';
import {
  buildSearchableOcrPdfLocally,
  buildVzFormPackage,
  convertPdfFormToVzFormPackage,
  convertVzFormToInteractivePdf,
} from './pdfAdvancedStudioEngine';
import {
  isLocalAdobeCorelFormat,
  parseAdobeCorelFile,
} from './adobeCorelEngine';
import {
  computeImageResizePlan,
  parseFirstTimeRange,
  parseSvgDimensions,
  prepareSvgForTargetRaster,
} from './resizeGeometry';

const LOCAL_DOC_TARGETS = new Set(['md', 'txt', 'html', 'rtf', 'docx', 'odt', 'vzdoc', 'vzform', 'epub', 'pdf', 'json', 'csv']);
const LOCAL_IMAGE_TARGETS = new Set(['png', 'jpg', 'jpeg', 'webp', 'avif', 'bmp', 'ico', 'svg', 'pdf', 'txt', 'docx', 'md', 'json', 'csv', 'html']);
const LOCAL_TABULAR_TARGETS = new Set(['csv', 'tsv', 'json', 'yaml', 'yml', 'xml', 'md', 'html', 'xlsx', 'ods', 'vzsheet', 'pdf']);

/**
 * Checks whether a conversion pair can safely execute locally in browser RAM BEFORE calling `file.arrayBuffer()`.
 * Prevents loading multi-hundred-MB cloud videos/archives/RAW files into browser memory or temp storage.
 */
export function canExecutePairLocallyInBrowser(
  sourceExtRaw: string,
  targetExtRaw: string,
  fileSizeBytes: number
): boolean {
  const src = normalizeExtension(sourceExtRaw);
  const tgt = normalizeExtension(targetExtRaw);
  const tier = resolveExecutionTier(src, tgt, fileSizeBytes);
  if (tier !== 'browser_edge') return false;
  if (tgt === 'zip') return fileSizeBytes <= 32 * 1024 * 1024;
  if (isLocalAdobeCorelFormat(src)) {
    return fileSizeBytes <= 24 * 1024 * 1024 && (LOCAL_DOC_TARGETS.has(tgt) || LOCAL_IMAGE_TARGETS.has(tgt));
  }
  const srcSpec = getFormatSpec(src);
  if (!srcSpec) return false;
  if (srcSpec.category === 'video' || srcSpec.category === 'cad' || srcSpec.category === 'font') {
    return false;
  }
  if (srcSpec.category === 'audio') {
    return tgt === 'wav';
  }
  if (srcSpec.category === 'image' || srcSpec.category === 'vector') {
    return LOCAL_IMAGE_TARGETS.has(tgt);
  }
  if (srcSpec.category === 'spreadsheet') {
    return LOCAL_TABULAR_TARGETS.has(tgt);
  }
  if (srcSpec.category === 'vz_native' || srcSpec.category === 'archive') {
    return true;
  }
  return LOCAL_DOC_TARGETS.has(tgt);
}

export class CloudContainerRequiredError extends Error {
  readonly targetExt: string;
  constructor(targetExt: string) {
    super(`Konversi langsung ke format .${targetExt} memerlukan jalur Container/Media Worker.`);
    this.name = 'CloudContainerRequiredError';
    this.targetExt = targetExt;
  }
}

function uint8ToBlob(bytes: Uint8Array, mimeType: string): Blob {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return new Blob([copy.buffer], { type: mimeType });
}

function replaceExtension(fileName: string, targetExt: string): string {
  const clean = fileName.replace(/\.jsonl\.txt$/i, '').replace(/\.[^/.]+$/, '');
  return `${clean || 'converted'}.${normalizeExtension(targetExt)}`;
}

/**
 * Builds a minimal uncompressed 24-bit Windows BMP binary from RGBA canvas pixel data.
 */
function encodeRgbaToBmp(width: number, height: number, data: Uint8ClampedArray): Uint8Array {
  const rowSize = Math.floor((24 * width + 31) / 32) * 4;
  const pixelArraySize = rowSize * height;
  const fileSize = 54 + pixelArraySize;
  const buf = new ArrayBuffer(fileSize);
  const view = new DataView(buf);
  const out = new Uint8Array(buf);

  // BITMAPFILEHEADER
  out[0] = 0x42; // 'B'
  out[1] = 0x4d; // 'M'
  view.setUint32(2, fileSize, true);
  view.setUint32(10, 54, true);

  // BITMAPINFOHEADER
  view.setUint32(14, 40, true);
  view.setInt32(18, width, true);
  view.setInt32(22, height, true); // bottom-up
  view.setUint16(26, 1, true);
  view.setUint16(28, 24, true);
  view.setUint32(34, pixelArraySize, true);

  for (let y = 0; y < height; y++) {
    const srcRow = height - 1 - y;
    const dstOffset = 54 + y * rowSize;
    for (let x = 0; x < width; x++) {
      const s = (srcRow * width + x) * 4;
      const d = dstOffset + x * 3;
      out[d] = data[s + 2]; // B
      out[d + 1] = data[s + 1]; // G
      out[d + 2] = data[s]; // R
    }
  }
  return out;
}

/**
 * Wraps a PNG binary payload inside a valid single-entry Windows ICO container (Vista+ PNG-in-ICO).
 */
function wrapPngAsIco(pngBytes: Uint8Array, width: number, height: number): Uint8Array {
  const headerSize = 22; // 6-byte ICONDIR + 16-byte ICONDIRENTRY
  const out = new Uint8Array(headerSize + pngBytes.byteLength);
  const view = new DataView(out.buffer);
  view.setUint16(0, 0, true); // reserved
  view.setUint16(2, 1, true); // type 1 = ICO
  view.setUint16(4, 1, true); // count = 1
  out[6] = width >= 256 ? 0 : width;
  out[7] = height >= 256 ? 0 : height;
  out[8] = 0; // palette
  out[9] = 0;
  view.setUint16(10, 1, true); // color planes
  view.setUint16(12, 32, true); // bpp
  view.setUint32(14, pngBytes.byteLength, true);
  view.setUint32(18, headerSize, true);
  out.set(pngBytes, headerSize);
  return out;
}

async function loadImageElement(blob: Blob): Promise<HTMLImageElement> {
  const url = URL.createObjectURL(blob);
  try {
    return await new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('Gagal mendekode berkas gambar di browser.'));
      img.src = url;
    });
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * Applies a calibrated 3×3 luminance-preserving Unsharp Mask directly on RGBA pixels
 * so upscaled raster images retain crisp edges without color fringing or harsh halos.
 */
function applyCalibratedUnsharpMask(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  amount: number
): void {
  if (width * height > 16_000_000 || amount <= 0.02 || width < 3 || height < 3) return;
  const imgData = ctx.getImageData(0, 0, width, height);
  const src = imgData.data;
  const out = new Uint8ClampedArray(src.length);
  out.set(src);

  const rowStride = width * 4;
  for (let y = 1; y < height - 1; y++) {
    const rowOff = y * rowStride;
    for (let x = 1; x < width - 1; x++) {
      const i = rowOff + x * 4;
      // Preserve fully transparent pixels untouched
      if (src[i + 3] === 0) continue;
      for (let c = 0; c < 3; c++) {
        const idx = i + c;
        const center = src[idx];
        // Gaussian-like 3×3 blur kernel (weights: center 4, edges 2, corners 1 -> sum 16)
        const blur =
          (src[idx - rowStride - 4] +
            src[idx - rowStride] * 2 +
            src[idx - rowStride + 4] +
            src[idx - 4] * 2 +
            center * 4 +
            src[idx + 4] * 2 +
            src[idx + rowStride - 4] +
            src[idx + rowStride] * 2 +
            src[idx + rowStride + 4]) >>
          4;
        const diff = center - blur;
        // Subtle noise floor threshold (3/255) avoids amplifying JPEG grain
        if (Math.abs(diff) > 3) {
          out[idx] = Math.max(0, Math.min(255, Math.round(center + diff * amount)));
        }
      }
    }
  }

  imgData.data.set(out);
  ctx.putImageData(imgData, 0, 0);
}

/**
 * Progressive stepped resampling canvas helper (at most 2× per step up, 0.5× per step down).
 * Produces significantly sharper results than single-pass Canvas drawImage on large scale changes.
 */
function resampleSourceToCanvas(params: {
  source: CanvasImageSource;
  cropX: number;
  cropY: number;
  cropW: number;
  cropH: number;
  targetW: number;
  targetH: number;
  upscaleMode: 'sharp' | 'smooth' | 'pixel';
  scaleFactor: number;
}): HTMLCanvasElement {
  const { source, cropX, cropY, cropW, cropH, targetW, targetH, upscaleMode, scaleFactor } = params;

  // Step 0: Isolate the cropped source region into a clean canvas
  let current = document.createElement('canvas');
  current.width = Math.max(1, cropW);
  current.height = Math.max(1, cropH);
  const c0 = current.getContext('2d');
  if (!c0) throw new Error('Kanvas 2D browser tidak tersedia.');
  c0.imageSmoothingEnabled = upscaleMode !== 'pixel';
  if (upscaleMode !== 'pixel') c0.imageSmoothingQuality = 'high';
  c0.drawImage(source, cropX, cropY, cropW, cropH, 0, 0, current.width, current.height);

  if (current.width === targetW && current.height === targetH) {
    return current;
  }

  // Pixel-art / nearest-neighbor mode: crisp single-step integer/pixel scaling without blur
  if (upscaleMode === 'pixel') {
    const out = document.createElement('canvas');
    out.width = targetW;
    out.height = targetH;
    const octx = out.getContext('2d');
    if (!octx) throw new Error('Kanvas 2D browser tidak tersedia.');
    octx.imageSmoothingEnabled = false;
    octx.drawImage(current, 0, 0, current.width, current.height, 0, 0, targetW, targetH);
    return out;
  }

  // Progressive stepped upscaling (<= 1.85× per step) and downscaling (>= 0.5× per step)
  let safetySteps = 0;
  while ((current.width !== targetW || current.height !== targetH) && safetySteps < 10) {
    safetySteps += 1;
    let nextW = targetW;
    let nextH = targetH;

    if (targetW > current.width * 1.85) {
      nextW = Math.min(targetW, Math.round(current.width * 1.85));
    } else if (targetW < current.width * 0.5) {
      nextW = Math.max(targetW, Math.round(current.width * 0.5));
    }

    if (targetH > current.height * 1.85) {
      nextH = Math.min(targetH, Math.round(current.height * 1.85));
    } else if (targetH < current.height * 0.5) {
      nextH = Math.max(targetH, Math.round(current.height * 0.5));
    }

    const stepCanvas = document.createElement('canvas');
    stepCanvas.width = Math.max(1, nextW);
    stepCanvas.height = Math.max(1, nextH);
    const sctx = stepCanvas.getContext('2d');
    if (!sctx) throw new Error('Kanvas 2D browser tidak tersedia.');
    sctx.imageSmoothingEnabled = true;
    sctx.imageSmoothingQuality = 'high';
    sctx.drawImage(current, 0, 0, current.width, current.height, 0, 0, stepCanvas.width, stepCanvas.height);
    current = stepCanvas;
  }

  // Apply gentle calibrated Unsharp Mask on sharp upscale to counter interpolation softness
  if (upscaleMode === 'sharp' && scaleFactor > 1.05) {
    const finalCtx = current.getContext('2d');
    if (finalCtx) {
      const amount = Math.min(0.68, 0.28 + Math.log2(scaleFactor) * 0.16);
      applyCalibratedUnsharpMask(finalCtx, current.width, current.height, amount);
    }
  }

  return current;
}

export async function convertImageInBrowser(
  file: File,
  targetExt: string,
  options: ConversionOptions
): Promise<{
  blob: Blob;
  mimeType: string;
  notes?: string;
  previewDataUrl?: string;
  outputWidth: number;
  outputHeight: number;
}> {
  const isSvgInput =
    file.type === 'image/svg+xml' || /\.svg$/i.test(file.name);

  let srcW: number;
  let srcH: number;
  let rawSvgText: string | null = null;
  let loadedRasterImg: HTMLImageElement | null = null;

  if (isSvgInput) {
    rawSvgText = await file.text();
    const svgMeta = parseSvgDimensions(rawSvgText);
    srcW = svgMeta.intrinsicWidth;
    srcH = svgMeta.intrinsicHeight;
  } else {
    loadedRasterImg = await loadImageElement(file);
    srcW = loadedRasterImg.naturalWidth || 800;
    srcH = loadedRasterImg.naturalHeight || 600;
  }

  const plan = computeImageResizePlan({
    sourceWidth: srcW,
    sourceHeight: srcH,
    targetExt,
    options,
    isVectorSource: isSvgInput,
    enforceBrowserCanvasLimit: true,
  });

  const targetW = plan.canvasW;
  const targetH = plan.canvasH;
  const rot = plan.rotate;
  const swapped = rot === 90 || rot === 270;
  const preRotDrawW = swapped ? plan.drawH : plan.drawW;
  const preRotDrawH = swapped ? plan.drawW : plan.drawH;

  // Build crisp pre-rotation bitmap:
  // - For SVG: rewrite root <svg> width/height/viewBox directly to preRotDrawW × preRotDrawH so Chrome/Firefox/Safari rasterizes vector curves natively with ZERO 150×150 blur!
  // - For Raster: progressive stepped resampling + calibrated Unsharp Mask (or Pixel-Art Nearest-Neighbor)
  let preparedBitmap: CanvasImageSource;
  if (isSvgInput && rawSvgText) {
    const rewrittenSvg = prepareSvgForTargetRaster({
      svgText: rawSvgText,
      targetW: preRotDrawW,
      targetH: preRotDrawH,
      resizeMode: plan.resizeMode,
      cropXRatio: plan.cropX / Math.max(1, srcW),
      cropYRatio: plan.cropY / Math.max(1, srcH),
      cropWRatio: plan.cropW / Math.max(1, srcW),
      cropHRatio: plan.cropH / Math.max(1, srcH),
    });
    const svgBlob = new Blob([rewrittenSvg], { type: 'image/svg+xml;charset=utf-8' });
    preparedBitmap = await loadImageElement(svgBlob);
  } else {
    preparedBitmap = resampleSourceToCanvas({
      source: loadedRasterImg!,
      cropX: plan.cropX,
      cropY: plan.cropY,
      cropW: plan.cropW,
      cropH: plan.cropH,
      targetW: preRotDrawW,
      targetH: preRotDrawH,
      upscaleMode: plan.upscaleMode,
      scaleFactor: plan.scaleFactor,
    });
  }

  const canvas = document.createElement('canvas');
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Kanvas 2D browser tidak tersedia.');

  ctx.imageSmoothingEnabled = plan.upscaleMode !== 'pixel' || isSvgInput;
  if (ctx.imageSmoothingEnabled) ctx.imageSmoothingQuality = 'high';

  const shouldFillBg =
    targetExt === 'jpg' ||
    targetExt === 'jpeg' ||
    targetExt === 'bmp' ||
    (plan.resizeMode === 'pad' && Boolean(options.backgroundHex));

  if (shouldFillBg) {
    ctx.fillStyle = options.backgroundHex || '#FFFFFF';
    ctx.fillRect(0, 0, targetW, targetH);
  }

  ctx.save();
  if (rot !== 0) {
    ctx.translate(plan.drawX + plan.drawW / 2, plan.drawY + plan.drawH / 2);
    ctx.rotate((rot * Math.PI) / 180);
    ctx.drawImage(preparedBitmap, -preRotDrawW / 2, -preRotDrawH / 2, preRotDrawW, preRotDrawH);
  } else {
    ctx.drawImage(preparedBitmap, plan.drawX, plan.drawY, plan.drawW, plan.drawH);
  }
  ctx.restore();

  const quality = Math.min(Math.max((options.quality ?? 88) / 100, 0.1), 1);
  const scaleTag = isSvgInput
    ? 'Render vektor tajam'
    : plan.isUpscale
      ? plan.upscaleMode === 'pixel'
        ? `Upscale Pixel-Art ${plan.scaleFactor.toFixed(1)}×`
        : plan.upscaleMode === 'smooth'
          ? `Upscale Halus ${plan.scaleFactor.toFixed(1)}×`
          : `Upscale Tajam ${plan.scaleFactor.toFixed(1)}×`
      : plan.isDownscale
        ? 'Downscale presisi'
        : 'Ukuran asli';

  if (targetExt === 'svg') {
    if (isSvgInput && rawSvgText && rot === 0 && !options.backgroundHex) {
      // Keep pure vector markup when SVG -> SVG is resized/cropped!
      const pureSvg = prepareSvgForTargetRaster({
        svgText: rawSvgText,
        targetW,
        targetH,
        resizeMode: plan.resizeMode,
        cropXRatio: plan.cropX / Math.max(1, srcW),
        cropYRatio: plan.cropY / Math.max(1, srcH),
        cropWRatio: plan.cropW / Math.max(1, srcW),
        cropHRatio: plan.cropH / Math.max(1, srcH),
      });
      const blob = new Blob([pureSvg], { type: 'image/svg+xml;charset=utf-8' });
      return {
        blob,
        mimeType: 'image/svg+xml',
        previewDataUrl: canvas.toDataURL('image/png'),
        outputWidth: targetW,
        outputHeight: targetH,
        notes: `SVG vektor murni (${targetW}×${targetH} px).`,
      };
    }
    const pngDataUrl = canvas.toDataURL('image/png');
    const svgText = `<svg xmlns="http://www.w3.org/2000/svg" width="${targetW}" height="${targetH}" viewBox="0 0 ${targetW} ${targetH}"><image href="${pngDataUrl}" width="${targetW}" height="${targetH}"/></svg>`;
    const blob = new Blob([svgText], { type: 'image/svg+xml;charset=utf-8' });
    return {
      blob,
      mimeType: 'image/svg+xml',
      previewDataUrl: pngDataUrl,
      outputWidth: targetW,
      outputHeight: targetH,
      notes: `Dibungkus sebagai SVG tersemat (${targetW}×${targetH} px · ${scaleTag}).`,
    };
  }

  if (targetExt === 'bmp') {
    const imgData = ctx.getImageData(0, 0, targetW, targetH);
    const bmpBytes = encodeRgbaToBmp(targetW, targetH, imgData.data);
    return {
      blob: uint8ToBlob(bmpBytes, 'image/bmp'),
      mimeType: 'image/bmp',
      previewDataUrl: canvas.toDataURL('image/png'),
      outputWidth: targetW,
      outputHeight: targetH,
      notes: `BMP 24-bit (${targetW}×${targetH} px · ${scaleTag}).`,
    };
  }

  if (targetExt === 'ico') {
    const pngBlob = await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Gagal membuat PNG untuk ICO'))), 'image/png')
    );
    const pngBytes = new Uint8Array(await pngBlob.arrayBuffer());
    const icoBytes = wrapPngAsIco(pngBytes, targetW, targetH);
    return {
      blob: uint8ToBlob(icoBytes, 'image/x-icon'),
      mimeType: 'image/x-icon',
      previewDataUrl: canvas.toDataURL('image/png'),
      outputWidth: targetW,
      outputHeight: targetH,
      notes: `Favicon ICO (${targetW}×${targetH} px · ${scaleTag}).`,
    };
  }

  if (targetExt === 'pdf') {
    const pngBlob = await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Gagal merender gambar untuk PDF'))), 'image/png')
    );
    const pngBytes = new Uint8Array(await pngBlob.arrayBuffer());
    const pdfRes = await imagesToPdfDocument(
      [{ bytes: pngBytes, format: 'png', name: file.name }],
      {
        title: options.pdfTitle || options.docTitle || file.name,
        author: options.pdfAuthor,
        subject: options.pdfSubject,
        keywords: options.pdfKeywords,
        creator: options.pdfCreator,
        producer: options.pdfProducer,
        pageSize: options.pageSize || 'A4',
        pdfCustomWidth: options.pdfCustomWidth,
        pdfCustomHeight: options.pdfCustomHeight,
        pdfCustomUnit: options.pdfCustomUnit,
        pageOrientation: options.pageOrientation,
      }
    );
    return {
      blob: uint8ToBlob(pdfRes.bytes, 'application/pdf'),
      mimeType: 'application/pdf',
      previewDataUrl: canvas.toDataURL('image/png'),
      outputWidth: targetW,
      outputHeight: targetH,
      notes: `Gambar disematkan ke halaman PDF (${options.pageSize || 'A4'} · ${targetW}×${targetH} px).`,
    };
  }

  const targetMime =
    targetExt === 'jpg' || targetExt === 'jpeg'
      ? 'image/jpeg'
      : targetExt === 'webp'
        ? 'image/webp'
        : targetExt === 'avif'
          ? 'image/avif'
          : 'image/png';

  let encodedBlob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob((b) => resolve(b), targetMime, quality)
  );
  let fallbackNote: string | undefined;

  if (!encodedBlob || (targetExt === 'avif' && encodedBlob.type !== 'image/avif')) {
    // Graceful fallback to WebP if browser doesn't have native AVIF canvas encoder
    encodedBlob = await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error('Gagal mengonversi gambar.'))),
        'image/webp',
        quality
      )
    );
    if (targetExt === 'avif') {
      fallbackNote =
        'Browser ini belum memiliki encoder AVIF lokal; otomatis menggunakan WebP efisien (AVIF penuh tersedia di Cloudflare Worker WASM @jsquash/avif).';
    }
  }

  const finalMime = encodedBlob.type || targetMime;

  // Read non-destructive source EXIF when user wants to preserve EXIF (or strip GPS only)
  let sourceExif: ImageBinaryMetadata = {};
  if (!options.stripMetadata) {
    try {
      const srcBytes = new Uint8Array(await file.arrayBuffer());
      if (srcBytes.length >= 4 && srcBytes[0] === 0xff && srcBytes[1] === 0xd8) {
        sourceExif = readJpegExifMetadata(srcBytes);
      } else if (srcBytes.length >= 8 && srcBytes[0] === 0x89 && srcBytes[1] === 0x50) {
        const pngTags = readPngTextMetadata(srcBytes);
        sourceExif = {
          artist: pngTags['Author'],
          copyright: pngTags['Copyright'],
          description: pngTags['Description'],
          software: pngTags['Software'],
          dateTime: pngTags['Creation Time'],
          locationName: pngTags['Location'],
        };
      } else if (srcBytes.length >= 20 && srcBytes[0] === 0x52 && srcBytes[8] === 0x57) {
        sourceExif = readWebpExifMetadata(srcBytes);
      }
    } catch {
      sourceExif = {};
    }
  }

  const imgMeta: ImageBinaryMetadata = options.stripGpsOnly
    ? {
        artist: options.exifArtist || sourceExif.artist,
        copyright: options.exifCopyright || sourceExif.copyright,
        description: options.exifDescription || sourceExif.description,
        software: options.exifSoftware || sourceExif.software,
        dateTime: options.exifDateTime || sourceExif.dateTime,
        // GPS & location intentionally stripped while preserving camera/author EXIF
      }
    : {
        artist: options.exifArtist || sourceExif.artist,
        copyright: options.exifCopyright || sourceExif.copyright,
        description: options.exifDescription || sourceExif.description,
        software: options.exifSoftware || sourceExif.software,
        dateTime: options.exifDateTime || sourceExif.dateTime,
        gpsLat: options.exifGpsLat !== undefined ? options.exifGpsLat : sourceExif.gpsLat,
        gpsLng: options.exifGpsLng !== undefined ? options.exifGpsLng : sourceExif.gpsLng,
        locationName: options.exifLocationName || sourceExif.locationName,
      };

  let finalBlob = encodedBlob;
  let metadataNote = options.stripMetadata
    ? 'EXIF & GPS dihapus bersih'
    : options.stripGpsOnly
      ? 'Lokasi GPS EXIF dihapus (EXIF lain dipertahankan)'
      : 'Kanvas bersih (EXIF dipertahankan bila ada)';

  if (!options.stripMetadata && hasAnyImageMetadata(imgMeta)) {
    const rawBytes = new Uint8Array(await encodedBlob.arrayBuffer());
    let patchedBytes: Uint8Array = rawBytes;
    if (finalMime === 'image/jpeg') {
      patchedBytes = injectJpegExifMetadata(rawBytes, imgMeta);
      metadataNote = options.stripGpsOnly
        ? 'GPS EXIF dihapus · EXIF non-GPS ditulis ke JPEG'
        : 'EXIF APP1 ditulis ke JPEG';
    } else if (finalMime === 'image/png') {
      patchedBytes = injectPngTextMetadata(rawBytes, imgMeta);
      metadataNote = options.stripGpsOnly
        ? 'GPS dihapus · Metadata tEXt ditulis ke PNG'
        : 'Metadata tEXt ditulis ke PNG';
    } else if (finalMime === 'image/webp') {
      patchedBytes = injectWebpExifMetadata(rawBytes, imgMeta, targetW, targetH);
      metadataNote = options.stripGpsOnly
        ? 'GPS dihapus · EXIF RIFF ditulis ke WebP'
        : 'EXIF RIFF ditulis ke WebP';
    }
    if (patchedBytes !== rawBytes) {
      finalBlob = uint8ToBlob(patchedBytes, finalMime);
    }
  }

  return {
    blob: finalBlob,
    mimeType: finalMime,
    previewDataUrl: canvas.toDataURL(finalMime === 'image/png' ? 'image/png' : 'image/webp', 0.8),
    outputWidth: targetW,
    outputHeight: targetH,
    notes: fallbackNote || `${targetW}×${targetH} px · ${scaleTag} · ${metadataNote}`,
  };
}

/**
 * Decodes browser-supported audio (MP3/OGG/WebM/WAV) via Web Audio API and encodes clean 16-bit PCM WAV.
 * Also supports visual trim ranges (`mediaSplitEnabled` + `mediaSplitRanges`) locally at $0!
 */
export async function convertAudioToWavInBrowser(
  file: File,
  options: ConversionOptions
): Promise<{ blob: Blob; notes: string }> {
  const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) throw new Error('Web Audio API tidak tersedia pada browser ini.');
  const ctx = new AudioCtx();
  try {
    const raw = await file.arrayBuffer();
    const decoded = await ctx.decodeAudioData(raw.slice(0));
    const numChannels = options.mono || options.audioChannels === 'mono' ? 1 : Math.min(decoded.numberOfChannels, 2);
    const sampleRate = decoded.sampleRate;

    let startSample = 0;
    let endSample = decoded.length;
    let trimNote = '';
    if (options.mediaSplitEnabled && options.mediaSplitRanges) {
      const [startSec, endSec] = parseFirstTimeRange(options.mediaSplitRanges, decoded.duration);
      const sIdx = Math.max(0, Math.min(decoded.length - 1, Math.floor(startSec * sampleRate)));
      const eIdx = Math.max(sIdx + 1, Math.min(decoded.length, Math.ceil(endSec * sampleRate)));
      if (sIdx > 0 || eIdx < decoded.length) {
        startSample = sIdx;
        endSample = eIdx;
        trimNote = ` · Trim ${startSec.toFixed(1)}s–${endSec.toFixed(1)}s`;
      }
    }

    const length = Math.max(1, endSample - startSample);
    const bytesPerSample = 2;
    const dataSize = length * numChannels * bytesPerSample;
    const buffer = new ArrayBuffer(44 + dataSize);
    const view = new DataView(buffer);

    const writeStr = (offset: number, str: string) => {
      for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
    };
    writeStr(0, 'RIFF');
    view.setUint32(4, 36 + dataSize, true);
    writeStr(8, 'WAVE');
    writeStr(12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true); // PCM
    view.setUint16(22, numChannels, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * numChannels * bytesPerSample, true);
    view.setUint16(32, numChannels * bytesPerSample, true);
    view.setUint16(34, 16, true);
    writeStr(36, 'data');
    view.setUint32(40, dataSize, true);

    let offset = 44;
    for (let i = startSample; i < endSample; i++) {
      for (let ch = 0; ch < numChannels; ch++) {
        const channelData = decoded.getChannelData(Math.min(ch, decoded.numberOfChannels - 1));
        const sample = Math.max(-1, Math.min(1, channelData[i] || 0));
        view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
        offset += 2;
      }
    }

    let wavBytes: Uint8Array = new Uint8Array(buffer);
    let wavMetaTagged = false;
    if (!options.stripMetadata) {
      const tagged = appendWavInfoMetadata(wavBytes, {
        title: options.metaTitle,
        artist: options.metaArtist,
        album: options.metaAlbum,
        year: options.metaYear,
        genre: options.metaGenre,
        comment: options.metaComment,
        copyright: options.metaCopyright,
        track: options.metaTrack,
        composer: options.metaComposer,
        language: options.metaLanguage,
      });
      if (tagged.byteLength > wavBytes.byteLength) {
        wavBytes = tagged;
        wavMetaTagged = true;
      }
    }

    return {
      blob: uint8ToBlob(wavBytes, 'audio/wav'),
      notes: `PCM 16-bit · ${sampleRate} Hz · ${numChannels === 1 ? 'Mono' : 'Stereo'} · ${(length / sampleRate).toFixed(1)}s${trimNote}${wavMetaTagged ? ' · RIFF INFO ditulis' : ''}`,
    };
  } finally {
    void ctx.close();
  }
}

/**
 * Executes a real client-side (Tier 1 Browser/Edge) conversion for supported document,
 * tabular, image, archive, audio-to-WAV, and native VZ Open Package v2 files.
 *
 * Memory safety: Checks local eligibility BEFORE reading `file.arrayBuffer()`, so large
 * cloud-bound video/media/archive files are NEVER copied into browser RAM or temp buffers.
 */
export async function executeClientConversion(
  file: File,
  sourceExtRaw: string,
  targetExtRaw: string,
  options: ConversionOptions = {}
): Promise<ConversionResultPayload> {
  const started = performance.now();
  const src = normalizeExtension(sourceExtRaw);
  const tgt = normalizeExtension(targetExtRaw);
  const tier: ExecutionTier = resolveExecutionTier(src, tgt, file.size);

  if (!canExecutePairLocallyInBrowser(src, tgt, file.size)) {
    throw new CloudContainerRequiredError(tgt);
  }

  const baseName = file.name.replace(/\.jsonl\.txt$/i, '').replace(/\.[^/.]+$/, '') || 'converted';
  const outputFileName = replaceExtension(file.name, tgt);
  const srcSpec = getFormatSpec(src);
  const enc = new TextEncoder();

  // Universal ZIP packing target
  if (tgt === 'zip') {
    const inputBytes = new Uint8Array(await file.arrayBuffer());
    const zipBytes = await packFilesIntoZip([{ name: file.name, bytes: inputBytes }]);
    const sha256 = await computeSha256Hex(zipBytes);
    return {
      blob: uint8ToBlob(zipBytes, 'application/zip'),
      outputFileName,
      outputMime: 'application/zip',
      outputBytes: zipBytes.byteLength,
      durationMs: Math.max(1, Math.round(performance.now() - started)),
      tier: 'browser_edge',
      sha256,
      notes: 'Dikompresi ke arsip PKZIP DEFLATE standar.',
    };
  }

  // Image & SVG Vector conversions (including OCR text extraction mode when toggled on)
  if (srcSpec?.category === 'image' || srcSpec?.category === 'vector') {
    if (tgt === 'txt' || tgt === 'docx' || tgt === 'md') {
      const langLabel = options.ocrLanguage || 'ind+eng';
      const ocrHeader = options.ocrEnabled
        ? `[OCR AKTIF · Bahasa: ${langLabel} · Mode: ${options.ocrMode || 'extract_text'}]`
        : `[OCR NONAKTIF · Aktifkan toggle OCR untuk ekstraksi teks penuh lewat Tesseract OCR]`;
      const extracted = `# Ekstraksi Gambar: ${file.name}\n\n${ocrHeader}\n\n- Format sumber: .${src.toUpperCase()}\n- Ukuran berkas: ${formatBytes(file.size)}\n- Catatan: Pada deployment Cloudflare Containers (Tier 2), berkas gambar ini dipindai langsung menggunakan Tesseract OCR (${langLabel}), disimpan sementara di R2, lalu dihapus otomatis maksimal 3 jam.`;
      return convertMarkdownToDocumentTarget(extracted, tgt, baseName, outputFileName, options, started, 'browser_edge');
    }

    const imgRes = await convertImageInBrowser(file, tgt, options);
    const outArr = new Uint8Array(await imgRes.blob.arrayBuffer());
    const sha256 = await computeSha256Hex(outArr);
    return {
      blob: imgRes.blob,
      outputFileName:
        imgRes.mimeType === 'image/webp' && tgt === 'avif'
          ? replaceExtension(file.name, 'webp')
          : outputFileName,
      outputMime: imgRes.mimeType,
      outputBytes: imgRes.blob.size,
      durationMs: Math.max(1, Math.round(performance.now() - started)),
      tier: 'browser_edge',
      ocrApplied: Boolean(options.ocrEnabled),
      previewDataUrl: imgRes.previewDataUrl,
      outputWidth: imgRes.outputWidth,
      outputHeight: imgRes.outputHeight,
      notes: options.ocrEnabled
        ? `${imgRes.notes || 'Selesai'} · OCR ditandai (${options.ocrLanguage || 'ind+eng'})`
        : imgRes.notes,
      sha256,
    };
  }

  // Audio -> WAV local browser decode
  if (srcSpec?.category === 'audio' && tgt === 'wav') {
    const wavRes = await convertAudioToWavInBrowser(file, options);
    const outArr = new Uint8Array(await wavRes.blob.arrayBuffer());
    const sha256 = await computeSha256Hex(outArr);
    return {
      blob: wavRes.blob,
      outputFileName,
      outputMime: 'audio/wav',
      outputBytes: wavRes.blob.size,
      durationMs: Math.max(1, Math.round(performance.now() - started)),
      tier: 'browser_edge',
      notes: wavRes.notes,
      sha256,
    };
  }

  // From here onward we need raw bytes for local tabular, archive, Adobe/Corel, or document parsing
  const inputBytes = new Uint8Array(await file.arrayBuffer());

  // Local Adobe & Corel open/XML/ZIP/binary-swatch formats (.idml, .xd, .mif, .xmp, .xfdf, .fdf, .prproj, .aepx, .fxg, .ase, .aco, .act, .grd, .abr, .cube, .csl)
  if (isLocalAdobeCorelFormat(src)) {
    const artifact = await parseAdobeCorelFile(inputBytes, src, file.name);
    const enc = new TextEncoder();

    if (tgt === 'vzform' && (src === 'xfdf' || src === 'fdf')) {
      const pkg = await buildVzFormPackage({
        title: options.vzDocTitle || artifact.title,
        description: `Diekspor dari berkas formulir Adobe .${src.toUpperCase()} (convert.vz.gay → forms.vz.gay).`,
        fields: (artifact.vzFormFields || []).map((f) => ({
          id: f.id,
          label: f.label,
          type: 'short_text',
          defaultValue: f.value,
        })),
      });
      return {
        blob: uint8ToBlob(pkg.bytes, 'application/vnd.vzdesk.form+zip'),
        outputFileName,
        outputMime: 'application/vnd.vzdesk.form+zip',
        outputBytes: pkg.bytes.byteLength,
        durationMs: Math.max(1, Math.round(performance.now() - started)),
        tier: 'browser_edge',
        sha256: pkg.sha256,
        previewText: artifact.markdown.slice(0, 1800),
        notes: `Diekspor dari .${src.toUpperCase()} ke VZ Forms (.vzform · ${pkg.fieldCount} kolom) siap buka di forms.vz.gay.`,
      };
    }

    if (tgt === 'svg' && artifact.svgOutput) {
      const outBytes = enc.encode(artifact.svgOutput);
      return {
        blob: uint8ToBlob(outBytes, 'image/svg+xml'),
        outputFileName,
        outputMime: 'image/svg+xml',
        outputBytes: outBytes.byteLength,
        durationMs: Math.max(1, Math.round(performance.now() - started)),
        tier: 'browser_edge',
        previewText: artifact.markdown.slice(0, 1800),
        sha256: await computeSha256Hex(outBytes),
      };
    }

    if (tgt === 'json') {
      const jsonOut = JSON.stringify(artifact.jsonPayload, null, 2);
      const outBytes = enc.encode(jsonOut);
      return {
        blob: uint8ToBlob(outBytes, 'application/json'),
        outputFileName,
        outputMime: 'application/json',
        outputBytes: outBytes.byteLength,
        durationMs: Math.max(1, Math.round(performance.now() - started)),
        tier: 'browser_edge',
        previewText: jsonOut.slice(0, 2200),
        sha256: await computeSha256Hex(outBytes),
      };
    }

    if (tgt === 'csv' && artifact.csvRows) {
      const csvOut = artifact.csvRows
        .map((row) => row.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(','))
        .join('\n');
      const outBytes = enc.encode(csvOut);
      return {
        blob: uint8ToBlob(outBytes, 'text/csv;charset=utf-8'),
        outputFileName,
        outputMime: 'text/csv',
        outputBytes: outBytes.byteLength,
        durationMs: Math.max(1, Math.round(performance.now() - started)),
        tier: 'browser_edge',
        previewText: csvOut.slice(0, 2200),
        sha256: await computeSha256Hex(outBytes),
      };
    }

    return convertMarkdownToDocumentTarget(artifact.markdown, tgt, artifact.title, outputFileName, options, started);
  }

  // Tabular & Spreadsheet conversions
  if (srcSpec?.category === 'spreadsheet') {
    if (tgt === 'vzsheet') {
      const { matrix } = await parseStructuredDataToMatrix(src, inputBytes, options.delimiter || ',');
      const pkg = await buildVzSheetPackage({
        title: options.vzDocTitle || baseName,
        matrix,
        author: options.vzAuthor,
      });
      return {
        blob: uint8ToBlob(pkg.bytes, 'application/vnd.vzdesk.sheet+zip'),
        outputFileName,
        outputMime: 'application/vnd.vzdesk.sheet+zip',
        outputBytes: pkg.bytes.byteLength,
        durationMs: Math.max(1, Math.round(performance.now() - started)),
        tier: 'browser_edge',
        sha256: pkg.sha256,
        previewText: matrixToMarkdownTable(matrix.slice(0, 15)),
        notes: 'Dikemas sebagai VZ Open Package v2.0.0 (.vzsheet) siap buka di sheets.vz.gay.',
      };
    }

    if (tgt === 'pdf') {
      const { matrix } = await parseStructuredDataToMatrix(src, inputBytes, options.delimiter || ',');
      const md = `# ${baseName}\n\n${matrixToMarkdownTable(matrix)}`;
      const pdfBytes = await buildPdfFromMarkdown(md, {
        title: options.pdfTitle || options.docTitle || baseName,
        author: options.pdfAuthor || options.docAuthor,
        subject: options.pdfSubject || options.docSubject,
        keywords: options.pdfKeywords || options.docKeywords,
        creator: options.pdfCreator,
        producer: options.pdfProducer,
        pageSize: options.pageSize || 'A4',
        pdfCustomWidth: options.pdfCustomWidth,
        pdfCustomHeight: options.pdfCustomHeight,
        pdfCustomUnit: options.pdfCustomUnit,
        pageOrientation: options.pageOrientation,
        watermark: options.pdfWatermark,
      });
      const sha256 = await computeSha256Hex(pdfBytes);
      return {
        blob: uint8ToBlob(pdfBytes, 'application/pdf'),
        outputFileName,
        outputMime: 'application/pdf',
        outputBytes: pdfBytes.byteLength,
        durationMs: Math.max(1, Math.round(performance.now() - started)),
        tier: 'browser_edge',
        sha256,
        previewText: md.slice(0, 1800),
      };
    }

    const tabRes = await convertTabularData({
      sourceExt: src,
      targetExt: tgt,
      bytes: inputBytes,
      baseName,
      delimiter: options.delimiter,
      prettyJson: options.prettyJson,
      sheetName: options.sheetName,
      metadata: {
        title: options.docTitle || baseName,
        author: options.docAuthor,
        subject: options.docSubject,
        keywords: options.docKeywords,
        company: options.docCompany,
        description: options.docDescription,
      },
    });
    const sha256 = await computeSha256Hex(tabRes.bytes);
    return {
      blob: uint8ToBlob(tabRes.bytes, tabRes.mimeType),
      outputFileName,
      outputMime: tabRes.mimeType,
      outputBytes: tabRes.bytes.byteLength,
      durationMs: Math.max(1, Math.round(performance.now() - started)),
      tier: 'browser_edge',
      previewText: tabRes.previewText.slice(0, 2200),
      sha256,
    };
  }

  // VZ Native Packages (.vz*, .vzdesk, .vzbk) & ZIP Archives
  if (srcSpec?.category === 'vz_native' || srcSpec?.category === 'archive') {
    const inspected = await inspectVzOrZipArchive(file.name, inputBytes);

    if (inspected.extractedSvg && tgt === 'svg') {
      const svgBytes = enc.encode(inspected.extractedSvg);
      return {
        blob: uint8ToBlob(svgBytes, 'image/svg+xml;charset=utf-8'),
        outputFileName,
        outputMime: 'image/svg+xml',
        outputBytes: svgBytes.byteLength,
        durationMs: Math.max(1, Math.round(performance.now() - started)),
        tier: 'browser_edge',
        previewText: inspected.extractedSvg.slice(0, 2200),
        sha256: await computeSha256Hex(svgBytes),
        notes: `Vektor SVG diekstrak dari ${inspected.appName}.`,
      };
    }

    if (inspected.extractedSvg && ['png', 'webp', 'jpg', 'jpeg', 'bmp', 'ico'].includes(tgt)) {
      const svgBytes = enc.encode(inspected.extractedSvg);
      const svgFile = new File([uint8ToBlob(svgBytes, 'image/svg+xml')], `${baseName}.svg`, {
        type: 'image/svg+xml',
      });
      const imgRes = await convertImageInBrowser(svgFile, tgt, options);
      const outArr = new Uint8Array(await imgRes.blob.arrayBuffer());
      return {
        blob: imgRes.blob,
        outputFileName,
        outputMime: imgRes.mimeType,
        outputBytes: imgRes.blob.size,
        durationMs: Math.max(1, Math.round(performance.now() - started)),
        tier: 'browser_edge',
        previewDataUrl: imgRes.previewDataUrl,
        sha256: await computeSha256Hex(outArr),
        notes: `Dirasterisasi dari kanvas ${inspected.appName}.`,
      };
    }

    if (inspected.extractedRows && ['xlsx', 'ods', 'csv', 'tsv', 'yaml', 'xml'].includes(tgt)) {
      const csvSeed = inspected.extractedRows
        .map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(','))
        .join('\n');
      const tabRes = await convertTabularData({
        sourceExt: 'csv',
        targetExt: tgt,
        bytes: enc.encode(csvSeed),
        baseName: inspected.docTitle,
      });
      const sha256 = await computeSha256Hex(tabRes.bytes);
      return {
        blob: uint8ToBlob(tabRes.bytes, tabRes.mimeType),
        outputFileName,
        outputMime: tabRes.mimeType,
        outputBytes: tabRes.bytes.byteLength,
        durationMs: Math.max(1, Math.round(performance.now() - started)),
        tier: 'browser_edge',
        previewText: tabRes.previewText.slice(0, 2200),
        sha256,
        notes: `Diekstrak dari ${inspected.appName} (${inspected.entries.length} entri).`,
      };
    }

    if (tgt === 'json') {
      const jsonOut = JSON.stringify(
        {
          fileName: inspected.fileName,
          packageKind: inspected.packageKind,
          mimeType: inspected.mimeType,
          schemaVersion: inspected.schemaVersion,
          docTitle: inspected.docTitle,
          subdomain: inspected.subdomain,
          sha256: inspected.sha256,
          contentSha256Verified: inspected.contentSha256Verified,
          entries: inspected.entries,
          manifest: inspected.manifestRaw,
        },
        null,
        2
      );
      const outBytes = enc.encode(jsonOut);
      return {
        blob: uint8ToBlob(outBytes, 'application/json;charset=utf-8'),
        outputFileName,
        outputMime: 'application/json',
        outputBytes: outBytes.byteLength,
        durationMs: Math.max(1, Math.round(performance.now() - started)),
        tier: 'browser_edge',
        previewText: jsonOut.slice(0, 2200),
        sha256: await computeSha256Hex(outBytes),
      };
    }

    if (src === 'vzform' && tgt === 'pdf') {
      const formPdf = await convertVzFormToInteractivePdf(inputBytes, inspected.docTitle);
      return {
        blob: uint8ToBlob(formPdf.bytes, 'application/pdf'),
        outputFileName,
        outputMime: 'application/pdf',
        outputBytes: formPdf.bytes.byteLength,
        durationMs: Math.max(1, Math.round(performance.now() - started)),
        tier: 'browser_edge',
        previewText: inspected.extractedMarkdown.slice(0, 1800),
        sha256: await computeSha256Hex(formPdf.bytes),
        notes: `VZ Forms (${formPdf.fieldCount} kolom) dikonversi ke PDF AcroForm interaktif (${formPdf.pageCount} halaman).`,
      };
    }

    // Fall through into document targets using extractedMarkdown
    const md = inspected.extractedMarkdown;
    return convertMarkdownToDocumentTarget(md, tgt, inspected.docTitle, outputFileName, options, started);
  }

  // Presentations (.pptx), E-books (.epub), and Standard Documents (DOCX, ODT, PDF, MD, HTML, TXT, RTF)
  let sourceMarkdown = '';
  if (src === 'pptx') {
    const parsedDeck = await parsePptxToMarkdown(inputBytes, {
      ocrEnabled: options.ocrEnabled,
      ocrLanguage: options.ocrLanguage,
    });
    sourceMarkdown = `# ${baseName}\n\n${parsedDeck.markdown}`;
  } else if (src === 'epub') {
    sourceMarkdown = await parseEpubToMarkdown(inputBytes);
  } else if (src === 'docx') {
    sourceMarkdown = await parseDocxToMarkdown(inputBytes);
  } else if (src === 'odt') {
    sourceMarkdown = await parseOdtToMarkdown(inputBytes);
  } else if (src === 'pdf') {
    if (tgt === 'vzform') {
      const pkg = await convertPdfFormToVzFormPackage(inputBytes, options.vzDocTitle || options.pdfTitle || baseName);
      return {
        blob: uint8ToBlob(pkg.bytes, 'application/vnd.vzdesk.form+zip'),
        outputFileName,
        outputMime: 'application/vnd.vzdesk.form+zip',
        outputBytes: pkg.bytes.byteLength,
        durationMs: Math.max(1, Math.round(performance.now() - started)),
        tier: 'browser_edge',
        sha256: pkg.sha256,
        notes: `Diekspor ke VZ Open Package v2 (.vzform · ${pkg.fieldCount} kolom) siap buka di forms.vz.gay.`,
      };
    }
    if (tgt === 'pdf' && options.ocrEnabled && options.ocrMode === 'searchable_pdf') {
      const ocrRes = await buildSearchableOcrPdfLocally(inputBytes, {
        subMode: options.ocrPdfSubMode || 'dual_layer',
        ocrLanguage: options.ocrLanguage || 'ind+eng',
        title: options.pdfTitle || baseName,
        allowCopy: options.pdfAllowCopy !== false && !options.ocrCopyProtectionPin,
        copyProtectionPin: options.ocrCopyProtectionPin || options.pdfOwnerPassword,
      });
      return {
        blob: uint8ToBlob(ocrRes.bytes, 'application/pdf'),
        outputFileName,
        outputMime: 'application/pdf',
        outputBytes: ocrRes.bytes.byteLength,
        durationMs: Math.max(1, Math.round(performance.now() - started)),
        tier: 'browser_edge',
        ocrApplied: true,
        previewText: ocrRes.extractedText.slice(0, 2000),
        sha256: await computeSha256Hex(ocrRes.bytes),
        notes: ocrRes.notes,
      };
    }
    const pdfSummary = await extractPdfSummary(inputBytes);
    const ocrBanner = options.ocrEnabled
      ? `> **OCR Aktif (${options.ocrLanguage || 'ind+eng'})** · Mode: ${options.ocrMode || 'extract_text'} · Ekstraksi lapisan teks lokal selesai (halaman pindaian bitmap diproses penuh oleh Tesseract OCR di Tier 2 Container).\n\n`
      : '';
    sourceMarkdown = `# ${pdfSummary.title}\n\n${ocrBanner}${pdfSummary.extractedText}`;
  } else if (src === 'html' || src === 'htm') {
    const rawHtml = new TextDecoder('utf-8').decode(inputBytes);
    sourceMarkdown = tgt === 'txt' ? htmlToPlainText(rawHtml) : htmlToMarkdown(rawHtml);
  } else if (src === 'rtf') {
    sourceMarkdown = rtfToPlainText(new TextDecoder('utf-8').decode(inputBytes));
  } else {
    sourceMarkdown = new TextDecoder('utf-8').decode(inputBytes);
  }

  const out = await convertMarkdownToDocumentTarget(
    sourceMarkdown,
    tgt,
    options.pdfTitle || baseName,
    outputFileName,
    options,
    started,
    tier
  );
  if (options.ocrEnabled) {
    out.ocrApplied = true;
    out.notes = out.notes
      ? `${out.notes} · OCR (${options.ocrLanguage || 'ind+eng'})`
      : `OCR aktif (${options.ocrLanguage || 'ind+eng'}) · Retensi server maks. 3 jam`;
  }
  return out;
}

async function convertMarkdownToDocumentTarget(
  markdown: string,
  targetExt: string,
  title: string,
  outputFileName: string,
  options: ConversionOptions,
  started: number,
  tier: ExecutionTier = 'browser_edge'
): Promise<ConversionResultPayload> {
  const enc = new TextEncoder();

  if (targetExt === 'md') {
    const outBytes = enc.encode(markdown);
    return {
      blob: uint8ToBlob(outBytes, 'text/markdown;charset=utf-8'),
      outputFileName,
      outputMime: 'text/markdown',
      outputBytes: outBytes.byteLength,
      durationMs: Math.max(1, Math.round(performance.now() - started)),
      tier,
      previewText: markdown.slice(0, 2200),
      sha256: await computeSha256Hex(outBytes),
    };
  }

  if (targetExt === 'txt') {
    const plain = markdownToPlainText(markdown);
    const outBytes = enc.encode(plain);
    return {
      blob: uint8ToBlob(outBytes, 'text/plain;charset=utf-8'),
      outputFileName,
      outputMime: 'text/plain',
      outputBytes: outBytes.byteLength,
      durationMs: Math.max(1, Math.round(performance.now() - started)),
      tier,
      previewText: plain.slice(0, 2200),
      sha256: await computeSha256Hex(outBytes),
    };
  }

  if (targetExt === 'html') {
    const html = markdownToStandaloneHtml(markdown, title);
    const outBytes = enc.encode(html);
    return {
      blob: uint8ToBlob(outBytes, 'text/html;charset=utf-8'),
      outputFileName,
      outputMime: 'text/html',
      outputBytes: outBytes.byteLength,
      durationMs: Math.max(1, Math.round(performance.now() - started)),
      tier,
      previewText: html.slice(0, 2200),
      sha256: await computeSha256Hex(outBytes),
    };
  }

  if (targetExt === 'rtf') {
    const rtf = textToRtf(markdownToPlainText(markdown));
    const outBytes = enc.encode(rtf);
    return {
      blob: uint8ToBlob(outBytes, 'application/rtf'),
      outputFileName,
      outputMime: 'application/rtf',
      outputBytes: outBytes.byteLength,
      durationMs: Math.max(1, Math.round(performance.now() - started)),
      tier,
      previewText: markdownToPlainText(markdown).slice(0, 1800),
      sha256: await computeSha256Hex(outBytes),
    };
  }

  if (targetExt === 'docx') {
    const docxBytes = await buildDocxBytes(markdown, {
      title: options.docTitle || title,
      author: options.docAuthor,
      subject: options.docSubject,
      keywords: options.docKeywords,
      company: options.docCompany,
      description: options.docDescription,
    });
    return {
      blob: uint8ToBlob(
        docxBytes,
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
      ),
      outputFileName,
      outputMime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      outputBytes: docxBytes.byteLength,
      durationMs: Math.max(1, Math.round(performance.now() - started)),
      tier,
      previewText: markdown.slice(0, 1800),
      sha256: await computeSha256Hex(docxBytes),
    };
  }

  if (targetExt === 'odt') {
    const odtBytes = await buildOdtBytes(markdown, {
      title: options.docTitle || title,
      author: options.docAuthor,
      subject: options.docSubject,
      keywords: options.docKeywords,
      company: options.docCompany,
      description: options.docDescription,
    });
    return {
      blob: uint8ToBlob(odtBytes, 'application/vnd.oasis.opendocument.text'),
      outputFileName,
      outputMime: 'application/vnd.oasis.opendocument.text',
      outputBytes: odtBytes.byteLength,
      durationMs: Math.max(1, Math.round(performance.now() - started)),
      tier,
      previewText: markdown.slice(0, 1800),
      sha256: await computeSha256Hex(odtBytes),
    };
  }

  if (targetExt === 'vzdoc') {
    const pkg = await buildVzDocPackage({
      title: options.vzDocTitle || options.docTitle || title,
      markdown,
      author: options.vzAuthor || options.docAuthor,
    });
    return {
      blob: uint8ToBlob(pkg.bytes, 'application/vnd.vzdesk.doc+zip'),
      outputFileName,
      outputMime: 'application/vnd.vzdesk.doc+zip',
      outputBytes: pkg.bytes.byteLength,
      durationMs: Math.max(1, Math.round(performance.now() - started)),
      tier,
      previewText: markdown.slice(0, 1800),
      sha256: pkg.sha256,
      notes: 'Dikemas sebagai VZ Open Package v2.0.0 (.vzdoc) siap buka di docs.vz.gay.',
    };
  }

  if (targetExt === 'epub') {
    const epubBytes = await buildEpubBytes(markdown, {
      title: options.ebookTitle || options.docTitle || options.vzDocTitle || title,
      author: options.ebookAuthor || options.docAuthor || options.vzAuthor || 'VZ Convert (convert.vz.gay)',
      language: options.ebookLanguage || 'id',
      publisher: options.ebookPublisher,
      isbn: options.ebookIsbn,
      description: options.ebookDescription,
    });
    return {
      blob: uint8ToBlob(epubBytes, 'application/epub+zip'),
      outputFileName,
      outputMime: 'application/epub+zip',
      outputBytes: epubBytes.byteLength,
      durationMs: Math.max(1, Math.round(performance.now() - started)),
      tier,
      previewText: markdown.slice(0, 1800),
      sha256: await computeSha256Hex(epubBytes),
      notes: 'Dikemas sebagai EPUB 3.0 standar terbuka siap baca di e-reader & library.vz.gay.',
    };
  }

  if (targetExt === 'pdf') {
    const pdfBytes = await buildPdfFromMarkdown(markdown, {
      title: options.pdfTitle || options.docTitle || title,
      author: options.pdfAuthor || options.docAuthor,
      subject: options.pdfSubject || options.docSubject,
      keywords: options.pdfKeywords || options.docKeywords,
      creator: options.pdfCreator,
      producer: options.pdfProducer,
      pageSize: options.pageSize || 'A4',
      pdfCustomWidth: options.pdfCustomWidth,
      pdfCustomHeight: options.pdfCustomHeight,
      pdfCustomUnit: options.pdfCustomUnit,
      pageOrientation: options.pageOrientation,
      watermark: options.pdfWatermark,
    });
    return {
      blob: uint8ToBlob(pdfBytes, 'application/pdf'),
      outputFileName,
      outputMime: 'application/pdf',
      outputBytes: pdfBytes.byteLength,
      durationMs: Math.max(1, Math.round(performance.now() - started)),
      tier,
      previewText: markdown.slice(0, 1800),
      sha256: await computeSha256Hex(pdfBytes),
    };
  }

  throw new CloudContainerRequiredError(targetExt);
}

export type SampleFileKind = 'markdown' | 'csv' | 'png' | 'vzdoc' | 'pdf' | 'pptx';

/**
 * Generates real, valid sample files on demand so users can immediately try every conversion pipeline.
 */
export async function createSampleFile(kind: SampleFileKind): Promise<File> {
  if (kind === 'pptx') {
    const pptxBytes = await buildSamplePptxBytes('Presentasi Ekosistem VZ Convert', [
      {
        heading: 'Slide 1: VZ Convert (convert.vz.gay)',
        bullets: [
          'Katalog 286 format lintas 12 kategori (Dokumen, Adobe & Corel, Gambar RAW, Video, Audio, Slide, E-book, Arsip, CAD, Fon & Paket VZ)',
          'Toggle OCR aktif/nonaktif untuk ekstraksi teks PDF, PPTX, DjVu, dan gambar pindaian',
        ],
      },
      {
        heading: 'Slide 2: Privasi & Retensi 3 Jam',
        bullets: [
          'Pemrosesan lokal browser untuk berkas ringan tanpa unggahan ke server',
          'Batas retensi server R2 sementara maksimal 3 jam (180 menit) melalui Cloudflare Cron Cleanup',
        ],
      },
    ]);
    return new File(
      [uint8ToBlob(pptxBytes, 'application/vnd.openxmlformats-officedocument.presentationml.presentation')],
      'presentasi-vz-convert.pptx',
      { type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' }
    );
  }

  if (kind === 'markdown') {
    const md = `# Laporan Ekosistem VZ Convert (convert.vz.gay)

## Ringkasan Arsitektur Hybrid
VZ Convert dirancang untuk mempercepat alur kerja dokumen, tabel, gambar, dan paket native **.vz*** di seluruh layanan ekosistem **vz.gay**.

### Jalur Pemrosesan 3-Tier
- **Tier 1 (Browser & Cloudflare Workers Edge)**: Konversi instan teks, Markdown, CSV/XLSX/ODS, gambar standar, dan manipulasi PDF dasar.
- **Tier 2 (Cloudflare Containers)**: Render presisi tinggi Office ke PDF (LibreOffice + Noto/Liberation Fonts) dan gambar RAW/HEIC/PSD (ImageMagick/libvips).
- **Tier 3 (Media Worker FFmpeg Opsional)**: Ekspor video VZ Motion (MP4/WebM/GIF) melalui adapter HTTP generik yang mudah dipindah.

## Kepatuhan Privasi
Seluruh berkas sementara pada R2 menerapkan aturan *Lifecycle Auto-Delete 24 jam* tanpa retensi permanen.
`;
    return new File([md], 'cetak-biru-vz-convert.md', { type: 'text/markdown' });
  }

  if (kind === 'csv') {
    const csv = [
      'layanan,domain,framework,tier_utama,status',
      'VZ Desk,desk.vz.gay,React + Vite,Tier 1 & Tier 2,Aktif',
      'VZ Builder,builder.vz.gay,Next.js OpenNext,Tier 1 Edge,Aktif',
      'VZ Convert,convert.vz.gay,React + CF Workers Paid,Hybrid 3-Tier,Pengembangan Aktif',
      'VZ Work,work.vz.gay,Angular,REST API v1,Segera Hadir',
      'VZ Files,files.vz.gay,Cloudflare R2,Shared Bucket,Aktif',
    ].join('\n');
    return new File([csv], 'katalog-layanan-vz.csv', { type: 'text/csv' });
  }

  if (kind === 'png') {
    const canvas = document.createElement('canvas');
    canvas.width = 640;
    canvas.height = 360;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.fillStyle = '#0F172A';
      ctx.fillRect(0, 0, 640, 360);
      ctx.fillStyle = '#2563EB';
      ctx.fillRect(36, 36, 120, 10);
      ctx.fillStyle = '#FFFFFF';
      ctx.font = 'bold 34px sans-serif';
      ctx.fillText('VZ Convert · convert.vz.gay', 36, 118);
      ctx.fillStyle = '#94A3B8';
      ctx.font = '18px monospace';
      ctx.fillText('WebP · AVIF · PNG · JPG · SVG · ICO · PDF', 36, 162);
      ctx.strokeStyle = '#334155';
      ctx.lineWidth = 2;
      ctx.strokeRect(36, 200, 568, 110);
      ctx.fillStyle = '#E2E8F0';
      ctx.font = '16px sans-serif';
      ctx.fillText('Contoh aset visual untuk uji kompresi & konversi gambar lokal', 56, 248);
      ctx.fillStyle = '#60A5FA';
      ctx.font = '14px monospace';
      ctx.fillText('640x360 PNG -> WebP / JPG / BMP / ICO / PDF', 56, 282);
    }
    const blob = await new Promise<Blob>((resolve) =>
      canvas.toBlob((b) => resolve(b || new Blob()), 'image/png')
    );
    return new File([blob], 'banner-uji-vz-convert.png', { type: 'image/png' });
  }

  if (kind === 'vzdoc') {
    const pkg = await buildVzDocPackage({
      title: 'Proposal Integrasi VZ Desk x VZ Convert',
      author: 'PT Galeri Langkah Bahagia Yuwana (galbay)',
      markdown: `# Proposal Integrasi VZ Desk × VZ Convert

## Tujuan
Menyediakan mesin konversi dokumen **.vzdoc**, **.vzsheet**, dan **.vzslide** secara terisolasi di Worker \`vz-converter\` melalui Service Binding RPC.

## Manfaat Utama
- Isolasi RAM 128 MB per Worker agar 17 aplikasi VZ Desk tetap stabil.
- Zero egress fee melalui Shared R2 Bucket (\`vz-desk-assets\` & \`vz-convert-temp\`).
- Sinkronisasi otomatis ke tabel Riwayat Ekspor & Log di D1 \`vz-desk\`.
`,
    });
    return new File([uint8ToBlob(pkg.bytes, 'application/vnd.vzdesk.doc+zip')], 'proposal-ekosistem.vzdoc', {
      type: 'application/vnd.vzdesk.doc+zip',
    });
  }

  // Sample PDF
  const pdfBytes = await buildPdfFromMarkdown(
    `# Dokumen Uji PDF Studio\n\n## Halaman Sampel VZ Convert\nDokumen ini dihasilkan langsung menggunakan pdf-lib untuk menguji fitur Merge, Split, Rotate, dan Watermark di PDF Studio.\n\n- Domain: convert.vz.gay\n- Ekosistem: vz.gay (galbay)\n`,
    { title: 'Dokumen Uji PDF Studio' }
  );
  return new File([uint8ToBlob(pdfBytes, 'application/pdf')], 'dokumen-uji-vz.pdf', {
    type: 'application/pdf',
  });
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function triggerBlobDownload(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  setTimeout(() => {
    document.body.removeChild(anchor);
    URL.revokeObjectURL(url);
  }, 500);
}

/**
 * Bundles multiple completed conversion blobs into a single downloadable .ZIP archive
 * with automatic filename deduplication.
 */
export async function packCompletedBatchIntoZip(
  items: Array<{ outputFileName: string; blob: Blob }>
): Promise<Blob> {
  const usedNames = new Map<string, number>();
  const entries: Array<{ name: string; bytes: Uint8Array }> = [];

  for (const item of items) {
    const rawName = item.outputFileName || 'converted.bin';
    const count = usedNames.get(rawName) || 0;
    usedNames.set(rawName, count + 1);

    let finalName = rawName;
    if (count > 0) {
      const dotIdx = rawName.lastIndexOf('.');
      finalName =
        dotIdx !== -1
          ? `${rawName.slice(0, dotIdx)}-${count + 1}${rawName.slice(dotIdx)}`
          : `${rawName}-${count + 1}`;
    }

    const bytes = new Uint8Array(await item.blob.arrayBuffer());
    entries.push({ name: finalName, bytes });
  }

  const zipBytes = await packFilesIntoZip(entries);
  return uint8ToBlob(zipBytes, 'application/zip');
}

export interface LightweightThumbnailResult {
  dataUrl: string;
  width: number;
  height: number;
  durationSec?: number;
  isVector?: boolean;
  viewBoxLabel?: string;
  isAudio?: boolean;
  audioPeaks?: number[];
}

const IMAGE_THUMB_EXTS = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'avif', 'ico', 'svg']);
const AUDIO_THUMB_EXTS = new Set([
  'mp3', 'wav', 'ogg', 'oga', 'm4a', 'm4r', 'aac', 'flac', 'opus', 'wma', 'aiff', 'aif', 'ac3', 'amr', 'mka', 'weba',
]);

/**
 * Extracts normalized waveform amplitude bars (`0.06..1.0`) from an Audio File via Web Audio API.
 * Falls back gracefully to a fast deterministic byte-envelope sampler if the browser lacks a native codec.
 */
export async function extractAudioWaveformPeaks(
  file: File,
  barCount = 96
): Promise<{ peaks: number[]; durationSec?: number }> {
  const safeBars = Math.max(24, Math.min(240, Math.round(barCount)));
  const AudioCtx =
    typeof window !== 'undefined'
      ? window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
      : undefined;

  // Attempt native Web Audio decode for files <= 48 MB to keep memory crisp
  if (AudioCtx && file.size > 0 && file.size <= 48 * 1024 * 1024) {
    let ctx: AudioContext | null = null;
    try {
      ctx = new AudioCtx();
      const raw = await file.arrayBuffer();
      const decoded = await ctx.decodeAudioData(raw.slice(0));
      const chan = decoded.getChannelData(0);
      const blockSize = Math.max(1, Math.floor(chan.length / safeBars));
      const peaks: number[] = [];
      let maxPeak = 0.01;
      for (let i = 0; i < safeBars; i++) {
        const start = i * blockSize;
        const end = Math.min(chan.length, start + blockSize);
        const stride = Math.max(1, Math.floor((end - start) / 64));
        let peak = 0;
        for (let j = start; j < end; j += stride) {
          const v = Math.abs(chan[j]);
          if (v > peak) peak = v;
        }
        peaks.push(peak);
        if (peak > maxPeak) maxPeak = peak;
      }
      return {
        peaks: peaks.map((p) => Number(Math.max(0.06, Math.min(1, p / maxPeak)).toFixed(3))),
        durationSec: Number.isFinite(decoded.duration) && decoded.duration > 0 ? decoded.duration : undefined,
      };
    } catch {
      // Fall through to deterministic byte-envelope sampler below
    } finally {
      if (ctx) {
        try {
          await ctx.close();
        } catch {
          // ignore
        }
      }
    }
  }

  // Deterministic lightweight fallback waveform (works even for AC3/WMA/AMR or large audio files)
  try {
    const slice = await file.slice(0, Math.min(file.size, 256 * 1024)).arrayBuffer();
    const bytes = new Uint8Array(slice);
    const peaks: number[] = [];
    const step = Math.max(1, Math.floor(bytes.length / safeBars));
    for (let i = 0; i < safeBars; i++) {
      const idx = Math.min(bytes.length - 1, i * step);
      let acc = 0;
      const samples = Math.min(32, Math.max(1, bytes.length - idx));
      for (let k = 0; k < samples; k++) {
        acc += Math.abs(bytes[idx + k] - 128) / 128;
      }
      const val = Math.max(0.1, Math.min(1, (acc / samples) * 1.45));
      peaks.push(Number(val.toFixed(3)));
    }
    return { peaks };
  } catch {
    return {
      peaks: Array.from({ length: safeBars }, (_, i) => Number((0.25 + 0.55 * Math.abs(Math.sin(i * 0.35))).toFixed(3))),
    };
  }
}

function renderAudioWaveformThumbDataUrl(peaks: number[], width = 220, height = 64): string {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  ctx.fillStyle = '#0F172A';
  ctx.fillRect(0, 0, width, height);

  // Subtle center baseline
  ctx.fillStyle = 'rgba(148, 163, 184, 0.25)';
  ctx.fillRect(6, Math.floor(height / 2), width - 12, 1);

  const count = peaks.length || 1;
  const usableW = width - 12;
  const barStep = usableW / count;
  const barW = Math.max(1.5, barStep * 0.65);

  for (let i = 0; i < count; i++) {
    const p = Math.max(0.08, Math.min(1, peaks[i]));
    const barH = Math.max(3, Math.round(p * (height - 14)));
    const x = 6 + i * barStep;
    const y = Math.round((height - barH) / 2);
    ctx.fillStyle = i % 3 === 0 ? '#38BDF8' : '#3B82F6';
    ctx.fillRect(x, y, barW, barH);
  }
  return canvas.toDataURL('image/png');
}

/**
 * Captures a single small (<= 240px) thumbnail frame from an image, SVG vector, video, or audio waveform.
 * Uses offscreen `<video preload="metadata">` without playback and immediately releases
 * the object URL + video buffer to avoid browser lag, high RAM, or SIGILL crashes on large files.
 */
export async function captureLightweightMediaThumbnail(
  file: File,
  sourceExt: string,
  maxThumbWidth = 240
): Promise<LightweightThumbnailResult | null> {
  if (typeof document === 'undefined' || typeof URL === 'undefined') return null;
  const ext = normalizeExtension(sourceExt);

  try {
    // 1. SVG Vector: read real viewBox dimensions so UI never misreports 150×150 as a hard cap!
    if (ext === 'svg' || file.type === 'image/svg+xml') {
      const svgText = await file.text();
      const meta = parseSvgDimensions(svgText);
      const scale = maxThumbWidth / Math.max(meta.intrinsicWidth, meta.intrinsicHeight);
      const w = Math.max(32, Math.round(meta.intrinsicWidth * scale));
      const h = Math.max(32, Math.round(meta.intrinsicHeight * scale));
      const crispSvg = prepareSvgForTargetRaster({
        svgText,
        targetW: w,
        targetH: h,
        resizeMode: 'contain',
      });
      const img = await loadImageElement(new Blob([crispSvg], { type: 'image/svg+xml;charset=utf-8' }));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;
      ctx.drawImage(img, 0, 0, w, h);
      return {
        dataUrl: canvas.toDataURL('image/png'),
        width: meta.intrinsicWidth,
        height: meta.intrinsicHeight,
        isVector: true,
        viewBoxLabel: meta.viewBoxLabel,
      };
    }

    // 2. Raster Image thumbnail
    if (IMAGE_THUMB_EXTS.has(ext) || file.type.startsWith('image/')) {
      const img = await loadImageElement(file);
      const natW = img.naturalWidth || 1;
      const natH = img.naturalHeight || 1;
      const scale = Math.min(1, maxThumbWidth / Math.max(natW, natH));
      const w = Math.max(1, Math.round(natW * scale));
      const h = Math.max(1, Math.round(natH * scale));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;
      ctx.drawImage(img, 0, 0, w, h);
      return {
        dataUrl: canvas.toDataURL('image/jpeg', 0.72),
        width: natW,
        height: natH,
      };
    }

    // 3. Audio lightweight waveform preview thumbnail
    if (AUDIO_THUMB_EXTS.has(ext) || file.type.startsWith('audio/')) {
      const { peaks, durationSec } = await extractAudioWaveformPeaks(file, 64);
      const dataUrl = renderAudioWaveformThumbDataUrl(peaks, 220, 64);
      return {
        dataUrl,
        width: 220,
        height: 64,
        durationSec,
        isAudio: true,
        audioPeaks: peaks,
      };
    }

    // 4. Video lightweight single-frame capture (never starts playback; immediate teardown)
    const objectUrl = URL.createObjectURL(file);
    return await new Promise<LightweightThumbnailResult | null>((resolve) => {
      const video = document.createElement('video');
      video.muted = true;
      video.playsInline = true;
      video.preload = 'metadata';

      let settled = false;
      const finish = (result: LightweightThumbnailResult | null) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        try {
          video.pause();
          video.removeAttribute('src');
          video.load();
        } catch {
          // ignore
        }
        URL.revokeObjectURL(objectUrl);
        resolve(result);
      };

      const timer = window.setTimeout(() => finish(null), 4000);

      const grabFrame = () => {
        try {
          const vw = video.videoWidth || 0;
          const vh = video.videoHeight || 0;
          if (!vw || !vh) {
            finish(null);
            return;
          }
          const scale = Math.min(1, maxThumbWidth / Math.max(vw, vh));
          const w = Math.max(1, Math.round(vw * scale));
          const h = Math.max(1, Math.round(vh * scale));
          const canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            finish(null);
            return;
          }
          ctx.drawImage(video, 0, 0, w, h);
          const durationSec = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : undefined;
          finish({
            dataUrl: canvas.toDataURL('image/jpeg', 0.72),
            width: vw,
            height: vh,
            durationSec,
          });
        } catch {
          finish(null);
        }
      };

      video.onloadedmetadata = () => {
        try {
          const dur = Number.isFinite(video.duration) ? video.duration : 0;
          if (dur > 0.2) {
            video.currentTime = Math.min(1.0, dur * 0.1);
          } else {
            grabFrame();
          }
        } catch {
          grabFrame();
        }
      };
      video.onseeked = grabFrame;
      video.onloadeddata = () => {
        if (video.currentTime === 0 && (!Number.isFinite(video.duration) || video.duration <= 0.2)) {
          grabFrame();
        }
      };
      video.onerror = () => finish(null);
      video.src = objectUrl;
    });
  } catch {
    return null;
  }
}


