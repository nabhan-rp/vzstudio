import React, { useEffect, useState } from 'react';
import {
  Camera,
  Crop,
  Film,
  FileArchive,
  FileSpreadsheet,
  FileText,
  Image as ImageIcon,
  Lock,
  Music,
  RefreshCw,
  RotateCw,
  ScanText,
  Sliders,
} from 'lucide-react';
import type {
  ConversionOptions,
  ConversionQueueItem,
  ImageResizeMode,
  ImageUpscaleMode,
  Language,
  OcrLanguageCode,
} from '../types/converter';
import {
  resolvePdfDimensionsPt,
  type AdvancedOptionsCapabilities,
  type AudioCodecOption,
  type PdfCustomUnit,
  type VideoCodecOption,
  type VideoSlowMotionMode,
} from '../utils/advancedOptionsMatrix';
import { captureLightweightMediaThumbnail, type LightweightThumbnailResult } from '../utils/browserMediaEngine';
import {
  LARGE_VIDEO_THUMBNAIL_DEFER_BYTES,
  resolveAdaptiveUploadProfile,
} from '../utils/r2MultipartAndStream';
import { computeImageResizePlan, QUICK_IMAGE_SIZE_PRESETS } from '../utils/resizeGeometry';
import { PreviewExpandCornerButton } from './VisualMediaStudio';

interface FileAdvancedOptionsPanelProps {
  item: ConversionQueueItem;
  lang: Language;
  capabilities: AdvancedOptionsCapabilities;
  onUpdateOptions: (id: string, patch: Partial<ConversionOptions>) => void;
  onOpenVisualStudio?: (item: ConversionQueueItem) => void;
  onReconvertItem?: (id: string) => void;
}

const VIDEO_CODEC_LABELS: Record<VideoCodecOption, string> = {
  auto: 'Otomatis (Rekomendasi)',
  h264: 'H.264 / AVC (Kompatibel Luas)',
  h265: 'H.265 / HEVC (Hemat Ukuran)',
  mpeg4: 'MPEG-4 (DivX / Legacy)',
  mpeg2: 'MPEG-2 (DVD / Broadcast)',
  vp9: 'VP9 (WebM Modern)',
  vp8: 'VP8 (WebM Klasik)',
  av1: 'AV1 (Kompresi Maksimal)',
  copy: 'Stream Copy (Tanpa Re-encode)',
};

const AUDIO_CODEC_LABELS: Record<AudioCodecOption, string> = {
  auto: 'Otomatis',
  aac: 'AAC',
  mp3: 'MP3 (LAME)',
  opus: 'Opus',
  flac: 'FLAC (Lossless)',
  pcm: 'PCM (WAV Uncompressed)',
  ac3: 'AC3 (Dolby)',
  vorbis: 'Vorbis (OGG)',
  copy: 'Stream Copy',
};

const inputCls =
  'w-full px-2.5 py-1.5 text-xs rounded-md bg-white dark:bg-[#13161C] border border-gray-300 dark:border-gray-700 text-gray-900 dark:text-gray-100 focus:outline-none focus:ring-2 focus:ring-blue-500/40';

const labelCls = 'block text-[11px] font-medium text-gray-600 dark:text-gray-400 mb-1';

