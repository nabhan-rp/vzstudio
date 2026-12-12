import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  Copy,
  Crop,
  Download,
  Eraser,
  EyeOff,
  FilePlus2,
  FileStack,
  GripVertical,
  Layers,
  Loader2,
  PenTool,
  Plus,
  RotateCw,
  Stamp,
  Trash2,
} from 'lucide-react';
import type { Language } from '../types/converter';
import { formatBytes, triggerBlobDownload } from '../utils/browserMediaEngine';
import {
  annotateAndSignPdf,
  cropPdfMargins,
  flattenPdfDocument,
  inspectPdfPages,
  organizePdfPages,
  redactPdfDocument,
  type PdfAnnotationItem,
  type PdfOrganizeOperation,
  type PdfPageDescriptor,
  type PdfRedactionBox,
} from '../utils/pdfAdvancedStudioEngine';

export interface PanelRecordJobFn {
  (meta: {
    inputFileName: string;
    sourceFormat: string;
    targetFormat: string;
    inputBytes: number;
    outputBytes: number;
    durationMs: number;
  }): Promise<void>;
}

function uint8ToPdfBlob(bytes: Uint8Array): Blob {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return new Blob([copy.buffer], { type: 'application/pdf' });
}

interface OrganizePageCard {
  uid: string;
  source: number | 'blank' | { extraIndex: number; pageIndex: number };
  label: string;
  widthPt: number;
  heightPt: number;
  rotationDelta: 0 | 90 | 180 | 270;
}

