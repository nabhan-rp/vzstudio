import type { ConversionOptions, ImageResizeMode, ImageUpscaleMode, NormalizedCropRect } from '../types/converter';

export const MIN_IMAGE_DIMENSION_PX = 16;
export const MAX_IMAGE_DIMENSION_PX = 12000;
/** Safe upper bound for browser Canvas 2D bitmap allocation (prevents OOM tab crashes) */
export const MAX_BROWSER_CANVAS_PIXELS = 64_000_000; // e.g. 8000x8000

export interface QuickImageSizePreset {
  id: string;
  label: string;
  width: number;
  height: number;
  recommendedMode: ImageResizeMode;
  hint: { id: string; en: string };
}

export const QUICK_IMAGE_SIZE_PRESETS: QuickImageSizePreset[] = [
  {
    id: 'icon_256',
    label: '256×256',
    width: 256,
    height: 256,
    recommendedMode: 'contain',
    hint: { id: 'Favicon / Ikon Kecil', en: 'Favicon / Small Icon' },
  },
  {
    id: 'icon_512',
    label: '512×512',
    width: 512,
    height: 512,
    recommendedMode: 'contain',
    hint: { id: 'PWA / Avatar HD', en: 'PWA / HD Avatar' },
  },
  {
    id: 'icon_1024',
    label: '1024×1024',
    width: 1024,
    height: 1024,
    recommendedMode: 'contain',
    hint: { id: 'App Icon (TikTok / Store)', en: 'App Icon (TikTok / Store)' },
  },
  {
    id: 'hd_1080p',
    label: '1080p',
    width: 1920,
    height: 1080,
    recommendedMode: 'contain',
    hint: { id: 'Full HD 1920×1080', en: 'Full HD 1920×1080' },
  },
  {
    id: 'uhd_4k',
    label: '4K',
    width: 3840,
    height: 2160,
    recommendedMode: 'contain',
    hint: { id: 'Ultra HD 3840×2160', en: 'Ultra HD 3840×2160' },
  },
];

export const BUILTIN_ASPECT_RATIOS: Record<string, number> = {
  '16:9': 16 / 9,
  '9:16': 9 / 16,
  '4:3': 4 / 3,
  '3:4': 3 / 4,
  '1:1': 1,
  '21:9': 21 / 9,
  '3:2': 3 / 2,
  '4:5': 4 / 5,
};

export interface ParsedSvgMetadata {
  intrinsicWidth: number;
  intrinsicHeight: number;
  hasExplicitWidthHeight: boolean;
  viewBox: { minX: number; minY: number; width: number; height: number } | null;
  viewBoxLabel: string;
}

export interface ImageResizePlan {
  /** Source rectangle in source pixels (after visual cropRect + aspectRatio crop, before rotation) */
  cropX: number;
  cropY: number;
  cropW: number;
  cropH: number;
  /** Final output canvas dimensions in pixels */
  canvasW: number;
  canvasH: number;
  /** Destination draw rectangle inside the final canvas (differs from canvasW/H when resizeMode === 'pad') */
  drawX: number;
  drawY: number;
  drawW: number;
  drawH: number;
  rotate: 0 | 90 | 180 | 270;
  resizeMode: ImageResizeMode;
  upscaleMode: ImageUpscaleMode;
  /** Ratio of destination draw size vs cropped source size (> 1 means upscaling) */
  scaleFactor: number;
  isUpscale: boolean;
  isDownscale: boolean;
  clampedByCanvasSafety: boolean;
}

/**
 * Sanitizes a normalized crop box (`0..1` relative coordinates) so it is always valid and in-bounds.
 */
