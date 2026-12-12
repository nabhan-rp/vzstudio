import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Crop,
  Maximize2,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  Scissors,
  Sliders,
  Volume2,
  VolumeX,
  Waves,
  X,
} from 'lucide-react';
import type {
  ConversionOptions,
  ImageResizeMode,
  ImageUpscaleMode,
  Language,
  NormalizedCropRect,
} from '../types/converter';
import {
  computeImageResizePlan,
  formatMediaTimecode,
  parseFirstTimeRange,
  parseSvgDimensions,
  prepareSvgForTargetRaster,
  QUICK_IMAGE_SIZE_PRESETS,
  resolveAspectRatioFloat,
  sanitizeCropRect,
} from '../utils/resizeGeometry';
import { extractAudioWaveformPeaks } from '../utils/browserMediaEngine';

export type VisualStudioMediaKind = 'image' | 'video' | 'audio';

export interface VisualMediaStudioProps {
  file: File;
  sourceExt: string;
  targetExt: string;
  mediaKind: VisualStudioMediaKind;
  options: ConversionOptions;
  lang: Language;
  variant: 'modal' | 'embedded';
  onUpdateOptions: (patch: Partial<ConversionOptions>) => void;
  onClose?: () => void;
  /** Optional CTA rendered at the bottom-right footer (e.g. "Terapkan & Konversi Ulang" or "Ekspor") */
  footerAction?: React.ReactNode;
}

type DragHandle = 'move' | 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';

const FULL_CROP: NormalizedCropRect = { x: 0, y: 0, w: 1, h: 1 };