export const PdfOrganizeVisualPanel: React.FC<{
  lang: Language;
  files: File[];
  onRecordJob: PanelRecordJobFn;
  onError: (msg: string | null) => void;
}> = ({ lang, files, onRecordJob, onError }) => {
  const isId = lang === 'id';
  const [cards, setCards] = useState<OrganizePageCard[]>([]);
  const [extraPdfBytes, setExtraPdfBytes] = useState<Uint8Array[]>([]);
  const [dragIdx, setDragIdx] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ blob: Blob; fileName: string; pageCount: number; bytes: number } | null>(null);
  const insertPdfRef = useRef<HTMLInputElement | null>(null);

  const primaryFile = files[0] || null;

  useEffect(() => {
    let active = true;
    setResult(null);
    setExtraPdfBytes([]);
    if (!primaryFile) {
      setCards([]);
      return;
    }
    void (async () => {
      try {
        const bytes = new Uint8Array(await primaryFile.arrayBuffer());
        const pages: PdfPageDescriptor[] = await inspectPdfPages(bytes);
        if (!active) return;
        setCards(
          pages.map((p) => ({
            uid: `src-${p.index}-${Date.now()}`,
            source: p.index,
            label: `${isId ? 'Hal.' : 'Page'} ${p.pageNumber}`,
            widthPt: p.widthPt,
            heightPt: p.heightPt,
            rotationDelta: 0,
          }))
        );
      } catch (err) {
        if (active) onError(err instanceof Error ? err.message : 'Gagal membaca struktur halaman PDF.');
      }
    })();
    return () => {
      active = false;
    };
  }, [primaryFile, isId, onError]);

  const moveCard = (from: number, to: number) => {
    if (from === to || to < 0 || to >= cards.length) return;
    setCards((prev) => {
      const next = [...prev];
      const [item] = next.splice(from, 1);
      next.splice(to, 0, item);
      return next;
    });
  };

  const rotateCard = (idx: number) => {
    setCards((prev) =>
      prev.map((c, i) =>
        i === idx ? { ...c, rotationDelta: (((c.rotationDelta + 90) % 360) as 0 | 90 | 180 | 270) } : c
      )
    );
  };

  const duplicateCard = (idx: number) => {
    setCards((prev) => {
      const target = prev[idx];
      if (!target) return prev;
      const copy: OrganizePageCard = {
        ...target,
        uid: `dup-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        label: `${target.label} (${isId ? 'Salinan' : 'Copy'})`,
      };
      const next = [...prev];
      next.splice(idx + 1, 0, copy);
      return next;
    });
  };

  const deleteCard = (idx: number) => {
    setCards((prev) => prev.filter((_, i) => i !== idx));
  };

  const addBlankPage = () => {
    setCards((prev) => [
      ...prev,
      {
        uid: `blank-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        source: 'blank',
        label: isId ? 'Halaman Kosong A4' : 'Blank A4 Page',
        widthPt: 595,
        heightPt: 842,
        rotationDelta: 0,
      },
    ]);
  };

  const handleInsertExtraPdf = async (file: File) => {
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const pages = await inspectPdfPages(bytes);
      const extraIndex = extraPdfBytes.length;
      setExtraPdfBytes((prev) => [...prev, bytes]);
      setCards((prev) => [
        ...prev,
        ...pages.map((p) => ({
          uid: `extra-${extraIndex}-${p.index}-${Date.now()}`,
          source: { extraIndex, pageIndex: p.index },
          label: `${file.name.slice(0, 14)} · H${p.pageNumber}`,
          widthPt: p.widthPt,
          heightPt: p.heightPt,
          rotationDelta: 0 as const,
        })),
      ]);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Gagal menyisipkan berkas PDF tambahan.');
    }
  };

  const handleBuildOrganizedPdf = async () => {
    if (!primaryFile || cards.length === 0) return;
    setBusy(true);
    onError(null);
    const started = performance.now();
    try {
      const primaryBytes = new Uint8Array(await primaryFile.arrayBuffer());
      const ops: PdfOrganizeOperation[] = cards.map((c) => ({
        source: c.source,
        rotationDelta: c.rotationDelta,
      }));
      const res = await organizePdfPages(primaryBytes, ops, extraPdfBytes);
      const blob = uint8ToPdfBlob(res.bytes);
      const outName = `${primaryFile.name.replace(/\.pdf$/i, '')}-organized.pdf`;
      setResult({ blob, fileName: outName, pageCount: res.pageCount, bytes: res.bytes.byteLength });
      await onRecordJob({
        inputFileName: primaryFile.name,
        sourceFormat: 'pdf',
        targetFormat: 'pdf',
        inputBytes: primaryFile.size,
        outputBytes: res.bytes.byteLength,
        durationMs: Math.max(1, Math.round(performance.now() - started)),
      });
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Gagal menyusun ulang halaman PDF.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 dark:border-[#232732] bg-slate-50 dark:bg-[#101319] p-3">
        <div className="text-xs text-slate-600 dark:text-slate-300">
          {isId
            ? 'Seret kartu halaman (drag & drop) atau pakai panah untuk pindah urutan, putar 90°, duplikat, hapus, atau sisipkan halaman kosong/PDF lain.'
            : 'Drag page cards (or use arrows) to reorder, rotate 90°, duplicate, delete, or insert blank/extra PDF pages.'}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={insertPdfRef}
            type="file"
            accept="application/pdf,.pdf"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void handleInsertExtraPdf(f);
              e.target.value = '';
            }}
          />
          <button
            type="button"
            disabled={!primaryFile}
            onClick={addBlankPage}
            className="inline-flex items-center gap-1 h-8 px-2.5 rounded-lg border border-slate-200 dark:border-[#2A303E] bg-white dark:bg-[#181C24] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 disabled:opacity-40 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>{isId ? 'Halaman Kosong' : 'Blank Page'}</span>
          </button>
          <button
            type="button"
            disabled={!primaryFile}
            onClick={() => insertPdfRef.current?.click()}
            className="inline-flex items-center gap-1 h-8 px-2.5 rounded-lg border border-slate-200 dark:border-[#2A303E] bg-white dark:bg-[#181C24] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 disabled:opacity-40 cursor-pointer"
          >
            <FilePlus2 className="w-3.5 h-3.5" />
            <span>{isId ? 'Sisipkan PDF Lain' : 'Insert PDF'}</span>
          </button>
        </div>
      </div>

      {cards.length > 0 ? (
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3" data-testid="pdf-organize-grid">
          {cards.map((card, idx) => (
            <div
              key={card.uid}
              draggable
              onDragStart={() => setDragIdx(idx)}
              onDragOver={(e) => e.preventDefault()}
              onDrop={() => {
                if (dragIdx !== null) moveCard(dragIdx, idx);
                setDragIdx(null);
              }}
              className={`rounded-xl border p-3 bg-white dark:bg-[#161A22] transition-colors flex flex-col justify-between gap-2.5 ${
                dragIdx === idx
                  ? 'border-[#2563EB] ring-2 ring-[#2563EB]/30'
                  : 'border-slate-200 dark:border-[#262C38]'
              }`}
            >
              <div className="flex items-center justify-between gap-1 text-[11px] text-slate-500">
                <span className="inline-flex items-center gap-1 font-mono font-semibold text-slate-800 dark:text-slate-100">
                  <GripVertical className="w-3.5 h-3.5 text-slate-400 cursor-grab" />#{idx + 1}
                </span>
                <span className="font-mono text-[10px]">{card.rotationDelta}°</span>
              </div>

              <div className="h-24 rounded-lg border border-dashed border-slate-300 dark:border-[#2D3444] bg-slate-50 dark:bg-[#101319] flex flex-col items-center justify-center text-center px-2">
                <FileStack className="w-5 h-5 text-[#2563EB] dark:text-blue-400 mb-1" />
                <div className="text-[11px] font-medium text-slate-800 dark:text-slate-100 truncate max-w-full">
                  {card.label}
                </div>
                <div className="text-[10px] font-mono text-slate-400">
                  {card.widthPt}×{card.heightPt} pt
                </div>
              </div>

              <div className="flex items-center justify-between gap-1 pt-1 border-t border-slate-100 dark:border-[#232732]">
                <div className="flex items-center gap-0.5">
                  <button
                    type="button"
                    aria-label={`Pindah halaman ${idx + 1} ke kiri`}
                    disabled={idx === 0}
                    onClick={() => moveCard(idx, idx - 1)}
                    className="p-1 rounded hover:bg-slate-100 dark:hover:bg-[#232936] text-slate-600 dark:text-slate-300 disabled:opacity-30 cursor-pointer"
                  >
                    <ArrowUp className="w-3.5 h-3.5 -rotate-90" />
                  </button>
                  <button
                    type="button"
                    aria-label={`Pindah halaman ${idx + 1} ke kanan`}
                    disabled={idx === cards.length - 1}
                    onClick={() => moveCard(idx, idx + 1)}
                    className="p-1 rounded hover:bg-slate-100 dark:hover:bg-[#232936] text-slate-600 dark:text-slate-300 disabled:opacity-30 cursor-pointer"
                  >
                    <ArrowDown className="w-3.5 h-3.5 -rotate-90" />
                  </button>
                </div>
                <div className="flex items-center gap-0.5">
                  <button
                    type="button"
                    aria-label={`Putar halaman ${idx + 1}`}
                    onClick={() => rotateCard(idx)}
                    className="p-1 rounded hover:bg-slate-100 dark:hover:bg-[#232936] text-slate-600 dark:text-slate-300 cursor-pointer"
                  >
                    <RotateCw className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    aria-label={`Duplikat halaman ${idx + 1}`}
                    onClick={() => duplicateCard(idx)}
                    className="p-1 rounded hover:bg-slate-100 dark:hover:bg-[#232936] text-slate-600 dark:text-slate-300 cursor-pointer"
                  >
                    <Copy className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    aria-label={`Hapus halaman ${idx + 1}`}
                    disabled={cards.length <= 1}
                    onClick={() => deleteCard(idx)}
                    className="p-1 rounded hover:bg-red-50 dark:hover:bg-red-950/40 text-red-500 disabled:opacity-30 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="rounded-lg border border-dashed border-slate-200 dark:border-[#262C38] p-6 text-center text-xs text-slate-500">
          {isId
            ? 'Pilih berkas PDF atau klik "Muat PDF Contoh" di atas untuk mengatur halaman secara visual.'
            : 'Choose a PDF or click "Load Sample PDF" above to visually organize pages.'}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
        <span className="text-xs font-mono text-slate-500">
          {isId ? `Total susunan: ${cards.length} halaman` : `Arranged total: ${cards.length} pages`}
        </span>
        <button
          type="button"
          disabled={!primaryFile || cards.length === 0 || busy}
          onClick={() => void handleBuildOrganizedPdf()}
          className="inline-flex items-center gap-2 h-9 px-4 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-medium disabled:opacity-40 cursor-pointer"
        >
          {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Layers className="w-4 h-4" />}
          <span>{isId ? 'Simpan Susunan PDF' : 'Save Organized PDF'}</span>
        </button>
      </div>

      {result ? (
        <div className="rounded-xl border border-emerald-200 dark:border-emerald-900/50 bg-emerald-50/70 dark:bg-emerald-950/20 p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs text-emerald-800 dark:text-emerald-200">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>
              {result.fileName} · {result.pageCount} {isId ? 'hal.' : 'pages'} · {formatBytes(result.bytes)}
            </span>
          </div>
          <button
            type="button"
            onClick={() => triggerBlobDownload(result.blob, result.fileName)}
            className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-medium cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>{isId ? 'Unduh PDF' : 'Download PDF'}</span>
          </button>
        </div>
      ) : null}
    </div>
  );
};

export const PdfEditAndSignPanel: React.FC<{
  lang: Language;
  files: File[];
  onRecordJob: PanelRecordJobFn;
  onError: (msg: string | null) => void;
}> = ({ lang, files, onRecordJob, onError }) => {
  const isId = lang === 'id';
  const primaryFile = files[0] || null;
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const drawingRef = useRef(false);

  const [sigMode, setSigMode] = useState<'draw' | 'typed'>('draw');
  const [typedSignature, setTypedSignature] = useState('Disetujui · VZ Convert');
  const [hasDrawnInk, setHasDrawnInk] = useState(false);
  const [sigPage, setSigPage] = useState(1);
  const [sigX, setSigX] = useState(360);
  const [sigY, setSigY] = useState(72);

  const [noteText, setNoteText] = useState('');
  const [noteX, setNoteX] = useState(48);
  const [noteY, setNoteY] = useState(140);
  const [stampPreset, setStampPreset] = useState<'' | 'APPROVED' | 'CONFIDENTIAL' | 'DRAFT' | 'FINAL'>('APPROVED');
  const [highlightEnabled, setHighlightEnabled] = useState(false);
  const [watermarkText, setWatermarkText] = useState('');
  const [addPageNumbers, setAddPageNumbers] = useState(true);

  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ blob: Blob; fileName: string; appliedCount: number; bytes: number } | null>(null);

  const getPoint = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / rect.width) * canvas.width,
      y: ((e.clientY - rect.top) / rect.height) * canvas.height,
    };
  };

  const clearSignatureCanvas = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    ctx?.clearRect(0, 0, canvas.width, canvas.height);
    setHasDrawnInk(false);
  };

  const handleApplySignAndEdit = async () => {
    if (!primaryFile) return;
    setBusy(true);
    onError(null);
    const started = performance.now();
    try {
      const pdfBytes = new Uint8Array(await primaryFile.arrayBuffer());
      const items: PdfAnnotationItem[] = [];
      const pageIdx = Math.max(0, sigPage - 1);

      if (sigMode === 'draw' && hasDrawnInk && canvasRef.current) {
        const pngBlob = await new Promise<Blob | null>((resolve) =>
          canvasRef.current?.toBlob((b) => resolve(b), 'image/png')
        );
        if (pngBlob) {
          items.push({
            type: 'image_signature',
            pageIndex: pageIdx,
            x: sigX,
            y: sigY,
            width: 170,
            height: 64,
            imagePngBytes: new Uint8Array(await pngBlob.arrayBuffer()),
          });
        }
      } else if (sigMode === 'typed' && typedSignature.trim()) {
        items.push({
          type: 'typed_signature',
          pageIndex: pageIdx,
          x: sigX,
          y: sigY,
          text: typedSignature.trim(),
          colorHex: '#1e3a8a',
        });
      }

      if (noteText.trim()) {
        items.push({
          type: 'text',
          pageIndex: pageIdx,
          x: noteX,
          y: noteY,
          text: noteText.trim(),
          fontSize: 12,
          colorHex: '#0f172a',
        });
      }

      if (stampPreset) {
        items.push({
          type: 'stamp',
          pageIndex: pageIdx,
          x: 48,
          y: 740,
          text: stampPreset,
          colorHex: stampPreset === 'APPROVED' ? '#15803d' : '#dc2626',
        });
      }

      if (highlightEnabled) {
        items.push({
          type: 'highlight',
          pageIndex: pageIdx,
          x: 48,
          y: 700,
          width: 320,
          height: 20,
          colorHex: '#fde047',
        });
      }

      const res = await annotateAndSignPdf(pdfBytes, items, {
        watermarkText: watermarkText.trim() || undefined,
        addPageNumbers,
      });
      const blob = uint8ToPdfBlob(res.bytes);
      const outName = `${primaryFile.name.replace(/\.pdf$/i, '')}-signed.pdf`;
      setResult({ blob, fileName: outName, appliedCount: res.appliedCount, bytes: res.bytes.byteLength });
      await onRecordJob({
        inputFileName: primaryFile.name,
        sourceFormat: 'pdf',
        targetFormat: 'pdf',
        inputBytes: primaryFile.size,
        outputBytes: res.bytes.byteLength,
        durationMs: Math.max(1, Math.round(performance.now() - started)),
      });
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Gagal menyematkan tanda tangan/anotasi ke PDF.');
    } finally {
      setBusy(false);
    }
  };

  const inputCls =
    'w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-[#2A303E] bg-white dark:bg-[#181C24] text-xs text-slate-900 dark:text-slate-100';

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="rounded-xl border border-slate-200 dark:border-[#232732] p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-xs font-semibold text-slate-800 dark:text-slate-100 flex items-center gap-1.5">
              <PenTool className="w-3.5 h-3.5 text-[#2563EB]" />
              <span>{isId ? 'Tanda Tangan Digital (e-Sign)' : 'Digital Signature (e-Sign)'}</span>
            </h3>
            <div className="flex gap-1">
              <button
                type="button"
                onClick={() => setSigMode('draw')}
                className={`px-2 py-1 rounded text-[11px] font-medium cursor-pointer ${
                  sigMode === 'draw' ? 'bg-[#2563EB] text-white' : 'bg-slate-100 dark:bg-[#1E232E] text-slate-600 dark:text-slate-300'
                }`}
              >
                {isId ? 'Gambar Bebas' : 'Draw'}
              </button>
              <button
                type="button"
                onClick={() => setSigMode('typed')}
                className={`px-2 py-1 rounded text-[11px] font-medium cursor-pointer ${
                  sigMode === 'typed' ? 'bg-[#2563EB] text-white' : 'bg-slate-100 dark:bg-[#1E232E] text-slate-600 dark:text-slate-300'
                }`}
              >
                {isId ? 'Ketik Nama' : 'Type'}
              </button>
            </div>
          </div>

          {sigMode === 'draw' ? (
            <div className="space-y-2">
              <canvas
                ref={canvasRef}
                width={380}
                height={130}
                data-testid="pdf-signature-canvas"
                onPointerDown={(e) => {
                  drawingRef.current = true;
                  const ctx = canvasRef.current?.getContext('2d');
                  if (!ctx) return;
                  const pt = getPoint(e);
                  ctx.strokeStyle = '#1e3a8a';
                  ctx.lineWidth = 2.6;
                  ctx.lineCap = 'round';
                  ctx.beginPath();
                  ctx.moveTo(pt.x, pt.y);
                  setHasDrawnInk(true);
                }}
                onPointerMove={(e) => {
                  if (!drawingRef.current) return;
                  const ctx = canvasRef.current?.getContext('2d');
                  if (!ctx) return;
                  const pt = getPoint(e);
                  ctx.lineTo(pt.x, pt.y);
                  ctx.stroke();
                }}
                onPointerUp={() => {
                  drawingRef.current = false;
                }}
                onPointerLeave={() => {
                  drawingRef.current = false;
                }}
                className="w-full h-32 rounded-lg border border-dashed border-slate-300 dark:border-[#343B4D] bg-white cursor-crosshair touch-none"
              />
              <div className="flex items-center justify-between text-[11px] text-slate-500">
                <span>{isId ? 'Goreskan tanda tangan di kotak putih di atas.' : 'Draw signature inside the white pad.'}</span>
                <button
                  type="button"
                  onClick={clearSignatureCanvas}
                  className="inline-flex items-center gap-1 text-red-500 hover:underline cursor-pointer"
                >
                  <Eraser className="w-3 h-3" />
                  <span>{isId ? 'Hapus' : 'Clear'}</span>
                </button>
              </div>
            </div>
          ) : (
            <input
              type="text"
              value={typedSignature}
              onChange={(e) => setTypedSignature(e.target.value)}
              placeholder={isId ? 'Nama penandatangan...' : 'Signer name...'}
              className={inputCls}
            />
          )}

          <div className="grid grid-cols-3 gap-2">
            <label className="space-y-1 text-[11px] text-slate-500">
              <span>{isId ? 'Halaman' : 'Page'}</span>
              <input type="number" min={1} value={sigPage} onChange={(e) => setSigPage(Number(e.target.value) || 1)} className={inputCls} />
            </label>
            <label className="space-y-1 text-[11px] text-slate-500">
              <span>X (pt)</span>
              <input type="number" value={sigX} onChange={(e) => setSigX(Number(e.target.value) || 0)} className={inputCls} />
            </label>
            <label className="space-y-1 text-[11px] text-slate-500">
              <span>Y (pt)</span>
              <input type="number" value={sigY} onChange={(e) => setSigY(Number(e.target.value) || 0)} className={inputCls} />
            </label>
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-[#232732] p-4 space-y-3">
          <h3 className="text-xs font-semibold text-slate-800 dark:text-slate-100 flex items-center gap-1.5">
            <Stamp className="w-3.5 h-3.5 text-[#2563EB]" />
            <span>{isId ? 'Anotasi, Stempel, Watermark & Nomor Halaman' : 'Annotations, Stamp, Watermark & Numbers'}</span>
          </h3>

          <label className="block space-y-1 text-[11px] text-slate-500">
            <span>{isId ? 'Tambahkan Teks Catatan / Callout' : 'Add Text Annotation'}</span>
            <input
              type="text"
              value={noteText}
              onChange={(e) => setNoteText(e.target.value)}
              placeholder={isId ? 'Contoh: Diverifikasi oleh Divisi Keuangan' : 'e.g. Verified by Finance'}
              className={inputCls}
            />
          </label>

          <div className="grid grid-cols-2 gap-2">
            <label className="space-y-1 text-[11px] text-slate-500">
              <span>{isId ? 'Stempel Dokumen' : 'Document Stamp'}</span>
              <select
                value={stampPreset}
                onChange={(e) => setStampPreset(e.target.value as typeof stampPreset)}
                className={inputCls}
              >
                <option value="">{isId ? 'Tanpa Stempel' : 'None'}</option>
                <option value="APPROVED">APPROVED</option>
                <option value="CONFIDENTIAL">CONFIDENTIAL</option>
                <option value="DRAFT">DRAFT</option>
                <option value="FINAL">FINAL</option>
              </select>
            </label>
            <label className="space-y-1 text-[11px] text-slate-500">
              <span>{isId ? 'Watermark Diagonal' : 'Diagonal Watermark'}</span>
              <input
                type="text"
                value={watermarkText}
                onChange={(e) => setWatermarkText(e.target.value)}
                placeholder="RAHASIA / VZ"
                className={inputCls}
              />
            </label>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <label className="space-y-1 text-[11px] text-slate-500">
              <span>{isId ? 'Posisi Teks X (pt)' : 'Note X (pt)'}</span>
              <input type="number" value={noteX} onChange={(e) => setNoteX(Number(e.target.value) || 0)} className={inputCls} />
            </label>
            <label className="space-y-1 text-[11px] text-slate-500">
              <span>{isId ? 'Posisi Teks Y (pt)' : 'Note Y (pt)'}</span>
              <input type="number" value={noteY} onChange={(e) => setNoteY(Number(e.target.value) || 0)} className={inputCls} />
            </label>
          </div>

          <div className="flex flex-wrap gap-4 pt-1">
            <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-200 cursor-pointer">
              <input type="checkbox" checked={highlightEnabled} onChange={(e) => setHighlightEnabled(e.target.checked)} />
              <span>{isId ? 'Stabilo (Highlight) Header' : 'Header Highlight'}</span>
            </label>
            <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-200 cursor-pointer">
              <input type="checkbox" checked={addPageNumbers} onChange={(e) => setAddPageNumbers(e.target.checked)} />
              <span>{isId ? 'Nomor Halaman Otomatis' : 'Auto Page Numbers'}</span>
            </label>
          </div>
        </div>
      </div>

      <div className="flex justify-end">
        <button
          type="button"
          disabled={!primaryFile || busy}
          onClick={() => void handleApplySignAndEdit()}
          className="inline-flex items-center gap-2 h-9 px-4 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-medium disabled:opacity-40 cursor-pointer"
        >
          {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <PenTool className="w-4 h-4" />}
          <span>{isId ? 'Terapkan Tanda Tangan & Anotasi' : 'Apply Signature & Annotations'}</span>
        </button>
      </div>

      {result ? (
        <div className="rounded-xl border border-emerald-200 dark:border-emerald-900/50 bg-emerald-50/70 dark:bg-emerald-950/20 p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs text-emerald-800 dark:text-emerald-200">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>
              {result.fileName} · {result.appliedCount} {isId ? 'elemen disematkan' : 'elements applied'} · {formatBytes(result.bytes)}
            </span>
          </div>
          <button
            type="button"
            onClick={() => triggerBlobDownload(result.blob, result.fileName)}
            className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-medium cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>{isId ? 'Unduh PDF' : 'Download PDF'}</span>
          </button>
        </div>
      ) : null}
    </div>
  );
};

