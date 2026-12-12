import React, { useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  Download,
  Film,
  Image as ImageIcon,
  Loader2,
  Sparkles,
  Upload,
  Waves,
} from 'lucide-react';
import type { ConversionOptions, ConversionQueueItem, Language } from '../types/converter';
import { normalizeExtension } from '../data/formats';
import {
  convertAudioToWavInBrowser,
  convertImageInBrowser,
  formatBytes,
} from '../utils/browserMediaEngine';
import { VisualMediaStudio, type VisualStudioMediaKind } from './VisualMediaStudio';

interface MediaStudioLiteViewProps {
  lang: Language;
  queue: ConversionQueueItem[];
  onSendToConverter: (file: File, targetExt: string, options: ConversionOptions) => void;
  onOpenConverter: () => void;
}

const IMAGE_ACCEPT = '.png,.jpg,.jpeg,.webp,.svg,.bmp,.gif,.avif,.ico,image/*';
const VIDEO_ACCEPT = '.mp4,.webm,.mov,.mkv,.avi,.gif,video/*';
const AUDIO_ACCEPT = '.mp3,.wav,.ogg,.oga,.m4a,.aac,.flac,.opus,.weba,audio/*';

function inferMediaKindFromFile(file: File): VisualStudioMediaKind {
  const ext = normalizeExtension(file.name.split('.').pop() || '');
  if (
    file.type.startsWith('audio/') ||
    ['mp3', 'wav', 'ogg', 'oga', 'm4a', 'm4r', 'aac', 'flac', 'opus', 'wma', 'aiff', 'ac3', 'amr', 'mka', 'weba'].includes(ext)
  ) {
    return 'audio';
  }
  if (
    file.type.startsWith('video/') ||
    ['mp4', 'webm', 'mov', 'mkv', 'avi', 'm4v', 'flv', 'wmv', '3gp', 'ogv', 'ts', 'mpeg', 'mpg'].includes(ext)
  ) {
    return 'video';
  }
  return 'image';
}