export const VisualMediaStudio: React.FC<VisualMediaStudioProps> = ({
  file,
  sourceExt,
  targetExt,
  mediaKind,
  options,
  lang,
  variant,
  onUpdateOptions,
  onClose,
  footerAction,
}) => {
  const isId = lang === 'id';
  const [objectUrl, setObjectUrl] = useState<string | null>(null);
  const [naturalW, setNaturalW] = useState<number>(800);
  const [naturalH, setNaturalH] = useState<number>(600);
  const [isVectorSource, setIsVectorSource] = useState<boolean>(false);
  const [svgViewBoxLabel, setSvgViewBoxLabel] = useState<string | null>(null);

  // Audio & Video playback + timeline state
  const [durationSec, setDurationSec] = useState<number>(0);
  const [currentTimeSec, setCurrentTimeSec] = useState<number>(0);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [isMuted, setIsMuted] = useState<boolean>(false);
  const [audioPeaks, setAudioPeaks] = useState<number[]>([]);
  const [loadingAudio, setLoadingAudio] = useState<boolean>(false);
  const [trimStart, setTrimStart] = useState<number>(0);
  const [trimEnd, setTrimEnd] = useState<number>(0);

  const stageRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const waveformCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const crop = useMemo<NormalizedCropRect>(() => options.cropRect || FULL_CROP, [options.cropRect]);
  const hasActiveCrop = Boolean(options.cropRect);

  // Create object URL for current file & extract SVG/Audio metadata
  useEffect(() => {
    const rawUrl = URL.createObjectURL(file);
    let svgPreviewUrl: string | null = null;
    let cancelled = false;
    const lowerExt = sourceExt.toLowerCase();
    const svgCheck = lowerExt === 'svg' || file.type === 'image/svg+xml';
    setIsVectorSource(svgCheck);
    setIsPlaying(false);
    setCurrentTimeSec(0);
    setDurationSec(0);

    if (svgCheck) {
      file
        .text()
        .then((txt) => {
          if (cancelled) return;
          const meta = parseSvgDimensions(txt);
          setNaturalW(meta.intrinsicWidth);
          setNaturalH(meta.intrinsicHeight);
          setSvgViewBoxLabel(meta.viewBoxLabel);
          // Rewrite viewBox-only SVG with explicit crisp preview dimensions so <img> never collapses to 0px
          const ar = meta.intrinsicWidth / Math.max(1, meta.intrinsicHeight);
          const previewW = ar >= 1 ? 512 : Math.max(128, Math.round(512 * ar));
          const previewH = ar >= 1 ? Math.max(128, Math.round(512 / ar)) : 512;
          const sizedSvg = prepareSvgForTargetRaster({
            svgText: txt,
            targetW: previewW,
            targetH: previewH,
            resizeMode: 'contain',
          });
          svgPreviewUrl = URL.createObjectURL(
            new Blob([sizedSvg], { type: 'image/svg+xml;charset=utf-8' })
          );
          setObjectUrl(svgPreviewUrl);
        })
        .catch(() => {
          if (!cancelled) setObjectUrl(rawUrl);
        });
    } else {
      setSvgViewBoxLabel(null);
      setObjectUrl(rawUrl);
    }

    if (mediaKind === 'audio') {
      setLoadingAudio(true);
      extractAudioWaveformPeaks(file, 140)
        .then((res) => {
          if (cancelled) return;
          setAudioPeaks(res.peaks);
          if (res.durationSec && res.durationSec > 0) {
            setDurationSec(res.durationSec);
            const [s, e] = parseFirstTimeRange(options.mediaSplitRanges, res.durationSec);
            setTrimStart(s);
            setTrimEnd(e);
          }
        })
        .finally(() => {
          if (!cancelled) setLoadingAudio(false);
        });
    }

    return () => {
      cancelled = true;
      URL.revokeObjectURL(rawUrl);
      if (svgPreviewUrl) URL.revokeObjectURL(svgPreviewUrl);
    };
  }, [file, sourceExt, mediaKind]);

  // Keep trim sliders synced when duration loads
  useEffect(() => {
    if (durationSec > 0) {
      const [s, e] = parseFirstTimeRange(options.mediaSplitRanges, durationSec);
      setTrimStart(s);
      setTrimEnd(e);
    }
  }, [durationSec, options.mediaSplitRanges]);

  // Escape key closes modal
  useEffect(() => {
    if (variant !== 'modal' || !onClose) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [variant, onClose]);

  // Compute live projected output plan for Photo/Vector
  const liveImagePlan = useMemo(() => {
    if (mediaKind !== 'image') return null;
    return computeImageResizePlan({
      sourceWidth: naturalW,
      sourceHeight: naturalH,
      targetExt: targetExt || 'png',
      options,
      isVectorSource,
      enforceBrowserCanvasLimit: true,
    });
  }, [mediaKind, naturalW, naturalH, targetExt, options, isVectorSource]);

  // Draw interactive Audio Waveform on HTML5 Canvas
  useEffect(() => {
    if (mediaKind !== 'audio' || !waveformCanvasRef.current) return;
    const canvas = waveformCanvasRef.current;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);

    // Dark studio canvas background
    ctx.fillStyle = '#0B0D12';
    ctx.fillRect(0, 0, w, h);

    // Subtle horizontal grid lines
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.12)';
    ctx.lineWidth = 1;
    for (const frac of [0.25, 0.5, 0.75]) {
      const gy = Math.round(h * frac) + 0.5;
      ctx.beginPath();
      ctx.moveTo(0, gy);
      ctx.lineTo(w, gy);
      ctx.stroke();
    }

    const totalDur = durationSec > 0 ? durationSec : 1;
    const startRatio = Math.max(0, Math.min(1, trimStart / totalDur));
    const endRatio = Math.max(startRatio, Math.min(1, (trimEnd > 0 ? trimEnd : totalDur) / totalDur));

    // Active trim region highlight
    const regionX = Math.round(startRatio * w);
    const regionW = Math.max(2, Math.round((endRatio - startRatio) * w));
    ctx.fillStyle = 'rgba(37, 99, 235, 0.14)';
    ctx.fillRect(regionX, 0, regionW, h);

    // Waveform bars
    const peaks = audioPeaks.length > 0 ? audioPeaks : Array.from({ length: 120 }, () => 0.18);
    const barStep = w / peaks.length;
    const barW = Math.max(2, barStep * 0.65);

    for (let i = 0; i < peaks.length; i++) {
      const ratio = (i + 0.5) / peaks.length;
      const inRegion = ratio >= startRatio && ratio <= endRatio;
      const barH = Math.max(4, Math.round(peaks[i] * (h - 28)));
      const x = i * barStep + (barStep - barW) / 2;
      const y = Math.round((h - barH) / 2);
      ctx.fillStyle = inRegion ? (i % 4 === 0 ? '#38BDF8' : '#3B82F6') : 'rgba(100, 116, 139, 0.35)';
      ctx.fillRect(x, y, barW, barH);
    }

    // Trim boundary lines
    ctx.fillStyle = '#38BDF8';
    ctx.fillRect(regionX, 0, 2, h);
    ctx.fillRect(Math.min(w - 2, regionX + regionW - 2), 0, 2, h);

    // Playhead indicator
    if (durationSec > 0) {
      const playX = Math.max(0, Math.min(w - 2, Math.round((currentTimeSec / durationSec) * w)));
      ctx.fillStyle = '#F8FAFC';
      ctx.fillRect(playX, 0, 2, h);
    }
  }, [mediaKind, audioPeaks, trimStart, trimEnd, durationSec, currentTimeSec]);

  // Interactive Pointer Drag for 8-Handle Crop Box (Image / SVG / Video)
  const startCropDrag = useCallback(
    (handle: DragHandle, e: React.PointerEvent) => {
      e.preventDefault();
      e.stopPropagation();
      const stage = stageRef.current;
      if (!stage) return;
      const rect = stage.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;

      const startX = e.clientX;
      const startY = e.clientY;
      const orig = { ...crop };
      const lockedAr = resolveAspectRatioFloat(
        options.aspectRatio,
        options.customAspectWidth,
        options.customAspectHeight
      );
      const stageAr = rect.width / rect.height;

      const onPointerMove = (ev: PointerEvent) => {
        const dx = (ev.clientX - startX) / rect.width;
        const dy = (ev.clientY - startY) / rect.height;
        let { x, y, w, h } = orig;

        if (handle === 'move') {
          x = Math.max(0, Math.min(1 - w, orig.x + dx));
          y = Math.max(0, Math.min(1 - h, orig.y + dy));
        } else {
          if (handle.includes('e')) {
            w = Math.max(0.05, Math.min(1 - x, orig.w + dx));
          }
          if (handle.includes('s')) {
            h = Math.max(0.05, Math.min(1 - y, orig.h + dy));
          }
          if (handle.includes('w')) {
            const nextX = Math.max(0, Math.min(orig.x + orig.w - 0.05, orig.x + dx));
            w = orig.w + (orig.x - nextX);
            x = nextX;
          }
          if (handle.includes('n')) {
            const nextY = Math.max(0, Math.min(orig.y + orig.h - 0.05, orig.y + dy));
            h = orig.h + (orig.y - nextY);
            y = nextY;
          }

          // Enforce locked aspect ratio if user chose a specific aspectRatio preset or custom W:H
          if (lockedAr) {
            const normTarget = lockedAr / stageAr;
            if (handle === 'n' || handle === 's') {
              w = Math.min(1 - x, Math.max(0.05, h * normTarget));
            } else {
              h = Math.min(1 - y, Math.max(0.05, w / normTarget));
              if (y + h > 1) {
                h = 1 - y;
                w = Math.min(1 - x, h * normTarget);
              }
            }
          }
        }

        const sanitized = sanitizeCropRect({ x, y, w, h });
        onUpdateOptions({ cropRect: sanitized });
      };

      const onPointerUp = () => {
        window.removeEventListener('pointermove', onPointerMove);
        window.removeEventListener('pointerup', onPointerUp);
      };

      window.addEventListener('pointermove', onPointerMove);
      window.addEventListener('pointerup', onPointerUp);
    },
    [crop, options.aspectRatio, options.customAspectWidth, options.customAspectHeight, onUpdateOptions]
  );

  // Sync visual trim markers back to ConversionOptions.mediaSplitRanges
  const commitTrimRange = useCallback(
    (nextStart: number, nextEnd: number) => {
      const safeDur = Math.max(0.5, durationSec || 60);
      const s = Math.max(0, Math.min(safeDur - 0.2, nextStart));
      const e = Math.max(s + 0.2, Math.min(safeDur, nextEnd));
      setTrimStart(s);
      setTrimEnd(e);
      const isFullTrack = s < 0.05 && Math.abs(e - safeDur) < 0.15;
      if (isFullTrack) {
        onUpdateOptions({
          mediaSplitEnabled: false,
          mediaSplitRanges: undefined,
        });
      } else {
        onUpdateOptions({
          mediaSplitEnabled: true,
          mediaSplitMode: 'ranges',
          mediaSplitRanges: `${formatMediaTimecode(s)} - ${formatMediaTimecode(e)}`,
        });
      }
    },
    [durationSec, onUpdateOptions]
  );

  const toggleMediaPlay = useCallback(() => {
    const el = mediaKind === 'video' ? videoRef.current : audioRef.current;
    if (!el) return;
    if (el.paused) {
      if (durationSec > 0 && (el.currentTime < trimStart || el.currentTime >= trimEnd)) {
        el.currentTime = trimStart;
      }
      el.play().catch(() => {
        // Autoplay/decode blocked
      });
      setIsPlaying(true);
    } else {
      el.pause();
      setIsPlaying(false);
    }
  }, [mediaKind, durationSec, trimStart, trimEnd]);

  const handleWaveformClick = useCallback(
    (e: React.MouseEvent<HTMLCanvasElement>) => {
      const canvas = waveformCanvasRef.current;
      const el = audioRef.current;
      if (!canvas || !el || durationSec <= 0) return;
      const rect = canvas.getBoundingClientRect();
      const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
      const nextTime = ratio * durationSec;
      el.currentTime = nextTime;
      setCurrentTimeSec(nextTime);
    },
    [durationSec]
  );

  const applyAspectRatioCropPreview = useCallback(
    (nextAr: ConversionOptions['aspectRatio'], cw?: number, ch?: number) => {
      const patch: Partial<ConversionOptions> = {
        aspectRatio: nextAr,
        ...(nextAr === 'custom'
          ? {
              customAspectWidth: cw ?? options.customAspectWidth ?? 16,
              customAspectHeight: ch ?? options.customAspectHeight ?? 10,
            }
          : {}),
      };
      const desired = resolveAspectRatioFloat(
        nextAr,
        patch.customAspectWidth ?? options.customAspectWidth,
        patch.customAspectHeight ?? options.customAspectHeight
      );
      if (desired && naturalW > 0 && naturalH > 0) {
        const curAr = naturalW / naturalH;
        let w = 1;
        let h = 1;
        if (curAr > desired) {
          w = desired / curAr;
        } else {
          h = curAr / desired;
        }
        patch.cropRect = sanitizeCropRect({
          x: (1 - w) / 2,
          y: (1 - h) / 2,
          w,
          h,
        });
      } else if (nextAr === 'original') {
        patch.cropRect = undefined;
      }
      onUpdateOptions(patch);
    },
    [naturalW, naturalH, options.customAspectWidth, options.customAspectHeight, onUpdateOptions]
  );

  const rotateVal = options.rotate || 0;
  const resizeModeVal: ImageResizeMode = options.resizeMode || 'contain';
  const upscaleModeVal: ImageUpscaleMode = options.upscaleMode || 'sharp';

  const inputCls =
    'w-full px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-[#2A303E] bg-white dark:bg-[#11141C] text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/40';
  const labelCls = 'block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1';

  const body = (
    <div
      className={
        variant === 'modal'
          ? 'w-full max-w-5xl max-h-[92vh] flex flex-col rounded-xl border border-slate-200 dark:border-[#2A303E] bg-white dark:bg-[#13161C] shadow-2xl overflow-hidden'
          : 'w-full rounded-xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#13161C] overflow-hidden'
      }
    >
      {/* Top Studio Header */}
      <div className="px-4 py-3 border-b border-slate-200 dark:border-[#232732] flex flex-wrap items-center justify-between gap-2 bg-slate-50 dark:bg-[#0F1218]">
        <div className="flex items-center gap-2.5 min-w-0">
          {mediaKind === 'audio' ? (
            <Waves className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
          ) : (
            <Crop className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
          )}
          <div className="min-w-0">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
              {mediaKind === 'audio'
                ? isId
                  ? 'Kanvas Gelombang Audio & Potong Rentang'
                  : 'Audio Waveform Canvas & Range Trim'
                : mediaKind === 'video'
                  ? isId
                    ? 'Kanvas Visual Video (Crop, Putar & Trim)'
                    : 'Visual Video Canvas (Crop, Rotate & Trim)'
                  : isId
                    ? 'Kanvas Visual Foto & Vektor (Crop, Putar & Resize)'
                    : 'Visual Photo & Vector Canvas (Crop, Rotate & Resize)'}
            </h3>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums truncate">
              {file.name}
              {mediaKind === 'image' && isVectorSource && svgViewBoxLabel
                ? ` · ${isId ? 'Vektor skalabel' : 'Scalable vector'} (viewBox ${svgViewBoxLabel})`
                : mediaKind !== 'audio'
                  ? ` · ${naturalW}×${naturalH} px`
                  : durationSec > 0
                    ? ` · ${formatMediaTimecode(durationSec)}`
                    : ''}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {mediaKind !== 'audio' && (
            <>
              <button
                type="button"
                onClick={() =>
                  onUpdateOptions({
                    rotate: (((rotateVal + 90) % 360) as 0 | 90 | 180 | 270),
                  })
                }
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium border border-slate-200 dark:border-[#2A303E] bg-white dark:bg-[#171B24] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#1F2430] whitespace-nowrap"
              >
                <RotateCw className="w-3.5 h-3.5" />
                {isId ? `Putar 90° (${rotateVal}°)` : `Rotate 90° (${rotateVal}°)`}
              </button>
              {hasActiveCrop && (
                <button
                  type="button"
                  onClick={() =>
                    onUpdateOptions({
                      cropRect: undefined,
                      aspectRatio: 'original',
                    })
                  }
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs font-medium border border-slate-200 dark:border-[#2A303E] text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#1F2430] whitespace-nowrap"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  {isId ? 'Reset Crop' : 'Reset Crop'}
                </button>
              )}
            </>
          )}

          {variant === 'modal' && onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label={isId ? 'Tutup Studio Visual' : 'Close Visual Studio'}
              className="p-1.5 rounded-md text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 hover:bg-slate-200/70 dark:hover:bg-[#232732]"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      {/* Main Split Workspace: Interactive Canvas Stage (Left) + Precision Controls (Right) */}
      <div className="flex-1 overflow-y-auto grid grid-cols-1 lg:grid-cols-12">
        {/* Left: Visual Interactive Canvas Stage */}
        <div className="lg:col-span-8 bg-[#0B0D12] p-4 sm:p-6 flex flex-col items-center justify-center min-h-[300px] sm:min-h-[380px] relative select-none">
          {/* IMAGE / SVG INTERACTIVE CROP STAGE */}
          {mediaKind === 'image' && objectUrl && (
            <div className="w-full flex flex-col items-center gap-3">
              <div
                ref={stageRef}
                className="relative inline-block max-w-full max-h-[52vh] overflow-hidden border border-slate-700/80 shadow-lg"
                style={{
                  backgroundImage:
                    'linear-gradient(45deg, #161b26 25%, transparent 25%), linear-gradient(-45deg, #161b26 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #161b26 75%), linear-gradient(-45deg, transparent 75%, #161b26 75%)',
                  backgroundSize: '16px 16px',
                  backgroundPosition: '0 0, 0 8px, 8px -8px, -8px 0px',
                }}
              >
                <img
                  src={objectUrl}
                  alt={file.name}
                  draggable={false}
                  onLoad={(e) => {
                    const img = e.currentTarget;
                    if (!isVectorSource && img.naturalWidth > 0 && img.naturalHeight > 0) {
                      setNaturalW(img.naturalWidth);
                      setNaturalH(img.naturalHeight);
                    }
                  }}
                  className="block max-w-full max-h-[52vh] object-contain pointer-events-none"
                  style={{
                    width:
                      isVectorSource || Math.max(naturalW, naturalH) < 280
                        ? `${Math.round(Math.min(440, Math.max(280, (naturalW / Math.max(1, naturalH)) * 320)))}px`
                        : undefined,
                    height:
                      isVectorSource || Math.max(naturalW, naturalH) < 280
                        ? `${Math.round(Math.min(360, Math.max(180, (naturalH / Math.max(1, naturalW)) * 320)))}px`
                        : undefined,
                    transform: rotateVal ? `rotate(${rotateVal}deg)` : undefined,
                    imageRendering: upscaleModeVal === 'pixel' && !isVectorSource ? 'pixelated' : 'auto',
                  }}
                />

                {/* Interactive Crop Overlay Box */}
                <div
                  data-testid="visual-crop-box"
                  onPointerDown={(e) => startCropDrag('move', e)}
                  className="absolute border-2 border-sky-400 cursor-move"
                  style={{
                    left: `${crop.x * 100}%`,
                    top: `${crop.y * 100}%`,
                    width: `${crop.w * 100}%`,
                    height: `${crop.h * 100}%`,
                    boxShadow: '0 0 0 9999px rgba(0, 0, 0, 0.52)',
                  }}
                >
                  {/* Rule-of-thirds guides */}
                  <div className="pointer-events-none absolute inset-0 grid grid-cols-3 grid-rows-3">
                    {Array.from({ length: 9 }).map((_, idx) => (
                      <div key={idx} className="border border-white/20" />
                    ))}
                  </div>

                  {/* 4 Corner Handles + 4 Edge Handles */}
                  {(
                    [
                      ['nw', '-top-1.5 -left-1.5 cursor-nwse-resize'],
                      ['ne', '-top-1.5 -right-1.5 cursor-nesw-resize'],
                      ['sw', '-bottom-1.5 -left-1.5 cursor-nesw-resize'],
                      ['se', '-bottom-1.5 -right-1.5 cursor-nwse-resize'],
                      ['n', '-top-1.5 left-1/2 -translate-x-1/2 cursor-ns-resize'],
                      ['s', '-bottom-1.5 left-1/2 -translate-x-1/2 cursor-ns-resize'],
                      ['w', 'top-1/2 -left-1.5 -translate-y-1/2 cursor-ew-resize'],
                      ['e', 'top-1/2 -right-1.5 -translate-y-1/2 cursor-ew-resize'],
                    ] as Array<[DragHandle, string]>
                  ).map(([hName, posCls]) => (
                    <button
                      key={hName}
                      type="button"
                      aria-label={`Resize crop ${hName}`}
                      onPointerDown={(e) => startCropDrag(hName, e)}
                      className={`absolute w-3.5 h-3.5 rounded-sm bg-white border-2 border-blue-600 shadow ${posCls}`}
                    />
                  ))}
                </div>
              </div>

              {/* Live Output Dimension Readout */}
              {liveImagePlan && (
                <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-xs font-mono tabular-nums text-slate-300">
                  <span>
                    {isId ? 'Sumber:' : 'Source:'}{' '}
                    {isVectorSource
                      ? `Vektor (${svgViewBoxLabel || `${naturalW}×${naturalH}`})`
                      : `${naturalW}×${naturalH} px`}
                  </span>
                  <span className="text-slate-500">→</span>
                  <span className="text-sky-300 font-semibold">
                    {isId ? 'Output:' : 'Output:'} {liveImagePlan.canvasW}×{liveImagePlan.canvasH} px
                  </span>
                  <span className="text-slate-400">
                    ·{' '}
                    {isVectorSource
                      ? isId
                        ? 'Render vektor tajam'
                        : 'Crisp vector render'
                      : liveImagePlan.isUpscale
                        ? `Upscale ${liveImagePlan.scaleFactor.toFixed(1)}×`
                        : liveImagePlan.isDownscale
                          ? 'Downscale'
                          : '1:1'}
                  </span>
                </div>
              )}
            </div>
          )}

          {/* VIDEO / GIF INTERACTIVE CROP & TIMELINE STAGE */}
          {mediaKind === 'video' && objectUrl && (
            <div className="w-full space-y-4">
              <div className="flex justify-center">
                <div
                  ref={stageRef}
                  className="relative inline-block max-w-full max-h-[44vh] overflow-hidden border border-slate-700/80"
                >
                  <video
                    ref={videoRef}
                    src={objectUrl}
                    muted={isMuted}
                    playsInline
                    onLoadedMetadata={(e) => {
                      const v = e.currentTarget;
                      if (v.videoWidth > 0 && v.videoHeight > 0) {
                        setNaturalW(v.videoWidth);
                        setNaturalH(v.videoHeight);
                      }
                      if (Number.isFinite(v.duration) && v.duration > 0) {
                        setDurationSec(v.duration);
                      }
                    }}
                    onTimeUpdate={(e) => {
                      const t = e.currentTarget.currentTime;
                      setCurrentTimeSec(t);
                      if (trimEnd > trimStart && t >= trimEnd && !e.currentTarget.paused) {
                        e.currentTarget.pause();
                        setIsPlaying(false);
                      }
                    }}
                    onEnded={() => setIsPlaying(false)}
                    className="block max-w-full max-h-[44vh] w-auto h-auto"
                    style={{
                      transform: rotateVal ? `rotate(${rotateVal}deg)` : undefined,
                    }}
                  />

                  {/* Video Crop Overlay Box */}
                  <div
                    data-testid="visual-crop-box"
                    onPointerDown={(e) => startCropDrag('move', e)}
                    className="absolute border-2 border-sky-400 cursor-move"
                    style={{
                      left: `${crop.x * 100}%`,
                      top: `${crop.y * 100}%`,
                      width: `${crop.w * 100}%`,
                      height: `${crop.h * 100}%`,
                      boxShadow: '0 0 0 9999px rgba(0, 0, 0, 0.45)',
                    }}
                  >
                    <div className="pointer-events-none absolute inset-0 grid grid-cols-3 grid-rows-3">
                      {Array.from({ length: 9 }).map((_, idx) => (
                        <div key={idx} className="border border-white/15" />
                      ))}
                    </div>
                    {(
                      [
                        ['nw', '-top-1.5 -left-1.5 cursor-nwse-resize'],
                        ['ne', '-top-1.5 -right-1.5 cursor-nesw-resize'],
                        ['sw', '-bottom-1.5 -left-1.5 cursor-nesw-resize'],
                        ['se', '-bottom-1.5 -right-1.5 cursor-nwse-resize'],
                      ] as Array<[DragHandle, string]>
                    ).map(([hName, posCls]) => (
                      <button
                        key={hName}
                        type="button"
                        aria-label={`Resize video crop ${hName}`}
                        onPointerDown={(e) => startCropDrag(hName, e)}
                        className={`absolute w-3.5 h-3.5 rounded-sm bg-white border-2 border-blue-600 shadow ${posCls}`}
                      />
                    ))}
                  </div>
                </div>
              </div>

              {/* Video Transport + Trim Range Controls */}
              <div className="bg-[#131722] border border-slate-800 rounded-lg p-3 space-y-2.5">
                <div className="flex items-center justify-between gap-2 text-xs text-slate-300 font-mono tabular-nums">
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={toggleMediaPlay}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-blue-600 hover:bg-blue-700 text-white font-sans font-medium whitespace-nowrap"
                    >
                      {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                      {isPlaying ? (isId ? 'Jeda' : 'Pause') : isId ? 'Putar' : 'Play'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setIsMuted((m) => !m)}
                      className="p-1.5 rounded border border-slate-700 text-slate-300 hover:bg-slate-800"
                      aria-label={isMuted ? 'Unmute' : 'Mute'}
                    >
                      {isMuted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
                    </button>
                    <span>
                      {formatMediaTimecode(currentTimeSec)} / {formatMediaTimecode(durationSec)}
                    </span>
                  </div>
                  <span className="text-sky-300">
                    {isId ? 'Rentang:' : 'Range:'} {formatMediaTimecode(trimStart)} – {formatMediaTimecode(trimEnd || durationSec)}
                  </span>
                </div>

                {durationSec > 0 && (
                  <div className="grid grid-cols-2 gap-3 text-[11px] text-slate-400">
                    <label className="space-y-1">
                      <span>{isId ? 'Titik Mulai (Trim Start)' : 'Trim Start'}</span>
                      <input
                        type="range"
                        min={0}
                        max={Math.max(0.2, durationSec - 0.2)}
                        step={0.05}
                        value={trimStart}
                        onChange={(e) => {
                          const v = Number(e.target.value);
                          commitTrimRange(v, Math.max(v + 0.2, trimEnd || durationSec));
                          if (videoRef.current) videoRef.current.currentTime = v;
                        }}
                        className="w-full accent-sky-400"
                      />
                    </label>
                    <label className="space-y-1">
                      <span>{isId ? 'Titik Selesai (Trim End)' : 'Trim End'}</span>
                      <input
                        type="range"
                        min={Math.min(durationSec, trimStart + 0.2)}
                        max={durationSec}
                        step={0.05}
                        value={trimEnd || durationSec}
                        onChange={(e) => {
                          const v = Number(e.target.value);
                          commitTrimRange(trimStart, v);
                        }}
                        className="w-full accent-sky-400"
                      />
                    </label>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* AUDIO INTERACTIVE WAVEFORM CANVAS STAGE */}
          {mediaKind === 'audio' && (
            <div className="w-full space-y-4">
              <audio
                ref={audioRef}
                src={objectUrl || undefined}
                muted={isMuted}
                onLoadedMetadata={(e) => {
                  const d = e.currentTarget.duration;
                  if (Number.isFinite(d) && d > 0) {
                    setDurationSec(d);
                  }
                }}
                onTimeUpdate={(e) => {
                  const t = e.currentTarget.currentTime;
                  setCurrentTimeSec(t);
                  if (trimEnd > trimStart && t >= trimEnd && !e.currentTarget.paused) {
                    e.currentTarget.pause();
                    setIsPlaying(false);
                  }
                }}
                onEnded={() => setIsPlaying(false)}
              />

              <div className="rounded-lg border border-slate-800 overflow-hidden bg-[#0B0D12]">
                <canvas
                  ref={waveformCanvasRef}
                  width={760}
                  height={200}
                  onClick={handleWaveformClick}
                  className="w-full h-44 sm:h-52 cursor-crosshair block"
                />
              </div>

              {loadingAudio && (
                <p className="text-xs text-center text-slate-400">
                  {isId ? 'Menganalisis gelombang suara secara lokal...' : 'Analyzing audio waveform locally...'}
                </p>
              )}

              <div className="bg-[#131722] border border-slate-800 rounded-lg p-3 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-300 font-mono tabular-nums">
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={toggleMediaPlay}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-blue-600 hover:bg-blue-700 text-white font-sans font-medium whitespace-nowrap"
                    >
                      {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                      {isPlaying ? (isId ? 'Jeda Audio' : 'Pause Audio') : isId ? 'Putar Audio' : 'Play Audio'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setIsMuted((m) => !m)}
                      className="p-1.5 rounded border border-slate-700 text-slate-300 hover:bg-slate-800"
                      aria-label={isMuted ? 'Unmute' : 'Mute'}
                    >
                      {isMuted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
                    </button>
                    <span>
                      {formatMediaTimecode(currentTimeSec)} / {formatMediaTimecode(durationSec)}
                    </span>
                  </div>

                  <div className="flex items-center gap-2">
                    <span className="text-sky-300">
                      <Scissors className="w-3.5 h-3.5 inline mr-1" />
                      {formatMediaTimecode(trimStart)} – {formatMediaTimecode(trimEnd || durationSec)}
                    </span>
                    {options.mediaSplitEnabled && (
                      <button
                        type="button"
                        onClick={() => commitTrimRange(0, durationSec || 60)}
                        className="text-[11px] font-sans text-slate-400 hover:text-slate-200 underline"
                      >
                        {isId ? 'Reset' : 'Reset'}
                      </button>
                    )}
                  </div>
                </div>

                {durationSec > 0 && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-[11px] text-slate-400">
                    <label className="space-y-1">
                      <span>
                        {isId ? 'Batas Awal Potongan:' : 'Start Trim:'}{' '}
                        <strong className="font-mono text-slate-200">{formatMediaTimecode(trimStart)}</strong>
                      </span>
                      <input
                        type="range"
                        min={0}
                        max={Math.max(0.2, durationSec - 0.2)}
                        step={0.05}
                        value={trimStart}
                        onChange={(e) => {
                          const v = Number(e.target.value);
                          commitTrimRange(v, Math.max(v + 0.2, trimEnd || durationSec));
                          if (audioRef.current) audioRef.current.currentTime = v;
                        }}
                        className="w-full accent-sky-400"
                      />
                    </label>
                    <label className="space-y-1">
                      <span>
                        {isId ? 'Batas Akhir Potongan:' : 'End Trim:'}{' '}
                        <strong className="font-mono text-slate-200">{formatMediaTimecode(trimEnd || durationSec)}</strong>
                      </span>
                      <input
                        type="range"
                        min={Math.min(durationSec, trimStart + 0.2)}
                        max={durationSec}
                        step={0.05}
                        value={trimEnd || durationSec}
                        onChange={(e) => {
                          const v = Number(e.target.value);
                          commitTrimRange(trimStart, v);
                        }}
                        className="w-full accent-sky-400"
                      />
                    </label>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Right: Precision Dimensions, Fit Mode, Scale Quality & Presets Inspector */}
        <div className="lg:col-span-4 border-t lg:border-t-0 lg:border-l border-slate-200 dark:border-[#232732] p-4 space-y-4 bg-white dark:bg-[#13161C]">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-slate-100">
            <Sliders className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
            <span>
              {mediaKind === 'audio'
                ? isId
                  ? 'Pengaturan Audio & Potong'
                  : 'Audio & Trim Controls'
                : isId
                  ? 'Dimensi, Rasio & Kualitas Skala'
                  : 'Dimensions, Aspect & Scale Quality'}
            </span>
          </div>

          {mediaKind === 'image' && (
            <>
              {/* Quick Size Presets */}
              <div>
                <span className={labelCls}>
                  {isId ? 'Preset Ukuran Cepat (Upscale / Downscale)' : 'Quick Size Presets (Upscale / Downscale)'}
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {QUICK_IMAGE_SIZE_PRESETS.map((preset) => {
                    const active = options.maxWidth === preset.width && options.maxHeight === preset.height;
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        title={preset.hint[lang]}
                        onClick={() =>
                          onUpdateOptions({
                            maxWidth: preset.width,
                            maxHeight: preset.height,
                            resizeMode: options.resizeMode || preset.recommendedMode,
                          })
                        }
                        className={`px-2 py-1 rounded text-[11px] font-mono tabular-nums border transition-colors whitespace-nowrap ${
                          active
                            ? 'bg-blue-600 border-blue-600 text-white'
                            : 'bg-slate-50 dark:bg-[#181C26] border-slate-200 dark:border-[#2A303E] text-slate-700 dark:text-slate-200 hover:border-blue-400'
                        }`}
                      >
                        {preset.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Width & Height Inputs */}
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className={labelCls} htmlFor="studio-w">
                    {isId ? 'Lebar Target (px)' : 'Target Width (px)'}
                  </label>
                  <input
                    id="studio-w"
                    type="number"
                    min={16}
                    max={12000}
                    placeholder={isId ? 'Otomatis' : 'Auto'}
                    value={options.maxWidth || ''}
                    onChange={(e) =>
                      onUpdateOptions({
                        maxWidth: e.target.value ? Number(e.target.value) : undefined,
                      })
                    }
                    className={inputCls}
                  />
                </div>
                <div>
                  <label className={labelCls} htmlFor="studio-h">
                    {isId ? 'Tinggi Target (px)' : 'Target Height (px)'}
                  </label>
                  <input
                    id="studio-h"
                    type="number"
                    min={16}
                    max={12000}
                    placeholder={isId ? 'Otomatis' : 'Auto'}
                    value={options.maxHeight || ''}
                    onChange={(e) =>
                      onUpdateOptions({
                        maxHeight: e.target.value ? Number(e.target.value) : undefined,
                      })
                    }
                    className={inputCls}
                  />
                </div>
              </div>

              {/* Resize Mode */}
              <div>
                <label className={labelCls} htmlFor="studio-fit">
                  {isId ? 'Mode Penyesuaian Ukuran' : 'Resize Fit Mode'}
                </label>
                <select
                  id="studio-fit"
                  value={resizeModeVal}
                  onChange={(e) => onUpdateOptions({ resizeMode: e.target.value as ImageResizeMode })}
                  className={inputCls}
                >
                  <option value="contain">
                    {isId ? 'Proporsional (Fit · Tanpa Potong)' : 'Proportional (Fit · No Crop)'}
                  </option>
                  <option value="cover">
                    {isId ? 'Potong Tepat (Cover · Penuh W×H)' : 'Exact Crop (Cover · Fill W×H)'}
                  </option>
                  <option value="pad">
                    {isId ? 'Kanvas Tepat + Latar (Exact Pad)' : 'Exact Canvas + Padding (Pad)'}
                  </option>
                  <option value="stretch">
                    {isId ? 'Regangkan Tepat (Stretch)' : 'Exact Stretch (Stretch)'}
                  </option>
                </select>
              </div>

              {/* Upscale Quality Mode */}
              <div>
                <label className={labelCls} htmlFor="studio-upscale">
                  {isId ? 'Metode Skala & Ketajaman' : 'Scaling & Sharpness Method'}
                </label>
                <select
                  id="studio-upscale"
                  value={upscaleModeVal}
                  onChange={(e) => onUpdateOptions({ upscaleMode: e.target.value as ImageUpscaleMode })}
                  className={inputCls}
                >
                  <option value="sharp">
                    {isId ? 'Tajam Bertahap + Unsharp (Disarankan)' : 'Stepped Sharp + Unsharp (Recommended)'}
                  </option>
                  <option value="smooth">
                    {isId ? 'Halus / Foto (Bicubic / Lanczos)' : 'Smooth / Photo (Bicubic / Lanczos)'}
                  </option>
                  <option value="pixel">
                    {isId ? 'Pixel-Art / QR (Nearest-Neighbor)' : 'Pixel-Art / QR (Nearest-Neighbor)'}
                  </option>
                </select>
              </div>
            </>
          )}

          {/* Video Resolution & Fit Mode */}
          {mediaKind === 'video' && (
            <>
              <div>
                <label className={labelCls} htmlFor="studio-vres">
                  {isId ? 'Resolusi Video Target' : 'Target Video Resolution'}
                </label>
                <select
                  id="studio-vres"
                  value={options.resolution || 'original'}
                  onChange={(e) =>
                    onUpdateOptions({
                      resolution: e.target.value as ConversionOptions['resolution'],
                    })
                  }
                  className={inputCls}
                >
                  <option value="original">{isId ? 'Asli (Original)' : 'Original'}</option>
                  <option value="2160p">4K (2160p · Upscale / Downscale)</option>
                  <option value="1440p">2K (1440p)</option>
                  <option value="1080p">Full HD (1080p)</option>
                  <option value="720p">HD (720p)</option>
                  <option value="480p">SD (480p)</option>
                  <option value="360p">360p</option>
                  <option value="240p">240p</option>
                  <option value="144p">144p</option>
                  <option value="custom">{isId ? 'Kustom (Lebar × Tinggi px)' : 'Custom (Width × Height px)'}</option>
                </select>
              </div>

              {options.resolution === 'custom' && (
                <div className="space-y-2">
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className={labelCls} htmlFor="studio-vw">
                        {isId ? 'Lebar (px)' : 'Width (px)'}
                      </label>
                      <input
                        id="studio-vw"
                        type="number"
                        min={32}
                        max={7680}
                        step={2}
                        placeholder="1920"
                        value={options.videoCustomWidth || ''}
                        onChange={(e) =>
                          onUpdateOptions({
                            videoCustomWidth: e.target.value ? Number(e.target.value) : undefined,
                          })
                        }
                        className={inputCls}
                      />
                    </div>
                    <div>
                      <label className={labelCls} htmlFor="studio-vh">
                        {isId ? 'Tinggi (px)' : 'Height (px)'}
                      </label>
                      <input
                        id="studio-vh"
                        type="number"
                        min={32}
                        max={4320}
                        step={2}
                        placeholder="1080"
                        value={options.videoCustomHeight || ''}
                        onChange={(e) =>
                          onUpdateOptions({
                            videoCustomHeight: e.target.value ? Number(e.target.value) : undefined,
                          })
                        }
                        className={inputCls}
                      />
                    </div>
                  </div>
                  <div>
                    <label className={labelCls} htmlFor="studio-vfit">
                      {isId ? 'Mode Fit Kustom' : 'Custom Fit Mode'}
                    </label>
                    <select
                      id="studio-vfit"
                      value={resizeModeVal}
                      onChange={(e) => onUpdateOptions({ resizeMode: e.target.value as ImageResizeMode })}
                      className={inputCls}
                    >
                      <option value="contain">{isId ? 'Proporsional (Fit)' : 'Proportional (Fit)'}</option>
                      <option value="cover">{isId ? 'Potong Tepat (Cover)' : 'Exact Crop (Cover)'}</option>
                      <option value="pad">{isId ? 'Kanvas + Letterbox (Pad)' : 'Canvas + Letterbox (Pad)'}</option>
                      <option value="stretch">{isId ? 'Regangkan (Stretch)' : 'Stretch'}</option>
                    </select>
                  </div>
                </div>
              )}
            </>
          )}

          {/* Shared Aspect Ratio Selector (Built-in + Custom W:H) for Image & Video */}
          {mediaKind !== 'audio' && (
            <div className="space-y-2">
              <label className={labelCls} htmlFor="studio-ar">
                {isId ? 'Kunci Rasio Aspek Crop' : 'Lock Crop Aspect Ratio'}
              </label>
              <select
                id="studio-ar"
                value={options.aspectRatio || 'original'}
                onChange={(e) =>
                  applyAspectRatioCropPreview(e.target.value as ConversionOptions['aspectRatio'])
                }
                className={inputCls}
              >
                <option value="original">{isId ? 'Bebas / Asli' : 'Free / Original'}</option>
                <option value="1:1">1:1 (Square / Icon)</option>
                <option value="16:9">16:9 (Widescreen)</option>
                <option value="9:16">9:16 (Vertical / Reels / TikTok)</option>
                <option value="4:3">4:3 (Classic)</option>
                <option value="3:4">3:4 (Portrait)</option>
                <option value="3:2">3:2 (Photo)</option>
                <option value="4:5">4:5 (Feed Portrait)</option>
                <option value="21:9">21:9 (Ultrawide)</option>
                <option value="custom">{isId ? 'Rasio Kustom (W : H)' : 'Custom Ratio (W : H)'}</option>
              </select>

              {options.aspectRatio === 'custom' && (
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className={labelCls} htmlFor="studio-ar-w">
                      {isId ? 'Rasio Lebar' : 'Ratio W'}
                    </label>
                    <input
                      id="studio-ar-w"
                      type="number"
                      min={1}
                      max={999}
                      value={options.customAspectWidth ?? 16}
                      onChange={(e) => {
                        const val = Math.max(1, Number(e.target.value) || 1);
                        applyAspectRatioCropPreview('custom', val, options.customAspectHeight ?? 10);
                      }}
                      className={inputCls}
                    />
                  </div>
                  <div>
                    <label className={labelCls} htmlFor="studio-ar-h">
                      {isId ? 'Rasio Tinggi' : 'Ratio H'}
                    </label>
                    <input
                      id="studio-ar-h"
                      type="number"
                      min={1}
                      max={999}
                      value={options.customAspectHeight ?? 10}
                      onChange={(e) => {
                        const val = Math.max(1, Number(e.target.value) || 1);
                        applyAspectRatioCropPreview('custom', options.customAspectWidth ?? 16, val);
                      }}
                      className={inputCls}
                    />
                  </div>
                </div>
              )}

              {/* Background fill color for Pad or JPG/BMP */}
              {(mediaKind === 'image' && (resizeModeVal === 'pad' || ['jpg', 'jpeg', 'bmp'].includes(targetExt.toLowerCase()))) && (
                <div className="flex items-center justify-between pt-1">
                  <span className="text-[11px] text-slate-600 dark:text-slate-400">
                    {isId ? 'Warna Latar Kanvas / JPG' : 'Canvas / JPG Background'}
                  </span>
                  <div className="flex items-center gap-2">
                    <input
                      type="color"
                      value={options.backgroundHex || '#ffffff'}
                      onChange={(e) => onUpdateOptions({ backgroundHex: e.target.value })}
                      className="w-6 h-6 rounded border border-slate-300 dark:border-slate-700 cursor-pointer"
                    />
                    <span className="text-[11px] font-mono text-slate-500">
                      {options.backgroundHex || '#ffffff'}
                    </span>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Audio Channels & Range Text Input */}
          {mediaKind === 'audio' && (
            <div className="space-y-3">
              <div>
                <label className={labelCls} htmlFor="studio-audio-ch">
                  {isId ? 'Kanal Audio' : 'Audio Channels'}
                </label>
                <select
                  id="studio-audio-ch"
                  value={options.audioChannels || (options.mono ? 'mono' : 'original')}
                  onChange={(e) => {
                    const v = e.target.value as 'original' | 'stereo' | 'mono';
                    onUpdateOptions({ audioChannels: v, mono: v === 'mono' });
                  }}
                  className={inputCls}
                >
                  <option value="original">{isId ? 'Asli (Original)' : 'Original'}</option>
                  <option value="stereo">Stereo (2 ch)</option>
                  <option value="mono">Mono (1 ch)</option>
                </select>
              </div>
              <div>
                <label className={labelCls} htmlFor="studio-audio-range">
                  {isId ? 'Rentang Potong (MM:SS.cc - MM:SS.cc)' : 'Trim Range (MM:SS.cc - MM:SS.cc)'}
                </label>
                <input
                  id="studio-audio-range"
                  type="text"
                  placeholder="00:00.00 - 00:30.00"
                  value={options.mediaSplitRanges || ''}
                  onChange={(e) => {
                    const txt = e.target.value;
                    onUpdateOptions({
                      mediaSplitEnabled: txt.trim().length > 0,
                      mediaSplitMode: 'ranges',
                      mediaSplitRanges: txt || undefined,
                    });
                  }}
                  className={inputCls}
                />
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                {isId
                  ? 'Klik langsung di atas gelombang suara untuk memindahkan posisi putar, atau geser slider Awal & Akhir untuk memotong audio.'
                  : 'Click directly on the waveform to seek playback, or drag Start & End sliders to trim the audio range.'}
              </p>
            </div>
          )}

          {/* Summary note */}
          <p className="text-[11px] text-slate-500 dark:text-slate-400 pt-2 border-t border-slate-100 dark:border-[#232732]">
            {isId
              ? 'Pemrosesan kanvas berjalan 100% lokal di browser (0 byte keluar ke server).'
              : 'Canvas processing runs 100% locally in your browser (0 bytes sent to server).'}
          </p>
        </div>
      </div>

      {/* Footer Action Bar */}
      <div className="px-4 py-3 border-t border-slate-200 dark:border-[#232732] bg-slate-50 dark:bg-[#0F1218] flex flex-wrap items-center justify-between gap-2">
        <div className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
          {hasActiveCrop && mediaKind !== 'audio'
            ? `${isId ? 'Crop aktif' : 'Crop active'}: ${Math.round(crop.w * 100)}% × ${Math.round(crop.h * 100)}%`
            : mediaKind === 'audio' && options.mediaSplitEnabled
              ? `${isId ? 'Potong aktif' : 'Trim active'}: ${options.mediaSplitRanges}`
              : isId
                ? 'Perubahan otomatis tersimpan ke opsi berkas.'
                : 'Changes are automatically saved to file options.'}
        </div>
        <div className="flex items-center gap-2">
          {footerAction}
          {variant === 'modal' && onClose && (
            <button
              type="button"
              onClick={onClose}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md text-xs font-semibold bg-blue-600 hover:bg-blue-700 text-white whitespace-nowrap"
            >
              <Check className="w-3.5 h-3.5" />
              {isId ? 'Selesai & Terapkan' : 'Done & Apply'}
            </button>
          )}
        </div>
      </div>
    </div>
  );

  if (variant === 'modal') {
    return (
      <div
        role="dialog"
        aria-modal="true"
        aria-label={isId ? 'Studio Kanvas Visual' : 'Visual Media Studio'}
        onClick={(e) => {
          if (e.target === e.currentTarget && onClose) onClose();
        }}
        className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5"
      >
        {body}
      </div>
    );
  }

  return body;
};

/**
 * Compact corner button mounted on small preview thumbnails to launch the full Visual Studio modal.
 */
export const PreviewExpandCornerButton: React.FC<{
  lang: Language;
  onClick: () => void;
  testId?: string;
}> = ({ lang, onClick, testId }) => (
  <button
    type="button"
    data-testid={testId}
    onClick={(e) => {
      e.stopPropagation();
      onClick();
    }}
    title={lang === 'id' ? 'Perbesar & Edit Kanvas Visual' : 'Expand & Edit Visual Canvas'}
    aria-label={lang === 'id' ? 'Perbesar & Edit Kanvas Visual' : 'Expand & Edit Visual Canvas'}
    className="absolute top-1 right-1 z-10 inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-slate-950/80 hover:bg-blue-600 text-white text-[10px] font-medium shadow-sm transition-colors backdrop-blur-xs whitespace-nowrap"
  >
    <Maximize2 className="w-2.5 h-2.5" />
    <span>{lang === 'id' ? 'Preview' : 'Preview'}</span>
  </button>
);