export function sanitizeCropRect(raw: unknown): NormalizedCropRect | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const obj = raw as Record<string, unknown>;
  const x = Number(obj.x);
  const y = Number(obj.y);
  const w = Number(obj.w);
  const h = Number(obj.h);
  if (![x, y, w, h].every((n) => Number.isFinite(n))) return undefined;

  const clampedX = Math.max(0, Math.min(0.98, x));
  const clampedY = Math.max(0, Math.min(0.98, y));
  const clampedW = Math.max(0.02, Math.min(1 - clampedX, w));
  const clampedH = Math.max(0.02, Math.min(1 - clampedY, h));

  // If effectively full frame, omit cropRect to keep payload clean
  if (clampedX < 0.001 && clampedY < 0.001 && clampedW > 0.998 && clampedH > 0.998) {
    return undefined;
  }

  return {
    x: Number(clampedX.toFixed(5)),
    y: Number(clampedY.toFixed(5)),
    w: Number(clampedW.toFixed(5)),
    h: Number(clampedH.toFixed(5)),
  };
}

/**
 * Resolves a numeric width/height aspect ratio from either built-in presets or custom W:H values.
 */
export function resolveAspectRatioFloat(
  aspectRatio?: ConversionOptions['aspectRatio'],
  customWidth?: number,
  customHeight?: number
): number | null {
  if (!aspectRatio || aspectRatio === 'original') return null;
  if (aspectRatio === 'custom') {
    const cw = Number(customWidth);
    const ch = Number(customHeight);
    if (Number.isFinite(cw) && cw > 0 && Number.isFinite(ch) && ch > 0) {
      const ratio = cw / ch;
      if (ratio >= 0.05 && ratio <= 20) return ratio;
    }
    return null;
  }
  return BUILTIN_ASPECT_RATIOS[aspectRatio] ?? null;
}

function parseCssLengthToPx(raw: string | null | undefined): number | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.endsWith('%')) return null;
  const m = trimmed.match(/^([0-9]*\.?[0-9]+)\s*(px|pt|pc|in|cm|mm|em|rem)?$/i);
  if (!m) return null;
  const val = Number(m[1]);
  if (!Number.isFinite(val) || val <= 0) return null;
  const unit = (m[2] || 'px').toLowerCase();
  switch (unit) {
    case 'pt':
      return val * (96 / 72);
    case 'pc':
      return val * 16;
    case 'in':
      return val * 96;
    case 'cm':
      return val * (96 / 2.54);
    case 'mm':
      return val * (96 / 25.4);
    case 'em':
    case 'rem':
      return val * 16;
    default:
      return val;
  }
}

/**
 * Parses intrinsic width, height, and viewBox directly from an SVG markup string.
 * Prevents the browser's default 150x150 replaced-element fallback on viewBox-only SVGs.
 */
export function parseSvgDimensions(svgText: string): ParsedSvgMetadata {
  const openTagMatch = svgText.match(/<svg\b([^>]*)>/i);
  const attrs = openTagMatch ? openTagMatch[1] : '';

  const widthMatch = attrs.match(/\bwidth\s*=\s*["']([^"']+)["']/i);
  const heightMatch = attrs.match(/\bheight\s*=\s*["']([^"']+)["']/i);
  const viewBoxMatch = attrs.match(/\bviewBox\s*=\s*["']([^"']+)["']/i);

  let viewBox: ParsedSvgMetadata['viewBox'] = null;
  if (viewBoxMatch) {
    const parts = viewBoxMatch[1]
      .trim()
      .split(/[\s,]+/)
      .map(Number)
      .filter((n) => Number.isFinite(n));
    if (parts.length === 4 && parts[2] > 0 && parts[3] > 0) {
      viewBox = { minX: parts[0], minY: parts[1], width: parts[2], height: parts[3] };
    }
  }

  const parsedW = parseCssLengthToPx(widthMatch?.[1]);
  const parsedH = parseCssLengthToPx(heightMatch?.[1]);
  const hasExplicitWidthHeight = Boolean(parsedW && parsedH);

  let intrinsicWidth = parsedW ?? (viewBox ? viewBox.width : 512);
  let intrinsicHeight = parsedH ?? (viewBox ? viewBox.height : 512);

  if (parsedW && !parsedH && viewBox) {
    intrinsicHeight = (parsedW * viewBox.height) / viewBox.width;
  } else if (!parsedW && parsedH && viewBox) {
    intrinsicWidth = (parsedH * viewBox.width) / viewBox.height;
  }

  intrinsicWidth = Math.max(1, Math.round(intrinsicWidth));
  intrinsicHeight = Math.max(1, Math.round(intrinsicHeight));

  const viewBoxLabel = viewBox
    ? `${Math.round(viewBox.width)}×${Math.round(viewBox.height)}`
    : `${intrinsicWidth}×${intrinsicHeight}`;

  return {
    intrinsicWidth,
    intrinsicHeight,
    hasExplicitWidthHeight,
    viewBox,
    viewBoxLabel,
  };
}

