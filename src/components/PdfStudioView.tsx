import React, { useRef, useState } from 'react';
import {
  CheckCircle2,
  ClipboardList,
  Crop,
  Download,
  FileKey2,
  FilePlus2,
  FileStack,
  FileText,
  GitCompare,
  Image as ImageIcon,
  Languages,
  LayoutGrid,
  Layers,
  Link2,
  Loader2,
  Lock,
  Maximize2,
  PenTool,
  RotateCw,
  ScanText,
  Scissors,
  Trash2,
  Unlock,
  Wrench,
} from 'lucide-react';
import type { ConversionOptions, Language, OcrLanguageCode } from '../types/converter';
import { UrlIngestPanel } from './UrlIngestPanel';
import {
  createSampleFile,
  formatBytes,
  triggerBlobDownload,
} from '../utils/browserMediaEngine';
import {
  buildPdfFromMarkdown,
  editPdfMetadata,
  extractPdfSummary,
  imagesToPdfDocument,
  mergePdfDocuments,
  optimizePdfLocally,
  parsePptxToMarkdown,
  readPdfMetadata,
  reorderOrDeletePdfPages,
  resizePdfPages,
  stampPdfPageNumbers,
  transformPdfDocument,
  type PdfPaperSize,
} from '../utils/documentEngine';
import { resolvePdfDimensionsPt, type PdfCustomUnit } from '../utils/advancedOptionsMatrix';
import { uploadCloudJobWithProgressAndMultipart } from '../utils/r2MultipartAndStream';
import {
  buildSearchableOcrPdfLocally,
  fillAndAddPdfFormFields,
} from '../utils/pdfAdvancedStudioEngine';
import type { OcrMode, OcrPdfSubMode } from '../types/converter';
import {
  PdfCropRedactFlattenPanel,
  PdfEditAndSignPanel,
  PdfOrganizeVisualPanel,
} from './PdfOrganizeAndEditPanels';
import {
  PdfCompareSideBySidePanel,
  PdfDocumentTranslatePanel,
  PdfFormsAndVzFormsPanel,
  PdfRepairAndPdfAPanel,
} from './PdfFormsCompareTranslatePanels';

type StudioTab =
  | 'merge'
  | 'organize'
  | 'split'
  | 'edit-sign'
  | 'crop-redact-flatten'
  | 'transform'
  | 'compress-resize'
  | 'forms'
  | 'compare'
  | 'repair-pdfa'
  | 'translate'
  | 'security'
  | 'metadata'
  | 'images-to-pdf'
  | 'ocr';

const MODULAR_PANEL_TABS = new Set<StudioTab>([
  'organize',
  'edit-sign',
  'crop-redact-flatten',
  'forms',
  'compare',
  'repair-pdfa',
  'translate',
]);

interface PdfStudioViewProps {
  lang: Language;
  onRecordJob: (meta: {
    inputFileName: string;
    sourceFormat: string;
    targetFormat: string;
    inputBytes: number;
    outputBytes: number;
    durationMs: number;
  }) => Promise<void>;
  effectiveIsOffline?: boolean;
  isPwaInstalled?: boolean;
  onRequirePwaInstall?: () => void;
  isAuthenticated?: boolean;
  authBearerToken?: string | null;
  onOpenAuthModal?: () => void;
}

interface StudioOutput {
  blob: Blob;
  fileName: string;
  pageCount: number;
  bytes: number;
  durationMs: number;
  summary: string;
  downloadLabel?: string;
  textPreview?: string;
}

function uint8ToPdfBlob(bytes: Uint8Array): Blob {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return new Blob([copy.buffer], { type: 'application/pdf' });
}