export const FileAdvancedOptionsPanel: React.FC<FileAdvancedOptionsPanelProps> = ({
  item,
  lang,
  capabilities,
  onUpdateOptions,
  onOpenVisualStudio,
  onReconvertItem,
}) => {
  const isId = lang === 'id';
  const opts = item.options || {};
  const [thumb, setThumb] = useState<LightweightThumbnailResult | null>(null);
  const [thumbLoading, setThumbLoading] = useState(false);
  const [thumbFailed, setThumbFailed] = useState(false);

  const isVideoSource = [
    'mp4', 'mov', 'mkv', 'webm', 'avi', 'm4v', '3gp', 'flv', 'wmv',
    'ts', 'mts', 'm2ts', 'vob', 'ogv', 'mpeg', 'mpg', 'rmvb', 'asf',
  ].includes(item.sourceExt.toLowerCase());
  const adaptiveProfile = resolveAdaptiveUploadProfile();
  const deferLargeVideoThumb = Boolean(
    adaptiveProfile.deferLargeVideoThumbnail &&
      isVideoSource &&
      item.file.size > LARGE_VIDEO_THUMBNAIL_DEFER_BYTES
  );

  const loadThumbnail = async () => {
    if (!capabilities.supportsThumbnailPreview) return;
    setThumbLoading(true);
    setThumbFailed(false);
    try {
      const captured = await captureLightweightMediaThumbnail(item.file, item.sourceExt);
      if (captured) {
        setThumb(captured);
      } else {
        setThumbFailed(true);
      }
    } catch {
      setThumbFailed(true);
    } finally {
      setThumbLoading(false);
    }
  };

  // Lazily capture 1 lightweight 240px frame when expanded — deferred on large videos on low-end/mobile devices
  useEffect(() => {
    let active = true;
    if (!capabilities.supportsThumbnailPreview || thumb || thumbFailed || deferLargeVideoThumb) return;
    setThumbLoading(true);
    captureLightweightMediaThumbnail(item.file, item.sourceExt)
      .then((res) => {
        if (!active) return;
        if (res) setThumb(res);
        else setThumbFailed(true);
      })
      .catch(() => {
        if (active) setThumbFailed(true);
      })
      .finally(() => {
        if (active) setThumbLoading(false);
      });
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item.id, capabilities.supportsThumbnailPreview, deferLargeVideoThumb]);

  const rotationPreviewStyle: React.CSSProperties =
    opts.rotate
      ? { transform: `rotate(${opts.rotate}deg)` }
      : {};

  const groupHeading = () => {
    switch (capabilities.group) {
      case 'video':
        return {
          icon: <Film className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />,
          title: isId
            ? `Opsi Lanjutan Video (.${item.targetExt.toUpperCase()})`
            : `Video Advanced Options (.${item.targetExt.toUpperCase()})`,
        };
      case 'audio':
        return {
          icon: <Music className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />,
          title: isId
            ? `Opsi Lanjutan Audio (.${item.targetExt.toUpperCase()})`
            : `Audio Advanced Options (.${item.targetExt.toUpperCase()})`,
        };
      case 'image':
        return {
          icon: <ImageIcon className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />,
          title: isId
            ? `Opsi Lanjutan Foto & Gambar (.${item.targetExt.toUpperCase()})`
            : `Photo & Image Advanced Options (.${item.targetExt.toUpperCase()})`,
        };
      case 'pdf':
        return {
          icon: <FileText className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />,
          title: isId
            ? 'Opsi Lanjutan PDF (Kompresi, Ukuran, Kunci & Metadata)'
            : 'PDF Advanced Options (Compress, Page Size, Lock & Metadata)',
        };
      case 'spreadsheet':
        return {
          icon: <FileSpreadsheet className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />,
          title: isId
            ? `Opsi Data & Spreadsheet (.${item.targetExt.toUpperCase()})`
            : `Spreadsheet & Data Options (.${item.targetExt.toUpperCase()})`,
        };
      case 'office':
        return {
          icon: <FileText className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />,
          title: isId
            ? `Opsi & Metadata Dokumen Office (.${item.targetExt.toUpperCase()})`
            : `Office Document Metadata & Options (.${item.targetExt.toUpperCase()})`,
        };
      case 'archive':
        return {
          icon: <FileArchive className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />,
          title: isId
            ? `Opsi Kompresi Arsip (.${item.targetExt.toUpperCase()})`
            : `Archive Compression Options (.${item.targetExt.toUpperCase()})`,
        };
      default:
        return {
          icon: <Sliders className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />,
          title: isId
            ? `Opsi Lanjutan (.${item.targetExt.toUpperCase()})`
            : `Advanced Options (.${item.targetExt.toUpperCase()})`,
        };
    }
  };

  const heading = groupHeading();

  return (
    <div
      className="mt-3 p-3.5 rounded-lg bg-gray-50 dark:bg-[#0D1016] border border-gray-200 dark:border-gray-800 space-y-3.5"
      data-testid={`advanced-options-panel-${item.id}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-gray-200 dark:border-gray-800">
        <div className="flex items-center gap-2 text-xs font-semibold text-gray-800 dark:text-gray-200">
          {heading.icon}
          <span>{heading.title}</span>
        </div>
        <button
          type="button"
          onClick={() => onUpdateOptions(item.id, {
            videoCodec: undefined,
            videoBitrate: undefined,
            videoCrf: undefined,
            videoFps: undefined,
            videoSlowMotion: undefined,
            resolution: undefined,
            videoCustomWidth: undefined,
            videoCustomHeight: undefined,
            videoScaleFilter: undefined,
            videoSharpen: undefined,
            mediaSplitEnabled: undefined,
            mediaSplitMode: undefined,
            mediaSplitRanges: undefined,
            mediaSplitParts: undefined,
            mediaSplitDurationSec: undefined,
            mediaSplitBundleZip: undefined,
            aspectRatio: undefined,
            customAspectWidth: undefined,
            customAspectHeight: undefined,
            cropRect: undefined,
            rotate: undefined,
            audioCodec: undefined,
            audioBitrate: undefined,
            audioCompressionLevel: undefined,
            sampleRate: undefined,
            audioChannels: undefined,
            mono: undefined,
            quality: undefined,
            maxWidth: undefined,
            maxHeight: undefined,
            resizeMode: undefined,
            upscaleMode: undefined,
            stripMetadata: undefined,
            stripGpsOnly: undefined,
            exifArtist: undefined,
            exifCopyright: undefined,
            exifDescription: undefined,
            exifSoftware: undefined,
            exifDateTime: undefined,
            exifGpsLat: undefined,
            exifGpsLng: undefined,
            exifLocationName: undefined,
            metaTitle: undefined,
            metaArtist: undefined,
            metaAlbum: undefined,
            metaYear: undefined,
            metaGenre: undefined,
            metaComment: undefined,
            metaTrack: undefined,
            metaCopyright: undefined,
            metaComposer: undefined,
            metaLanguage: undefined,
            pdfCompression: undefined,
            pageSize: undefined,
            pdfCustomWidth: undefined,
            pdfCustomHeight: undefined,
            pdfCustomUnit: undefined,
            pageOrientation: undefined,
            pdfUserPassword: undefined,
            pdfOwnerPassword: undefined,
            pdfLockAll: undefined,
            pdfAllowPrint: undefined,
            pdfAllowModify: undefined,
            pdfAllowCopy: undefined,
            pdfUnlockPassword: undefined,
            pdfTitle: undefined,
            pdfAuthor: undefined,
            pdfSubject: undefined,
            pdfKeywords: undefined,
            pdfCreator: undefined,
            pdfProducer: undefined,
            docTitle: undefined,
            docAuthor: undefined,
            docSubject: undefined,
            docKeywords: undefined,
            docCompany: undefined,
            docDescription: undefined,
            archiveCompressionLevel: undefined,
            ebookTitle: undefined,
            ebookAuthor: undefined,
            ebookLanguage: undefined,
            ebookPublisher: undefined,
            ebookIsbn: undefined,
            ebookDescription: undefined,
          })}
          className="text-[11px] font-medium text-gray-500 hover:text-gray-800 dark:text-gray-400 dark:hover:text-gray-200 inline-flex items-center gap-1"
        >
          <RefreshCw className="w-3 h-3" />
          {isId ? 'Reset Default' : 'Reset Defaults'}
        </button>
      </div>

      {/* Dirty-Options Notice & One-Click Re-Convert CTA when editing an already-completed item */}
      {item.optionsDirty && (item.status === 'completed' || item.status === 'offloaded') && onReconvertItem && (
        <div
          data-testid={`reconvert-banner-${item.id}`}
          className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-md border border-amber-300/80 dark:border-amber-500/40 bg-amber-50 dark:bg-amber-500/10 text-xs text-amber-900 dark:text-amber-200"
        >
          <span>
            {isId
              ? 'Opsi ukuran/tampilan berubah setelah konversi terakhir. Klik Konversi Ulang agar hasil unduhan memakai pengaturan terbaru.'
              : 'Resize/display options changed after the last run. Click Re-convert to update the downloadable output.'}
          </span>
          <button
            type="button"
            data-testid={`panel-reconvert-btn-${item.id}`}
            onClick={() => onReconvertItem(item.id)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold whitespace-nowrap cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            {isId ? 'Konversi Ulang' : 'Re-convert'}
          </button>
        </div>
      )}

      {/* Lightweight single-frame / waveform preview + Corner Expand to Visual Canvas Studio */}
      {capabilities.supportsThumbnailPreview && (
        <div className="flex flex-wrap sm:flex-nowrap items-center gap-3 p-2.5 rounded-md bg-white dark:bg-[#13161C] border border-gray-200 dark:border-gray-800">
          <div className="relative w-28 h-16 shrink-0 rounded bg-gray-100 dark:bg-[#0B0D12] border border-gray-200 dark:border-gray-800 overflow-hidden flex items-center justify-center group">
            {thumb ? (
              <img
                src={thumb.dataUrl}
                alt={item.file.name}
                style={thumb.isAudio ? undefined : rotationPreviewStyle}
                className="max-w-full max-h-full object-contain transition-transform duration-150"
              />
            ) : (
              <Camera className="w-4 h-4 text-gray-400" />
            )}
            {onOpenVisualStudio ? (
              <PreviewExpandCornerButton
                lang={lang}
                testId={`expand-visual-studio-${item.id}`}
                onClick={() => onOpenVisualStudio(item)}
              />
            ) : null}
          </div>
          <div className="min-w-0 flex-1 text-xs">
            <div className="font-medium text-gray-800 dark:text-gray-200 flex flex-wrap items-center gap-x-2 gap-y-0.5">
              <span>
                {thumb?.isAudio
                  ? isId
                    ? 'Pratinjau Gelombang Audio'
                    : 'Audio Waveform Preview'
                  : thumb?.isVector
                    ? isId
                      ? 'Pratinjau Vektor Skalabel'
                      : 'Scalable Vector Preview'
                    : isId
                      ? 'Pratinjau Frame Ringan'
                      : 'Lightweight Frame Preview'}
              </span>
              {opts.rotate ? (
                <span className="text-[11px] font-mono text-blue-600 dark:text-blue-400">
                  {opts.rotate}°
                </span>
              ) : null}
              {opts.aspectRatio && opts.aspectRatio !== 'original' ? (
                <span className="text-[11px] font-mono text-gray-500 dark:text-gray-400">
                  · {opts.aspectRatio === 'custom' && opts.customAspectWidth && opts.customAspectHeight
                    ? `${opts.customAspectWidth}:${opts.customAspectHeight}`
                    : opts.aspectRatio}
                </span>
              ) : null}
              {opts.cropRect ? (
                <span className="text-[11px] font-mono text-blue-600 dark:text-blue-400">
                  · Crop {Math.round(opts.cropRect.w * 100)}%×{Math.round(opts.cropRect.h * 100)}%
                </span>
              ) : null}
            </div>
            <p className="text-[11px] text-gray-500 dark:text-gray-400 mt-0.5 font-mono tabular-nums">
              {thumbLoading
                ? isId
                  ? 'Memuat pratinjau ringan...'
                  : 'Loading lightweight preview...'
                : thumb
                  ? thumb.isVector
                    ? `${isId ? 'Vektor ∞' : 'Vector ∞'} (viewBox ${thumb.viewBoxLabel || `${thumb.width}×${thumb.height}`}) · ${isId ? 'Bebas diperbesar tanpa blur' : 'Lossless upscale to any px'}`
                    : thumb.isAudio
                      ? `${
                          typeof thumb.durationSec === 'number'
                            ? `${Math.floor(thumb.durationSec / 60)}m ${Math.round(thumb.durationSec % 60)}s · `
                            : ''
                        }${isId ? 'Gelombang audio lokal (klik Preview untuk kanvas & trim)' : 'Local audio waveform (click Preview for canvas & trim)'}`
                      : `${thumb.width} × ${thumb.height} px${
                          typeof thumb.durationSec === 'number'
                            ? ` · ${Math.floor(thumb.durationSec / 60)}m ${Math.round(thumb.durationSec % 60)}s`
                            : ''
                        } · ${isId ? 'Mode ringan' : 'Lightweight mode'}`
                  : deferLargeVideoThumb && !thumbFailed
                    ? isId
                      ? 'Mode hemat memori aktif untuk video besar (> 48 MB). Klik tombol di samping untuk mengambil 1 cuplikan frame.'
                      : 'Memory-saver active for large videos (> 48 MB). Click the button to capture 1 frame preview.'
                    : isId
                      ? 'Pratinjau codec sumber tidak didukung oleh browser, konversi tetap berjalan di server.'
                      : 'Source codec preview not decoded by browser; server conversion still works normally.'}
            </p>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {onOpenVisualStudio && (
              <button
                type="button"
                onClick={() => onOpenVisualStudio(item)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-medium rounded border border-blue-200 dark:border-blue-500/40 bg-blue-50/70 dark:bg-blue-500/10 text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-500/20 cursor-pointer whitespace-nowrap"
              >
                <Crop className="w-3 h-3" />
                {isId ? 'Edit di Kanvas' : 'Edit Canvas'}
              </button>
            )}
            {!thumb && !thumbLoading && (
              <button
                type="button"
                onClick={() => void loadThumbnail()}
                className="shrink-0 px-2.5 py-1.5 text-[11px] font-medium rounded border border-gray-300 dark:border-gray-700 text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800 cursor-pointer whitespace-nowrap"
              >
                {deferLargeVideoThumb && !thumbFailed
                  ? isId
                    ? 'Muat Frame'
                    : 'Load Frame'
                  : isId
                    ? 'Ambil Frame'
                    : 'Capture Frame'}
              </button>
            )}
          </div>
        </div>
      )}

      {/* 1. VIDEO CONTROLS */}
      {capabilities.group === 'video' && (
        <div className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {capabilities.videoCodecs.length > 0 && (
              <div>
                <label className={labelCls} htmlFor={`vcodec-${item.id}`}>
                  {isId ? 'Codec Video' : 'Video Codec'}
                </label>
                <select
                  id={`vcodec-${item.id}`}
                  aria-label={isId ? 'Codec Video' : 'Video Codec'}
                  value={opts.videoCodec || 'auto'}
                  onChange={(e) =>
                    onUpdateOptions(item.id, {
                      videoCodec: e.target.value as ConversionOptions['videoCodec'],
                    })
                  }
                  className={inputCls}
                >
                  {capabilities.videoCodecs.map((c) => (
                    <option key={c} value={c}>
                      {VIDEO_CODEC_LABELS[c] || c.toUpperCase()}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {capabilities.supportsVideoBitrate && (
              <div>
                <label className={labelCls} htmlFor={`vbr-${item.id}`}>
                  {isId ? 'Bitrate Video' : 'Video Bitrate'}
                </label>
                <select
                  id={`vbr-${item.id}`}
                  aria-label={isId ? 'Bitrate Video' : 'Video Bitrate'}
                  value={opts.videoBitrate || 'auto'}
                  onChange={(e) => onUpdateOptions(item.id, { videoBitrate: e.target.value })}
                  className={inputCls}
                >
                  <option value="auto">{isId ? 'Otomatis (CRF Adaptif)' : 'Auto (Adaptive CRF)'}</option>
                  <option value="500k">500 kbps (Sangat Ringan)</option>
                  <option value="1000k">1 Mbps (480p / Hemat)</option>
                  <option value="2500k">2.5 Mbps (720p Web)</option>
                  <option value="4000k">4 Mbps (1080p Standar)</option>
                  <option value="8000k">8 Mbps (1080p Tinggi)</option>
                  <option value="12000k">12 Mbps (1440p / Detail)</option>
                  <option value="20000k">20 Mbps (4K / Master)</option>
                </select>
              </div>
            )}

            {capabilities.supportsFps && (
              <div>
                <label className={labelCls} htmlFor={`fps-${item.id}`}>
                  {isId ? 'Frame Rate (FPS)' : 'Frame Rate (FPS)'}
                </label>
                <select
                  id={`fps-${item.id}`}
                  aria-label="Frame Rate (FPS)"
                  value={opts.videoFps ? String(opts.videoFps) : ''}
                  onChange={(e) =>
                    onUpdateOptions(item.id, {
                      videoFps: e.target.value ? Number(e.target.value) : undefined,
                    })
                  }
                  className={inputCls}
                >
                  <option value="">{isId ? 'Asli (Original)' : 'Original'}</option>
                  <option value="15">15 FPS</option>
                  <option value="24">24 FPS (Sinema)</option>
                  <option value="25">25 FPS (PAL)</option>
                  <option value="30">30 FPS (Standar)</option>
                  <option value="50">50 FPS</option>
                  <option value="60">60 FPS (Halus)</option>
                  <option value="120">120 FPS (Slow-Mo / Aksi)</option>
                </select>
              </div>
            )}

            {capabilities.supportsFps && (
              <div>
                <label className={labelCls} htmlFor={`slowmo-${item.id}`}>
                  {isId ? 'Mode Slow Motion (Kecepatan)' : 'Slow Motion Mode (Speed)'}
                </label>
                <select
                  id={`slowmo-${item.id}`}
                  aria-label={isId ? 'Mode Slow Motion' : 'Slow Motion Mode'}
                  value={opts.videoSlowMotion || 'none'}
                  onChange={(e) =>
                    onUpdateOptions(item.id, {
                      videoSlowMotion: e.target.value as VideoSlowMotionMode,
                    })
                  }
                  className={inputCls}
                >
                  <option value="none">{isId ? 'Normal (1× · Nonaktif)' : 'Normal (1× · Off)'}</option>
                  <option value="0.75x">{isId ? '0.75× (Sinematik Halus)' : '0.75× (Smooth Cinematic)'}</option>
                  <option value="0.5x">{isId ? '0.5× (Slow Motion 2× Lebih Lambat)' : '0.5× (2× Slower)'}</option>
                  <option value="0.25x">{isId ? '0.25× (Super Slow-Mo 4× Lebih Lambat)' : '0.25× (4× Super Slow-Mo)'}</option>
                </select>
                {opts.videoSlowMotion && opts.videoSlowMotion !== 'none' ? (
                  <p className="text-[10px] text-blue-600 dark:text-blue-400 mt-0.5">
                    {isId
                      ? 'Video & tempo audio otomatis dirender ulang (Stream Copy dinonaktifkan).'
                      : 'Video frames & audio tempo will be re-encoded automatically.'}
                  </p>
                ) : null}
              </div>
            )}

            {capabilities.supportsResolution && (
              <div>
                <label className={labelCls} htmlFor={`res-${item.id}`}>
                  {isId ? 'Resolusi Video (Hingga 96p / Kustom)' : 'Video Resolution (Down to 96p / Custom)'}
                </label>
                <select
                  id={`res-${item.id}`}
                  aria-label={isId ? 'Resolusi Video' : 'Video Resolution'}
                  value={opts.resolution || 'original'}
                  onChange={(e) =>
                    onUpdateOptions(item.id, {
                      resolution: e.target.value as ConversionOptions['resolution'],
                    })
                  }
                  className={inputCls}
                >
                  <option value="original">{isId ? 'Asli (Original)' : 'Original'}</option>
                  <option value="2160p">2160p (4K UHD)</option>
                  <option value="1440p">1440p (2K QHD)</option>
                  <option value="1080p">1080p (Full HD)</option>
                  <option value="720p">720p (HD)</option>
                  <option value="480p">480p (SD)</option>
                  <option value="360p">360p (Mobile Ringan)</option>
                  <option value="240p">240p (Hemat Kuota)</option>
                  <option value="144p">144p (Ultra Ringan / Mikro)</option>
                  <option value="96p">96p (Ekstrem Mikro / Preview)</option>
                  <option value="custom">{isId ? 'Kustom (Lebar × Tinggi px)' : 'Custom (Width × Height px)'}</option>
                </select>
              </div>
            )}

            {capabilities.supportsResolution && opts.resolution === 'custom' && (
              <div className="sm:col-span-2 lg:col-span-3 grid grid-cols-2 sm:grid-cols-4 gap-2">
                <div>
                  <label className={labelCls} htmlFor={`vcw-${item.id}`}>
                    {isId ? 'Lebar Kustom (px)' : 'Custom Width (px)'}
                  </label>
                  <input
                    id={`vcw-${item.id}`}
                    type="number"
                    min={32}
                    max={7680}
                    step={2}
                    placeholder="mis. 1920"
                    value={opts.videoCustomWidth ?? ''}
                    onChange={(e) =>
                      onUpdateOptions(item.id, {
                        videoCustomWidth: e.target.value ? Number(e.target.value) : undefined,
                      })
                    }
                    className={inputCls}
                  />
                </div>
                <div>
                  <label className={labelCls} htmlFor={`vch-${item.id}`}>
                    {isId ? 'Tinggi Kustom (px)' : 'Custom Height (px)'}
                  </label>
                  <input
                    id={`vch-${item.id}`}
                    type="number"
                    min={32}
                    max={4320}
                    step={2}
                    placeholder="mis. 1080"
                    value={opts.videoCustomHeight ?? ''}
                    onChange={(e) =>
                      onUpdateOptions(item.id, {
                        videoCustomHeight: e.target.value ? Number(e.target.value) : undefined,
                      })
                    }
                    className={inputCls}
                  />
                </div>
                <div>
                  <label className={labelCls} htmlFor={`vfit-${item.id}`}>
                    {isId ? 'Mode Fit Video' : 'Video Fit Mode'}
                  </label>
                  <select
                    id={`vfit-${item.id}`}
                    value={opts.resizeMode || 'contain'}
                    onChange={(e) =>
                      onUpdateOptions(item.id, {
                        resizeMode: e.target.value as ImageResizeMode,
                      })
                    }
                    className={inputCls}
                  >
                    <option value="contain">{isId ? 'Proporsional (Fit)' : 'Proportional (Fit)'}</option>
                    <option value="cover">{isId ? 'Potong Tepat (Cover)' : 'Exact Crop (Cover)'}</option>
                    <option value="pad">{isId ? 'Kanvas + Pad' : 'Canvas + Pad'}</option>
                    <option value="stretch">{isId ? 'Regangkan (Stretch)' : 'Stretch'}</option>
                  </select>
                </div>
                <div>
                  <label className={labelCls} htmlFor={`vscale-${item.id}`}>
                    {isId ? 'Detail Scaling' : 'Scaling Detail'}
                  </label>
                  <select
                    id={`vscale-${item.id}`}
                    value={opts.videoScaleFilter || 'lanczos'}
                    onChange={(e) =>
                      onUpdateOptions(item.id, {
                        videoScaleFilter: e.target.value as 'lanczos' | 'bicubic' | 'bilinear' | 'neighbor',
                      })
                    }
                    className={inputCls}
                  >
                    <option value="lanczos">Lanczos ({isId ? 'Tajam / Upscale' : 'Sharp / Upscale'})</option>
                    <option value="bicubic">Bicubic ({isId ? 'Seimbang' : 'Balanced'})</option>
                    <option value="bilinear">Bilinear ({isId ? 'Cepat' : 'Fast'})</option>
                    <option value="neighbor">Neighbor ({isId ? 'Pixel-Art' : 'Pixel-Art'})</option>
                  </select>
                </div>
              </div>
            )}

            {capabilities.supportsResolution &&
              (opts.resolution === '240p' ||
                opts.resolution === '144p' ||
                opts.resolution === '96p' ||
                opts.resolution === '1080p' ||
                opts.resolution === '1440p' ||
                opts.resolution === '2160p' ||
                opts.resolution === 'custom') && (
                <div className="sm:col-span-2 lg:col-span-3">
                  <label className="inline-flex items-center gap-2 text-xs text-gray-700 dark:text-gray-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(opts.videoSharpen)}
                      onChange={(e) => onUpdateOptions(item.id, { videoSharpen: e.target.checked })}
                      className="rounded border-gray-300 dark:border-gray-700 text-blue-600"
                    />
                    <span>
                      {isId
                        ? 'Aktifkan penajaman detail (Unsharp) agar tepi & teks tetap tajam saat upscale maupun resolusi rendah'
                        : 'Enable detail sharpening (Unsharp) to keep edges & text crisp during upscaling or low resolutions'}
                    </span>
                  </label>
                </div>
              )}

            {capabilities.supportsAspectRatio && (
              <div>
                <label className={labelCls} htmlFor={`ar-${item.id}`}>
                  {isId ? 'Rasio Aspek (Crop Tengah)' : 'Aspect Ratio (Center Crop)'}
                </label>
                <select
                  id={`ar-${item.id}`}
                  aria-label={isId ? 'Rasio Aspek' : 'Aspect Ratio'}
                  value={opts.aspectRatio || 'original'}
                  onChange={(e) => {
                    const nextAr = e.target.value as ConversionOptions['aspectRatio'];
                    onUpdateOptions(item.id, {
                      aspectRatio: nextAr,
                      ...(nextAr === 'custom'
                        ? {
                            customAspectWidth: opts.customAspectWidth ?? 16,
                            customAspectHeight: opts.customAspectHeight ?? 10,
                          }
                        : {}),
                    });
                  }}
                  className={inputCls}
                >
                  <option value="original">{isId ? 'Asli (Original)' : 'Original'}</option>
                  <option value="16:9">16:9 (Widescreen / YouTube)</option>
                  <option value="9:16">9:16 (Vertikal / Reels / Shorts)</option>
                  <option value="4:3">4:3 (Klasik)</option>
                  <option value="1:1">1:1 (Persegi / Feed)</option>
                  <option value="21:9">21:9 (Ultrawide)</option>
                  <option value="custom">{isId ? 'Kustom (W : H)' : 'Custom (W : H)'}</option>
                </select>
                {opts.aspectRatio === 'custom' && (
                  <div className="grid grid-cols-2 gap-1.5 mt-1.5">
                    <input
                      type="number"
                      min={1}
                      max={999}
                      aria-label={isId ? 'Rasio Lebar Video' : 'Video Custom Aspect Width'}
                      placeholder="16"
                      value={opts.customAspectWidth ?? 16}
                      onChange={(e) =>
                        onUpdateOptions(item.id, {
                          customAspectWidth: e.target.value ? Number(e.target.value) : 16,
                        })
                      }
                      className={inputCls}
                    />
                    <input
                      type="number"
                      min={1}
                      max={999}
                      aria-label={isId ? 'Rasio Tinggi Video' : 'Video Custom Aspect Height'}
                      placeholder="10"
                      value={opts.customAspectHeight ?? 10}
                      onChange={(e) =>
                        onUpdateOptions(item.id, {
                          customAspectHeight: e.target.value ? Number(e.target.value) : 10,
                        })
                      }
                      className={inputCls}
                    />
                  </div>
                )}
              </div>
            )}

            {capabilities.supportsRotate && (
              <div>
                <label className={labelCls} htmlFor={`rot-${item.id}`}>
                  {isId ? 'Rotasi Video' : 'Rotate Video'}
                </label>
                <select
                  id={`rot-${item.id}`}
                  aria-label={isId ? 'Rotasi Video' : 'Rotate Video'}
                  value={String(opts.rotate || 0)}
                  onChange={(e) =>
                    onUpdateOptions(item.id, {
                      rotate: Number(e.target.value) as 0 | 90 | 180 | 270,
                    })
                  }
                  className={inputCls}
                >
                  <option value="0">0° ({isId ? 'Normal' : 'Normal'})</option>
                  <option value="90">90° ({isId ? 'Searah Jarum Jam' : 'Clockwise'})</option>
                  <option value="180">180° ({isId ? 'Terbalik' : 'Upside Down'})</option>
                  <option value="270">270° ({isId ? 'Berlawanan Jarum Jam' : 'Counter-Clockwise'})</option>
                </select>
              </div>
            )}

            {capabilities.supportsVideoCrf && (!opts.videoBitrate || opts.videoBitrate === 'auto') && (
              <div>
                <label className={labelCls} htmlFor={`crf-${item.id}`}>
                  {isId ? 'Kompresi / CRF' : 'Compression / CRF'} ({opts.videoCrf ?? 23})
                </label>
                <input
                  id={`crf-${item.id}`}
                  type="range"
                  min={16}
                  max={38}
                  value={opts.videoCrf ?? 23}
                  onChange={(e) => onUpdateOptions(item.id, { videoCrf: Number(e.target.value) })}
                  className="w-full accent-blue-600"
                />
                <div className="flex justify-between text-[10px] text-gray-500">
                  <span>{isId ? 'Kualitas Tinggi (16)' : 'High Quality (16)'}</span>
                  <span>{isId ? 'Ukuran Kecil (38)' : 'Small Size (38)'}</span>
                </div>
              </div>
            )}

            {capabilities.audioCodecs.length > 0 && (
              <div>
                <label className={labelCls} htmlFor={`vacodec-${item.id}`}>
                  {isId ? 'Codec Audio' : 'Audio Codec'}
                </label>
                <select
                  id={`vacodec-${item.id}`}
                  value={opts.audioCodec || 'auto'}
                  onChange={(e) =>
                    onUpdateOptions(item.id, {
                      audioCodec: e.target.value as ConversionOptions['audioCodec'],
                    })
                  }
                  className={inputCls}
                >
                  {capabilities.audioCodecs.map((ac) => (
                    <option key={ac} value={ac}>
                      {AUDIO_CODEC_LABELS[ac] || ac.toUpperCase()}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {capabilities.supportsAudioBitrate && (
              <div>
                <label className={labelCls} htmlFor={`vabr-${item.id}`}>
                  {isId ? 'Bitrate Audio' : 'Audio Bitrate'}
                </label>
                <select
                  id={`vabr-${item.id}`}
                  value={opts.audioBitrate || 'auto'}
                  onChange={(e) => onUpdateOptions(item.id, { audioBitrate: e.target.value })}
                  className={inputCls}
                >
                  <option value="auto">{isId ? 'Otomatis' : 'Auto'}</option>
                  <option value="96k">96 kbps</option>
                  <option value="128k">128 kbps</option>
                  <option value="192k">192 kbps</option>
                  <option value="256k">256 kbps</option>
                  <option value="320k">320 kbps</option>
                </select>
              </div>
            )}
          </div>

          {capabilities.supportsVideoMetadata && (
            <div className="pt-2 border-t border-gray-200 dark:border-gray-800 space-y-2">
              <label className="inline-flex items-center gap-2 text-xs text-gray-700 dark:text-gray-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(opts.stripMetadata)}
                  onChange={(e) => onUpdateOptions(item.id, { stripMetadata: e.target.checked })}
                  className="rounded border-gray-300 dark:border-gray-700 text-blue-600"
                />
                <span>{isId ? 'Hapus semua metadata video (privasi)' : 'Strip all video metadata (privacy)'}</span>
              </label>
              {!opts.stripMetadata && (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <input
                    type="text"
                    value={opts.metaTitle || ''}
                    onChange={(e) => onUpdateOptions(item.id, { metaTitle: e.target.value })}
                    placeholder={isId ? 'Judul Video (Title)' : 'Video Title'}
                    className={inputCls}
                  />
                  <input
                    type="text"
                    value={opts.metaArtist || ''}
                    onChange={(e) => onUpdateOptions(item.id, { metaArtist: e.target.value })}
                    placeholder={isId ? 'Pembuat / Artis' : 'Author / Artist'}
                    className={inputCls}
                  />
                  <input
                    type="text"
                    value={opts.metaAlbum || ''}
                    onChange={(e) => onUpdateOptions(item.id, { metaAlbum: e.target.value })}
                    placeholder={isId ? 'Album / Seri' : 'Album / Series'}
                    className={inputCls}
                  />
                  <input
                    type="text"
                    maxLength={4}
                    value={opts.metaYear || ''}
                    onChange={(e) => onUpdateOptions(item.id, { metaYear: e.target.value.replace(/\D/g, '').slice(0, 4) })}
                    placeholder={isId ? 'Tahun (mis. 2026)' : 'Year (e.g. 2026)'}
                    className={inputCls}
                  />
                  <input
                    type="text"
                    value={opts.metaGenre || ''}
                    onChange={(e) => onUpdateOptions(item.id, { metaGenre: e.target.value })}
                    placeholder="Genre"
                    className={inputCls}
                  />
                  <input
                    type="text"
                    maxLength={16}
                    value={opts.metaTrack || ''}
                    onChange={(e) => onUpdateOptions(item.id, { metaTrack: e.target.value })}
                    placeholder={isId ? 'No. Track (mis. 1/10)' : 'Track No. (e.g. 1/10)'}
                    className={inputCls}
                  />
                  <input
                    type="text"
                    value={opts.metaCopyright || ''}
                    onChange={(e) => onUpdateOptions(item.id, { metaCopyright: e.target.value })}
                    placeholder={isId ? 'Hak Cipta (Copyright)' : 'Copyright'}
                    className={inputCls}
                  />
                  <input
                    type="text"
                    value={opts.metaComposer || ''}
                    onChange={(e) => onUpdateOptions(item.id, { metaComposer: e.target.value })}
                    placeholder={isId ? 'Komposer' : 'Composer'}
                    className={inputCls}
                  />
                  <input
                    type="text"
                    maxLength={3}
                    value={opts.metaLanguage || ''}
                    onChange={(e) =>
                      onUpdateOptions(item.id, {
                        metaLanguage: e.target.value.replace(/[^a-zA-Z]/g, '').toLowerCase().slice(0, 3),
                      })
                    }
                    placeholder={isId ? 'Bahasa ISO (ind / eng / jpn)' : 'Language ISO (eng / ind / jpn)'}
                    className={inputCls}
                  />
                  <input
                    type="text"
                    value={opts.metaComment || ''}
                    onChange={(e) => onUpdateOptions(item.id, { metaComment: e.target.value })}
                    placeholder={isId ? 'Komentar / Catatan' : 'Comment'}
                    className={`${inputCls} sm:col-span-3`}
                  />
                </div>
              )}
            </div>
          )}

          {capabilities.supportsMediaSplit && (
            <div className="pt-2.5 border-t border-gray-200 dark:border-gray-800 space-y-2.5">
              <label className="inline-flex items-center gap-2 text-xs font-semibold text-gray-800 dark:text-gray-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(opts.mediaSplitEnabled)}
                  onChange={(e) =>
                    onUpdateOptions(item.id, {
                      mediaSplitEnabled: e.target.checked,
                      mediaSplitMode: opts.mediaSplitMode || 'ranges',
                      mediaSplitBundleZip: true,
                    })
                  }
                  className="rounded border-gray-300 dark:border-gray-700 text-blue-600"
                />
                <span>
                  {isId
                    ? 'Potong (Split) Video menjadi beberapa klip & kemas ke ZIP'
                    : 'Split Video into multiple clips & download as ZIP'}
                </span>
              </label>

              {opts.mediaSplitEnabled && (
                <div className="rounded-md border border-gray-200 dark:border-gray-800 bg-white dark:bg-[#13161C] p-3 space-y-2.5">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    <div>
                      <label className={labelCls} htmlFor={`vsplitmode-${item.id}`}>
                        {isId ? 'Metode Pemotongan' : 'Split Method'}
                      </label>
                      <select
                        id={`vsplitmode-${item.id}`}
                        value={opts.mediaSplitMode || 'ranges'}
                        onChange={(e) =>
                          onUpdateOptions(item.id, {
                            mediaSplitMode: e.target.value as ConversionOptions['mediaSplitMode'],
                          })
                        }
                        className={inputCls}
                      >
                        <option value="ranges">
                          {isId ? 'Rentang Waktu + Frame (.ff)' : 'Time Ranges + Frames (.ff)'}
                        </option>
                        <option value="equal_parts">
                          {isId ? 'Bagi Rata N Bagian' : 'Divide into N Equal Parts'}
                        </option>
                        <option value="fixed_duration">
                          {isId ? 'Per Durasi Tetap (Detik)' : 'Fixed Clip Duration (Sec)'}
                        </option>
                      </select>
                    </div>

                    {(opts.mediaSplitMode || 'ranges') === 'ranges' ? (
                      <div className="sm:col-span-2">
                        <label className={labelCls} htmlFor={`vsplitranges-${item.id}`}>
                          {isId
                            ? 'Daftar Rentang (format MM:SS.ff - MM:SS.ff, pisahkan koma)'
                            : 'Ranges List (MM:SS.ff - MM:SS.ff, comma separated)'}
                        </label>
                        <input
                          id={`vsplitranges-${item.id}`}
                          type="text"
                          value={opts.mediaSplitRanges || ''}
                          onChange={(e) => onUpdateOptions(item.id, { mediaSplitRanges: e.target.value })}
                          placeholder="00:00.00 - 00:05.12, 00:10.00 - 00:20.24"
                          className={`${inputCls} font-mono`}
                        />
                      </div>
                    ) : opts.mediaSplitMode === 'equal_parts' ? (
                      <div className="sm:col-span-2">
                        <label className={labelCls} htmlFor={`vsplitparts-${item.id}`}>
                          {isId ? 'Jumlah Bagian Sama Rata (2–50)' : 'Number of Equal Parts (2–50)'}
                        </label>
                        <input
                          id={`vsplitparts-${item.id}`}
                          type="number"
                          min={2}
                          max={50}
                          value={opts.mediaSplitParts ?? 3}
                          onChange={(e) =>
                            onUpdateOptions(item.id, { mediaSplitParts: Number(e.target.value) || 2 })
                          }
                          className={inputCls}
                        />
                      </div>
                    ) : (
                      <div className="sm:col-span-2">
                        <label className={labelCls} htmlFor={`vsplitdur-${item.id}`}>
                          {isId ? 'Durasi Tiap Klip (detik)' : 'Duration Per Clip (seconds)'}
                        </label>
                        <input
                          id={`vsplitdur-${item.id}`}
                          type="number"
                          min={1}
                          max={7200}
                          value={opts.mediaSplitDurationSec ?? 30}
                          onChange={(e) =>
                            onUpdateOptions(item.id, {
                              mediaSplitDurationSec: Number(e.target.value) || 30,
                            })
                          }
                          className={inputCls}
                        />
                      </div>
                    )}
                  </div>
                  <p className="text-[10px] text-gray-500 dark:text-gray-400">
                    {isId
                      ? 'Angka setelah titik (mis. 00:05.12) dihitung presisi sebagai frame berdasarkan FPS video. Semua klip otomatis dikemas dalam 1 berkas .ZIP (dan mendukung ZIP dalam ZIP saat mengunduh batch banyak video).'
                      : 'Digits after the decimal point (e.g. 00:05.12) are calculated as frame offsets based on video FPS. All clips are bundled into a single .ZIP (with nested ZIP-in-ZIP support for multi-file batch download).'}
                  </p>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* 2. AUDIO CONTROLS */}
      {capabilities.group === 'audio' && (
        <div className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {capabilities.supportsAudioBitrate && (
              <div>
                <label className={labelCls} htmlFor={`abr-${item.id}`}>
                  {isId ? 'Bitrate Audio' : 'Audio Bitrate'}
                </label>
                <select
                  id={`abr-${item.id}`}
                  aria-label={isId ? 'Bitrate Audio' : 'Audio Bitrate'}
                  value={opts.audioBitrate || 'auto'}
                  onChange={(e) => onUpdateOptions(item.id, { audioBitrate: e.target.value })}
                  className={inputCls}
                >
                  <option value="auto">{isId ? 'Otomatis' : 'Auto'}</option>
                  <option value="64k">64 kbps (Suara / Podcast)</option>
                  <option value="96k">96 kbps</option>
                  <option value="128k">128 kbps (Standar)</option>
                  <option value="160k">160 kbps</option>
                  <option value="192k">192 kbps (Tinggi)</option>
                  <option value="256k">256 kbps</option>
                  <option value="320k">320 kbps (Maksimal)</option>
                </select>
              </div>
            )}

            {capabilities.supportsAudioCompressionLevel && (
              <div>
                <label className={labelCls} htmlFor={`acomp-${item.id}`}>
                  {isId ? 'Level Kompresi' : 'Compression Level'} ({opts.audioCompressionLevel ?? 5})
                </label>
                <input
                  id={`acomp-${item.id}`}
                  type="range"
                  min={0}
                  max={item.targetExt.toLowerCase() === 'flac' ? 12 : 9}
                  value={opts.audioCompressionLevel ?? 5}
                  onChange={(e) =>
                    onUpdateOptions(item.id, { audioCompressionLevel: Number(e.target.value) })
                  }
                  className="w-full accent-blue-600"
                />
              </div>
            )}

            {capabilities.supportsSampleRate && (
              <div>
                <label className={labelCls} htmlFor={`sr-${item.id}`}>
                  Sample Rate
                </label>
                <select
                  id={`sr-${item.id}`}
                  aria-label="Sample Rate"
                  value={opts.sampleRate ? String(opts.sampleRate) : ''}
                  onChange={(e) =>
                    onUpdateOptions(item.id, {
                      sampleRate: e.target.value ? Number(e.target.value) : undefined,
                    })
                  }
                  className={inputCls}
                >
                  <option value="">{isId ? 'Asli (Original)' : 'Original'}</option>
                  <option value="22050">22.05 kHz</option>
                  <option value="44100">44.1 kHz (CD)</option>
                  <option value="48000">48 kHz (Studio / Video)</option>
                  <option value="96000">96 kHz (Hi-Res)</option>
                </select>
              </div>
            )}

            {capabilities.supportsChannels && (
              <div>
                <label className={labelCls} htmlFor={`ch-${item.id}`}>
                  {isId ? 'Kanal Audio' : 'Audio Channels'}
                </label>
                <select
                  id={`ch-${item.id}`}
                  aria-label={isId ? 'Kanal Audio' : 'Audio Channels'}
                  value={opts.audioChannels || (opts.mono ? 'mono' : 'original')}
                  onChange={(e) =>
                    onUpdateOptions(item.id, {
                      audioChannels: e.target.value as 'original' | 'stereo' | 'mono',
                      mono: e.target.value === 'mono',
                    })
                  }
                  className={inputCls}
                >
                  <option value="original">{isId ? 'Asli' : 'Original'}</option>
                  <option value="stereo">Stereo (2.0)</option>
                  <option value="mono">Mono (1.0)</option>
                </select>
              </div>
            )}
          </div>

          {capabilities.supportsAudioMetadata && (
            <div className="pt-2 border-t border-gray-200 dark:border-gray-800 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold text-gray-700 dark:text-gray-300">
                  {isId ? 'Metadata Audio (ID3 / Vorbis / Tag)' : 'Audio Metadata Tags'}
                </span>
                <label className="inline-flex items-center gap-1.5 text-[11px] text-gray-600 dark:text-gray-400 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(opts.stripMetadata)}
                    onChange={(e) => onUpdateOptions(item.id, { stripMetadata: e.target.checked })}
                    className="rounded border-gray-300 dark:border-gray-700 text-blue-600"
                  />
                  <span>{isId ? 'Hapus semua tag' : 'Strip all tags'}</span>
                </label>
              </div>
              {!opts.stripMetadata && (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <input
                    type="text"
                    value={opts.metaTitle || ''}
                    onChange={(e) => onUpdateOptions(item.id, { metaTitle: e.target.value })}
                    placeholder={isId ? 'Judul Lagu (Title)' : 'Track Title'}
                    className={inputCls}
                  />
                  <input
                    type="text"
                    value={opts.metaArtist || ''}
                    onChange={(e) => onUpdateOptions(item.id, { metaArtist: e.target.value })}
                    placeholder={isId ? 'Artis (Artist)' : 'Artist'}
                    className={inputCls}
                  />
                  <input
                    type="text"
                    value={opts.metaAlbum || ''}
                    onChange={(e) => onUpdateOptions(item.id, { metaAlbum: e.target.value })}
                    placeholder="Album"
                    className={inputCls}
                  />
                  <input
                    type="text"
                    maxLength={4}
                    value={opts.metaYear || ''}
                    onChange={(e) => onUpdateOptions(item.id, { metaYear: e.target.value.replace(/\D/g, '').slice(0, 4) })}
                    placeholder={isId ? 'Tahun (mis. 2026)' : 'Year (e.g. 2026)'}
                    className={inputCls}
                  />
                  <input
                    type="text"
                    value={opts.metaGenre || ''}
                    onChange={(e) => onUpdateOptions(item.id, { metaGenre: e.target.value })}
                    placeholder="Genre"
                    className={inputCls}
                  />
                  <input
                    type="text"
                    maxLength={16}
                    value={opts.metaTrack || ''}
                    onChange={(e) => onUpdateOptions(item.id, { metaTrack: e.target.value })}
                    placeholder={isId ? 'No. Track (mis. 1/12)' : 'Track No. (e.g. 1/12)'}
                    className={inputCls}
                  />
                  <input
                    type="text"
                    value={opts.metaCopyright || ''}
                    onChange={(e) => onUpdateOptions(item.id, { metaCopyright: e.target.value })}
                    placeholder={isId ? 'Hak Cipta (Copyright)' : 'Copyright'}
                    className={inputCls}
                  />
                  <input
                    type="text"
                    value={opts.metaComposer || ''}
                    onChange={(e) => onUpdateOptions(item.id, { metaComposer: e.target.value })}
                    placeholder={isId ? 'Komposer (Composer)' : 'Composer'}
                    className={inputCls}
                  />
                  <input
                    type="text"
                    maxLength={3}
                    value={opts.metaLanguage || ''}
                    onChange={(e) =>
                      onUpdateOptions(item.id, {
                        metaLanguage: e.target.value.replace(/[^a-zA-Z]/g, '').toLowerCase().slice(0, 3),
                      })
                    }
                    placeholder={isId ? 'Bahasa ISO (ind / eng / jpn)' : 'Language ISO (eng / ind / jpn)'}
                    className={inputCls}
                  />
                  <input
                    type="text"
                    value={opts.metaComment || ''}
                    onChange={(e) => onUpdateOptions(item.id, { metaComment: e.target.value })}
                    placeholder={isId ? 'Komentar' : 'Comment'}
                    className={`${inputCls} sm:col-span-2`}
                  />
                </div>
              )}
            </div>
          )}

          {capabilities.supportsMediaSplit && (
            <div className="pt-2.5 border-t border-gray-200 dark:border-gray-800 space-y-2.5">
              <label className="inline-flex items-center gap-2 text-xs font-semibold text-gray-800 dark:text-gray-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(opts.mediaSplitEnabled)}
                  onChange={(e) =>
                    onUpdateOptions(item.id, {
                      mediaSplitEnabled: e.target.checked,
                      mediaSplitMode: opts.mediaSplitMode || 'ranges',
                      mediaSplitBundleZip: true,
                    })
                  }
                  className="rounded border-gray-300 dark:border-gray-700 text-blue-600"
                />
                <span>
                  {isId
                    ? 'Potong (Split) Audio menjadi beberapa klip & unduh sebagai ZIP'
                    : 'Split Audio into multiple clips & download as ZIP'}
                </span>
              </label>

              {opts.mediaSplitEnabled && (
                <div className="rounded-md border border-gray-200 dark:border-gray-800 bg-white dark:bg-[#13161C] p-3 space-y-2.5">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    <div>
                      <label className={labelCls} htmlFor={`asplitmode-${item.id}`}>
                        {isId ? 'Metode Pemotongan' : 'Split Method'}
                      </label>
                      <select
                        id={`asplitmode-${item.id}`}
                        value={opts.mediaSplitMode || 'ranges'}
                        onChange={(e) =>
                          onUpdateOptions(item.id, {
                            mediaSplitMode: e.target.value as ConversionOptions['mediaSplitMode'],
                          })
                        }
                        className={inputCls}
                      >
                        <option value="ranges">
                          {isId ? 'Rentang Waktu (MM:SS.ff)' : 'Time Ranges (MM:SS.ff)'}
                        </option>
                        <option value="equal_parts">
                          {isId ? 'Bagi Rata N Bagian' : 'Divide into N Equal Parts'}
                        </option>
                        <option value="fixed_duration">
                          {isId ? 'Per Durasi Tetap (Detik)' : 'Fixed Duration (Sec)'}
                        </option>
                      </select>
                    </div>

                    {(opts.mediaSplitMode || 'ranges') === 'ranges' ? (
                      <div className="sm:col-span-2">
                        <label className={labelCls} htmlFor={`asplitranges-${item.id}`}>
                          {isId ? 'Rentang Waktu Audio (pisahkan koma)' : 'Audio Time Ranges (comma separated)'}
                        </label>
                        <input
                          id={`asplitranges-${item.id}`}
                          type="text"
                          value={opts.mediaSplitRanges || ''}
                          onChange={(e) => onUpdateOptions(item.id, { mediaSplitRanges: e.target.value })}
                          placeholder="00:00.00 - 00:30.00, 00:30.00 - 01:00.00"
                          className={`${inputCls} font-mono`}
                        />
                      </div>
                    ) : opts.mediaSplitMode === 'equal_parts' ? (
                      <div className="sm:col-span-2">
                        <label className={labelCls} htmlFor={`asplitparts-${item.id}`}>
                          {isId ? 'Jumlah Bagian Sama Rata (2–50)' : 'Equal Parts (2–50)'}
                        </label>
                        <input
                          id={`asplitparts-${item.id}`}
                          type="number"
                          min={2}
                          max={50}
                          value={opts.mediaSplitParts ?? 3}
                          onChange={(e) =>
                            onUpdateOptions(item.id, { mediaSplitParts: Number(e.target.value) || 2 })
                          }
                          className={inputCls}
                        />
                      </div>
                    ) : (
                      <div className="sm:col-span-2">
                        <label className={labelCls} htmlFor={`asplitdur-${item.id}`}>
                          {isId ? 'Durasi Tiap Klip (detik)' : 'Duration Per Clip (seconds)'}
                        </label>
                        <input
                          id={`asplitdur-${item.id}`}
                          type="number"
                          min={1}
                          max={7200}
                          value={opts.mediaSplitDurationSec ?? 60}
                          onChange={(e) =>
                            onUpdateOptions(item.id, {
                              mediaSplitDurationSec: Number(e.target.value) || 60,
                            })
                          }
                          className={inputCls}
                        />
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* 3. IMAGE / PHOTO CONTROLS */}
      {capabilities.group === 'image' && (
        <div className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {capabilities.supportsQuality && (
              <div>
                <label className={labelCls} htmlFor={`imgq-${item.id}`}>
                  {isId ? 'Kualitas / Kompresi' : 'Quality / Compression'} ({opts.quality ?? 90}%)
                </label>
                <input
                  id={`imgq-${item.id}`}
                  aria-label={isId ? 'Kualitas Gambar' : 'Image Quality'}
                  type="range"
                  min={10}
                  max={100}
                  value={opts.quality ?? 90}
                  onChange={(e) => onUpdateOptions(item.id, { quality: Number(e.target.value) })}
                  className="w-full accent-blue-600"
                />
              </div>
            )}

            {capabilities.supportsAspectRatio && (
              <div>
                <label className={labelCls} htmlFor={`imgar-${item.id}`}>
                  {isId ? 'Rasio Aspek' : 'Aspect Ratio'}
                </label>
                <select
                  id={`imgar-${item.id}`}
                  aria-label={isId ? 'Rasio Aspek Gambar' : 'Image Aspect Ratio'}
                  value={opts.aspectRatio || 'original'}
                  onChange={(e) => {
                    const nextAr = e.target.value as ConversionOptions['aspectRatio'];
                    onUpdateOptions(item.id, {
                      aspectRatio: nextAr,
                      ...(nextAr === 'custom'
                        ? {
                            customAspectWidth: opts.customAspectWidth ?? 16,
                            customAspectHeight: opts.customAspectHeight ?? 10,
                          }
                        : {}),
                    });
                  }}
                  className={inputCls}
                >
                  <option value="original">{isId ? 'Asli (Original)' : 'Original'}</option>
                  <option value="1:1">1:1 (Persegi)</option>
                  <option value="4:3">4:3</option>
                  <option value="3:4">3:4 (Potret)</option>
                  <option value="16:9">16:9 (Lanskap)</option>
                  <option value="9:16">9:16 (Story)</option>
                  <option value="3:2">3:2 (DSLR)</option>
                  <option value="4:5">4:5 (Feed)</option>
                  <option value="21:9">21:9 (Ultrawide)</option>
                  <option value="custom">{isId ? 'Kustom (W : H)' : 'Custom (W : H)'}</option>
                </select>
                {opts.aspectRatio === 'custom' && (
                  <div className="grid grid-cols-2 gap-1.5 mt-1.5">
                    <input
                      type="number"
                      min={1}
                      max={999}
                      aria-label={isId ? 'Rasio Lebar Kustom' : 'Custom Aspect Width'}
                      placeholder="16"
                      value={opts.customAspectWidth ?? 16}
                      onChange={(e) =>
                        onUpdateOptions(item.id, {
                          customAspectWidth: e.target.value ? Number(e.target.value) : 16,
                        })
                      }
                      className={inputCls}
                    />
                    <input
                      type="number"
                      min={1}
                      max={999}
                      aria-label={isId ? 'Rasio Tinggi Kustom' : 'Custom Aspect Height'}
                      placeholder="10"
                      value={opts.customAspectHeight ?? 10}
                      onChange={(e) =>
                        onUpdateOptions(item.id, {
                          customAspectHeight: e.target.value ? Number(e.target.value) : 10,
                        })
                      }
                      className={inputCls}
                    />
                  </div>
                )}
              </div>
            )}

            {capabilities.supportsRotate && (
              <div>
                <label className={labelCls} htmlFor={`imgrot-${item.id}`}>
                  <span className="inline-flex items-center gap-1">
                    <RotateCw className="w-3 h-3" />
                    {isId ? 'Rotasi' : 'Rotate'}
                  </span>
                </label>
                <select
                  id={`imgrot-${item.id}`}
                  aria-label={isId ? 'Rotasi Gambar' : 'Rotate Image'}
                  value={String(opts.rotate || 0)}
                  onChange={(e) =>
                    onUpdateOptions(item.id, {
                      rotate: Number(e.target.value) as 0 | 90 | 180 | 270,
                    })
                  }
                  className={inputCls}
                >
                  <option value="0">0°</option>
                  <option value="90">90°</option>
                  <option value="180">180°</option>
                  <option value="270">270°</option>
                </select>
              </div>
            )}

            {capabilities.supportsResizeDimensions && (
              <div className="sm:col-span-2 lg:col-span-4 pt-2 border-t border-gray-200 dark:border-gray-800 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold text-gray-700 dark:text-gray-300">
                    {isId
                      ? 'Ubah Ukuran Gambar / Vektor (Upscale Tajam & Downscale)'
                      : 'Resize Image / Vector (Crisp Upscale & Downscale)'}
                  </span>
                  <div className="flex flex-wrap items-center gap-1">
                    {QUICK_IMAGE_SIZE_PRESETS.map((preset) => {
                      const active = opts.maxWidth === preset.width && opts.maxHeight === preset.height;
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          title={preset.hint[lang]}
                          onClick={() =>
                            onUpdateOptions(item.id, {
                              maxWidth: preset.width,
                              maxHeight: preset.height,
                              resizeMode: opts.resizeMode || preset.recommendedMode,
                            })
                          }
                          className={`px-2 py-0.5 rounded text-[10px] font-mono tabular-nums border transition-colors cursor-pointer whitespace-nowrap ${
                            active
                              ? 'bg-blue-600 border-blue-600 text-white'
                              : 'bg-white dark:bg-[#13161C] border-gray-300 dark:border-gray-700 text-gray-700 dark:text-gray-300 hover:border-blue-500'
                          }`}
                        >
                          {preset.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  <div>
                    <label className={labelCls} htmlFor={`imgw-${item.id}`}>
                      {isId ? 'Lebar (px)' : 'Width (px)'}
                    </label>
                    <input
                      id={`imgw-${item.id}`}
                      type="number"
                      min={16}
                      max={12000}
                      placeholder={isId ? 'Otomatis' : 'Auto'}
                      value={opts.maxWidth || ''}
                      onChange={(e) =>
                        onUpdateOptions(item.id, {
                          maxWidth: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                      className={`${inputCls} font-mono tabular-nums`}
                    />
                  </div>
                  <div>
                    <label className={labelCls} htmlFor={`imgh-${item.id}`}>
                      {isId ? 'Tinggi (px)' : 'Height (px)'}
                    </label>
                    <input
                      id={`imgh-${item.id}`}
                      type="number"
                      min={16}
                      max={12000}
                      placeholder={isId ? 'Otomatis' : 'Auto'}
                      value={opts.maxHeight || ''}
                      onChange={(e) =>
                        onUpdateOptions(item.id, {
                          maxHeight: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                      className={`${inputCls} font-mono tabular-nums`}
                    />
                  </div>
                  <div>
                    <label className={labelCls} htmlFor={`imgfit-${item.id}`}>
                      {isId ? 'Mode Penyesuaian' : 'Resize Fit Mode'}
                    </label>
                    <select
                      id={`imgfit-${item.id}`}
                      aria-label={isId ? 'Mode Penyesuaian Ukuran' : 'Resize Fit Mode'}
                      value={opts.resizeMode || 'contain'}
                      onChange={(e) =>
                        onUpdateOptions(item.id, {
                          resizeMode: e.target.value as ImageResizeMode,
                        })
                      }
                      className={inputCls}
                    >
                      <option value="contain">{isId ? 'Proporsional (Fit)' : 'Proportional (Fit)'}</option>
                      <option value="cover">{isId ? 'Potong Tepat (Cover)' : 'Exact Crop (Cover)'}</option>
                      <option value="pad">{isId ? 'Kanvas + Latar (Pad)' : 'Exact Canvas (Pad)'}</option>
                      <option value="stretch">{isId ? 'Regangkan (Stretch)' : 'Stretch'}</option>
                    </select>
                  </div>
                  <div>
                    <label className={labelCls} htmlFor={`imgup-${item.id}`}>
                      {isId ? 'Metode Skala' : 'Scale Quality'}
                    </label>
                    <select
                      id={`imgup-${item.id}`}
                      aria-label={isId ? 'Metode Skala Gambar' : 'Image Scaling Method'}
                      value={opts.upscaleMode || 'sharp'}
                      onChange={(e) =>
                        onUpdateOptions(item.id, {
                          upscaleMode: e.target.value as ImageUpscaleMode,
                        })
                      }
                      className={inputCls}
                    >
                      <option value="sharp">{isId ? 'Tajam Bertahap (Unsharp)' : 'Stepped Sharp (Unsharp)'}</option>
                      <option value="smooth">{isId ? 'Halus (Foto)' : 'Smooth (Photo)'}</option>
                      <option value="pixel">{isId ? 'Pixel-Art (Nearest)' : 'Pixel-Art (Nearest)'}</option>
                    </select>
                  </div>
                </div>

                {/* Live Projected Output Dimensions */}
                {(() => {
                  const previewW = thumb?.width || 512;
                  const previewH = thumb?.height || 512;
                  const isVec = Boolean(thumb?.isVector || item.sourceExt.toLowerCase() === 'svg');
                  const plan = computeImageResizePlan({
                    sourceWidth: previewW,
                    sourceHeight: previewH,
                    targetExt: item.targetExt,
                    options: opts,
                    isVectorSource: isVec,
                    enforceBrowserCanvasLimit: true,
                  });
                  return (
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] font-mono tabular-nums text-gray-600 dark:text-gray-400">
                      <span>
                        {isId ? 'Proyeksi keluaran:' : 'Projected output:'}{' '}
                        <strong className="text-blue-700 dark:text-blue-400">
                          {plan.canvasW} × {plan.canvasH} px
                        </strong>
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>
                        {isVec
                          ? isId
                            ? 'Render ulang vektor langsung (tanpa blur)'
                            : 'Direct lossless vector rasterization'
                          : plan.isUpscale
                            ? isId
                              ? `Upscale ${plan.scaleFactor.toFixed(1)}× (${plan.upscaleMode === 'pixel' ? 'Pixel-Art' : plan.upscaleMode === 'smooth' ? 'Halus' : 'Tajam bertahap'})`
                              : `Upscale ${plan.scaleFactor.toFixed(1)}× (${plan.upscaleMode})`
                            : plan.isDownscale
                              ? isId
                                ? 'Downscale presisi'
                                : 'Precision downscale'
                              : isId
                                ? 'Sesuai ukuran sumber'
                                : 'Original size'}
                      </span>
                    </div>
                  );
                })()}
              </div>
            )}
          </div>

          {capabilities.supportsExifMetadata && (
            <div className="pt-2 border-t border-gray-200 dark:border-gray-800 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] font-semibold text-gray-700 dark:text-gray-300">
                  {isId ? 'Metadata EXIF & Privasi Foto' : 'EXIF Metadata & Photo Privacy'}
                </span>
                <div className="flex items-center gap-4">
                  {capabilities.supportsFlattenBackground && (
                    <label className="inline-flex items-center gap-1.5 text-[11px] text-gray-600 dark:text-gray-400">
                      <span>{isId ? 'Latar belakang:' : 'Background:'}</span>
                      <input
                        type="color"
                        value={opts.backgroundHex || '#ffffff'}
                        onChange={(e) => onUpdateOptions(item.id, { backgroundHex: e.target.value })}
                        className="w-5 h-5 rounded border border-gray-300 dark:border-gray-700 cursor-pointer"
                      />
                    </label>
                  )}
                  <label className="inline-flex items-center gap-1.5 text-[11px] text-gray-600 dark:text-gray-400 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(opts.stripGpsOnly) && !opts.stripMetadata}
                      disabled={Boolean(opts.stripMetadata)}
                      onChange={(e) =>
                        onUpdateOptions(item.id, {
                          stripGpsOnly: e.target.checked,
                          ...(e.target.checked
                            ? { exifGpsLat: undefined, exifGpsLng: undefined, exifLocationName: undefined }
                            : {}),
                        })
                      }
                      className="rounded border-gray-300 dark:border-gray-700 text-blue-600"
                    />
                    <span>
                      {isId
                        ? 'Hapus Lokasi GPS EXIF Saja (Pertahankan EXIF Lain)'
                        : 'Strip GPS EXIF Only (Keep Other EXIF)'}
                    </span>
                  </label>
                  <label className="inline-flex items-center gap-1.5 text-[11px] text-gray-600 dark:text-gray-400 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(opts.stripMetadata)}
                      onChange={(e) =>
                        onUpdateOptions(item.id, {
                          stripMetadata: e.target.checked,
                          ...(e.target.checked ? { stripGpsOnly: false } : {}),
                        })
                      }
                      className="rounded border-gray-300 dark:border-gray-700 text-blue-600"
                    />
                    <span>{isId ? 'Hapus Semua EXIF & GPS' : 'Strip All EXIF & GPS'}</span>
                  </label>
                </div>
              </div>
              {!opts.stripMetadata && (
                <div className="space-y-2.5">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    <input
                      type="text"
                      value={opts.exifArtist || ''}
                      onChange={(e) => onUpdateOptions(item.id, { exifArtist: e.target.value })}
                      placeholder={isId ? 'Fotografer / Artist' : 'Photographer / Artist'}
                      className={inputCls}
                    />
                    <input
                      type="text"
                      value={opts.exifCopyright || ''}
                      onChange={(e) => onUpdateOptions(item.id, { exifCopyright: e.target.value })}
                      placeholder={isId ? 'Hak Cipta (Copyright)' : 'Copyright'}
                      className={inputCls}
                    />
                    <input
                      type="text"
                      value={opts.exifDescription || ''}
                      onChange={(e) => onUpdateOptions(item.id, { exifDescription: e.target.value })}
                      placeholder={isId ? 'Deskripsi / Komentar EXIF' : 'EXIF Description'}
                      className={inputCls}
                    />
                    <input
                      type="text"
                      value={opts.exifSoftware || ''}
                      onChange={(e) => onUpdateOptions(item.id, { exifSoftware: e.target.value })}
                      placeholder={isId ? 'Software / Perangkat' : 'Software / Device'}
                      className={inputCls}
                    />
                    <input
                      type="text"
                      value={opts.exifDateTime || ''}
                      onChange={(e) => onUpdateOptions(item.id, { exifDateTime: e.target.value })}
                      placeholder={isId ? 'Tanggal (YYYY:MM:DD HH:MM:SS)' : 'Date (YYYY:MM:DD HH:MM:SS)'}
                      className={`${inputCls} sm:col-span-2`}
                    />
                  </div>

                  {/* Privacy-first Write-Only GPS / Location overwrite (disabled when stripGpsOnly is checked) */}
                  {!opts.stripGpsOnly ? (
                    <div className="rounded-md border border-gray-200 dark:border-gray-800 bg-white dark:bg-[#13161C] p-2.5 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-1">
                        <span className="text-[11px] font-semibold text-gray-700 dark:text-gray-300">
                          {isId
                            ? 'Lokasi & GPS (Mode Timpa Saja / Write-Only)'
                            : 'Location & GPS (Write-Only Overwrite)'}
                        </span>
                        <span className="text-[10px] text-emerald-700 dark:text-emerald-400">
                          {isId ? 'GPS foto asli tidak pernah dibaca' : 'Original photo GPS is never read'}
                        </span>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                        <input
                          type="number"
                          step="any"
                          min={-90}
                          max={90}
                          value={opts.exifGpsLat ?? ''}
                          onChange={(e) =>
                            onUpdateOptions(item.id, {
                              exifGpsLat: e.target.value === '' ? undefined : Number(e.target.value),
                            })
                          }
                          placeholder={isId ? 'Latitude (-90 s/d 90)' : 'Latitude (-90 to 90)'}
                          className={inputCls}
                        />
                        <input
                          type="number"
                          step="any"
                          min={-180}
                          max={180}
                          value={opts.exifGpsLng ?? ''}
                          onChange={(e) =>
                            onUpdateOptions(item.id, {
                              exifGpsLng: e.target.value === '' ? undefined : Number(e.target.value),
                            })
                          }
                          placeholder={isId ? 'Longitude (-180 s/d 180)' : 'Longitude (-180 to 180)'}
                          className={inputCls}
                        />
                        <input
                          type="text"
                          value={opts.exifLocationName || ''}
                          onChange={(e) => onUpdateOptions(item.id, { exifLocationName: e.target.value })}
                          placeholder={isId ? 'Nama Lokasi (opsional)' : 'Location Name (optional)'}
                          className={inputCls}
                        />
                      </div>
                      <p className="text-[10px] text-gray-500 dark:text-gray-400 leading-relaxed">
                        {isId
                          ? 'Biarkan kosong agar GPS bawaan tetap sesuai sumber, centang "Hapus Lokasi GPS EXIF Saja" di atas untuk menghapus hanya lokasi sambil mempertahankan EXIF kamera, atau isi koordinat baru untuk menimpa.'
                          : 'Leave blank to keep source GPS untouched, check "Strip GPS EXIF Only" above to remove only location while keeping camera EXIF, or enter coordinates to overwrite.'}
                      </p>
                    </div>
                  ) : (
                    <div className="rounded-md border border-emerald-200 dark:border-emerald-500/30 bg-emerald-50/70 dark:bg-emerald-500/10 px-3 py-2 text-[11px] text-emerald-800 dark:text-emerald-300">
                      {isId
                        ? 'Hanya koordinat GPS & lokasi EXIF yang akan dihapus. Informasi Fotografer, Hak Cipta, Software, dan tanggal EXIF tetap dipertahankan.'
                        : 'Only EXIF GPS coordinates & location tags will be stripped. Photographer, Copyright, Software, and DateTime EXIF tags remain preserved.'}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* 4. PDF CONTROLS (Compression, Page Size, Security Lock, Classic PDF Metadata) */}
      {capabilities.group === 'pdf' && (
        <div className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className={labelCls} htmlFor={`pdfsize-${item.id}`}>
                {isId ? 'Ukuran Halaman' : 'Page Size'}
              </label>
              <select
                id={`pdfsize-${item.id}`}
                aria-label={isId ? 'Ukuran Halaman PDF' : 'PDF Page Size'}
                value={opts.pageSize || 'A4'}
                onChange={(e) =>
                  onUpdateOptions(item.id, {
                    pageSize: e.target.value as ConversionOptions['pageSize'],
                  })
                }
                className={inputCls}
              >
                <option value="A4">A4 (210 × 297 mm)</option>
                <option value="Letter">Letter (8.5 × 11 in)</option>
                <option value="Legal">Legal (8.5 × 14 in)</option>
                <option value="F4">F4 / Folio (215 × 330 mm)</option>
                <option value="A3">A3 (297 × 420 mm)</option>
                <option value="A5">A5 (148 × 210 mm)</option>
                <option value="custom">{isId ? 'Kustom (mm / cm / in / ft)' : 'Custom (mm / cm / in / ft)'}</option>
              </select>
            </div>
            <div>
              <label className={labelCls} htmlFor={`pdforient-${item.id}`}>
                {isId ? 'Orientasi' : 'Orientation'}
              </label>
              <select
                id={`pdforient-${item.id}`}
                value={opts.pageOrientation || 'auto'}
                onChange={(e) =>
                  onUpdateOptions(item.id, {
                    pageOrientation: e.target.value as ConversionOptions['pageOrientation'],
                  })
                }
                className={inputCls}
              >
                <option value="auto">{isId ? 'Otomatis' : 'Auto'}</option>
                <option value="portrait">{isId ? 'Potret (Vertikal)' : 'Portrait'}</option>
                <option value="landscape">{isId ? 'Lanskap (Horizontal)' : 'Landscape'}</option>
              </select>
            </div>
            <div>
              <label className={labelCls} htmlFor={`pdfcomp-${item.id}`}>
                {isId ? 'Kompresi PDF' : 'PDF Compression'}
              </label>
              <select
                id={`pdfcomp-${item.id}`}
                aria-label={isId ? 'Kompresi PDF' : 'PDF Compression'}
                value={opts.pdfCompression || 'none'}
                onChange={(e) =>
                  onUpdateOptions(item.id, {
                    pdfCompression: e.target.value as ConversionOptions['pdfCompression'],
                  })
                }
                className={inputCls}
              >
                <option value="none">{isId ? 'Asli (Tanpa Kompresi)' : 'None (Original)'}</option>
                <option value="screen">{isId ? 'Maksimal / Layar (72 DPI)' : 'Extreme / Screen (72 DPI)'}</option>
                <option value="ebook">{isId ? 'Rekomendasi / E-book (150 DPI)' : 'Recommended / Ebook (150 DPI)'}</option>
                <option value="printer">{isId ? 'Cetak / Kualitas Tinggi (300 DPI)' : 'Printer / High Quality (300 DPI)'}</option>
                <option value="prepress">{isId ? 'Prepress / Arsip Warna' : 'Prepress / Color Preserved'}</option>
              </select>
            </div>
          </div>

          {opts.pageSize === 'custom' && (
            <div className="rounded-md border border-blue-200 dark:border-blue-500/30 bg-blue-50/50 dark:bg-blue-500/10 p-2.5 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] font-semibold text-gray-800 dark:text-gray-200">
                  {isId ? 'Ukuran Halaman Kustom' : 'Custom Page Dimensions'}
                </span>
                {(() => {
                  const [widthPt, heightPt] = resolvePdfDimensionsPt({
                    pageSize: 'custom',
                    orientation: opts.pageOrientation,
                    customWidth: opts.pdfCustomWidth ?? 210,
                    customHeight: opts.pdfCustomHeight ?? 297,
                    customUnit: opts.pdfCustomUnit ?? 'mm',
                  });
                  return (
                    <span className="text-[10px] font-mono text-blue-700 dark:text-blue-300 tabular-nums">
                      {Math.round(widthPt)} × {Math.round(heightPt)} pt
                    </span>
                  );
                })()}
              </div>
              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className={labelCls} htmlFor={`pdfcw-${item.id}`}>
                    {isId ? 'Lebar' : 'Width'}
                  </label>
                  <input
                    id={`pdfcw-${item.id}`}
                    type="number"
                    step="any"
                    min={0.1}
                    value={opts.pdfCustomWidth ?? 210}
                    onChange={(e) =>
                      onUpdateOptions(item.id, {
                        pdfCustomWidth: e.target.value ? Number(e.target.value) : undefined,
                      })
                    }
                    className={inputCls}
                  />
                </div>
                <div>
                  <label className={labelCls} htmlFor={`pdfch-${item.id}`}>
                    {isId ? 'Tinggi' : 'Height'}
                  </label>
                  <input
                    id={`pdfch-${item.id}`}
                    type="number"
                    step="any"
                    min={0.1}
                    value={opts.pdfCustomHeight ?? 297}
                    onChange={(e) =>
                      onUpdateOptions(item.id, {
                        pdfCustomHeight: e.target.value ? Number(e.target.value) : undefined,
                      })
                    }
                    className={inputCls}
                  />
                </div>
                <div>
                  <label className={labelCls} htmlFor={`pdfcu-${item.id}`}>
                    {isId ? 'Satuan' : 'Unit'}
                  </label>
                  <select
                    id={`pdfcu-${item.id}`}
                    value={opts.pdfCustomUnit || 'mm'}
                    onChange={(e) =>
                      onUpdateOptions(item.id, { pdfCustomUnit: e.target.value as PdfCustomUnit })
                    }
                    className={inputCls}
                  >
                    <option value="mm">mm (Milimeter)</option>
                    <option value="cm">cm (Sentimeter)</option>
                    <option value="in">in (Inci / Inch)</option>
                    <option value="ft">ft (Kaki / Feet)</option>
                  </select>
                </div>
              </div>
            </div>
          )}

          {/* PDF Security Lock (Open, Write/Modify, Print, Copy, Lock All) */}
          <div className="pt-2 border-t border-gray-200 dark:border-gray-800 space-y-2">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold text-gray-700 dark:text-gray-300">
              <Lock className="w-3.5 h-3.5 text-amber-500" />
              <span>{isId ? 'Keamanan & Kunci PDF (Enkripsi AES-256)' : 'PDF Security & Locks (AES-256)'}</span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <input
                type="password"
                autoComplete="new-password"
                value={opts.pdfUserPassword || ''}
                onChange={(e) => onUpdateOptions(item.id, { pdfUserPassword: e.target.value })}
                placeholder={isId ? 'Kata sandi buka berkas (Lock Open)' : 'Open password (User)'}
                className={inputCls}
              />
              <input
                type="password"
                autoComplete="new-password"
                value={opts.pdfOwnerPassword || ''}
                onChange={(e) => onUpdateOptions(item.id, { pdfOwnerPassword: e.target.value })}
                placeholder={isId ? 'Kata sandi izin / pemilik (Owner)' : 'Permissions password (Owner)'}
                className={inputCls}
              />
            </div>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[11px] text-gray-700 dark:text-gray-300">
              <label className="inline-flex items-center gap-1.5 cursor-pointer font-medium">
                <input
                  type="checkbox"
                  checked={Boolean(opts.pdfLockAll)}
                  onChange={(e) =>
                    onUpdateOptions(item.id, {
                      pdfLockAll: e.target.checked,
                      pdfAllowPrint: !e.target.checked,
                      pdfAllowModify: !e.target.checked,
                      pdfAllowCopy: !e.target.checked,
                    })
                  }
                  className="rounded border-gray-300 dark:border-gray-700 text-blue-600"
                />
                <span>{isId ? 'Kunci Semua (Lock All)' : 'Lock All'}</span>
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={opts.pdfLockAll ? true : opts.pdfAllowPrint === false}
                  disabled={Boolean(opts.pdfLockAll)}
                  onChange={(e) => onUpdateOptions(item.id, { pdfAllowPrint: !e.target.checked })}
                  className="rounded border-gray-300 dark:border-gray-700 text-blue-600"
                />
                <span>{isId ? 'Kunci Cetak (Lock Print)' : 'Lock Print'}</span>
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={opts.pdfLockAll ? true : opts.pdfAllowModify === false}
                  disabled={Boolean(opts.pdfLockAll)}
                  onChange={(e) => onUpdateOptions(item.id, { pdfAllowModify: !e.target.checked })}
                  className="rounded border-gray-300 dark:border-gray-700 text-blue-600"
                />
                <span>{isId ? 'Kunci Edit / Tulis (Lock Write)' : 'Lock Write/Modify'}</span>
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={opts.pdfLockAll ? true : opts.pdfAllowCopy === false}
                  disabled={Boolean(opts.pdfLockAll)}
                  onChange={(e) => onUpdateOptions(item.id, { pdfAllowCopy: !e.target.checked })}
                  className="rounded border-gray-300 dark:border-gray-700 text-blue-600"
                />
                <span>{isId ? 'Kunci Salin Teks (Lock Copy)' : 'Lock Copy'}</span>
              </label>
            </div>
          </div>

          {/* Classic PDF Metadata Info Dictionary */}
          <div className="pt-2 border-t border-gray-200 dark:border-gray-800 space-y-2">
            <span className="block text-[11px] font-semibold text-gray-700 dark:text-gray-300">
              {isId ? 'Metadata PDF Klasik (Info Dictionary)' : 'Classic PDF Metadata (Info Dictionary)'}
            </span>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <input
                type="text"
                value={opts.pdfTitle || ''}
                onChange={(e) => onUpdateOptions(item.id, { pdfTitle: e.target.value })}
                placeholder={isId ? 'Judul (Title)' : 'Title'}
                className={inputCls}
              />
              <input
                type="text"
                value={opts.pdfAuthor || ''}
                onChange={(e) => onUpdateOptions(item.id, { pdfAuthor: e.target.value })}
                placeholder={isId ? 'Penulis (Author)' : 'Author'}
                className={inputCls}
              />
              <input
                type="text"
                value={opts.pdfSubject || ''}
                onChange={(e) => onUpdateOptions(item.id, { pdfSubject: e.target.value })}
                placeholder={isId ? 'Subjek (Subject)' : 'Subject'}
                className={inputCls}
              />
              <input
                type="text"
                value={opts.pdfKeywords || ''}
                onChange={(e) => onUpdateOptions(item.id, { pdfKeywords: e.target.value })}
                placeholder={isId ? 'Kata Kunci (Keywords)' : 'Keywords'}
                className={inputCls}
              />
              <input
                type="text"
                value={opts.pdfCreator || ''}
                onChange={(e) => onUpdateOptions(item.id, { pdfCreator: e.target.value })}
                placeholder={isId ? 'Aplikasi Pembuat (Creator)' : 'Creator'}
                className={inputCls}
              />
              <input
                type="text"
                value={opts.pdfProducer || ''}
                onChange={(e) => onUpdateOptions(item.id, { pdfProducer: e.target.value })}
                placeholder={isId ? 'Produser PDF (Producer)' : 'Producer'}
                className={inputCls}
              />
            </div>
          </div>
        </div>
      )}

      {/* 5. SPREADSHEET CONTROLS */}
      {capabilities.group === 'spreadsheet' && (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label className={labelCls} htmlFor={`delim-${item.id}`}>
              {isId ? 'Pemisah Kolom (Delimiter)' : 'Delimiter'}
            </label>
            <select
              id={`delim-${item.id}`}
              value={opts.delimiter || ','}
              onChange={(e) =>
                onUpdateOptions(item.id, { delimiter: e.target.value as ',' | ';' | '\t' })
              }
              className={inputCls}
            >
              <option value=",">Koma (,)</option>
              <option value=";">Titik koma (;)</option>
              <option value={'\t'}>Tab (TSV)</option>
            </select>
          </div>
          <div>
            <label className={labelCls} htmlFor={`sheet-${item.id}`}>
              {isId ? 'Nama Lembar (Sheet)' : 'Sheet Name'}
            </label>
            <input
              id={`sheet-${item.id}`}
              type="text"
              maxLength={31}
              value={opts.sheetName || ''}
              onChange={(e) => onUpdateOptions(item.id, { sheetName: e.target.value })}
              placeholder="Sheet1"
              className={inputCls}
            />
          </div>
          <div className="flex items-end pb-1">
            <label className="inline-flex items-center gap-2 text-xs text-gray-700 dark:text-gray-300 cursor-pointer">
              <input
                type="checkbox"
                checked={opts.prettyJson !== false}
                onChange={(e) => onUpdateOptions(item.id, { prettyJson: e.target.checked })}
                className="rounded border-gray-300 dark:border-gray-700 text-blue-600"
              />
              <span>{isId ? 'Format JSON Rapi (Pretty)' : 'Pretty JSON output'}</span>
            </label>
          </div>
        </div>
      )}

      {/* 5B. OFFICE DOCUMENT METADATA (DOCX, DOC, ODT, RTF, PPTX, ODP, XLSX, ODS) */}
      {capabilities.supportsOfficeMetadata && (
        <div
          className={
            capabilities.group === 'spreadsheet'
              ? 'pt-2 border-t border-gray-200 dark:border-gray-800 space-y-2'
              : 'space-y-2'
          }
        >
          <span className="block text-[11px] font-semibold text-gray-700 dark:text-gray-300">
            {isId
              ? 'Metadata Properti Dokumen Office (Core & App XML / ODF meta.xml)'
              : 'Office Document Properties Metadata (Core & App XML / ODF meta.xml)'}
          </span>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <input
              type="text"
              value={opts.docTitle || ''}
              onChange={(e) => onUpdateOptions(item.id, { docTitle: e.target.value })}
              placeholder={isId ? 'Judul Dokumen (Title)' : 'Document Title'}
              className={inputCls}
            />
            <input
              type="text"
              value={opts.docAuthor || ''}
              onChange={(e) => onUpdateOptions(item.id, { docAuthor: e.target.value })}
              placeholder={isId ? 'Penulis (Author / Creator)' : 'Author / Creator'}
              className={inputCls}
            />
            <input
              type="text"
              value={opts.docSubject || ''}
              onChange={(e) => onUpdateOptions(item.id, { docSubject: e.target.value })}
              placeholder={isId ? 'Subjek (Subject)' : 'Subject'}
              className={inputCls}
            />
            <input
              type="text"
              value={opts.docKeywords || ''}
              onChange={(e) => onUpdateOptions(item.id, { docKeywords: e.target.value })}
              placeholder={isId ? 'Kata Kunci (Keywords)' : 'Keywords'}
              className={inputCls}
            />
            <input
              type="text"
              value={opts.docCompany || ''}
              onChange={(e) => onUpdateOptions(item.id, { docCompany: e.target.value })}
              placeholder={isId ? 'Perusahaan / Organisasi' : 'Company / Organization'}
              className={inputCls}
            />
            <input
              type="text"
              value={opts.docDescription || ''}
              onChange={(e) => onUpdateOptions(item.id, { docDescription: e.target.value })}
              placeholder={isId ? 'Deskripsi / Ringkasan' : 'Description / Summary'}
              className={inputCls}
            />
          </div>
        </div>
      )}

      {/* 6. ARCHIVE CONTROLS */}
      {capabilities.group === 'archive' && (
        <div className="max-w-sm">
          <label className={labelCls} htmlFor={`archlvl-${item.id}`}>
            {isId ? 'Tingkat Kompresi Arsip' : 'Archive Compression Level'} ({opts.archiveCompressionLevel ?? 5} / 9)
          </label>
          <input
            id={`archlvl-${item.id}`}
            type="range"
            min={0}
            max={9}
            value={opts.archiveCompressionLevel ?? 5}
            onChange={(e) =>
              onUpdateOptions(item.id, { archiveCompressionLevel: Number(e.target.value) })
            }
            className="w-full accent-blue-600"
          />
          <div className="flex justify-between text-[10px] text-gray-500">
            <span>{isId ? '0 · Tanpa Kompresi (Cepat)' : '0 · Store (Fast)'}</span>
            <span>{isId ? '9 · Ultra (Ukuran Terkecil)' : '9 · Ultra (Smallest)'}</span>
          </div>
        </div>
      )}

      {/* 7. E-BOOK CONTROLS */}
      {capabilities.group === 'ebook' && (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          <div>
            <label className={labelCls}>{isId ? 'Judul Buku' : 'Book Title'}</label>
            <input
              type="text"
              value={opts.ebookTitle || ''}
              onChange={(e) => onUpdateOptions(item.id, { ebookTitle: e.target.value })}
              placeholder={isId ? 'Judul E-book' : 'E-book Title'}
              className={inputCls}
            />
          </div>
          <div>
            <label className={labelCls}>{isId ? 'Penulis' : 'Author'}</label>
            <input
              type="text"
              value={opts.ebookAuthor || ''}
              onChange={(e) => onUpdateOptions(item.id, { ebookAuthor: e.target.value })}
              placeholder={isId ? 'Nama Penulis' : 'Author Name'}
              className={inputCls}
            />
          </div>
          <div>
            <label className={labelCls}>{isId ? 'Bahasa (ISO)' : 'Language (ISO)'}</label>
            <select
              value={opts.ebookLanguage || ''}
              onChange={(e) => onUpdateOptions(item.id, { ebookLanguage: e.target.value })}
              className={inputCls}
            >
              <option value="">{isId ? 'Otomatis' : 'Auto'}</option>
              <option value="id">Indonesia (id)</option>
              <option value="en">English (en)</option>
              <option value="ja">Japanese (ja)</option>
              <option value="ar">Arabic (ar)</option>
            </select>
          </div>
          <div>
            <label className={labelCls}>{isId ? 'Penerbit (Publisher)' : 'Publisher'}</label>
            <input
              type="text"
              value={opts.ebookPublisher || ''}
              onChange={(e) => onUpdateOptions(item.id, { ebookPublisher: e.target.value })}
              placeholder={isId ? 'Nama Penerbit' : 'Publisher Name'}
              className={inputCls}
            />
          </div>
          <div>
            <label className={labelCls}>ISBN / Identifier</label>
            <input
              type="text"
              value={opts.ebookIsbn || ''}
              onChange={(e) => onUpdateOptions(item.id, { ebookIsbn: e.target.value })}
              placeholder="978-602-..."
              className={inputCls}
            />
          </div>
          <div>
            <label className={labelCls}>{isId ? 'Sinopsis / Deskripsi' : 'Synopsis / Description'}</label>
            <input
              type="text"
              value={opts.ebookDescription || ''}
              onChange={(e) => onUpdateOptions(item.id, { ebookDescription: e.target.value })}
              placeholder={isId ? 'Ringkasan singkat buku' : 'Short book synopsis'}
              className={inputCls}
            />
          </div>
        </div>
      )}

      {/* 8. VZ NATIVE PACKAGE CONTROLS */}
      {capabilities.group === 'vz_native' && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <div>
            <label className={labelCls}>{isId ? 'Judul Dokumen VZ' : 'VZ Document Title'}</label>
            <input
              type="text"
              value={opts.vzDocTitle || ''}
              onChange={(e) => onUpdateOptions(item.id, { vzDocTitle: e.target.value })}
              placeholder={item.file.name.replace(/\.[^.]+$/, '')}
              className={inputCls}
            />
          </div>
          <div>
            <label className={labelCls}>{isId ? 'Penulis / Organisasi' : 'Author / Organization'}</label>
            <input
              type="text"
              value={opts.vzAuthor || ''}
              onChange={(e) => onUpdateOptions(item.id, { vzAuthor: e.target.value })}
              placeholder="VZ Desk / VZ Library"
              className={inputCls}
            />
          </div>
        </div>
      )}

      {/* OCR Toggle & 2-Mode Searchable PDF options when eligible */}
      {capabilities.supportsOcr && (
        <div className="pt-2 border-t border-gray-200 dark:border-gray-800 space-y-2.5">
          <div className="flex flex-wrap items-center gap-3">
            <label className="inline-flex items-center gap-2 text-xs text-gray-800 dark:text-gray-200 cursor-pointer">
              <input
                type="checkbox"
                checked={Boolean(opts.ocrEnabled)}
                onChange={(e) => onUpdateOptions(item.id, { ocrEnabled: e.target.checked })}
                className="rounded border-gray-300 dark:border-gray-700 text-blue-600"
              />
              <ScanText className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
              <span>{isId ? 'Aktifkan OCR (Ekstrak Teks / Searchable PDF)' : 'Enable OCR (Extract Text / Searchable PDF)'}</span>
            </label>
            {opts.ocrEnabled && (
              <>
                <select
                  value={opts.ocrLanguage || 'ind+eng'}
                  onChange={(e) =>
                    onUpdateOptions(item.id, { ocrLanguage: e.target.value as OcrLanguageCode })
                  }
                  aria-label={isId ? 'Bahasa OCR' : 'OCR Language'}
                  className="px-2.5 py-1 text-xs rounded-md bg-white dark:bg-[#13161C] border border-gray-300 dark:border-gray-700 text-gray-900 dark:text-gray-100"
                >
                  <option value="ind+eng">Indonesia + Inggris</option>
                  <option value="ind">Indonesia</option>
                  <option value="eng">English</option>
                  <option value="jpn">Jepang</option>
                  <option value="ara">Arab</option>
                  <option value="chi_sim">Mandarin (Simplified)</option>
                </select>
                {item.targetExt === 'pdf' && (
                  <select
                    value={opts.ocrMode || 'searchable_pdf'}
                    onChange={(e) =>
                      onUpdateOptions(item.id, {
                        ocrMode: e.target.value as 'extract_text' | 'searchable_pdf',
                      })
                    }
                    aria-label={isId ? 'Mode OCR' : 'OCR Mode'}
                    className="px-2.5 py-1 text-xs rounded-md bg-white dark:bg-[#13161C] border border-gray-300 dark:border-gray-700 text-gray-900 dark:text-gray-100"
                  >
                    <option value="searchable_pdf">
                      {isId ? 'Searchable Text PDF' : 'Searchable Text PDF'}
                    </option>
                    <option value="extract_text">
                      {isId ? 'OCR Ekstrak Teks' : 'OCR Extract Text'}
                    </option>
                  </select>
                )}
              </>
            )}
          </div>

          {opts.ocrEnabled && item.targetExt === 'pdf' && (opts.ocrMode || 'searchable_pdf') === 'searchable_pdf' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pl-5">
              <div>
                <label className={labelCls}>
                  {isId ? 'Sub-Mode Searchable PDF' : 'Searchable PDF Sub-Mode'}
                </label>
                <select
                  value={opts.ocrPdfSubMode || 'dual_layer'}
                  onChange={(e) =>
                    onUpdateOptions(item.id, {
                      ocrPdfSubMode: e.target.value as 'dual_layer' | 'reflowed_clean',
                    })
                  }
                  className={inputCls}
                >
                  <option value="dual_layer">
                    {isId ? 'Dual-Layer Sandwiched (Visual Asli + Teks Rapi)' : 'Dual-Layer Sandwiched (Original Visual + Clean Text)'}
                  </option>
                  <option value="reflowed_clean">
                    {isId ? 'Reflowed Clean PDF (Susun Ulang Teks A4)' : 'Reflowed Clean PDF (Rebuilt Clean A4 Text)'}
                  </option>
                </select>
              </div>
              <div>
                <label className={labelCls}>
                  {isId ? 'PIN Kunci Salin Teks (Opsional · Anti-Copy)' : 'Copy-Protection PIN (Optional · Anti-Copy)'}
                </label>
                <input
                  type="password"
                  value={opts.ocrCopyProtectionPin || ''}
                  onChange={(e) =>
                    onUpdateOptions(item.id, {
                      ocrCopyProtectionPin: e.target.value,
                      pdfAllowCopy: e.target.value.trim().length === 0,
                      ...(e.target.value.trim() ? { pdfOwnerPassword: e.target.value } : {}),
                    })
                  }
                  placeholder={isId ? 'Kosongkan agar bisa disalin (Ctrl+C)' : 'Leave blank to allow copying'}
                  className={inputCls}
                />
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