/**
 * Rewrites the root `<svg>` element's `width`, `height`, `viewBox`, and `preserveAspectRatio`
 * so the browser's native vector engine rasterizes sharp mathematical paths directly at
 * `targetW × targetH` (eliminating the 150×150 thumbnail blur bug completely).
 */
export function prepareSvgForTargetRaster(params: {
  svgText: string;
  targetW: number;
  targetH: number;
  resizeMode: ImageResizeMode;
  cropXRatio?: number;
  cropYRatio?: number;
  cropWRatio?: number;
  cropHRatio?: number;
}): string {
  const { svgText, targetW, targetH, resizeMode } = params;
  const meta = parseSvgDimensions(svgText);

  const openTagMatch = svgText.match(/<svg\b([^>]*)>/i);
  if (!openTagMatch) return svgText;

  const fullTag = openTagMatch[0];
  let attrs = openTagMatch[1];

  const baseVb = meta.viewBox ?? {
    minX: 0,
    minY: 0,
    width: meta.intrinsicWidth,
    height: meta.intrinsicHeight,
  };

  // Apply crop directly inside the vector viewBox coordinate system for infinite crispness!
  const cx = Math.max(0, Math.min(0.99, params.cropXRatio ?? 0));
  const cy = Math.max(0, Math.min(0.99, params.cropYRatio ?? 0));
  const cw = Math.max(0.01, Math.min(1 - cx, params.cropWRatio ?? 1));
  const ch = Math.max(0.01, Math.min(1 - cy, params.cropHRatio ?? 1));

  const nextVbX = Number((baseVb.minX + baseVb.width * cx).toFixed(4));
  const nextVbY = Number((baseVb.minY + baseVb.height * cy).toFixed(4));
  const nextVbW = Number((baseVb.width * cw).toFixed(4));
  const nextVbH = Number((baseVb.height * ch).toFixed(4));

  const preserveAttr =
    resizeMode === 'stretch'
      ? 'none'
      : resizeMode === 'cover'
        ? 'xMidYMid slice'
        : 'xMidYMid meet';

  // Ensure xmlns exists so standalone Blob URL loads reliably in Chrome/Safari/Firefox
  if (!/\bxmlns\s*=/i.test(attrs)) {
    attrs += ' xmlns="http://www.w3.org/2000/svg"';
  }

  // Strip existing width, height, viewBox, preserveAspectRatio cleanly
  attrs = attrs
    .replace(/\s+\bwidth\s*=\s*["'][^"']*["']/gi, '')
    .replace(/\s+\bheight\s*=\s*["'][^"']*["']/gi, '')
    .replace(/\s+\bviewBox\s*=\s*["'][^"']*["']/gi, '')
    .replace(/\s+\bpreserveAspectRatio\s*=\s*["'][^"']*["']/gi, '');

  const safeW = Math.max(1, Math.round(targetW));
  const safeH = Math.max(1, Math.round(targetH));
  const rewrittenTag = `<svg${attrs} width="${safeW}" height="${safeH}" viewBox="${nextVbX} ${nextVbY} ${nextVbW} ${nextVbH}" preserveAspectRatio="${preserveAttr}">`;

  return svgText.replace(fullTag, rewrittenTag);
}

/**
 * Pure, single-source-of-truth image resize & crop geometry calculator.
 * Supports BOTH upscaling (small -> large) and downscaling (large -> small),
 * single-side or dual-side targets, 4 fit modes (contain/cover/pad/stretch),
 * visual crop boxes, custom aspect ratios, rotation, and ICO constraints.
 */