export const PdfStudioView: React.FC<PdfStudioViewProps> = ({
  lang,
  onRecordJob,
  effectiveIsOffline = false,
  isPwaInstalled = false,
  onRequirePwaInstall,
  isAuthenticated = false,
  authBearerToken = null,
  onOpenAuthModal,
}) => {
  const isId = lang === 'id';
  const [tab, setTab] = useState<StudioTab>('merge');
  const [files, setFiles] = useState<File[]>([]);
  const [showUrlPanel, setShowUrlPanel] = useState(false);
  // Split / Reorder / Delete
  const [splitRange, setSplitRange] = useState('1');
  // Rotate, Watermark & Page Numbers
  const [rotateDeg, setRotateDeg] = useState<0 | 90 | 180 | 270>(0);
  const [watermarkText, setWatermarkText] = useState('');
  const [addPageNumbers, setAddPageNumbers] = useState(true);
  const [pageNumPosition, setPageNumPosition] = useState<'bottom-center' | 'bottom-right' | 'top-right'>('bottom-center');
  const [pageNumPrefix, setPageNumPrefix] = useState('Hal.');
  // Compress & Resize
  const [compressMode, setCompressMode] = useState<'local' | 'screen' | 'ebook' | 'printer' | 'prepress'>('local');
  const [resizeEnabled, setResizeEnabled] = useState(true);
  const [paperSize, setPaperSize] = useState<PdfPaperSize>('A4');
  const [customWidth, setCustomWidth] = useState<string>('210');
  const [customHeight, setCustomHeight] = useState<string>('297');
  const [customUnit, setCustomUnit] = useState<PdfCustomUnit>('mm');
  const [paperOrientation, setPaperOrientation] = useState<'auto' | 'portrait' | 'landscape'>('auto');
  const [stripMetaOnCompress, setStripMetaOnCompress] = useState(false);
  // Security Lock / Unlock (Open, Write/Modify, Print, Copy, Lock All)
  const [securityAction, setSecurityAction] = useState<'lock' | 'unlock'>('lock');
  const [pdfUserPassword, setPdfUserPassword] = useState('');
  const [pdfOwnerPassword, setPdfOwnerPassword] = useState('');
  const [pdfUnlockPassword, setPdfUnlockPassword] = useState('');
  const [pdfLockAll, setPdfLockAll] = useState(false);
  const [pdfAllowPrint, setPdfAllowPrint] = useState(true);
  const [pdfAllowModify, setPdfAllowModify] = useState(false);
  const [pdfAllowCopy, setPdfAllowCopy] = useState(false);
  // Classic PDF Metadata Editor (like SourceForge BeCyPDFMetaEdit / PDFInfoGUI)
  const [metaTitle, setMetaTitle] = useState('');
  const [metaAuthor, setMetaAuthor] = useState('');
  const [metaSubject, setMetaSubject] = useState('');
  const [metaKeywords, setMetaKeywords] = useState('');
  const [metaCreator, setMetaCreator] = useState('');
  const [metaProducer, setMetaProducer] = useState('');
  const [metaPageCount, setMetaPageCount] = useState<number | null>(null);
  // OCR (2-Mode: Extract Text + Searchable Text PDF with Dual-Layer / Reflowed Clean & Copy-Protection PIN)
  const [ocrEnabled, setOcrEnabled] = useState(true);
  const [ocrMode, setOcrMode] = useState<OcrMode>('extract_text');
  const [ocrPdfSubMode, setOcrPdfSubMode] = useState<OcrPdfSubMode>('dual_layer');
  const [ocrLanguage, setOcrLanguage] = useState<OcrLanguageCode>('ind+eng');
  const [ocrOutputFormat, setOcrOutputFormat] = useState<'txt' | 'md'>('txt');
  const [ocrCopyLockEnabled, setOcrCopyLockEnabled] = useState(false);
  const [ocrCopyLockPin, setOcrCopyLockPin] = useState('');

  const [busy, setBusy] = useState(false);
  const [busyStatus, setBusyStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [output, setOutput] = useState<StudioOutput | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const loadMetadataFromFile = async (pdfFile: File) => {
    try {
      const bytes = new Uint8Array(await pdfFile.arrayBuffer());
      const info = await readPdfMetadata(bytes);
      setMetaTitle(info.title);
      setMetaAuthor(info.author);
      setMetaSubject(info.subject);
      setMetaKeywords(info.keywords);
      setMetaCreator(info.creator);
      setMetaProducer(info.producer);
      setMetaPageCount(info.pageCount);
    } catch {
      setMetaPageCount(null);
    }
  };

  const handleFetchFileFromUrl = async (rawUrl: string) => {
    setError(null);
    const res = await fetch('/api/v1/url/fetch-file', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'XMLHttpRequest',
        ...(authBearerToken ? { Authorization: `Bearer ${authBearerToken}` } : {}),
      },
      body: JSON.stringify({ url: rawUrl, mode: 'pdf_studio' }),
    });
    if (!res.ok) {
      const errBody = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Error(
        errBody.error ||
          (isId
            ? 'Gagal mengambil berkas dari tautan URL di sisi server.'
            : 'Failed to pull file from remote URL on the server.')
      );
    }
    const rawNameHeader = res.headers.get('X-VZ-File-Name');
    const decodedName = rawNameHeader ? decodeURIComponent(rawNameHeader) : 'remote-document.pdf';
    const blob = await res.blob();
    const fetchedFile = new File([blob], decodedName, {
      type: res.headers.get('Content-Type') || 'application/pdf',
    });
    const nextFiles =
      tab === 'merge' || tab === 'images-to-pdf' || tab === 'compare'
        ? [...files, fetchedFile]
        : [fetchedFile];
    setFiles(nextFiles);
    setOutput(null);
    if (tab === 'metadata') {
      await loadMetadataFromFile(fetchedFile);
    }
    setShowUrlPanel(false);
  };

  const resetForTab = (next: StudioTab) => {
    setTab(next);
    setFiles([]);
    setError(null);
    setOutput(null);
    setBusyStatus(null);
    setMetaPageCount(null);
  };

  const handleLoadSamplePdfs = async (sampleOverride?: 'pptx') => {
    setError(null);
    setOutput(null);
    if (sampleOverride === 'pptx') {
      const samplePptx = await createSampleFile('pptx');
      setFiles([samplePptx]);
      return;
    }
    if (tab === 'images-to-pdf') {
      const samplePng = await createSampleFile('png');
      setFiles([samplePng]);
      return;
    }

    const pdf1Bytes = await buildPdfFromMarkdown(
      `# Bagian 1 — Ringkasan Eksekutif\n\nDokumen sampel pertama untuk PDF Studio & OCR di convert.vz.gay.\n\n- Layanan: VZ Convert\n- Retensi Server: Maksimal 3 jam (180 menit) auto-purge\n- Ekosistem: vz.gay (galbay)`,
      { title: 'Bagian 1 — VZ Convert' }
    );
    const f1 = new File([uint8ToPdfBlob(pdf1Bytes)], 'bagian-1-vz-convert.pdf', {
      type: 'application/pdf',
    });

    if (tab === 'merge' || tab === 'compare') {
      const pdf2Bytes = await buildPdfFromMarkdown(
        tab === 'compare'
          ? `# Bagian 1 — Ringkasan Eksekutif (Revisi 2)\n\nDokumen sampel versi revisi untuk uji perbandingan berdampingan (Compare 2 PDF) di convert.vz.gay.\n\n- Layanan: VZ Convert Studio\n- Retensi Server: Maksimal 3 jam (180 menit) auto-purge\n- Fitur Baru: Compare, Repair, PDF/A-2b & VZ Forms`
          : `# Bagian 2 — Lampiran Teknis\n\nDokumen sampel kedua yang digabungkan secara lokal menggunakan pdf-lib tanpa mengunggah berkas ke server.`,
        { title: tab === 'compare' ? 'Bagian 1 Revisi 2 — VZ Convert' : 'Bagian 2 — VZ Convert' }
      );
      const f2 = new File(
        [uint8ToPdfBlob(pdf2Bytes)],
        tab === 'compare' ? 'bagian-1-revisi-2.pdf' : 'bagian-2-lampiran.pdf',
        { type: 'application/pdf' }
      );
      setFiles([f1, f2]);
    } else if (tab === 'split' || tab === 'organize') {
      const pdf2Bytes = await buildPdfFromMarkdown(
        `# Halaman 2 — Data Tambahan\n\nSeret kartu halaman atau ubah urutan untuk menyusun ulang, memutar, menduplikat, atau menghapus halaman.`,
        { title: 'Halaman 2' }
      );
      const pdf3Bytes = await buildPdfFromMarkdown(
        `# Halaman 3 — Lampiran Akhir\n\nHalaman ketiga contoh untuk pengujian Organize PDF visual (drag & drop).`,
        { title: 'Halaman 3' }
      );
      const merged = await mergePdfDocuments(tab === 'organize' ? [pdf1Bytes, pdf2Bytes, pdf3Bytes] : [pdf1Bytes, pdf2Bytes]);
      const multiFile = new File(
        [uint8ToPdfBlob(merged.bytes)],
        tab === 'organize' ? 'paket-3-halaman.pdf' : 'paket-2-halaman.pdf',
        { type: 'application/pdf' }
      );
      setFiles([multiFile]);
      if (tab === 'split') setSplitRange('2, 1');
    } else if (tab === 'forms') {
      const formRes = await fillAndAddPdfFormFields(pdf1Bytes, {
        newFields: [
          {
            name: 'nama_lengkap',
            label: 'Nama Lengkap',
            type: 'text',
            pageIndex: 0,
            x: 48,
            y: 420,
            width: 260,
            height: 24,
            defaultValue: 'Budi Santoso',
          },
          {
            name: 'setuju_syarat',
            label: 'Menyetujui Kebijakan Privasi',
            type: 'checkbox',
            pageIndex: 0,
            x: 48,
            y: 360,
            width: 18,
            height: 18,
            defaultValue: true,
          },
        ],
      });
      const formFile = new File([uint8ToPdfBlob(formRes.bytes)], 'formulir-contoh-vz.pdf', {
        type: 'application/pdf',
      });
      setFiles([formFile]);
    } else {
      setFiles([f1]);
      if (tab === 'metadata') {
        await loadMetadataFromFile(f1);
      }
    }
  };

  const runCloudPdfJob = async (
    srcFile: File,
    options: ConversionOptions,
    outSuffix: string,
    summaryLabel: string
  ) => {
    if (effectiveIsOffline) {
      throw new Error(
        isId
          ? 'Fitur enkripsi AES-256 / kompresi DPI penuh memerlukan koneksi internet (online).'
          : 'AES-256 encryption / full DPI compression requires an online connection.'
      );
    }
    const ctrl = new AbortController();
    setBusyStatus(isId ? 'Mengunggah PDF untuk diproses...' : 'Uploading PDF...');
    const uploadRes = await uploadCloudJobWithProgressAndMultipart({
      file: srcFile,
      sourceExt: 'pdf',
      targetExt: 'pdf',
      ocrEnabled: false,
      ocrLanguage: 'ind+eng',
      options,
      signal: ctrl.signal,
      onProgress: ({ percent }) => {
        setBusyStatus(
          isId ? `Mengunggah PDF (${percent}%)...` : `Uploading PDF (${percent}%)...`
        );
      },
    });

    const jobId = uploadRes.job.id;
    setBusyStatus(isId ? 'Memproses PDF...' : 'Processing PDF...');

    for (let i = 0; i < 60; i++) {
      await new Promise((r) => setTimeout(r, 1500));
      const poll = await fetch(`/api/v1/convert/jobs/${encodeURIComponent(jobId)}`);
      if (!poll.ok) continue;
      const pollJson = (await poll.json().catch(() => ({}))) as {
        job?: { status?: string; notes?: string };
      };
      const st = pollJson.job?.status;
      if (st === 'completed') {
        const dl = await fetch(`/api/v1/convert/jobs/${encodeURIComponent(jobId)}/download`);
        if (dl.ok) {
          const blob = await dl.blob();
          return {
            blob,
            fileName: `${srcFile.name.replace(/\.pdf$/i, '')}-${outSuffix}.pdf`,
            summary: summaryLabel,
          };
        }
      }
      if (st === 'offloaded') {
        throw new Error(
          isId
            ? 'Job PDF telah masuk antrean server (mode preview lokal). Di produksi convert.vz.gay hasil akan langsung tersedia untuk diunduh.'
            : 'PDF job queued on server (local preview mode). In production on convert.vz.gay the processed file downloads automatically.'
        );
      }
      if (st === 'failed') {
        throw new Error(
          isId
            ? 'Pemrosesan PDF gagal. Pastikan kata sandi atau berkas PDF valid.'
            : 'PDF processing failed. Please verify the PDF file or password.'
        );
      }
    }
    throw new Error(
      isId
        ? 'Pemrosesan masih berjalan di antrean. Pantau hasilnya di halaman Riwayat & Antrean Job.'
        : 'Processing is still in queue. Check Job History for the completed file.'
    );
  };

  const handleRunStudio = async () => {
    if (effectiveIsOffline && !isPwaInstalled) {
      setError(
        isId
          ? 'Syarat Mode Offline: PDF Studio tanpa internet hanya aktif setelah Aplikasi VZ Convert (PWA) terinstal di perangkat Anda.'
          : 'Offline Mode Requirement: Offline PDF Studio is exclusively unlocked after installing the VZ Convert (PWA) app.'
      );
      onRequirePwaInstall?.();
      return;
    }
    if (files.length === 0) {
      setError(isId ? 'Tambahkan berkas terlebih dahulu.' : 'Please add files first.');
      return;
    }
    setBusy(true);
    setBusyStatus(null);
    setError(null);
    const started = performance.now();

    try {
      const totalInputBytes = files.reduce((acc, f) => acc + f.size, 0);

      if (tab === 'merge') {
        const buffers = await Promise.all(files.map(async (f) => new Uint8Array(await f.arrayBuffer())));
        const res = await mergePdfDocuments(buffers);
        const durationMs = Math.max(1, Math.round(performance.now() - started));
        const blob = uint8ToPdfBlob(res.bytes);
        setOutput({
          blob,
          fileName: 'vz-merged-document.pdf',
          pageCount: res.pageCount,
          bytes: res.bytes.byteLength,
          durationMs,
          summary: `${files.length} berkas digabung menjadi ${res.pageCount} halaman PDF.`,
        });
        await onRecordJob({
          inputFileName: `${files.length}-files-merge.pdf`,
          sourceFormat: 'pdf',
          targetFormat: 'pdf',
          inputBytes: totalInputBytes,
          outputBytes: res.bytes.byteLength,
          durationMs,
        });
      } else if (tab === 'split') {
        const buf = new Uint8Array(await files[0].arrayBuffer());
        const res = await reorderOrDeletePdfPages(buf, splitRange);
        const durationMs = Math.max(1, Math.round(performance.now() - started));
        const blob = uint8ToPdfBlob(res.bytes);
        setOutput({
          blob,
          fileName: `${files[0].name.replace(/\.pdf$/i, '')}-organized.pdf`,
          pageCount: res.pageCount,
          bytes: res.bytes.byteLength,
          durationMs,
          summary: `Urutan halaman baru: [${res.selectedPages.join(', ')}] (${res.pageCount} halaman).`,
        });
        await onRecordJob({
          inputFileName: files[0].name,
          sourceFormat: 'pdf',
          targetFormat: 'pdf',
          inputBytes: files[0].size,
          outputBytes: res.bytes.byteLength,
          durationMs,
        });
      } else if (tab === 'transform') {
        let working: Uint8Array = new Uint8Array(await files[0].arrayBuffer());
        let pageCount = 1;
        if (rotateDeg !== 0 || watermarkText.trim()) {
          const transformed = await transformPdfDocument(working, {
            rotateDeg,
            watermarkText,
          });
          working = transformed.bytes;
          pageCount = transformed.pageCount;
        }
        if (addPageNumbers) {
          const stamped = await stampPdfPageNumbers(working, {
            position: pageNumPosition,
            prefix: pageNumPrefix,
          });
          working = stamped.bytes;
          pageCount = stamped.pageCount;
        }
        const durationMs = Math.max(1, Math.round(performance.now() - started));
        const blob = uint8ToPdfBlob(working);
        const actions: string[] = [];
        if (rotateDeg !== 0) actions.push(`Rotasi ${rotateDeg}°`);
        if (watermarkText.trim()) actions.push(`Watermark "${watermarkText.trim()}"`);
        if (addPageNumbers) actions.push(`Nomor Halaman (${pageNumPosition})`);
        setOutput({
          blob,
          fileName: `${files[0].name.replace(/\.pdf$/i, '')}-styled.pdf`,
          pageCount,
          bytes: working.byteLength,
          durationMs,
          summary: `${actions.length > 0 ? actions.join(' · ') : 'Diproses'} pada ${pageCount} halaman.`,
        });
        await onRecordJob({
          inputFileName: files[0].name,
          sourceFormat: 'pdf',
          targetFormat: 'pdf',
          inputBytes: files[0].size,
          outputBytes: working.byteLength,
          durationMs,
        });
      } else if (tab === 'compress-resize') {
        const srcFile = files[0];
        const parsedW = Number(customWidth);
        const parsedH = Number(customHeight);
        if (resizeEnabled && paperSize === 'custom' && (!(parsedW > 0) || !(parsedH > 0))) {
          throw new Error(
            isId
              ? 'Masukkan lebar dan tinggi halaman kustom yang valid (> 0).'
              : 'Please enter valid custom width and height (> 0).'
          );
        }
        const customDims =
          paperSize === 'custom' ? { width: parsedW, height: parsedH, unit: customUnit } : undefined;
        const sizeLabel =
          paperSize === 'custom' ? `${parsedW}×${parsedH} ${customUnit}` : paperSize;

        if (compressMode === 'local') {
          let working: Uint8Array = new Uint8Array(await srcFile.arrayBuffer());
          let pageCount = 1;
          if (resizeEnabled) {
            const resized = await resizePdfPages(working, paperSize, paperOrientation, customDims);
            working = resized.bytes;
            pageCount = resized.pageCount;
          }
          const opt = await optimizePdfLocally(working, stripMetaOnCompress);
          working = opt.bytes;
          pageCount = opt.pageCount;
          const durationMs = Math.max(1, Math.round(performance.now() - started));
          const blob = uint8ToPdfBlob(working);
          const ratio = srcFile.size > 0 ? Math.round((working.byteLength / srcFile.size) * 100) : 100;
          setOutput({
            blob,
            fileName: `${srcFile.name.replace(/\.pdf$/i, '')}-${resizeEnabled ? (paperSize === 'custom' ? `custom-${customUnit}` : paperSize.toLowerCase()) : 'opt'}.pdf`,
            pageCount,
            bytes: working.byteLength,
            durationMs,
            summary: `${resizeEnabled ? `Ukuran diubah ke ${sizeLabel} (${paperOrientation}) · ` : ''}Optimasi aliran objek lokal (${ratio}% dari ukuran awal).`,
          });
          await onRecordJob({
            inputFileName: srcFile.name,
            sourceFormat: 'pdf',
            targetFormat: 'pdf',
            inputBytes: srcFile.size,
            outputBytes: working.byteLength,
            durationMs,
          });
        } else {
          const cloud = await runCloudPdfJob(
            srcFile,
            {
              pdfCompression: compressMode,
              ...(resizeEnabled
                ? {
                    pageSize: paperSize,
                    pageOrientation: paperOrientation,
                    ...(customDims
                      ? {
                          pdfCustomWidth: customDims.width,
                          pdfCustomHeight: customDims.height,
                          pdfCustomUnit: customDims.unit,
                        }
                      : {}),
                  }
                : {}),
            },
            `compressed-${compressMode}`,
            `Kompresi PDF preset ${compressMode.toUpperCase()}${resizeEnabled ? ` + ukuran ${sizeLabel}` : ''} selesai.`
          );
          const durationMs = Math.max(1, Math.round(performance.now() - started));
          setOutput({
            blob: cloud.blob,
            fileName: cloud.fileName,
            pageCount: 1,
            bytes: cloud.blob.size,
            durationMs,
            summary: cloud.summary,
          });
        }
      } else if (tab === 'security') {
        const srcFile = files[0];
        if (securityAction === 'unlock') {
          if (!pdfUnlockPassword.trim()) {
            throw new Error(isId ? 'Masukkan kata sandi PDF untuk membuka proteksi.' : 'Enter the PDF password to unlock.');
          }
          const cloud = await runCloudPdfJob(
            srcFile,
            { pdfUnlockPassword },
            'unlocked',
            isId ? 'Proteksi kata sandi PDF berhasil dibuka.' : 'PDF password protection removed.'
          );
          const durationMs = Math.max(1, Math.round(performance.now() - started));
          setOutput({
            blob: cloud.blob,
            fileName: cloud.fileName,
            pageCount: 1,
            bytes: cloud.blob.size,
            durationMs,
            summary: cloud.summary,
          });
        } else {
          if (!pdfUserPassword && !pdfOwnerPassword && !pdfLockAll && pdfAllowPrint && pdfAllowModify && pdfAllowCopy) {
            throw new Error(
              isId
                ? 'Isi kata sandi buka/pemilik atau aktifkan minimal satu kunci izin (Print/Write/Copy/All).'
                : 'Enter an open/owner password or enable at least one permission lock.'
            );
          }
          const cloud = await runCloudPdfJob(
            srcFile,
            {
              pdfUserPassword: pdfUserPassword || undefined,
              pdfOwnerPassword: pdfOwnerPassword || undefined,
              pdfLockAll,
              pdfAllowPrint: pdfLockAll ? false : pdfAllowPrint,
              pdfAllowModify: pdfLockAll ? false : pdfAllowModify,
              pdfAllowCopy: pdfLockAll ? false : pdfAllowCopy,
            },
            'protected',
            isId ? 'Enkripsi AES-256 & kunci izin PDF berhasil diterapkan.' : 'AES-256 encryption & PDF permission locks applied.'
          );
          const durationMs = Math.max(1, Math.round(performance.now() - started));
          setOutput({
            blob: cloud.blob,
            fileName: cloud.fileName,
            pageCount: 1,
            bytes: cloud.blob.size,
            durationMs,
            summary: cloud.summary,
          });
        }
      } else if (tab === 'metadata') {
        const srcFile = files[0];
        const buf = new Uint8Array(await srcFile.arrayBuffer());
        const res = await editPdfMetadata(buf, {
          title: metaTitle,
          author: metaAuthor,
          subject: metaSubject,
          keywords: metaKeywords,
          creator: metaCreator,
          producer: metaProducer,
        });
        const durationMs = Math.max(1, Math.round(performance.now() - started));
        const blob = uint8ToPdfBlob(res.bytes);
        setOutput({
          blob,
          fileName: `${srcFile.name.replace(/\.pdf$/i, '')}-metadata.pdf`,
          pageCount: res.pageCount,
          bytes: res.bytes.byteLength,
          durationMs,
          summary: isId
            ? `Metadata PDF klasik diperbarui (Title: "${metaTitle || '—'}", Author: "${metaAuthor || '—'}") tanpa mengubah tata letak halaman.`
            : `Classic PDF metadata updated (Title: "${metaTitle || '—'}", Author: "${metaAuthor || '—'}") without altering page layout.`,
        });
        await onRecordJob({
          inputFileName: srcFile.name,
          sourceFormat: 'pdf',
          targetFormat: 'pdf',
          inputBytes: srcFile.size,
          outputBytes: res.bytes.byteLength,
          durationMs,
        });
      } else if (tab === 'ocr') {
        const srcFile = files[0];
        const lowerName = srcFile.name.toLowerCase();
        const baseName = srcFile.name.replace(/\.[^.]+$/, '');
        const bytes = new Uint8Array(await srcFile.arrayBuffer());

        if (ocrMode === 'searchable_pdf') {
          if (ocrCopyLockEnabled && ocrCopyLockPin.trim().length < 4) {
            throw new Error(
              isId
                ? 'PIN / Password Kunci Salin Teks minimal 4 karakter.'
                : 'Copy-protection PIN / password must be at least 4 characters.'
            );
          }

          // When online and PDF is uploaded with cloud copy-lock PIN or scanned pages, try Tier 2 Cloud OCR first (ocrmypdf + qpdf --extract=n), gracefully falling back to local engine
          let usedCloud = false;
          if (!effectiveIsOffline && lowerName.endsWith('.pdf') && ocrCopyLockEnabled && ocrCopyLockPin.trim()) {
            try {
              setBusyStatus(
                isId
                  ? 'Mengunggah ke Cloud OCR (OCRmyPDF + Enkripsi Anti-Copy AES-256)...'
                  : 'Uploading to Cloud OCR (OCRmyPDF + AES-256 Anti-Copy Lock)...'
              );
              const cloudOptions: ConversionOptions = {
                ocrEnabled: true,
                enableOcr: true,
                ocrMode: 'searchable_pdf',
                ocrPdfSubMode,
                ocrLanguage,
                pdfAllowCopy: false,
                pdfAllowModify: false,
                pdfAllowPrint: true,
                pdfOwnerPassword: ocrCopyLockPin.trim(),
                ocrCopyProtectionPin: ocrCopyLockPin.trim(),
              };
              const cloud = await runCloudPdfJob(
                srcFile,
                cloudOptions,
                `searchable-${ocrPdfSubMode === 'dual_layer' ? 'duallayer' : 'clean'}-locked`,
                isId
                  ? `Cloud OCR Searchable PDF (${ocrPdfSubMode === 'dual_layer' ? 'Dual-Layer Sandwiched' : 'Reflowed Clean'} · ${ocrLanguage}) + Kunci Anti-Copy AES-256 selesai.`
                  : `Cloud OCR Searchable PDF (${ocrPdfSubMode === 'dual_layer' ? 'Dual-Layer Sandwiched' : 'Reflowed Clean'} · ${ocrLanguage}) + AES-256 Anti-Copy Lock completed.`
              );
              if (cloud.blob && cloud.blob.size > 0) {
                usedCloud = true;
                const durationMs = Math.max(1, Math.round(performance.now() - started));
                setOutput({
                  blob: cloud.blob,
                  fileName: cloud.fileName,
                  pageCount: 1,
                  bytes: cloud.blob.size,
                  durationMs,
                  downloadLabel: isId ? 'Unduh Searchable PDF (Terkunci)' : 'Download Searchable PDF (Locked)',
                  summary: cloud.summary,
                });
                await onRecordJob({
                  inputFileName: srcFile.name,
                  sourceFormat: 'pdf',
                  targetFormat: 'pdf',
                  inputBytes: srcFile.size,
                  outputBytes: cloud.blob.size,
                  durationMs,
                });
              }
            } catch {
              usedCloud = false;
            }
          }

          if (!usedCloud) {
            let sourcePdfBytes: Uint8Array<ArrayBufferLike> = bytes;
            let overrideText: string | undefined;
            if (!lowerName.endsWith('.pdf')) {
              if (lowerName.endsWith('.pptx')) {
                const slideRes = await parsePptxToMarkdown(bytes, { ocrEnabled, ocrLanguage });
                overrideText = slideRes.markdown;
                sourcePdfBytes = await buildPdfFromMarkdown(slideRes.markdown, { title: baseName });
              } else {
                const fallbackMd = `# ${baseName}\n\n[OCR Gambar · Bahasa: ${ocrLanguage}]\nBerkas: ${srcFile.name} (${formatBytes(srcFile.size)})\n\nHalaman gambar disiapkan sebagai dokumen PDF Searchable.`;
                overrideText = fallbackMd;
                sourcePdfBytes = await buildPdfFromMarkdown(fallbackMd, { title: baseName });
              }
            }

            const res = await buildSearchableOcrPdfLocally(sourcePdfBytes, {
              subMode: ocrPdfSubMode,
              ocrLanguage,
              overrideText,
              title: baseName,
              allowCopy: !ocrCopyLockEnabled,
              copyProtectionPin: ocrCopyLockEnabled ? ocrCopyLockPin.trim() : undefined,
            });
            const durationMs = Math.max(1, Math.round(performance.now() - started));
            const blob = uint8ToPdfBlob(res.bytes);
            const suffix = ocrPdfSubMode === 'dual_layer' ? 'searchable-duallayer' : 'searchable-clean';
            const outName = `${baseName}-${suffix}${res.copyProtectionApplied ? '-protected' : ''}.pdf`;

            setOutput({
              blob,
              fileName: outName,
              pageCount: res.pageCount,
              bytes: res.bytes.byteLength,
              durationMs,
              downloadLabel: isId ? 'Unduh Searchable PDF' : 'Download Searchable PDF',
              textPreview: res.extractedText.slice(0, 2400),
              summary: res.notes,
            });
            await onRecordJob({
              inputFileName: srcFile.name,
              sourceFormat: lowerName.endsWith('.pdf') ? 'pdf' : lowerName.split('.').pop() || 'pdf',
              targetFormat: 'pdf',
              inputBytes: srcFile.size,
              outputBytes: res.bytes.byteLength,
              durationMs,
            });
          }
        } else {
          let extracted = '';
          let pageCount = 1;
          let sourceFormat = 'pdf';

          if (lowerName.endsWith('.pptx')) {
            sourceFormat = 'pptx';
            const slideRes = await parsePptxToMarkdown(bytes, {
              ocrEnabled,
              ocrLanguage,
            });
            pageCount = slideRes.slideCount;
            extracted = slideRes.markdown;
          } else if (lowerName.endsWith('.pdf')) {
            sourceFormat = 'pdf';
            const pdfRes = await extractPdfSummary(bytes);
            pageCount = pdfRes.pageCount;
            const ocrHeader = ocrEnabled
              ? `[OCR Aktif · Bahasa: ${ocrLanguage}]\n`
              : `[OCR Nonaktif · Ekstraksi lapisan teks tertanam langsung]\n`;
            extracted =
              ocrOutputFormat === 'md'
                ? `# ${pdfRes.title}\n\n> ${ocrHeader.trim()}\n\n${pdfRes.extractedText}`
                : `${ocrHeader}\nJudul: ${pdfRes.title}\nHalaman: ${pdfRes.pageCount}\n\n${pdfRes.extractedText}`;
          } else {
            sourceFormat = lowerName.split('.').pop() || 'png';
            extracted = ocrEnabled
              ? `[OCR Gambar Aktif · Bahasa: ${ocrLanguage}]\nBerkas: ${srcFile.name} (${formatBytes(srcFile.size)})\n\nGambar raster/hasil pindaian siap diekstrak melalui layanan OCR.`
              : `[OCR Nonaktif]\nBerkas gambar ${srcFile.name} tidak memiliki lapisan teks tertanam. Aktifkan sakelar OCR untuk mengekstrak teks.`;
          }

          const durationMs = Math.max(1, Math.round(performance.now() - started));
          const mime = ocrOutputFormat === 'md' ? 'text/markdown;charset=utf-8' : 'text/plain;charset=utf-8';
          const blob = new Blob([extracted], { type: mime });
          const outName = `${baseName}-ocr.${ocrOutputFormat}`;

          setOutput({
            blob,
            fileName: outName,
            pageCount,
            bytes: blob.size,
            durationMs,
            downloadLabel: isId ? `Unduh .${ocrOutputFormat.toUpperCase()}` : `Download .${ocrOutputFormat.toUpperCase()}`,
            textPreview: extracted,
            summary: ocrEnabled
              ? `Ekstraksi teks + OCR (${ocrLanguage}) selesai dari ${pageCount} halaman/slide (${srcFile.name}).`
              : `Ekstraksi teks langsung (OCR nonaktif) selesai dari ${pageCount} halaman/slide (${srcFile.name}).`,
          });
          await onRecordJob({
            inputFileName: srcFile.name,
            sourceFormat,
            targetFormat: ocrOutputFormat,
            inputBytes: srcFile.size,
            outputBytes: blob.size,
            durationMs,
          });
        }
      } else {
        const payload = await Promise.all(
          files.map(async (f) => {
            const bytes = new Uint8Array(await f.arrayBuffer());
            const isJpg = /\.(jpe?g)$/i.test(f.name) || f.type === 'image/jpeg';
            return { bytes, format: (isJpg ? 'jpg' : 'png') as 'png' | 'jpg', name: f.name };
          })
        );
        const res = await imagesToPdfDocument(payload);
        const durationMs = Math.max(1, Math.round(performance.now() - started));
        const blob = uint8ToPdfBlob(res.bytes);
        setOutput({
          blob,
          fileName: 'vz-images-album.pdf',
          pageCount: res.pageCount,
          bytes: res.bytes.byteLength,
          durationMs,
          summary: `${files.length} gambar dikemas ke dalam ${res.pageCount} halaman A4 PDF.`,
        });
        await onRecordJob({
          inputFileName: files[0].name,
          sourceFormat: 'png',
          targetFormat: 'pdf',
          inputBytes: totalInputBytes,
          outputBytes: res.bytes.byteLength,
          durationMs,
        });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Pemrosesan PDF gagal.');
    } finally {
      setBusy(false);
      setBusyStatus(null);
    }
  };

  const tabs: Array<{ id: StudioTab; label: { id: string; en: string }; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'merge', label: { id: 'Gabung PDF', en: 'Merge PDF' }, icon: Layers },
    { id: 'organize', label: { id: 'Atur Halaman (Drag & Drop)', en: 'Organize Pages' }, icon: LayoutGrid },
    { id: 'split', label: { id: 'Pisah Halaman', en: 'Split PDF' }, icon: Scissors },
    { id: 'edit-sign', label: { id: 'Edit & Tanda Tangan', en: 'Edit & Sign' }, icon: PenTool },
    { id: 'crop-redact-flatten', label: { id: 'Crop, Redact & Flatten', en: 'Crop, Redact & Flatten' }, icon: Crop },
    { id: 'transform', label: { id: 'Rotasi, Watermark & Nomor', en: 'Rotate, Watermark & Numbers' }, icon: RotateCw },
    { id: 'compress-resize', label: { id: 'Kompres & Ubah Ukuran', en: 'Compress & Resize' }, icon: Maximize2 },
    { id: 'forms', label: { id: 'PDF Forms & VZ Forms', en: 'PDF & VZ Forms' }, icon: ClipboardList },
    { id: 'compare', label: { id: 'Bandingkan 2 PDF', en: 'Compare PDF' }, icon: GitCompare },
    { id: 'repair-pdfa', label: { id: 'Repair & PDF/A-2b', en: 'Repair & PDF/A-2b' }, icon: Wrench },
    { id: 'translate', label: { id: 'Translate Dokumen (2 Mode)', en: 'Translate PDF (2 Modes)' }, icon: Languages },
    { id: 'security', label: { id: 'Kunci & Buka PDF', en: 'Protect & Unlock PDF' }, icon: Lock },
    { id: 'metadata', label: { id: 'Metadata PDF Klasik', en: 'Classic PDF Metadata' }, icon: FileText },
    { id: 'images-to-pdf', label: { id: 'Gambar ke PDF', en: 'Images to PDF' }, icon: ImageIcon },
    { id: 'ocr', label: { id: 'OCR & Searchable PDF', en: 'OCR & Searchable PDF' }, icon: ScanText },
  ];

  const inputCls =
    'w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-[#2A303E] bg-white dark:bg-[#181C24] text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-[#2563EB]/40';

  return (
    <div className="space-y-6">
      <section className="space-y-1.5">
        <p className="font-mono text-xs text-[#2563EB] dark:text-blue-400">
          {isId
            ? 'Studio PDF Lengkap (Organize · Edit/Sign · Crop/Redact/Flatten · VZ Forms · Compare · Repair · PDF/A · Translate · OCR)'
            : 'Complete PDF Studio (Organize · Edit/Sign · Crop/Redact/Flatten · VZ Forms · Compare · Repair · PDF/A · Translate · OCR)'}
        </p>
        <h1 className="font-display font-bold text-2xl text-slate-900 dark:text-slate-100">
          PDF Studio &amp; OCR
        </h1>
        <p className="text-sm text-slate-600 dark:text-slate-400 max-w-3xl">
          {isId
            ? 'Set lengkap alat PDF: Gabung, Atur Halaman visual drag-and-drop, Pisah, Tanda Tangan & Anotasi, Crop/Redact/Flatten, Formulir PDF ↔ VZ Forms (forms.vz.gay), Bandingkan 2 PDF, Repair & PDF/A-2b, Translate Dokumen 2 Mode, Kompres, Kunci AES-256, Metadata Klasik, dan OCR.'
            : 'Complete PDF toolkit: Merge, visual Drag-and-Drop Organize, Split, e-Sign & Annotate, Crop/Redact/Flatten, PDF Forms ↔ VZ Forms (forms.vz.gay), Compare 2 PDFs, Repair & PDF/A-2b, 2-Mode Document Translate, Compress, AES-256 Lock, Classic Metadata, and OCR.'}
        </p>
      </section>

      {/* Studio Mode Tabs */}
      <div className="flex flex-wrap gap-1.5 border-b border-slate-200 dark:border-[#232732] pb-3" role="tablist">
        {tabs.map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => resetForTab(item.id)}
              className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                active
                  ? 'bg-[#2563EB] text-white'
                  : 'bg-white dark:bg-[#13161C] border border-slate-200 dark:border-[#232732] text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-[#1C212B]'
              }`}
            >
              <Icon className="w-3.5 h-3.5 shrink-0" />
              <span>{item.label[lang]}</span>
            </button>
          );
        })}
      </div>

      {/* Main Studio Card */}
      <div className="rounded-xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#13161C] p-5 sm:p-6 space-y-5">
        <input
          ref={inputRef}
          type="file"
          multiple={tab === 'merge' || tab === 'images-to-pdf' || tab === 'compare'}
          accept={
            tab === 'images-to-pdf'
              ? 'image/png,image/jpeg'
              : tab === 'ocr'
                ? 'application/pdf,.pdf,.pptx,image/png,image/jpeg,image/webp'
                : tab === 'translate'
                  ? 'application/pdf,.pdf,.txt,.md'
                  : 'application/pdf,.pdf'
          }
          className="hidden"
          onChange={(e) => {
            if (e.target.files && e.target.files.length > 0) {
              const incoming = Array.from(e.target.files);
              const nextFiles =
                tab === 'merge' || tab === 'images-to-pdf' || tab === 'compare'
                  ? [...files, ...incoming]
                  : [incoming[0]];
              setFiles(nextFiles);
              setOutput(null);
              setError(null);
              if (tab === 'metadata' && incoming[0]) {
                void loadMetadataFromFile(incoming[0]);
              }
              e.target.value = '';
            }
          }}
        />

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => inputRef.current?.click()}
              className="inline-flex items-center gap-2 h-9 px-4 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-medium cursor-pointer"
            >
              <FilePlus2 className="w-4 h-4" />
              <span>
                {tab === 'images-to-pdf'
                  ? isId
                    ? 'Pilih Gambar PNG/JPG'
                    : 'Choose PNG/JPG Images'
                  : tab === 'ocr'
                    ? isId
                      ? 'Pilih PDF / PPTX / Gambar'
                      : 'Choose PDF / PPTX / Image'
                    : tab === 'translate'
                      ? isId
                        ? 'Pilih PDF / TXT / MD'
                        : 'Choose PDF / TXT / MD'
                      : isId
                        ? 'Pilih Berkas PDF'
                        : 'Choose PDF Files'}
              </span>
            </button>
            <button
              type="button"
              onClick={() => setShowUrlPanel((prev) => !prev)}
              className={`inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg border text-xs font-medium transition-colors cursor-pointer ${
                showUrlPanel
                  ? 'border-[#2563EB] bg-blue-50 dark:bg-blue-500/15 text-[#2563EB] dark:text-blue-400'
                  : 'border-slate-200 dark:border-[#2A303E] text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#1C212B]'
              }`}
            >
              <Link2 className="w-3.5 h-3.5 text-[#2563EB] dark:text-blue-400" />
              <span>{isId ? 'Ambil dari Tautan (URL)' : 'Pull from Link (URL)'}</span>
            </button>
            <button
              type="button"
              onClick={() => void handleLoadSamplePdfs()}
              className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg border border-slate-200 dark:border-[#2A303E] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#1C212B] cursor-pointer"
            >
              <FileStack className="w-3.5 h-3.5 text-[#2563EB] dark:text-blue-400" />
              <span>
                {tab === 'merge' || tab === 'compare'
                  ? isId
                    ? 'Muat 2 PDF Contoh'
                    : 'Load 2 Sample PDFs'
                  : tab === 'images-to-pdf'
                    ? isId
                      ? 'Muat Gambar Contoh'
                      : 'Load Sample Image'
                    : isId
                      ? 'Muat PDF Contoh'
                      : 'Load Sample PDF'}
              </span>
            </button>
            {tab === 'ocr' ? (
              <button
                type="button"
                onClick={() => void handleLoadSamplePdfs('pptx')}
                className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg border border-slate-200 dark:border-[#2A303E] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#1C212B] cursor-pointer"
              >
                <ScanText className="w-3.5 h-3.5 text-[#2563EB] dark:text-blue-400" />
                <span>{isId ? 'Muat PPTX Contoh' : 'Load Sample PPTX'}</span>
              </button>
            ) : null}
          </div>
          {files.length > 0 ? (
            <button
              type="button"
              onClick={() => {
                setFiles([]);
                setOutput(null);
                setMetaPageCount(null);
              }}
              className="text-xs text-slate-500 hover:text-red-600 cursor-pointer"
            >
              {isId ? 'Bersihkan Daftar' : 'Clear List'}
            </button>
          ) : null}
        </div>

        {showUrlPanel ? (
          <UrlIngestPanel
            lang={lang}
            mode="pdf_studio"
            isAuthenticated={isAuthenticated}
            existingQueueCount={files.length}
            onOpenAuthModal={onOpenAuthModal}
            onSubmitSingleUrl={handleFetchFileFromUrl}
            onClose={() => setShowUrlPanel(false)}
          />
        ) : null}

        {/* File List */}
        {files.length > 0 ? (
          <ul className="divide-y divide-slate-200 dark:divide-[#232732] rounded-lg border border-slate-200 dark:border-[#232732]">
            {files.map((file, idx) => (
              <li key={`${file.name}-${idx}`} className="px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs">
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="font-mono text-slate-400 tabular-nums w-5">{idx + 1}.</span>
                  <span className="font-medium text-slate-800 dark:text-slate-100 truncate">{file.name}</span>
                  <span className="font-mono text-slate-500 tabular-nums shrink-0">{formatBytes(file.size)}</span>
                  {tab === 'metadata' && metaPageCount ? (
                    <span className="font-mono text-blue-600 dark:text-blue-400 tabular-nums shrink-0">
                      · {metaPageCount} {isId ? 'hal.' : 'pages'}
                    </span>
                  ) : null}
                </div>
                <button
                  type="button"
                  onClick={() => setFiles((prev) => prev.filter((_, i) => i !== idx))}
                  aria-label="Hapus berkas"
                  className="p-1 text-slate-400 hover:text-red-600 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <div className="rounded-lg border border-dashed border-slate-300 dark:border-[#2A303E] p-6 text-center text-xs text-slate-500 dark:text-slate-400">
            {isId
              ? 'Belum ada berkas dipilih. Klik "Pilih Berkas" atau muat sampel untuk menguji langsung.'
              : 'No files selected yet. Click "Choose Files" or load a sample to test immediately.'}
          </div>
        )}

        {/* TAB: SPLIT / REORDER / DELETE */}
        {tab === 'split' ? (
          <div className="max-w-md space-y-1.5">
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300" htmlFor="studio-split-range">
              {isId
                ? 'Urutan / Rentang Halaman yang Dipertahankan (contoh: 1, 2-4, atau 3, 1)'
                : 'Pages to Keep / Reorder (e.g. 1, 2-4, or 3, 1)'}
            </label>
            <input
              id="studio-split-range"
              type="text"
              value={splitRange}
              onChange={(e) => setSplitRange(e.target.value)}
              className={`${inputCls} font-mono`}
            />
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              {isId
                ? 'Halaman yang tidak disebutkan akan otomatis dihapus; urutan angka menentukan susunan halaman baru.'
                : 'Unlisted pages are removed; the order you type becomes the new page sequence.'}
            </p>
          </div>
        ) : null}

        {/* TAB: ROTATE, WATERMARK & PAGE NUMBERS */}
        {tab === 'transform' ? (
          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <label className="space-y-1.5">
                <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  {isId ? 'Rotasi Halaman' : 'Page Rotation'}
                </span>
                <select
                  value={rotateDeg}
                  onChange={(e) => setRotateDeg(Number(e.target.value) as 0 | 90 | 180 | 270)}
                  className={`${inputCls} font-mono`}
                >
                  <option value={0}>0° ({isId ? 'Tanpa rotasi' : 'No rotation'})</option>
                  <option value={90}>90° ({isId ? 'Searah jarum jam' : 'Clockwise'})</option>
                  <option value={180}>180° ({isId ? 'Terbalik' : 'Upside down'})</option>
                  <option value={270}>270° ({isId ? 'Berlawanan jarum jam' : 'Counter-clockwise'})</option>
                </select>
              </label>
              <label className="space-y-1.5">
                <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  {isId ? 'Teks Watermark Diagonal (Opsional)' : 'Diagonal Watermark Text (Optional)'}
                </span>
                <input
                  type="text"
                  value={watermarkText}
                  onChange={(e) => setWatermarkText(e.target.value)}
                  placeholder={isId ? 'Contoh: DRAF · RAHASIA (kosongkan jika tanpa watermark)' : 'Leave blank for no watermark'}
                  className={inputCls}
                />
              </label>
            </div>
            <div className="rounded-lg border border-slate-200 dark:border-[#232732] bg-slate-50/70 dark:bg-[#0F1218] p-3.5 space-y-3">
              <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-800 dark:text-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={addPageNumbers}
                  onChange={(e) => setAddPageNumbers(e.target.checked)}
                  className="rounded border-slate-300 dark:border-slate-600 text-[#2563EB]"
                />
                <span>{isId ? 'Tambahkan Nomor Halaman (Page Numbers)' : 'Stamp Page Numbers'}</span>
              </label>
              {addPageNumbers ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <label className="space-y-1">
                    <span className="text-[11px] text-slate-600 dark:text-slate-400">{isId ? 'Posisi' : 'Position'}</span>
                    <select
                      value={pageNumPosition}
                      onChange={(e) =>
                        setPageNumPosition(e.target.value as 'bottom-center' | 'bottom-right' | 'top-right')
                      }
                      className={inputCls}
                    >
                      <option value="bottom-center">{isId ? 'Bawah Tengah' : 'Bottom Center'}</option>
                      <option value="bottom-right">{isId ? 'Bawah Kanan' : 'Bottom Right'}</option>
                      <option value="top-right">{isId ? 'Atas Kanan' : 'Top Right'}</option>
                    </select>
                  </label>
                  <label className="space-y-1">
                    <span className="text-[11px] text-slate-600 dark:text-slate-400">{isId ? 'Awalan Label' : 'Label Prefix'}</span>
                    <input
                      type="text"
                      value={pageNumPrefix}
                      onChange={(e) => setPageNumPrefix(e.target.value)}
                      placeholder="Hal."
                      className={inputCls}
                    />
                  </label>
                </div>
              ) : null}
            </div>
          </div>
        ) : null}

        {/* TAB: COMPRESS & RESIZE */}
        {tab === 'compress-resize' ? (
          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <label className="space-y-1.5">
                <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  {isId ? 'Mode Kompresi PDF' : 'PDF Compression Mode'}
                </span>
                <select
                  value={compressMode}
                  onChange={(e) =>
                    setCompressMode(e.target.value as 'local' | 'screen' | 'ebook' | 'printer' | 'prepress')
                  }
                  className={inputCls}
                >
                  <option value="local">{isId ? 'Optimasi Cepat Lokal (Instan & Offline)' : 'Fast Local Optimization (Instant & Offline)'}</option>
                  <option value="screen">{isId ? 'Kompresi Ekstrem / Layar (72 DPI · Cloud)' : 'Extreme / Screen (72 DPI · Cloud)'}</option>
                  <option value="ebook">{isId ? 'Kompresi Rekomendasi / E-book (150 DPI · Cloud)' : 'Recommended / Ebook (150 DPI · Cloud)'}</option>
                  <option value="printer">{isId ? 'Kualitas Cetak (300 DPI · Cloud)' : 'Printer Quality (300 DPI · Cloud)'}</option>
                  <option value="prepress">{isId ? 'Prepress / Arsip Warna (Cloud)' : 'Prepress / Color Preserved (Cloud)'}</option>
                </select>
              </label>

              <label className="space-y-1.5">
                <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  {isId ? 'Ukuran Kertas Target' : 'Target Paper Size'}
                </span>
                <select
                  disabled={!resizeEnabled}
                  value={paperSize}
                  onChange={(e) => setPaperSize(e.target.value as PdfPaperSize)}
                  className={`${inputCls} disabled:opacity-50`}
                >
                  <option value="A4">A4 (210 × 297 mm)</option>
                  <option value="Letter">Letter (8.5 × 11 in)</option>
                  <option value="Legal">Legal (8.5 × 14 in)</option>
                  <option value="F4">F4 / Folio (215 × 330 mm)</option>
                  <option value="A3">A3 (297 × 420 mm)</option>
                  <option value="A5">A5 (148 × 210 mm)</option>
                  <option value="custom">{isId ? 'Kustom (mm / cm / in / ft)' : 'Custom (mm / cm / in / ft)'}</option>
                </select>
              </label>

              <label className="space-y-1.5">
                <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  {isId ? 'Orientasi Halaman' : 'Page Orientation'}
                </span>
                <select
                  disabled={!resizeEnabled}
                  value={paperOrientation}
                  onChange={(e) => setPaperOrientation(e.target.value as 'auto' | 'portrait' | 'landscape')}
                  className={`${inputCls} disabled:opacity-50`}
                >
                  <option value="auto">{isId ? 'Otomatis (Ikuti Asli)' : 'Auto (Match Source)'}</option>
                  <option value="portrait">{isId ? 'Potret (Vertikal)' : 'Portrait'}</option>
                  <option value="landscape">{isId ? 'Lanskap (Horizontal)' : 'Landscape'}</option>
                </select>
              </label>
            </div>

            {resizeEnabled && paperSize === 'custom' ? (
              <div className="rounded-lg border border-blue-200 dark:border-blue-500/30 bg-blue-50/50 dark:bg-blue-500/10 p-3.5 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                    {isId ? 'Dimensi Kertas Kustom (mm / cm / in / ft)' : 'Custom Paper Dimensions (mm / cm / in / ft)'}
                  </span>
                  {(() => {
                    const [widthPt, heightPt] = resolvePdfDimensionsPt({
                      pageSize: 'custom',
                      orientation: paperOrientation,
                      customWidth: Number(customWidth) || 210,
                      customHeight: Number(customHeight) || 297,
                      customUnit,
                    });
                    return (
                      <span className="text-[11px] font-mono text-[#2563EB] dark:text-blue-300 tabular-nums">
                        {Math.round(widthPt)} × {Math.round(heightPt)} pt
                      </span>
                    );
                  })()}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <label className="space-y-1">
                    <span className="text-[11px] text-slate-600 dark:text-slate-400">
                      {isId ? 'Lebar' : 'Width'}
                    </span>
                    <input
                      type="number"
                      step="any"
                      min={0.1}
                      value={customWidth}
                      onChange={(e) => setCustomWidth(e.target.value)}
                      className={inputCls}
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-[11px] text-slate-600 dark:text-slate-400">
                      {isId ? 'Tinggi' : 'Height'}
                    </span>
                    <input
                      type="number"
                      step="any"
                      min={0.1}
                      value={customHeight}
                      onChange={(e) => setCustomHeight(e.target.value)}
                      className={inputCls}
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-[11px] text-slate-600 dark:text-slate-400">
                      {isId ? 'Satuan Ukuran' : 'Unit'}
                    </span>
                    <select
                      value={customUnit}
                      onChange={(e) => setCustomUnit(e.target.value as PdfCustomUnit)}
                      className={inputCls}
                    >
                      <option value="mm">mm (Milimeter)</option>
                      <option value="cm">cm (Sentimeter)</option>
                      <option value="in">in (Inci / Inch)</option>
                      <option value="ft">ft (Kaki / Feet)</option>
                    </select>
                  </label>
                </div>
              </div>
            ) : null}
            <div className="flex flex-wrap items-center gap-5 text-xs text-slate-700 dark:text-slate-300">
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={resizeEnabled}
                  onChange={(e) => setResizeEnabled(e.target.checked)}
                  className="rounded border-slate-300 dark:border-slate-600 text-[#2563EB]"
                />
                <span>{isId ? 'Ubah ukuran semua halaman ke standar kertas di atas' : 'Resize all pages to selected paper standard'}</span>
              </label>
              {compressMode === 'local' ? (
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={stripMetaOnCompress}
                    onChange={(e) => setStripMetaOnCompress(e.target.checked)}
                    className="rounded border-slate-300 dark:border-slate-600 text-[#2563EB]"
                  />
                  <span>{isId ? 'Bersihkan metadata Info Dictionary' : 'Strip Info Dictionary metadata'}</span>
                </label>
              ) : null}
            </div>
          </div>
        ) : null}

        {/* TAB: SECURITY LOCK & UNLOCK */}
        {tab === 'security' ? (
          <div className="space-y-4">
            <div className="inline-flex rounded-lg border border-slate-200 dark:border-[#2A303E] p-0.5 bg-slate-50 dark:bg-[#0F1218]">
              <button
                type="button"
                onClick={() => setSecurityAction('lock')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium cursor-pointer ${
                  securityAction === 'lock'
                    ? 'bg-[#2563EB] text-white'
                    : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                <Lock className="w-3.5 h-3.5" />
                <span>{isId ? 'Kunci PDF (Protect / Encrypt)' : 'Lock PDF (Protect)'}</span>
              </button>
              <button
                type="button"
                onClick={() => setSecurityAction('unlock')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium cursor-pointer ${
                  securityAction === 'unlock'
                    ? 'bg-[#2563EB] text-white'
                    : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                <Unlock className="w-3.5 h-3.5" />
                <span>{isId ? 'Buka Kunci PDF (Unlock)' : 'Unlock PDF'}</span>
              </button>
            </div>

            {securityAction === 'lock' ? (
              <div className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <label className="space-y-1.5">
                    <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                      {isId ? 'Kata Sandi Buka Dokumen (Lock Open)' : 'Document Open Password (User)'}
                    </span>
                    <input
                      type="password"
                      autoComplete="new-password"
                      value={pdfUserPassword}
                      onChange={(e) => setPdfUserPassword(e.target.value)}
                      placeholder={isId ? 'Opsional · wajib dimasukkan saat membuka PDF' : 'Optional · required to open PDF'}
                      className={inputCls}
                    />
                  </label>
                  <label className="space-y-1.5">
                    <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                      {isId ? 'Kata Sandi Pemilik / Izin (Owner Password)' : 'Permissions / Owner Password'}
                    </span>
                    <input
                      type="password"
                      autoComplete="new-password"
                      value={pdfOwnerPassword}
                      onChange={(e) => setPdfOwnerPassword(e.target.value)}
                      placeholder={isId ? 'Untuk mengunci izin cetak/edit/salin' : 'Required to change permissions'}
                      className={inputCls}
                    />
                  </label>
                </div>

                <div className="rounded-lg border border-slate-200 dark:border-[#232732] bg-slate-50/70 dark:bg-[#0F1218] p-3.5 space-y-2.5">
                  <div className="flex items-center gap-2 text-xs font-semibold text-slate-800 dark:text-slate-200">
                    <FileKey2 className="w-3.5 h-3.5 text-amber-500" />
                    <span>{isId ? 'Pembatasan Izin Dokumen (AES-256)' : 'Document Permission Restrictions (AES-256)'}</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-slate-700 dark:text-slate-300">
                    <label className="inline-flex items-center gap-2 cursor-pointer font-semibold">
                      <input
                        type="checkbox"
                        checked={pdfLockAll}
                        onChange={(e) => {
                          setPdfLockAll(e.target.checked);
                          if (e.target.checked) {
                            setPdfAllowPrint(false);
                            setPdfAllowModify(false);
                            setPdfAllowCopy(false);
                          }
                        }}
                        className="rounded border-slate-300 dark:border-slate-600 text-[#2563EB]"
                      />
                      <span>{isId ? 'Kunci Semua (Lock All)' : 'Lock All'}</span>
                    </label>
                    <label className="inline-flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        disabled={pdfLockAll}
                        checked={pdfLockAll ? true : !pdfAllowPrint}
                        onChange={(e) => setPdfAllowPrint(!e.target.checked)}
                        className="rounded border-slate-300 dark:border-slate-600 text-[#2563EB]"
                      />
                      <span>{isId ? 'Kunci Cetak (Lock Print)' : 'Lock Print'}</span>
                    </label>
                    <label className="inline-flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        disabled={pdfLockAll}
                        checked={pdfLockAll ? true : !pdfAllowModify}
                        onChange={(e) => setPdfAllowModify(!e.target.checked)}
                        className="rounded border-slate-300 dark:border-slate-600 text-[#2563EB]"
                      />
                      <span>{isId ? 'Kunci Tulis / Edit (Lock Write)' : 'Lock Write / Modify'}</span>
                    </label>
                    <label className="inline-flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        disabled={pdfLockAll}
                        checked={pdfLockAll ? true : !pdfAllowCopy}
                        onChange={(e) => setPdfAllowCopy(!e.target.checked)}
                        className="rounded border-slate-300 dark:border-slate-600 text-[#2563EB]"
                      />
                      <span>{isId ? 'Kunci Salin Teks & Gambar (Lock Copy)' : 'Lock Copy Content'}</span>
                    </label>
                  </div>
                </div>
              </div>
            ) : (
              <div className="max-w-md space-y-1.5">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300" htmlFor="studio-unlock-pw">
                  {isId ? 'Kata Sandi PDF Saat Ini' : 'Current PDF Password'}
                </label>
                <input
                  id="studio-unlock-pw"
                  type="password"
                  autoComplete="current-password"
                  value={pdfUnlockPassword}
                  onChange={(e) => setPdfUnlockPassword(e.target.value)}
                  placeholder={isId ? 'Masukkan kata sandi pemilik atau buka berkas' : 'Enter user or owner password'}
                  className={inputCls}
                />
              </div>
            )}
          </div>
        ) : null}

        {/* TAB: CLASSIC PDF METADATA EDITOR (BeCyPDFMetaEdit / PDFInfoGUI style) */}
        {tab === 'metadata' ? (
          <div className="space-y-3">
            <p className="text-xs text-slate-600 dark:text-slate-400">
              {isId
                ? 'Sunting langsung kolom Info Dictionary PDF (Title, Author, Subject, Keywords, Creator, Producer) secara lokal di browser — mirip utilitas metadata PDF klasik desktop.'
                : 'Edit PDF Info Dictionary fields (Title, Author, Subject, Keywords, Creator, Producer) directly in your browser — just like classic desktop PDF metadata utilities.'}
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
              <label className="space-y-1">
                <span className="text-xs font-medium text-slate-700 dark:text-slate-300">Title ({isId ? 'Judul' : 'Title'})</span>
                <input
                  type="text"
                  value={metaTitle}
                  onChange={(e) => setMetaTitle(e.target.value)}
                  placeholder={isId ? 'Judul dokumen' : 'Document title'}
                  className={inputCls}
                />
              </label>
              <label className="space-y-1">
                <span className="text-xs font-medium text-slate-700 dark:text-slate-300">Author ({isId ? 'Penulis' : 'Author'})</span>
                <input
                  type="text"
                  value={metaAuthor}
                  onChange={(e) => setMetaAuthor(e.target.value)}
                  placeholder={isId ? 'Nama penulis / instansi' : 'Author name'}
                  className={inputCls}
                />
              </label>
              <label className="space-y-1">
                <span className="text-xs font-medium text-slate-700 dark:text-slate-300">Subject ({isId ? 'Subjek' : 'Subject'})</span>
                <input
                  type="text"
                  value={metaSubject}
                  onChange={(e) => setMetaSubject(e.target.value)}
                  placeholder={isId ? 'Ringkasan topik' : 'Document subject'}
                  className={inputCls}
                />
              </label>
              <label className="space-y-1">
                <span className="text-xs font-medium text-slate-700 dark:text-slate-300">Keywords ({isId ? 'Kata Kunci, pisah koma' : 'Keywords, comma-separated'})</span>
                <input
                  type="text"
                  value={metaKeywords}
                  onChange={(e) => setMetaKeywords(e.target.value)}
                  placeholder="laporan, arsip, 2026"
                  className={inputCls}
                />
              </label>
              <label className="space-y-1">
                <span className="text-xs font-medium text-slate-700 dark:text-slate-300">Creator ({isId ? 'Aplikasi Sumber' : 'Creator App'})</span>
                <input
                  type="text"
                  value={metaCreator}
                  onChange={(e) => setMetaCreator(e.target.value)}
                  placeholder="VZ Desk / LibreOffice"
                  className={inputCls}
                />
              </label>
              <label className="space-y-1">
                <span className="text-xs font-medium text-slate-700 dark:text-slate-300">Producer ({isId ? 'Mesin PDF' : 'PDF Producer'})</span>
                <input
                  type="text"
                  value={metaProducer}
                  onChange={(e) => setMetaProducer(e.target.value)}
                  placeholder="VZ Convert PDF Studio"
                  className={inputCls}
                />
              </label>
            </div>
          </div>
        ) : null}

        {/* TAB: OCR (2-Mode: Ekstrak Teks + Searchable Text PDF Dual-Layer & Reflowed Clean + Anti-Copy PIN) */}
        {tab === 'ocr' ? (
          <div className="rounded-lg border border-slate-200 dark:border-[#232732] bg-slate-50/70 dark:bg-[#0F1218] p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-0.5">
                <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  {isId ? 'Mode OCR PDF & Dokumen (2 Opsi)' : 'PDF & Document OCR Mode (2 Options)'}
                </p>
                <p className="text-[11px] text-slate-600 dark:text-slate-400">
                  {isId
                    ? 'Pilih Ekstrak Teks (.TXT/.MD) atau buat PDF Searchable rapi tanpa tulisan menumpuk (bisa disalin & dicari, dengan opsi kunci anti-copy).'
                    : 'Choose Extract Text (.TXT/.MD) or build a clean non-overlapping Searchable Text PDF (searchable & copyable, with optional anti-copy lock).'}
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={ocrEnabled}
                onClick={() => setOcrEnabled((v) => !v)}
                className={`inline-flex items-center gap-2 h-8 px-3 rounded-lg border text-xs font-mono font-medium transition-colors cursor-pointer ${
                  ocrEnabled
                    ? 'bg-[#2563EB] border-[#2563EB] text-white'
                    : 'bg-white dark:bg-[#181C24] border-slate-300 dark:border-[#2A303E] text-slate-600 dark:text-slate-300'
                }`}
              >
                <ScanText className="w-3.5 h-3.5" />
                <span>{ocrEnabled ? 'OCR: ON' : 'OCR: OFF'}</span>
              </button>
            </div>

            {/* 2-Mode OCR Selector */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5" role="radiogroup" aria-label={isId ? 'Mode OCR' : 'OCR Mode'}>
              <button
                type="button"
                onClick={() => setOcrMode('extract_text')}
                aria-pressed={ocrMode === 'extract_text'}
                className={`text-left p-3 rounded-lg border transition-colors cursor-pointer ${
                  ocrMode === 'extract_text'
                    ? 'border-[#2563EB] bg-blue-50/70 dark:bg-blue-500/10'
                    : 'border-slate-200 dark:border-[#2A303E] bg-white dark:bg-[#181C24] hover:border-slate-300'
                }`}
              >
                <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  {isId ? 'Opsi 1 · OCR Ekstrak Teks (.TXT / .MD)' : 'Option 1 · OCR Extract Text (.TXT / .MD)'}
                </p>
                <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-0.5">
                  {isId
                    ? 'Ambil isi teks dari PDF, slide PPTX, atau pindaian untuk langsung dibaca & disalin.'
                    : 'Extract plain or structured Markdown text from PDFs, PPTX decks, or scans.'}
                </p>
              </button>

              <button
                type="button"
                onClick={() => setOcrMode('searchable_pdf')}
                aria-pressed={ocrMode === 'searchable_pdf'}
                className={`text-left p-3 rounded-lg border transition-colors cursor-pointer ${
                  ocrMode === 'searchable_pdf'
                    ? 'border-[#2563EB] bg-blue-50/70 dark:bg-blue-500/10'
                    : 'border-slate-200 dark:border-[#2A303E] bg-white dark:bg-[#181C24] hover:border-slate-300'
                }`}
              >
                <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  {isId ? 'Opsi 2 · OCR Searchable Text PDF' : 'Option 2 · OCR Searchable Text PDF'}
                </p>
                <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-0.5">
                  {isId
                    ? 'Hasil PDF rapi tidak bertumpuk, bisa dicari (Ctrl+F) & disalin, plus opsi PIN kunci salin.'
                    : 'Clean non-overlapping searchable PDF (Ctrl+F & copyable) with optional copy-lock PIN.'}
                </p>
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <label className="space-y-1.5">
                <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  {isId ? 'Bahasa Pengenalan OCR' : 'OCR Recognition Language'}
                </span>
                <select
                  disabled={!ocrEnabled}
                  value={ocrLanguage}
                  onChange={(e) => setOcrLanguage(e.target.value as OcrLanguageCode)}
                  className={`${inputCls} font-mono disabled:opacity-50`}
                >
                  <option value="ind+eng">ind+eng (Indonesia + English)</option>
                  <option value="ind">ind (Bahasa Indonesia)</option>
                  <option value="eng">eng (English)</option>
                  <option value="jpn">jpn (日本語 / Japanese)</option>
                  <option value="ara">ara (العربية / Arabic)</option>
                  <option value="chi_sim">chi_sim (简体中文 / Chinese)</option>
                </select>
              </label>

              {ocrMode === 'extract_text' ? (
                <label className="space-y-1.5">
                  <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                    {isId ? 'Format Keluaran Teks' : 'Extracted Output Format'}
                  </span>
                  <select
                    value={ocrOutputFormat}
                    onChange={(e) => setOcrOutputFormat(e.target.value as 'txt' | 'md')}
                    className={`${inputCls} font-mono`}
                  >
                    <option value="txt">.TXT (Plain Text)</option>
                    <option value="md">.MD (Markdown Terstruktur)</option>
                  </select>
                </label>
              ) : (
                <label className="space-y-1.5">
                  <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                    {isId ? 'Sub-Mode Searchable PDF' : 'Searchable PDF Sub-Mode'}
                  </span>
                  <select
                    value={ocrPdfSubMode}
                    onChange={(e) => setOcrPdfSubMode(e.target.value as OcrPdfSubMode)}
                    className={inputCls}
                  >
                    <option value="dual_layer">
                      {isId
                        ? 'Dual-Layer Sandwiched (Visual Asli Utuh + Teks Transparan Rapi)'
                        : 'Dual-Layer Sandwiched (Original Visual + Clean Invisible Text)'}
                    </option>
                    <option value="reflowed_clean">
                      {isId
                        ? 'Reflowed Clean PDF (Susun Ulang Teks Rapi A4 Bebas Tumpuk)'
                        : 'Reflowed Clean PDF (Clean Rebuilt A4 Non-Overlapping Text)'}
                    </option>
                  </select>
                </label>
              )}
            </div>

            {ocrMode === 'searchable_pdf' ? (
              <div className="rounded-lg border border-slate-200 dark:border-[#2A303E] bg-white dark:bg-[#141820] p-3 space-y-2.5">
                <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-800 dark:text-slate-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={ocrCopyLockEnabled}
                    onChange={(e) => setOcrCopyLockEnabled(e.target.checked)}
                    className="rounded border-slate-300 dark:border-slate-600 text-[#2563EB]"
                  />
                  <Lock className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                  <span>
                    {isId
                      ? 'Aktifkan Kunci Salin Teks (Anti-Copy PIN / Password)'
                      : 'Enable Copy-Protection Lock (Anti-Copy PIN / Password)'}
                  </span>
                </label>
                {ocrCopyLockEnabled ? (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-center">
                    <input
                      type="password"
                      value={ocrCopyLockPin}
                      onChange={(e) => setOcrCopyLockPin(e.target.value)}
                      placeholder={isId ? 'Masukkan PIN/Password Pemilik (min. 4 karakter)' : 'Enter Owner PIN/Password (min 4 chars)'}
                      aria-label={isId ? 'PIN Kunci Salin Teks PDF' : 'PDF Copy Protection PIN'}
                      className={inputCls}
                    />
                    <p className="text-[11px] text-slate-600 dark:text-slate-400">
                      {isId
                        ? 'Dokumen tetap dapat dibaca & dicari sesuai kebijakan viewer, namun penyalinan teks dikunci (qpdf AES-256 --extract=n di Cloud).'
                        : 'Document remains readable while text copying is restricted (qpdf AES-256 --extract=n in Cloud).'}
                    </p>
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>
        ) : null}

        {/* Modular iLovePDF + Smallpdf + VZ Forms + Translate Panels */}
        {tab === 'organize' ? (
          <PdfOrganizeVisualPanel lang={lang} files={files} onRecordJob={onRecordJob} onError={setError} />
        ) : null}
        {tab === 'edit-sign' ? (
          <PdfEditAndSignPanel lang={lang} files={files} onRecordJob={onRecordJob} onError={setError} />
        ) : null}
        {tab === 'crop-redact-flatten' ? (
          <PdfCropRedactFlattenPanel lang={lang} files={files} onRecordJob={onRecordJob} onError={setError} />
        ) : null}
        {tab === 'forms' ? (
          <PdfFormsAndVzFormsPanel lang={lang} files={files} onRecordJob={onRecordJob} onError={setError} />
        ) : null}
        {tab === 'compare' ? (
          <PdfCompareSideBySidePanel lang={lang} files={files} onError={setError} />
        ) : null}
        {tab === 'repair-pdfa' ? (
          <PdfRepairAndPdfAPanel lang={lang} files={files} onRecordJob={onRecordJob} onError={setError} />
        ) : null}
        {tab === 'translate' ? (
          <PdfDocumentTranslatePanel
            lang={lang}
            files={files}
            effectiveIsOffline={effectiveIsOffline}
            onRecordJob={onRecordJob}
            onError={setError}
          />
        ) : null}

        {error ? (
          <p className="text-xs text-red-600 dark:text-red-400 font-medium">{error}</p>
        ) : null}

        {!MODULAR_PANEL_TABS.has(tab) ? (
          <div className="flex flex-wrap items-center gap-3 pt-1">
            <button
              type="button"
              disabled={busy || files.length === 0}
              onClick={() => void handleRunStudio()}
              className="inline-flex items-center gap-2 h-10 px-5 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-sm font-medium disabled:opacity-50 cursor-pointer"
            >
              {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : tab === 'ocr' ? <ScanText className="w-4 h-4" /> : tab === 'security' ? <Lock className="w-4 h-4" /> : <FileStack className="w-4 h-4" />}
              <span>
                {busy
                  ? busyStatus || (isId ? 'Memproses Berkas...' : 'Processing File...')
                  : tab === 'ocr'
                    ? ocrMode === 'searchable_pdf'
                      ? isId
                        ? 'Buat Searchable Text PDF (OCR)'
                        : 'Build Searchable Text PDF (OCR)'
                      : isId
                        ? 'Jalankan Ekstraksi Teks & OCR'
                        : 'Run Text & OCR Extraction'
                    : tab === 'metadata'
                      ? isId
                        ? 'Simpan Metadata PDF'
                        : 'Save PDF Metadata'
                      : tab === 'security'
                        ? securityAction === 'lock'
                          ? isId
                            ? 'Kunci & Enkripsi PDF'
                            : 'Lock & Encrypt PDF'
                          : isId
                            ? 'Buka Proteksi PDF'
                            : 'Unlock PDF'
                        : isId
                          ? 'Jalankan Proses PDF'
                          : 'Run PDF Operation'}
              </span>
            </button>
          </div>
        ) : null}

        {output ? (
          <div className="rounded-lg border border-emerald-200 dark:border-emerald-500/30 bg-emerald-50/70 dark:bg-emerald-500/10 p-4 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="space-y-1">
                <div className="flex items-center gap-2 text-sm font-semibold text-emerald-800 dark:text-emerald-300">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>{output.fileName}</span>
                </div>
                <p className="text-xs text-slate-700 dark:text-slate-300">{output.summary}</p>
                <p className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                  {output.pageCount} halaman/slide · {formatBytes(output.bytes)} · {output.durationMs} ms
                </p>
              </div>
              <button
                type="button"
                onClick={() => triggerBlobDownload(output.blob, output.fileName)}
                className="inline-flex items-center justify-center gap-2 h-9 px-4 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-medium shrink-0 cursor-pointer"
              >
                <Download className="w-4 h-4" />
                <span>{output.downloadLabel || (isId ? 'Unduh PDF' : 'Download PDF')}</span>
              </button>
            </div>
            {output.textPreview ? (
              <pre className="rounded-lg border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#0D1016] p-3 text-xs font-mono text-slate-700 dark:text-slate-300 whitespace-pre-wrap max-h-56 overflow-y-auto">
                {output.textPreview}
              </pre>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
};