export const PdfCropRedactFlattenPanel: React.FC<{
  lang: Language;
  files: File[];
  onRecordJob: PanelRecordJobFn;
  onError: (msg: string | null) => void;
}> = ({ lang, files, onRecordJob, onError }) => {
  const isId = lang === 'id';
  const primaryFile = files[0] || null;
  const [subAction, setSubAction] = useState<'crop' | 'redact' | 'flatten'>('crop');

  // Crop
  const [cropTop, setCropTop] = useState(10);
  const [cropRight, setCropRight] = useState(10);
  const [cropBottom, setCropBottom] = useState(10);
  const [cropLeft, setCropLeft] = useState(10);
  const [cropUnit, setCropUnit] = useState<'mm' | 'pt'>('mm');
  const [cropRange, setCropRange] = useState('');

  // Redact
  const [redactPage, setRedactPage] = useState(1);
  const [redactX, setRedactX] = useState(48);
  const [redactY, setRedactY] = useState(680);
  const [redactW, setRedactW] = useState(260);
  const [redactH, setRedactH] = useState(26);
  const [redactLabel, setRedactLabel] = useState('REDACTED');
  const [redactKeywords, setRedactKeywords] = useState('');
  const [scrubMeta, setScrubMeta] = useState(true);

  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ blob: Blob; fileName: string; summary: string; bytes: number } | null>(null);

  const handleRunAction = async () => {
    if (!primaryFile) return;
    setBusy(true);
    onError(null);
    const started = performance.now();
    try {
      const pdfBytes = new Uint8Array(await primaryFile.arrayBuffer());
      const base = primaryFile.name.replace(/\.pdf$/i, '');

      if (subAction === 'crop') {
        const res = await cropPdfMargins(pdfBytes, {
          top: cropTop,
          right: cropRight,
          bottom: cropBottom,
          left: cropLeft,
          unit: cropUnit,
          pageRange: cropRange,
        });
        setResult({
          blob: uint8ToPdfBlob(res.bytes),
          fileName: `${base}-cropped.pdf`,
          summary: `${res.croppedPages} ${isId ? 'halaman berhasil dipotong marginnya.' : 'pages cropped.'}`,
          bytes: res.bytes.byteLength,
        });
        await onRecordJob({
          inputFileName: primaryFile.name,
          sourceFormat: 'pdf',
          targetFormat: 'pdf',
          inputBytes: primaryFile.size,
          outputBytes: res.bytes.byteLength,
          durationMs: Math.max(1, Math.round(performance.now() - started)),
        });
      } else if (subAction === 'redact') {
        const boxes: PdfRedactionBox[] = [
          {
            pageIndex: Math.max(0, redactPage - 1),
            x: redactX,
            y: redactY,
            width: redactW,
            height: redactH,
            label: redactLabel,
          },
        ];
        const keywords = redactKeywords
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean);
        const res = await redactPdfDocument(pdfBytes, { boxes, keywords, scrubMetadata: scrubMeta });
        setResult({
          blob: uint8ToPdfBlob(res.bytes),
          fileName: `${base}-redacted.pdf`,
          summary: `${res.redactionCount} ${isId ? 'area disensor hitam permanen' : 'area redacted'} · ${res.scrubbedFields} metadata disensor.`,
          bytes: res.bytes.byteLength,
        });
        await onRecordJob({
          inputFileName: primaryFile.name,
          sourceFormat: 'pdf',
          targetFormat: 'pdf',
          inputBytes: primaryFile.size,
          outputBytes: res.bytes.byteLength,
          durationMs: Math.max(1, Math.round(performance.now() - started)),
        });
      } else {
        const res = await flattenPdfDocument(pdfBytes);
        setResult({
          blob: uint8ToPdfBlob(res.bytes),
          fileName: `${base}-flattened.pdf`,
          summary: `${res.flattenedFields} ${isId ? 'kolom formulir diratakan (read-only)' : 'form fields flattened (read-only)'}.`,
          bytes: res.bytes.byteLength,
        });
        await onRecordJob({
          inputFileName: primaryFile.name,
          sourceFormat: 'pdf',
          targetFormat: 'pdf',
          inputBytes: primaryFile.size,
          outputBytes: res.bytes.byteLength,
          durationMs: Math.max(1, Math.round(performance.now() - started)),
        });
      }
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Operasi Crop/Redact/Flatten gagal.');
    } finally {
      setBusy(false);
    }
  };

  const inputCls =
    'w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-[#2A303E] bg-white dark:bg-[#181C24] text-xs text-slate-900 dark:text-slate-100';

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        {(
          [
            { id: 'crop', label: isId ? 'Potong Margin (Crop PDF)' : 'Crop Margins', icon: Crop },
            { id: 'redact', label: isId ? 'Sensor Area & Metadata (Redact)' : 'Redact Area & Metadata', icon: EyeOff },
            { id: 'flatten', label: isId ? 'Ratakan Formulir (Flatten PDF)' : 'Flatten PDF Forms', icon: Layers },
          ] as const
        ).map((m) => {
          const Icon = m.icon;
          return (
            <button
              key={m.id}
              type="button"
              onClick={() => {
                setSubAction(m.id);
                setResult(null);
              }}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer ${
                subAction === m.id
                  ? 'bg-[#2563EB] text-white'
                  : 'border border-slate-200 dark:border-[#2A303E] text-slate-700 dark:text-slate-300'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{m.label}</span>
            </button>
          );
        })}
      </div>

      {subAction === 'crop' ? (
        <div className="grid grid-cols-2 sm:grid-cols-6 gap-3">
          <label className="space-y-1 text-[11px] text-slate-500">
            <span>{isId ? 'Atas' : 'Top'}</span>
            <input type="number" min={0} value={cropTop} onChange={(e) => setCropTop(Number(e.target.value) || 0)} className={inputCls} />
          </label>
          <label className="space-y-1 text-[11px] text-slate-500">
            <span>{isId ? 'Kanan' : 'Right'}</span>
            <input type="number" min={0} value={cropRight} onChange={(e) => setCropRight(Number(e.target.value) || 0)} className={inputCls} />
          </label>
          <label className="space-y-1 text-[11px] text-slate-500">
            <span>{isId ? 'Bawah' : 'Bottom'}</span>
            <input type="number" min={0} value={cropBottom} onChange={(e) => setCropBottom(Number(e.target.value) || 0)} className={inputCls} />
          </label>
          <label className="space-y-1 text-[11px] text-slate-500">
            <span>{isId ? 'Kiri' : 'Left'}</span>
            <input type="number" min={0} value={cropLeft} onChange={(e) => setCropLeft(Number(e.target.value) || 0)} className={inputCls} />
          </label>
          <label className="space-y-1 text-[11px] text-slate-500">
            <span>{isId ? 'Satuan' : 'Unit'}</span>
            <select value={cropUnit} onChange={(e) => setCropUnit(e.target.value as 'mm' | 'pt')} className={inputCls}>
              <option value="mm">mm</option>
              <option value="pt">pt</option>
            </select>
          </label>
          <label className="space-y-1 text-[11px] text-slate-500">
            <span>{isId ? 'Halaman (opsional)' : 'Pages'}</span>
            <input type="text" value={cropRange} onChange={(e) => setCropRange(e.target.value)} placeholder="1-3" className={inputCls} />
          </label>
        </div>
      ) : subAction === 'redact' ? (
        <div className="space-y-3">
          <div className="grid grid-cols-2 sm:grid-cols-6 gap-2.5">
            <label className="space-y-1 text-[11px] text-slate-500">
              <span>{isId ? 'Halaman' : 'Page'}</span>
              <input type="number" min={1} value={redactPage} onChange={(e) => setRedactPage(Number(e.target.value) || 1)} className={inputCls} />
            </label>
            <label className="space-y-1 text-[11px] text-slate-500">
              <span>X (pt)</span>
              <input type="number" value={redactX} onChange={(e) => setRedactX(Number(e.target.value) || 0)} className={inputCls} />
            </label>
            <label className="space-y-1 text-[11px] text-slate-500">
              <span>Y (pt)</span>
              <input type="number" value={redactY} onChange={(e) => setRedactY(Number(e.target.value) || 0)} className={inputCls} />
            </label>
            <label className="space-y-1 text-[11px] text-slate-500">
              <span>{isId ? 'Lebar' : 'Width'}</span>
              <input type="number" value={redactW} onChange={(e) => setRedactW(Number(e.target.value) || 120)} className={inputCls} />
            </label>
            <label className="space-y-1 text-[11px] text-slate-500">
              <span>{isId ? 'Tinggi' : 'Height'}</span>
              <input type="number" value={redactH} onChange={(e) => setRedactH(Number(e.target.value) || 24)} className={inputCls} />
            </label>
            <label className="space-y-1 text-[11px] text-slate-500">
              <span>{isId ? 'Label Blok' : 'Label'}</span>
              <input type="text" value={redactLabel} onChange={(e) => setRedactLabel(e.target.value)} className={inputCls} />
            </label>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="space-y-1 text-[11px] text-slate-500">
              <span>{isId ? 'Kata Kunci Metadata untuk Disensor (pisah koma)' : 'Metadata Keywords to Redact (comma-separated)'}</span>
              <input
                type="text"
                value={redactKeywords}
                onChange={(e) => setRedactKeywords(e.target.value)}
                placeholder="NIK, Rahasia, Nama Klien"
                className={inputCls}
              />
            </label>
            <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-200 self-end pb-2 cursor-pointer">
              <input type="checkbox" checked={scrubMeta} onChange={(e) => setScrubMeta(e.target.checked)} />
              <span>{isId ? 'Bersihkan seluruh metadata Info Dictionary PDF' : 'Scrub all PDF Info Dictionary metadata'}</span>
            </label>
          </div>
        </div>
      ) : (
        <div className="rounded-lg border border-slate-200 dark:border-[#232732] bg-slate-50 dark:bg-[#101319] p-4 text-xs text-slate-600 dark:text-slate-300">
          {isId
            ? 'Flatten PDF akan meratakan semua kolom formulir AcroForm (kotak teks, centang, dropdown) menjadi elemen visual statis agar tidak bisa diubah lagi oleh penerima.'
            : 'Flatten PDF bakes all interactive AcroForm fields into static visual page content so recipients cannot edit them.'}
        </div>
      )}

      <div className="flex justify-end">
        <button
          type="button"
          disabled={!primaryFile || busy}
          onClick={() => void handleRunAction()}
          className="inline-flex items-center gap-2 h-9 px-4 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-medium disabled:opacity-40 cursor-pointer"
        >
          {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Crop className="w-4 h-4" />}
          <span>
            {subAction === 'crop'
              ? isId ? 'Potong Margin PDF' : 'Crop PDF'
              : subAction === 'redact'
                ? isId ? 'Terapkan Sensor Redact' : 'Apply Redaction'
                : isId ? 'Ratakan Formulir (Flatten)' : 'Flatten PDF'}
          </span>
        </button>
      </div>

      {result ? (
        <div className="rounded-xl border border-emerald-200 dark:border-emerald-900/50 bg-emerald-50/70 dark:bg-emerald-950/20 p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs text-emerald-800 dark:text-emerald-200">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>
              {result.fileName} · {result.summary} ({formatBytes(result.bytes)})
            </span>
          </div>
          <button
            type="button"
            onClick={() => triggerBlobDownload(result.blob, result.fileName)}
            className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-medium cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>{isId ? 'Unduh PDF' : 'Download PDF'}</span>
          </button>
        </div>
      ) : null}
    </div>
  );
};