export function computeImageResizePlan(params: {
  sourceWidth: number;
  sourceHeight: number;
  targetExt: string;
  options: ConversionOptions;
  isVectorSource?: boolean;
  enforceBrowserCanvasLimit?: boolean;
}): ImageResizePlan {
  const { options, isVectorSource = false, enforceBrowserCanvasLimit = false } = params;
  const targetExt = params.targetExt.toLowerCase().replace(/^\./, '');

  const srcW = Math.max(1, Math.round(params.sourceWidth || 1));
  const srcH = Math.max(1, Math.round(params.sourceHeight || 1));

  // 1. Apply normalized visual cropRect (0..1) if specified
  const safeCrop = sanitizeCropRect(options.cropRect);
  let cropX = safeCrop ? Math.round(srcW * safeCrop.x) : 0;
  let cropY = safeCrop ? Math.round(srcH * safeCrop.y) : 0;
  let cropW = safeCrop ? Math.max(1, Math.round(srcW * safeCrop.w)) : srcW;
  let cropH = safeCrop ? Math.max(1, Math.round(srcH * safeCrop.h)) : srcH;
  if (cropX + cropW > srcW) cropW = Math.max(1, srcW - cropX);
  if (cropY + cropH > srcH) cropH = Math.max(1, srcH - cropY);

  // 2. Apply explicit aspectRatio center-crop (built-in or custom W:H)
  const desiredAr = resolveAspectRatioFloat(
    options.aspectRatio,
    options.customAspectWidth,
    options.customAspectHeight
  );
  if (desiredAr) {
    const currentAr = cropW / cropH;
    if (currentAr > desiredAr + 0.001) {
      const nextW = Math.max(1, Math.round(cropH * desiredAr));
      cropX += Math.floor((cropW - nextW) / 2);
      cropW = nextW;
    } else if (currentAr < desiredAr - 0.001) {
      const nextH = Math.max(1, Math.round(cropW / desiredAr));
      cropY += Math.floor((cropH - nextH) / 2);
      cropH = nextH;
    }
  }

  // 3. Account for rotation (90 / 270 swaps post-crop dimensions)
  const rot: 0 | 90 | 180 | 270 =
    options.rotate === 90 || options.rotate === 180 || options.rotate === 270 ? options.rotate : 0;
  const swapped = rot === 90 || rot === 270;
  const orientedW = swapped ? cropH : cropW;
  const orientedH = swapped ? cropW : cropH;

  const resizeMode: ImageResizeMode =
    options.resizeMode === 'cover' ||
    options.resizeMode === 'pad' ||
    options.resizeMode === 'stretch' ||
    options.resizeMode === 'contain'
      ? options.resizeMode
      : 'contain';

  const upscaleMode: ImageUpscaleMode =
    options.upscaleMode === 'smooth' || options.upscaleMode === 'pixel' || options.upscaleMode === 'sharp'
      ? options.upscaleMode
      : 'sharp';

  const reqW =
    typeof options.maxWidth === 'number' && Number.isFinite(options.maxWidth) && options.maxWidth >= MIN_IMAGE_DIMENSION_PX
      ? Math.min(MAX_IMAGE_DIMENSION_PX, Math.round(options.maxWidth))
      : undefined;
  const reqH =
    typeof options.maxHeight === 'number' && Number.isFinite(options.maxHeight) && options.maxHeight >= MIN_IMAGE_DIMENSION_PX
      ? Math.min(MAX_IMAGE_DIMENSION_PX, Math.round(options.maxHeight))
      : undefined;

  let canvasW = orientedW;
  let canvasH = orientedH;
  let drawX = 0;
  let drawY = 0;
  let drawW = orientedW;
  let drawH = orientedH;

  // For tiny viewBox-only SVGs (e.g. 24×24 or 32×32) when the user did NOT specify target dimensions,
  // default to crisp 512px on the longest side so users don't get a tiny 24px raster by accident.
  if (isVectorSource && !reqW && !reqH && targetExt !== 'svg' && targetExt !== 'ico') {
    const longest = Math.max(orientedW, orientedH);
    if (longest < 512) {
      const boost = 512 / longest;
      canvasW = Math.max(1, Math.round(orientedW * boost));
      canvasH = Math.max(1, Math.round(orientedH * boost));
      drawW = canvasW;
      drawH = canvasH;
    }
  }

  if (targetExt === 'ico') {
    // Windows ICO supports up to 256×256 px (honor user-requested size clamped 16..256, default 256 for crisp icons)
    const icoW = Math.min(256, Math.max(16, reqW || reqH || 256));
    const icoH = Math.min(256, Math.max(16, reqH || reqW || icoW));
    canvasW = icoW;
    canvasH = icoH;
    if (resizeMode === 'stretch') {
      drawW = icoW;
      drawH = icoH;
    } else if (resizeMode === 'cover') {
      const targetAr = icoW / icoH;
      const curAr = orientedW / orientedH;
      if (curAr > targetAr) {
        const keepSrc = Math.max(1, Math.round((swapped ? cropW : cropH) * targetAr));
        if (swapped) {
          cropY += Math.floor((cropH - keepSrc) / 2);
          cropH = keepSrc;
        } else {
          cropX += Math.floor((cropW - keepSrc) / 2);
          cropW = keepSrc;
        }
      } else if (curAr < targetAr) {
        const keepSrc = Math.max(1, Math.round((swapped ? cropH : cropW) / targetAr));
        if (swapped) {
          cropX += Math.floor((cropW - keepSrc) / 2);
          cropW = keepSrc;
        } else {
          cropY += Math.floor((cropH - keepSrc) / 2);
          cropH = keepSrc;
        }
      }
      drawW = icoW;
      drawH = icoH;
    } else {
      // Fit proportionally inside square ICO canvas centered
      const fitScale = Math.min(icoW / orientedW, icoH / orientedH);
      drawW = Math.max(1, Math.round(orientedW * fitScale));
      drawH = Math.max(1, Math.round(orientedH * fitScale));
      drawX = Math.floor((icoW - drawW) / 2);
      drawY = Math.floor((icoH - drawH) / 2);
    }
  } else if (reqW && !reqH) {
    // Width-only target: scale proportionally UP or DOWN!
    const scale = reqW / orientedW;
    canvasW = reqW;
    canvasH = Math.max(1, Math.round(orientedH * scale));
    drawW = canvasW;
    drawH = canvasH;
  } else if (!reqW && reqH) {
    // Height-only target: scale proportionally UP or DOWN!
    const scale = reqH / orientedH;
    canvasH = reqH;
    canvasW = Math.max(1, Math.round(orientedW * scale));
    drawW = canvasW;
    drawH = canvasH;
  } else if (reqW && reqH) {
    // Both Width and Height specified: apply selected resizeMode (works for BOTH upscale and downscale!)
    if (resizeMode === 'contain') {
      const scale = Math.min(reqW / orientedW, reqH / orientedH);
      canvasW = Math.max(1, Math.round(orientedW * scale));
      canvasH = Math.max(1, Math.round(orientedH * scale));
      drawW = canvasW;
      drawH = canvasH;
    } else if (resizeMode === 'pad') {
      const scale = Math.min(reqW / orientedW, reqH / orientedH);
      canvasW = reqW;
      canvasH = reqH;
      drawW = Math.max(1, Math.round(orientedW * scale));
      drawH = Math.max(1, Math.round(orientedH * scale));
      drawX = Math.floor((canvasW - drawW) / 2);
      drawY = Math.floor((canvasH - drawH) / 2);
    } else if (resizeMode === 'cover') {
      canvasW = reqW;
      canvasH = reqH;
      drawW = reqW;
      drawH = reqH;
      // Center-crop source to match exact target aspect ratio so it fills reqW x reqH without distortion
      const targetAr = reqW / reqH;
      const curAr = orientedW / orientedH;
      if (curAr > targetAr + 0.001) {
        if (swapped) {
          const nextCropH = Math.max(1, Math.round(cropW * targetAr));
          cropY += Math.floor((cropH - nextCropH) / 2);
          cropH = nextCropH;
        } else {
          const nextCropW = Math.max(1, Math.round(cropH * targetAr));
          cropX += Math.floor((cropW - nextCropW) / 2);
          cropW = nextCropW;
        }
      } else if (curAr < targetAr - 0.001) {
        if (swapped) {
          const nextCropW = Math.max(1, Math.round(cropH / targetAr));
          cropX += Math.floor((cropW - nextCropW) / 2);
          cropW = nextCropW;
        } else {
          const nextCropH = Math.max(1, Math.round(cropW / targetAr));
          cropY += Math.floor((cropH - nextCropH) / 2);
          cropH = nextCropH;
        }
      }
    } else {
      // 'stretch'
      canvasW = reqW;
      canvasH = reqH;
      drawW = reqW;
      drawH = reqH;
    }
  }

  // Browser canvas memory guard (cap total pixel area to avoid OOM crash)
  let clampedByCanvasSafety = false;
  if (enforceBrowserCanvasLimit && canvasW * canvasH > MAX_BROWSER_CANVAS_PIXELS) {
    const down = Math.sqrt(MAX_BROWSER_CANVAS_PIXELS / (canvasW * canvasH));
    canvasW = Math.max(1, Math.floor(canvasW * down));
    canvasH = Math.max(1, Math.floor(canvasH * down));
    drawW = Math.max(1, Math.floor(drawW * down));
    drawH = Math.max(1, Math.floor(drawH * down));
    drawX = Math.floor(drawX * down);
    drawY = Math.floor(drawY * down);
    clampedByCanvasSafety = true;
  }

  const effectiveSrcW = swapped ? cropH : cropW;
  const effectiveSrcH = swapped ? cropW : cropH;
  const scaleFactor = Math.max(drawW / Math.max(1, effectiveSrcW), drawH / Math.max(1, effectiveSrcH));

  return {
    cropX,
    cropY,
    cropW,
    cropH,
    canvasW,
    canvasH,
    drawX,
    drawY,
    drawW,
    drawH,
    rotate: rot,
    resizeMode,
    upscaleMode,
    scaleFactor: Number(scaleFactor.toFixed(3)),
    isUpscale: scaleFactor > 1.02,
    isDownscale: scaleFactor < 0.98,
    clampedByCanvasSafety,
  };
}