export const MediaStudioLiteView: React.FC<MediaStudioLiteViewProps> = ({
  lang,
  queue,
  onSendToConverter,
  onOpenConverter,
}) => {
  const isId = lang === 'id';
  const [activeTab, setActiveTab] = useState<VisualStudioMediaKind>('image');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [targetExt, setTargetExt] = useState<string>('png');
  const [options, setOptions] = useState<ConversionOptions>({
    resizeMode: 'contain',
    upscaleMode: 'sharp',
    quality: 90,
  });
  const [exporting, setExporting] = useState(false);
  const [exportStatus, setExportStatus] = useState<{
    message: string;
    downloadUrl?: string;
    fileName?: string;
    sizeBytes?: number;
  } | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const queueCandidates = useMemo(() => {
    return queue.filter((item) => inferMediaKindFromFile(item.file) === activeTab);
  }, [queue, activeTab]);

  const handleSelectTab = (tab: VisualStudioMediaKind) => {
    setActiveTab(tab);
    setSelectedFile(null);
    setExportStatus(null);
    setExportError(null);
    setTargetExt(tab === 'image' ? 'png' : tab === 'video' ? 'mp4' : 'wav');
    setOptions({ resizeMode: 'contain', upscaleMode: 'sharp', quality: 90 });
  };

  const handleFileChosen = (file: File) => {
    const kind = inferMediaKindFromFile(file);
    setActiveTab(kind);
    setSelectedFile(file);
    setExportStatus(null);
    setExportError(null);
    setTargetExt(kind === 'image' ? 'png' : kind === 'video' ? 'mp4' : 'wav');
    setOptions({ resizeMode: 'contain', upscaleMode: 'sharp', quality: 90 });
  };

  const handlePickFromQueue = (item: ConversionQueueItem) => {
    setSelectedFile(item.file);
    setTargetExt(item.targetExt || (activeTab === 'image' ? 'png' : activeTab === 'video' ? 'mp4' : 'wav'));
    setOptions({ ...item.options });
    setExportStatus(null);
    setExportError(null);
  };

  const handleUpdateOptions = (patch: Partial<ConversionOptions>) => {
    setOptions((prev) => ({ ...prev, ...patch }));
  };

  const handleDirectLocalExport = async () => {
    if (!selectedFile) return;
    setExporting(true);
    setExportError(null);
    if (exportStatus?.downloadUrl) {
      URL.revokeObjectURL(exportStatus.downloadUrl);
    }
    setExportStatus(null);

    try {
      const baseName = selectedFile.name.replace(/\.[^/.]+$/, '') || 'studio-output';
      if (activeTab === 'image') {
        const res = await convertImageInBrowser(selectedFile, targetExt, options);
        const outName = `${baseName}_${res.outputWidth}x${res.outputHeight}.${targetExt}`;
        const dlUrl = URL.createObjectURL(res.blob);
        setExportStatus({
          message: `${isId ? 'Berhasil diekspor lokal' : 'Exported locally'} · ${res.outputWidth}×${res.outputHeight} px (${formatBytes(res.blob.size)})`,
          downloadUrl: dlUrl,
          fileName: outName,
          sizeBytes: res.blob.size,
        });
        const a = document.createElement('a');
        a.href = dlUrl;
        a.download = outName;
        a.click();
      } else if (activeTab === 'audio' && targetExt === 'wav') {
        const res = await convertAudioToWavInBrowser(selectedFile, options);
        const outName = `${baseName}_edited.wav`;
        const dlUrl = URL.createObjectURL(res.blob);
        setExportStatus({
          message: `${isId ? 'Berhasil diekspor WAV lokal' : 'Exported local WAV'} · ${res.notes} (${formatBytes(res.blob.size)})`,
          downloadUrl: dlUrl,
          fileName: outName,
          sizeBytes: res.blob.size,
        });
        const a = document.createElement('a');
        a.href = dlUrl;
        a.download = outName;
        a.click();
      } else {
        onSendToConverter(selectedFile, targetExt, options);
        onOpenConverter();
      }
    } catch (err) {
      setExportError(err instanceof Error ? err.message : isId ? 'Gagal mengekspor media.' : 'Failed to export media.');
    } finally {
      setExporting(false);
    }
  };

  const acceptAttr = activeTab === 'image' ? IMAGE_ACCEPT : activeTab === 'video' ? VIDEO_ACCEPT : AUDIO_ACCEPT;
  const sourceExt = selectedFile ? normalizeExtension(selectedFile.name.split('.').pop() || '') : '';

  return (
    <div className="space-y-5">
      {/* Section Header + Coming Soon Ecosystem Context */}
      <div className="rounded-xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#13161C] p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
            <span>convert.vz.gay</span>
            <span aria-hidden="true">/</span>
            <span className="font-medium text-blue-600 dark:text-blue-400">Media Studio Lite</span>
            <span aria-hidden="true">·</span>
            <span>
              {isId
                ? 'Studio penuh multi-track segera hadir di media.vz.gay / studio.vz.gay'
                : 'Full multi-track studio coming soon at media.vz.gay / studio.vz.gay'}
            </span>
          </div>
          <h1 className="font-display font-bold text-xl sm:text-2xl text-slate-900 dark:text-slate-100">
            {isId ? 'Media Studio Lite — Kanvas Visual Foto, Video & Audio' : 'Media Studio Lite — Visual Photo, Video & Audio Canvas'}
          </h1>
          <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 max-w-3xl">
            {isId
              ? 'Potong (crop) tarik-garis, putar, ubah ukuran dengan upscale tajam (termasuk SVG vektor bebas batas resolusi), serta potong rentang video dan gelombang suara audio secara visual — 100% langsung di browser tanpa biaya tambahan.'
              : 'Visually drag-crop, rotate, resize & sharpen-upscale (including lossless SVG vector rasterization), and trim video timelines or interactive audio waveforms — 100% locally in your browser.'}
          </p>
        </div>

        {/* Mode Segmented Selector */}
        <div className="inline-flex items-center p-1 rounded-lg bg-slate-100 dark:bg-[#0F1218] border border-slate-200 dark:border-[#232732] shrink-0 self-start md:self-auto">
          {(
            [
              { id: 'image', icon: ImageIcon, label: isId ? 'Foto & Vektor' : 'Photo & Vector' },
              { id: 'video', icon: Film, label: isId ? 'Video & GIF' : 'Video & GIF' },
              { id: 'audio', icon: Waves, label: isId ? 'Gelombang Audio' : 'Audio Wave' },
            ] as const
          ).map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => handleSelectTab(tab.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-white dark:bg-[#1C212D] text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {tab.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* File Picker / Queue Picker when no file selected */}
      <input
        ref={fileInputRef}
        type="file"
        accept={acceptAttr}
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) handleFileChosen(f);
          e.target.value = '';
        }}
      />

      {!selectedFile ? (
        <div className="rounded-xl border border-dashed border-slate-300 dark:border-[#2E3444] bg-white dark:bg-[#13161C] p-8 sm:p-10 text-center space-y-5">
          <div className="mx-auto w-12 h-12 rounded-xl bg-blue-50 dark:bg-blue-950/50 border border-blue-200/70 dark:border-blue-800/60 flex items-center justify-center text-blue-600 dark:text-blue-400">
            {activeTab === 'audio' ? (
              <Waves className="w-6 h-6" />
            ) : activeTab === 'video' ? (
              <Film className="w-6 h-6" />
            ) : (
              <ImageIcon className="w-6 h-6" />
            )}
          </div>
          <div className="space-y-1.5 max-w-lg mx-auto">
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              {activeTab === 'image'
                ? isId
                  ? 'Buka Foto atau Vektor SVG di Kanvas Visual'
                  : 'Open Photo or SVG Vector in Visual Canvas'
                : activeTab === 'video'
                  ? isId
                    ? 'Buka Video atau GIF untuk Crop Frame & Potong Timeline'
                    : 'Open Video or GIF for Frame Crop & Timeline Trim'
                  : isId
                    ? 'Buka Berkas Audio untuk Visualisasi Gelombang & Trim'
                    : 'Open Audio File for Waveform Visualization & Trim'}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {activeTab === 'image'
                ? isId
                  ? 'Mendukung SVG, PNG, JPG, WebP, BMP, AVIF, ICO. Ubah ukuran kecil → besar (mis. SVG 32px → PNG 1024×1024 tajam) atau besar → kecil.'
                  : 'Supports SVG, PNG, JPG, WebP, BMP, AVIF, ICO. Resize small → large (e.g. 32px SVG → crisp 1024×1024 PNG) or downscale cleanly.'
                : activeTab === 'video'
                  ? isId
                    ? 'Tarik area crop visual, putar orientasi, lalu geser penanda timeline untuk mengirim pengaturan presisi ke mesin konversi video.'
                    : 'Drag visual crop area, rotate orientation, and adjust timeline trim markers to send exact settings to the video converter.'
                  : isId
                    ? 'Lihat gelombang suara interaktif, dengarkan langsung di browser, potong rentang presisi, lalu ekspor WAV lokal atau kirim ke MP3/FLAC/OGG.'
                    : 'Inspect interactive audio waveforms, play locally in browser, trim exact ranges, then export WAV locally or send to MP3/FLAC/OGG.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold bg-blue-600 hover:bg-blue-700 text-white shadow-xs whitespace-nowrap"
            >
              <Upload className="w-4 h-4" />
              {isId ? 'Pilih Berkas dari Perangkat' : 'Choose File from Device'}
            </button>
          </div>

          {queueCandidates.length > 0 && (
            <div className="pt-4 border-t border-slate-100 dark:border-[#232732] max-w-2xl mx-auto space-y-2">
              <p className="text-xs font-medium text-slate-600 dark:text-slate-400">
                {isId ? 'Atau buka langsung dari Antrean Konversi Anda:' : 'Or open directly from your active Conversion Queue:'}
              </p>
              <div className="flex flex-wrap items-center justify-center gap-2">
                {queueCandidates.slice(0, 8).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handlePickFromQueue(item)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-mono border border-slate-200 dark:border-[#2A303E] bg-slate-50 dark:bg-[#171B24] text-slate-700 dark:text-slate-200 hover:border-blue-500 whitespace-nowrap"
                  >
                    <span className="truncate max-w-[180px]">{item.file.name}</span>
                    <ArrowRight className="w-3 h-3 text-slate-400" />
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-3">
          {/* Embedded Visual Canvas Toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-2 px-1">
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium border border-slate-200 dark:border-[#2A303E] bg-white dark:bg-[#13161C] text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#1C212D] whitespace-nowrap"
            >
              <Upload className="w-3.5 h-3.5" />
              {isId ? 'Ganti Berkas' : 'Switch File'}
            </button>

            <div className="flex flex-wrap items-center gap-2">
              <label className="inline-flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400">
                <span>{isId ? 'Format Tujuan:' : 'Output Format:'}</span>
                <select
                  value={targetExt}
                  onChange={(e) => setTargetExt(e.target.value)}
                  className="px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-[#2A303E] bg-white dark:bg-[#13161C] text-xs font-mono font-semibold text-slate-900 dark:text-slate-100"
                >
                  {activeTab === 'image' && (
                    <>
                      <option value="png">.PNG (Lossless / Transparan)</option>
                      <option value="jpg">.JPG (Foto Ringkas)</option>
                      <option value="webp">.WebP (Web Modern)</option>
                      <option value="ico">.ICO (Favicon)</option>
                      <option value="bmp">.BMP (24-bit)</option>
                      <option value="svg">.SVG (Vektor)</option>
                      <option value="pdf">.PDF (Dokumen)</option>
                    </>
                  )}
                  {activeTab === 'video' && (
                    <>
                      <option value="mp4">.MP4 (H.264 Universal)</option>
                      <option value="webm">.WebM (VP9 Web)</option>
                      <option value="gif">.GIF (Animasi)</option>
                      <option value="mov">.MOV (QuickTime)</option>
                      <option value="mkv">.MKV (Matroska)</option>
                    </>
                  )}
                  {activeTab === 'audio' && (
                    <>
                      <option value="wav">.WAV (Lokal Instan · PCM 16-bit)</option>
                      <option value="mp3">.MP3 (Via Antrean Konverter)</option>
                      <option value="m4a">.M4A / AAC (Via Antrean)</option>
                      <option value="ogg">.OGG Vorbis (Via Antrean)</option>
                      <option value="flac">.FLAC Lossless (Via Antrean)</option>
                    </>
                  )}
                </select>
              </label>
            </div>
          </div>

          <VisualMediaStudio
            file={selectedFile}
            sourceExt={sourceExt}
            targetExt={targetExt}
            mediaKind={activeTab}
            options={options}
            lang={lang}
            variant="embedded"
            onUpdateOptions={handleUpdateOptions}
            footerAction={
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    onSendToConverter(selectedFile, targetExt, options);
                    onOpenConverter();
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium border border-slate-200 dark:border-[#2A303E] bg-white dark:bg-[#171B24] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#1F2430] whitespace-nowrap"
                >
                  <Sparkles className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                  {isId ? 'Kirim ke Antrean Konverter' : 'Send to Converter Queue'}
                </button>

                {(activeTab === 'image' || (activeTab === 'audio' && targetExt === 'wav')) && (
                  <button
                    type="button"
                    disabled={exporting}
                    onClick={handleDirectLocalExport}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md text-xs font-semibold bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white whitespace-nowrap"
                  >
                    {exporting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
                    {isId ? `Ekspor & Unduh .${targetExt.toUpperCase()}` : `Export & Download .${targetExt.toUpperCase()}`}
                  </button>
                )}
              </div>
            }
          />

          {exportStatus && (
            <div className="rounded-lg border border-emerald-200 dark:border-emerald-800/60 bg-emerald-50 dark:bg-emerald-950/30 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-emerald-800 dark:text-emerald-300">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span className="font-mono tabular-nums">{exportStatus.message}</span>
              </div>
              {exportStatus.downloadUrl && exportStatus.fileName && (
                <a
                  href={exportStatus.downloadUrl}
                  download={exportStatus.fileName}
                  className="font-semibold underline hover:no-underline whitespace-nowrap"
                >
                  {isId ? 'Unduh Ulang' : 'Download Again'}
                </a>
              )}
            </div>
          )}

          {exportError && (
            <div className="rounded-lg border border-red-200 dark:border-red-800/60 bg-red-50 dark:bg-red-950/30 px-4 py-2.5 text-xs text-red-700 dark:text-red-300">
              {exportError}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