/**
 * Formats seconds as MM:SS.cc (centiseconds) for visual timeline trim markers and FFmpeg split ranges.
 */
export function formatMediaTimecode(seconds: number): string {
  const safe = Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
  const mins = Math.floor(safe / 60);
  const secs = Math.floor(safe % 60);
  const cs = Math.min(99, Math.round((safe - Math.floor(safe)) * 100));
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}

/**
 * Parses the first range `"MM:SS.cc - MM:SS.cc"` from `mediaSplitRanges` back into `[startSec, endSec]`.
 */
export function parseFirstTimeRange(rangesText: string | undefined, maxDurationSec: number): [number, number] {
  const safeMax = Number.isFinite(maxDurationSec) && maxDurationSec > 0 ? maxDurationSec : 60;
  if (!rangesText || !rangesText.trim()) return [0, safeMax];
  const firstSegment = rangesText.split(/[,;\n]/)[0]?.trim() || '';
  const parts = firstSegment.split(/\s*-\s*/);
  if (parts.length !== 2) return [0, safeMax];

  const parseToken = (tok: string): number | null => {
    const segs = tok.trim().split(':').map(Number);
    if (segs.some((n) => !Number.isFinite(n) || n < 0)) return null;
    if (segs.length === 1) return segs[0];
    if (segs.length === 2) return segs[0] * 60 + segs[1];
    if (segs.length === 3) return segs[0] * 3600 + segs[1] * 60 + segs[2];
    return null;
  };

  const s = parseToken(parts[0]);
  const e = parseToken(parts[1]);
  if (s === null || e === null || e <= s) return [0, safeMax];
  return [Math.max(0, Math.min(safeMax, s)), Math.max(0.1, Math.min(safeMax, e))];
}
