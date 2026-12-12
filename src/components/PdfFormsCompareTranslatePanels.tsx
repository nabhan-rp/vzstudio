import React, { useEffect, useRef, useState } from 'react';
import {
  Archive,
  CheckCircle2,
  ClipboardList,
  Download,
  ExternalLink,
  GitCompare,
  KeyRound,
  Languages,
  Loader2,
  Plus,
  ShieldCheck,
  Wrench,
} from 'lucide-react';
import type { Language } from '../types/converter';
import { formatBytes, triggerBlobDownload } from '../utils/browserMediaEngine';
import { extractPdfSummary } from '../utils/documentEngine';
import {
  compareTwoPdfDocuments,
  convertPdfFormToVzFormPackage,
  convertPdfToPdfA2bLocally,
  convertVzFormToInteractivePdf,
  fillAndAddPdfFormFields,
  inspectPdfFormFields,
  repairPdfLocally,
  type NewPdfFormFieldSpec,
  type PdfComparisonResult,
  type PdfFormFieldInfo,
} from '../utils/pdfAdvancedStudioEngine';
import {
  BYOK_PROVIDER_DEFAULTS,
  TRANSLATE_LANGUAGES,
  exportTranslatedDocument,
  translateDocumentText,
  type ByokProviderPreset,
  type TranslateMode,
} from '../utils/documentTranslateEngine';
import type { PanelRecordJobFn } from './PdfOrganizeAndEditPanels';

function uint8ToBlob(bytes: Uint8Array, mime: string): Blob {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return new Blob([copy.buffer], { type: mime });
}

export const PdfFormsAndVzFormsPanel: React.FC<{
  lang: Language;
  files: File[];
  onRecordJob: PanelRecordJobFn;
  onError: (msg: string | null) => void;
}> = ({ lang, files, onRecordJob, onError }) => {
  const isId = lang === 'id';
  const primaryFile = files[0] || null;
  const vzFormInputRef = useRef<HTMLInputElement | null>(null);

  const [detectedFields, setDetectedFields] = useState<PdfFormFieldInfo[]>([]);
  const [values, setValues] = useState<Record<string, string | boolean>>({});
  const [newFieldName, setNewFieldName] = useState('nama_peserta');
  const [newFieldLabel, setNewFieldLabel] = useState('Nama Lengkap');
  const [newFieldType, setNewFieldType] = useState<'text' | 'checkbox' | 'dropdown'>('text');
  const [pendingNewFields, setPendingNewFields] = useState<NewPdfFormFieldSpec[]>([]);
  const [flattenAfterFill, setFlattenAfterFill] = useState(false);

  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ blob: Blob; fileName: string; summary: string; bytes: number } | null>(null);

  useEffect(() => {
    let active = true;
    setResult(null);
    setPendingNewFields([]);
    if (!primaryFile || !/\.pdf$/i.test(primaryFile.name)) {
      setDetectedFields([]);
      setValues({});
      return;
    }
    void (async () => {
      try {
        const bytes = new Uint8Array(await primaryFile.arrayBuffer());
        const fields = await inspectPdfFormFields(bytes);
        if (!active) return;
        setDetectedFields(fields);
        const initial: Record<string, string | boolean> = {};
        fields.forEach((f) => {
          initial[f.name] = f.value;
        });
        setValues(initial);
      } catch {
        if (active) setDetectedFields([]);
      }
    })();
    return () => {
      active = false;
    };
  }, [primaryFile]);

  const addNewFieldDraft = () => {
    if (!newFieldName.trim()) return;
    setPendingNewFields((prev) => [
      ...prev,
      {
        name: newFieldName.trim(),
        label: newFieldLabel.trim() || newFieldName.trim(),
        type: newFieldType,
        pageIndex: 0,
        x: 48,
        y: Math.max(80, 620 - prev.length * 56),
        width: newFieldType === 'checkbox' ? 18 : 260,
        height: newFieldType === 'checkbox' ? 18 : 24,
        options: newFieldType === 'dropdown' ? ['Pilihan A', 'Pilihan B', 'Pilihan C'] : undefined,
      },
    ]);
    setNewFieldName(`kolom_${pendingNewFields.length + 2}`);
    setNewFieldLabel(`Pertanyaan ${pendingNewFields.length + 2}`);
  };

  const handleSavePdfForm = async () => {
    if (!primaryFile) return;
    setBusy(true);
    onError(null);
    const started = performance.now();
    try {
      const pdfBytes = new Uint8Array(await primaryFile.arrayBuffer());
      const res = await fillAndAddPdfFormFields(pdfBytes, {
        values,
        newFields: pendingNewFields,
        flatten: flattenAfterFill,
      });
      const outName = `${primaryFile.name.replace(/\.pdf$/i, '')}-form.pdf`;
      setResult({
        blob: uint8ToBlob(res.bytes, 'application/pdf'),
        fileName: outName,
        summary: `${res.fieldCount} ${isId ? 'kolom formulir PDF tersimpan' : 'PDF form fields saved'}${flattenAfterFill ? ' (flattened)' : ''}.`,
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
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Gagal menyimpan formulir PDF.');
    } finally {
      setBusy(false);
    }
  };

  const handleExportToVzForm = async () => {
    if (!primaryFile) return;
    setBusy(true);
    onError(null);
    const started = performance.now();
    try {
      const pdfBytes = new Uint8Array(await primaryFile.arrayBuffer());
      const pkg = await convertPdfFormToVzFormPackage(pdfBytes, primaryFile.name.replace(/\.pdf$/i, ''));
      const outName = `${primaryFile.name.replace(/\.pdf$/i, '')}.vzform`;
      setResult({
        blob: uint8ToBlob(pkg.bytes, 'application/vnd.vzdesk.form+zip'),
        fileName: outName,
        summary:
          pkg.sourceKind === 'acroform'
            ? `${pkg.fieldCount} kolom AcroForm diekspor ke VZ Open Package v2 (.vzform) siap impor di forms.vz.gay.`
            : `${pkg.fieldCount} pertanyaan heuristik diekstrak ke paket .vzform siap impor di forms.vz.gay.`,
        bytes: pkg.bytes.byteLength,
      });
      await onRecordJob({
        inputFileName: primaryFile.name,
        sourceFormat: 'pdf',
        targetFormat: 'vzform',
        inputBytes: primaryFile.size,
        outputBytes: pkg.bytes.byteLength,
        durationMs: Math.max(1, Math.round(performance.now() - started)),
      });
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Gagal mengekspor ke .vzform.');
    } finally {
      setBusy(false);
    }
  };

  const handleImportVzFormToPdf = async (vzFile: File) => {
    setBusy(true);
    onError(null);
    const started = performance.now();
    try {
      const bytes = new Uint8Array(await vzFile.arrayBuffer());
      const pdfRes = await convertVzFormToInteractivePdf(bytes, vzFile.name.replace(/\.vzform$/i, ''));
      const outName = `${vzFile.name.replace(/\.[^.]+$/, '')}-interactive.pdf`;
      setResult({
        blob: uint8ToBlob(pdfRes.bytes, 'application/pdf'),
        fileName: outName,
        summary: `VZ Forms "${pdfRes.title}" (${pdfRes.fieldCount} kolom) dikonversi menjadi PDF AcroForm interaktif (${pdfRes.pageCount} hal.).`,
        bytes: pdfRes.bytes.byteLength,
      });
      await onRecordJob({
        inputFileName: vzFile.name,
        sourceFormat: 'vzform',
        targetFormat: 'pdf',
        inputBytes: vzFile.size,
        outputBytes: pdfRes.bytes.byteLength,
        durationMs: Math.max(1, Math.round(performance.now() - started)),
      });
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Gagal mengonversi berkas .vzform ke PDF.');
    } finally {
      setBusy(false);
    }
  };

  const inputCls =
    'w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-[#2A303E] bg-white dark:bg-[#181C24] text-xs text-slate-900 dark:text-slate-100';

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-blue-200 dark:border-blue-900/50 bg-blue-50/60 dark:bg-blue-950/20 p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1 max-w-2xl">
          <div className="text-xs font-semibold text-blue-900 dark:text-blue-200 flex items-center gap-1.5">
            <ClipboardList className="w-4 h-4" />
            <span>{isId ? 'Jembatan PDF AcroForm ↔ VZ Forms (forms.vz.gay)' : 'PDF AcroForm ↔ VZ Forms Bridge (forms.vz.gay)'}</span>
          </div>
          <p className="text-[11px] text-blue-800/80 dark:text-blue-300/80">
            {isId
              ? 'PDF Forms (AcroForm tata letak tetap) berbeda dengan VZ Forms (.vzform kuesioner web di forms.vz.gay). Anda bisa mengekspor kolom PDF ke paket .vzform atau mengimpor .vzform menjadi PDF interaktif siap cetak.'
              : 'Fixed-layout PDF AcroForms differ from web VZ Forms (.vzform at forms.vz.gay). Export PDF fields to .vzform or import .vzform into an interactive fillable PDF.'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={vzFormInputRef}
            type="file"
            accept=".vzform,application/zip,application/json"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void handleImportVzFormToPdf(f);
              e.target.value = '';
            }}
          />
          <button
            type="button"
            disabled={!primaryFile || busy}
            onClick={() => void handleExportToVzForm()}
            className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-medium disabled:opacity-40 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>{isId ? 'Ekspor ke .vzform' : 'Export .vzform'}</span>
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => vzFormInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border border-blue-300 dark:border-blue-800 bg-white dark:bg-[#151923] text-blue-700 dark:text-blue-300 text-xs font-medium cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>{isId ? 'Impor .vzform → PDF' : 'Import .vzform → PDF'}</span>
          </button>
          <a
            href="https://forms.vz.gay"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 h-8 px-2.5 rounded-lg border border-slate-200 dark:border-[#2A303E] text-[11px] font-medium text-slate-700 dark:text-slate-300 hover:bg-white dark:hover:bg-[#1B202C]"
          >
            <span>forms.vz.gay</span>
            <ExternalLink className="w-3 h-3" />
          </a>
        </div>
      </div>

      {/* Existing AcroForm Fields */}
      <div className="rounded-xl border border-slate-200 dark:border-[#232732] p-4 space-y-3">
        <h3 className="text-xs font-semibold text-slate-800 dark:text-slate-100">
          {isId
            ? `Kolom Formulir Terdeteksi (${detectedFields.length})`
            : `Detected AcroForm Fields (${detectedFields.length})`}
        </h3>
        {detectedFields.length > 0 ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {detectedFields.map((field) => (
              <label key={field.name} className="space-y-1 text-xs">
                <span className="text-[11px] font-mono text-slate-500">
                  {field.name} ({field.type})
                </span>
                {field.type === 'checkbox' ? (
                  <div className="flex items-center gap-2 h-9">
                    <input
                      type="checkbox"
                      checked={Boolean(values[field.name])}
                      onChange={(e) => setValues((prev) => ({ ...prev, [field.name]: e.target.checked }))}
                    />
                    <span className="text-xs text-slate-700 dark:text-slate-300">{isId ? 'Dicentang' : 'Checked'}</span>
                  </div>
                ) : field.type === 'dropdown' || field.type === 'radio' ? (
                  <select
                    value={String(values[field.name] ?? '')}
                    onChange={(e) => setValues((prev) => ({ ...prev, [field.name]: e.target.value }))}
                    className={inputCls}
                  >
                    <option value="">--</option>
                    {field.options.map((opt) => (
                      <option key={opt} value={opt}>
                        {opt}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    type="text"
                    value={String(values[field.name] ?? '')}
                    onChange={(e) => setValues((prev) => ({ ...prev, [field.name]: e.target.value }))}
                    className={inputCls}
                  />
                )}
              </label>
            ))}
          </div>
        ) : (
          <p className="text-xs text-slate-500">
            {isId
              ? 'Belum ada kolom AcroForm pada PDF ini. Tambahkan kolom interaktif baru di bawah ini.'
              : 'No existing AcroForm fields in this PDF. Add new interactive fields below.'}
          </p>
        )}
      </div>

      {/* Add New AcroForm Field */}
      <div className="rounded-xl border border-slate-200 dark:border-[#232732] p-4 space-y-3">
        <h3 className="text-xs font-semibold text-slate-800 dark:text-slate-100">
          {isId ? 'Tambah Kolom Interaktif Baru ke Halaman 1' : 'Add New Interactive Field to Page 1'}
        </h3>
        <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
          <input
            type="text"
            value={newFieldName}
            onChange={(e) => setNewFieldName(e.target.value)}
            placeholder="field_id"
            className={inputCls}
          />
          <input
            type="text"
            value={newFieldLabel}
            onChange={(e) => setNewFieldLabel(e.target.value)}
            placeholder={isId ? 'Label tampilan' : 'Display label'}
            className={inputCls}
          />
          <select
            value={newFieldType}
            onChange={(e) => setNewFieldType(e.target.value as 'text' | 'checkbox' | 'dropdown')}
            className={inputCls}
          >
            <option value="text">{isId ? 'Kotak Teks (Text Field)' : 'Text Field'}</option>
            <option value="checkbox">{isId ? 'Kotak Centang (Checkbox)' : 'Checkbox'}</option>
            <option value="dropdown">{isId ? 'Pilihan (Dropdown)' : 'Dropdown'}</option>
          </select>
          <button
            type="button"
            onClick={addNewFieldDraft}
            className="inline-flex items-center justify-center gap-1 h-9 px-3 rounded-lg border border-slate-200 dark:border-[#2A303E] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#1E232E] cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>{isId ? 'Tambah Kolom' : 'Add Field'}</span>
          </button>
        </div>
        {pendingNewFields.length > 0 ? (
          <div className="text-[11px] font-mono text-blue-600 dark:text-blue-400">
            {isId ? 'Antrean kolom baru:' : 'Queued new fields:'}{' '}
            {pendingNewFields.map((f) => `${f.name} [${f.type}]`).join(', ')}
          </div>
        ) : null}

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
            <input type="checkbox" checked={flattenAfterFill} onChange={(e) => setFlattenAfterFill(e.target.checked)} />
            <span>{isId ? 'Ratakan (Flatten) setelah diisi agar read-only' : 'Flatten after filling (read-only)'}</span>
          </label>
          <button
            type="button"
            disabled={!primaryFile || busy}
            onClick={() => void handleSavePdfForm()}
            className="inline-flex items-center gap-2 h-9 px-4 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-medium disabled:opacity-40 cursor-pointer"
          >
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <ClipboardList className="w-4 h-4" />}
            <span>{isId ? 'Simpan Formulir PDF' : 'Save PDF Form'}</span>
          </button>
        </div>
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
            <span>{isId ? 'Unduh Hasil' : 'Download'}</span>
          </button>
        </div>
      ) : null}
    </div>
  );
};

export const PdfCompareSideBySidePanel: React.FC<{
  lang: Language;
  files: File[];
  onError: (msg: string | null) => void;
}> = ({ lang, files, onError }) => {
  const isId = lang === 'id';
  const [busy, setBusy] = useState(false);
  const [comparison, setComparison] = useState<PdfComparisonResult | null>(null);

  const handleCompare = async () => {
    if (files.length < 2) {
      onError(isId ? 'Pilih minimal 2 berkas PDF untuk dibandingkan berdampingan.' : 'Select at least 2 PDFs to compare.');
      return;
    }
    setBusy(true);
    onError(null);
    try {
      const [bytesA, bytesB] = await Promise.all([
        files[0].arrayBuffer().then((b) => new Uint8Array(b)),
        files[1].arrayBuffer().then((b) => new Uint8Array(b)),
      ]);
      const res = await compareTwoPdfDocuments(bytesA, bytesB, files[0].name, files[1].name);
      setComparison(res);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Gagal membandingkan kedua berkas PDF.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 dark:border-[#232732] bg-slate-50 dark:bg-[#101319] p-3">
        <div className="text-xs text-slate-600 dark:text-slate-300">
          {isId
            ? 'Pilih 2 berkas PDF (Versi A & Versi B) untuk melihat perbandingan jumlah halaman, ukuran, metadata, serta selisih baris teks.'
            : 'Choose 2 PDF files (Version A & B) to inspect page count, file size, metadata, and line-level text differences.'}
        </div>
        <button
          type="button"
          disabled={files.length < 2 || busy}
          onClick={() => void handleCompare()}
          className="inline-flex items-center gap-2 h-9 px-4 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-medium disabled:opacity-40 cursor-pointer"
        >
          {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <GitCompare className="w-4 h-4" />}
          <span>{isId ? 'Bandingkan 2 PDF' : 'Compare 2 PDFs'}</span>
        </button>
      </div>

      {comparison ? (
        <div className="space-y-4" data-testid="pdf-compare-results">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
            <div className="rounded-lg border border-slate-200 dark:border-[#232732] p-3">
              <div className="text-[11px] text-slate-500">{isId ? 'Halaman A → B' : 'Pages A → B'}</div>
              <div className="font-mono font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
                {comparison.pageCountA} → {comparison.pageCountB} ({comparison.pageCountDelta >= 0 ? '+' : ''}
                {comparison.pageCountDelta})
              </div>
            </div>
            <div className="rounded-lg border border-slate-200 dark:border-[#232732] p-3">
              <div className="text-[11px] text-slate-500">{isId ? 'Ukuran A → B' : 'Size A → B'}</div>
              <div className="font-mono font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
                {formatBytes(comparison.bytesA)} → {formatBytes(comparison.bytesB)}
              </div>
            </div>
            <div className="rounded-lg border border-emerald-200 dark:border-emerald-900/50 bg-emerald-50/50 dark:bg-emerald-950/20 p-3">
              <div className="text-[11px] text-emerald-700 dark:text-emerald-300">{isId ? 'Baris Ditambahkan' : 'Added Lines'}</div>
              <div className="font-mono font-semibold text-emerald-800 dark:text-emerald-200 mt-0.5">
                +{comparison.addedLines}
              </div>
            </div>
            <div className="rounded-lg border border-red-200 dark:border-red-900/50 bg-red-50/50 dark:bg-red-950/20 p-3">
              <div className="text-[11px] text-red-700 dark:text-red-300">{isId ? 'Baris Dihapus' : 'Removed Lines'}</div>
              <div className="font-mono font-semibold text-red-800 dark:text-red-200 mt-0.5">
                -{comparison.removedLines}
              </div>
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-[#232732] overflow-hidden">
            <div className="px-3.5 py-2 bg-slate-50 dark:bg-[#101319] border-b border-slate-200 dark:border-[#232732] text-xs font-semibold text-slate-700 dark:text-slate-200">
              {isId ? 'Perbandingan Teks Berdampingan (LCS Diff)' : 'Line-by-Line Text Diff'}
            </div>
            <div className="max-h-72 overflow-y-auto font-mono text-[11px] divide-y divide-slate-100 dark:divide-[#1D222D]">
              {comparison.diffLines.map((line, idx) => (
                <div
                  key={idx}
                  className={`px-3 py-1.5 whitespace-pre-wrap break-words ${
                    line.kind === 'added'
                      ? 'bg-emerald-50 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-200'
                      : line.kind === 'removed'
                        ? 'bg-red-50 dark:bg-red-950/30 text-red-800 dark:text-red-200'
                        : 'text-slate-600 dark:text-slate-300'
                  }`}
                >
                  <span className="inline-block w-5 font-bold">
                    {line.kind === 'added' ? '+' : line.kind === 'removed' ? '-' : ' '}
                  </span>
                  {line.text}
                </div>
              ))}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
};

export const PdfRepairAndPdfAPanel: React.FC<{
  lang: Language;
  files: File[];
  onRecordJob: PanelRecordJobFn;
  onError: (msg: string | null) => void;
}> = ({ lang, files, onRecordJob, onError }) => {
  const isId = lang === 'id';
  const primaryFile = files[0] || null;
  const [busy, setBusy] = useState<'repair' | 'pdfa' | null>(null);
  const [result, setResult] = useState<{ blob: Blob; fileName: string; summary: string; bytes: number } | null>(null);

  const runRepair = async () => {
    if (!primaryFile) return;
    setBusy('repair');
    onError(null);
    const started = performance.now();
    try {
      const bytes = new Uint8Array(await primaryFile.arrayBuffer());
      const res = await repairPdfLocally(bytes);
      const outName = `${primaryFile.name.replace(/\.pdf$/i, '')}-repaired.pdf`;
      setResult({
        blob: uint8ToBlob(res.bytes, 'application/pdf'),
        fileName: outName,
        summary: res.notes,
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
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Gagal memperbaiki PDF.');
    } finally {
      setBusy(null);
    }
  };

  const runPdfA = async () => {
    if (!primaryFile) return;
    setBusy('pdfa');
    onError(null);
    const started = performance.now();
    try {
      const bytes = new Uint8Array(await primaryFile.arrayBuffer());
      const res = await convertPdfToPdfA2bLocally(bytes, {
        title: primaryFile.name.replace(/\.pdf$/i, ''),
      });
      const outName = `${primaryFile.name.replace(/\.pdf$/i, '')}-pdfa2b.pdf`;
      setResult({
        blob: uint8ToBlob(res.bytes, 'application/pdf'),
        fileName: outName,
        summary: `Dinormalisasi menjadi arsip ${res.conformance} (ISO 19005-2 · ${res.pageCount} halaman).`,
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
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Gagal mengonversi ke PDF/A-2b.');
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="rounded-xl border border-slate-200 dark:border-[#232732] p-4 flex flex-col justify-between gap-3">
          <div className="space-y-1">
            <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
              <Wrench className="w-4 h-4 text-[#2563EB]" />
              <span>{isId ? 'Perbaiki PDF Rusak (Repair XRef)' : 'Repair Corrupted PDF'}</span>
            </h3>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              {isId
                ? 'Membangun ulang tabel XRef, objek katalog, dan menyelamatkan seluruh halaman yang terbaca dari berkas PDF korup atau gagal dibuka.'
                : 'Rebuilds XRef tables and salvages readable pages into a clean PDF container.'}
            </p>
          </div>
          <button
            type="button"
            disabled={!primaryFile || busy !== null}
            onClick={() => void runRepair()}
            className="inline-flex items-center justify-center gap-2 h-9 px-4 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-medium disabled:opacity-40 cursor-pointer"
          >
            {busy === 'repair' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Wrench className="w-4 h-4" />}
            <span>{isId ? 'Jalankan Repair PDF' : 'Repair PDF'}</span>
          </button>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-[#232732] p-4 flex flex-col justify-between gap-3">
          <div className="space-y-1">
            <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
              <Archive className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
              <span>{isId ? 'Konversi ke PDF/A-2b (Standar Arsip ISO)' : 'Convert to PDF/A-2b (ISO Archive)'}</span>
            </h3>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              {isId
                ? 'Meratakan formulir interaktif dan menyematkan metadata standar pengarsipan jangka panjang ISO 19005-2 (PDF/A-2b).'
                : 'Flattens interactive forms and embeds standardized ISO 19005-2 PDF/A-2b archival metadata.'}
            </p>
          </div>
          <button
            type="button"
            disabled={!primaryFile || busy !== null}
            onClick={() => void runPdfA()}
            className="inline-flex items-center justify-center gap-2 h-9 px-4 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-medium disabled:opacity-40 cursor-pointer"
          >
            {busy === 'pdfa' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Archive className="w-4 h-4" />}
            <span>{isId ? 'Buat Arsip PDF/A-2b' : 'Convert to PDF/A-2b'}</span>
          </button>
        </div>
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

export const PdfDocumentTranslatePanel: React.FC<{
  lang: Language;
  files: File[];
  effectiveIsOffline?: boolean;
  onRecordJob: PanelRecordJobFn;
  onError: (msg: string | null) => void;
}> = ({ lang, files, effectiveIsOffline = false, onRecordJob, onError }) => {
  const isId = lang === 'id';
  const primaryFile = files[0] || null;

  const [mode, setMode] = useState<TranslateMode>('free_no_key');
  const [sourceLang, setSourceLang] = useState('auto');
  const [targetLang, setTargetLang] = useState('en');
  const [exportFormat, setExportFormat] = useState<'pdf' | 'docx' | 'md' | 'txt'>('pdf');

  // Mode 2 BYOK — strictly kept in volatile React state memory (NEVER persisted to localStorage)
  const [byokProvider, setByokProvider] = useState<ByokProviderPreset>('openai_compat');
  const [byokEndpointUrl, setByokEndpointUrl] = useState(BYOK_PROVIDER_DEFAULTS.openai_compat.endpointUrl);
  const [byokModel, setByokModel] = useState(BYOK_PROVIDER_DEFAULTS.openai_compat.defaultModel);
  const [byokApiKey, setByokApiKey] = useState('');

  const [manualText, setManualText] = useState('');
  const [busy, setBusy] = useState(false);
  const [progressLabel, setProgressLabel] = useState<string | null>(null);
  const [translatedText, setTranslatedText] = useState('');
  const [engineUsed, setEngineUsed] = useState('');

  const handleProviderChange = (next: ByokProviderPreset) => {
    setByokProvider(next);
    setByokEndpointUrl(BYOK_PROVIDER_DEFAULTS[next].endpointUrl);
    setByokModel(BYOK_PROVIDER_DEFAULTS[next].defaultModel);
  };

  const handleTranslate = async () => {
    if (effectiveIsOffline) {
      onError(isId ? 'Fitur Translate memerlukan koneksi internet aktif.' : 'Document translation requires internet access.');
      return;
    }
    setBusy(true);
    onError(null);
    setProgressLabel(isId ? 'Mengekstrak teks dokumen...' : 'Extracting document text...');
    const started = performance.now();
    try {
      let sourceText = manualText.trim();
      if (!sourceText && primaryFile) {
        const bytes = new Uint8Array(await primaryFile.arrayBuffer());
        if (/\.pdf$/i.test(primaryFile.name)) {
          const sum = await extractPdfSummary(bytes);
          sourceText = sum.extractedText;
        } else {
          sourceText = new TextDecoder('utf-8').decode(bytes);
        }
      }
      if (!sourceText) {
        throw new Error(
          isId
            ? 'Pilih berkas PDF/TXT/MD atau tempelkan teks dokumen yang ingin diterjemahkan.'
            : 'Choose a PDF/TXT/MD file or paste document text to translate.'
        );
      }

      const res = await translateDocumentText({
        text: sourceText,
        sourceLang,
        targetLang,
        mode,
        byokProvider,
        byokEndpointUrl,
        byokApiKey,
        byokModel,
        onChunkProgress: (done, total) => {
          setProgressLabel(
            isId ? `Menerjemahkan bagian ${done}/${total}...` : `Translating chunk ${done}/${total}...`
          );
        },
      });
      setTranslatedText(res.translatedText);
      setEngineUsed(res.engineLabel);

      await onRecordJob({
        inputFileName: primaryFile?.name || 'teks-dokumen.txt',
        sourceFormat: primaryFile ? primaryFile.name.split('.').pop()?.toLowerCase() || 'pdf' : 'txt',
        targetFormat: exportFormat,
        inputBytes: sourceText.length,
        outputBytes: res.translatedText.length,
        durationMs: Math.max(1, Math.round(performance.now() - started)),
      });
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Gagal menerjemahkan dokumen.');
    } finally {
      setBusy(false);
      setProgressLabel(null);
    }
  };

  const handleDownloadExport = async () => {
    if (!translatedText.trim()) return;
    const base = primaryFile ? primaryFile.name.replace(/\.[^.]+$/, '') : 'dokumen-terjemahan';
    const exported = await exportTranslatedDocument(
      translatedText,
      exportFormat,
      `${base} (${targetLang})`
    );
    triggerBlobDownload(uint8ToBlob(exported.bytes, exported.mimeType), `${base}-${targetLang}.${exported.extension}`);
  };

  const inputCls =
    'w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-[#2A303E] bg-white dark:bg-[#181C24] text-xs text-slate-900 dark:text-slate-100';

  return (
    <div className="space-y-4">
      {/* 2-Mode Toggle */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <button
          type="button"
          onClick={() => setMode('free_no_key')}
          className={`text-left rounded-xl border p-3.5 transition-colors cursor-pointer ${
            mode === 'free_no_key'
              ? 'border-[#2563EB] bg-blue-50/70 dark:bg-blue-950/25'
              : 'border-slate-200 dark:border-[#232732] hover:bg-slate-50 dark:hover:bg-[#171B24]'
          }`}
        >
          <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
            <Languages className="w-4 h-4 text-[#2563EB]" />
            <span>{isId ? 'Mode 1: Translate Gratis (Tanpa API Berbayar)' : 'Mode 1: Free Translate (No Paid Key)'}</span>
          </div>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
            {isId
              ? 'Terjemahan teks dokumen/PDF langsung tanpa perlu memasukkan kunci API.'
              : 'Direct text-only translation without requiring any API key.'}
          </p>
        </button>

        <button
          type="button"
          onClick={() => setMode('byok_custom')}
          className={`text-left rounded-xl border p-3.5 transition-colors cursor-pointer ${
            mode === 'byok_custom'
              ? 'border-[#2563EB] bg-blue-50/70 dark:bg-blue-950/25'
              : 'border-slate-200 dark:border-[#232732] hover:bg-slate-50 dark:hover:bg-[#171B24]'
          }`}
        >
          <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
            <KeyRound className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
            <span>{isId ? 'Mode 2: Endpoint API Eksternal (BYOK)' : 'Mode 2: External API Endpoint (BYOK)'}</span>
          </div>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
            {isId
              ? 'Hubungkan endpoint OpenAI-compatible, Gemini, DeepL, atau LibreTranslate milik Anda sendiri. Kunci hanya di RAM sesi.'
              : 'Connect your own OpenAI-compatible, Gemini, DeepL, or LibreTranslate HTTPS endpoint. Keys stay in memory only.'}
          </p>
        </button>
      </div>

      {/* Language & Output Controls */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <label className="space-y-1 text-[11px] text-slate-500">
          <span>{isId ? 'Bahasa Sumber' : 'Source Language'}</span>
          <select value={sourceLang} onChange={(e) => setSourceLang(e.target.value)} className={inputCls}>
            <option value="auto">{isId ? 'Deteksi Otomatis (auto)' : 'Auto Detect'}</option>
            {TRANSLATE_LANGUAGES.map((l) => (
              <option key={l.code} value={l.code}>
                {isId ? l.labelId : l.labelEn}
              </option>
            ))}
          </select>
        </label>
        <label className="space-y-1 text-[11px] text-slate-500">
          <span>{isId ? 'Bahasa Tujuan' : 'Target Language'}</span>
          <select value={targetLang} onChange={(e) => setTargetLang(e.target.value)} className={inputCls}>
            {TRANSLATE_LANGUAGES.map((l) => (
              <option key={l.code} value={l.code}>
                {isId ? l.labelId : l.labelEn}
              </option>
            ))}
          </select>
        </label>
        <label className="space-y-1 text-[11px] text-slate-500">
          <span>{isId ? 'Format Unduhan Hasil' : 'Export Format'}</span>
          <select
            value={exportFormat}
            onChange={(e) => setExportFormat(e.target.value as 'pdf' | 'docx' | 'md' | 'txt')}
            className={inputCls}
          >
            <option value="pdf">PDF (.pdf)</option>
            <option value="docx">Word (.docx)</option>
            <option value="md">Markdown (.md)</option>
            <option value="txt">Plain Text (.txt)</option>
          </select>
        </label>
      </div>

      {/* Mode 2 BYOK Config */}
      {mode === 'byok_custom' ? (
        <div className="rounded-xl border border-slate-200 dark:border-[#232732] bg-slate-50/70 dark:bg-[#101319] p-4 space-y-3">
          <div className="flex items-center gap-1.5 text-[11px] text-emerald-700 dark:text-emerald-300">
            <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
            <span>
              {isId
                ? 'Privasi BYOK: API Key hanya tersimpan di memori sesi (tidak ditulis ke localStorage/database) & URL divalidasi HTTPS anti-SSRF.'
                : 'BYOK Privacy: API keys stay strictly in session memory (never saved to localStorage/DB) with strict HTTPS SSRF validation.'}
            </span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="space-y-1 text-[11px] text-slate-500">
              <span>{isId ? 'Preset Protokol Provider' : 'Provider Protocol'}</span>
              <select
                value={byokProvider}
                onChange={(e) => handleProviderChange(e.target.value as ByokProviderPreset)}
                className={inputCls}
              >
                {(Object.keys(BYOK_PROVIDER_DEFAULTS) as ByokProviderPreset[]).map((k) => (
                  <option key={k} value={k}>
                    {BYOK_PROVIDER_DEFAULTS[k].label}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1 text-[11px] text-slate-500">
              <span>{isId ? 'Model (Opsional)' : 'Model (Optional)'}</span>
              <input
                type="text"
                value={byokModel}
                onChange={(e) => setByokModel(e.target.value)}
                placeholder="gpt-4o-mini / gemini-2.0-flash"
                className={inputCls}
              />
            </label>
            <label className="space-y-1 text-[11px] text-slate-500">
              <span>{isId ? 'URL Endpoint HTTPS' : 'HTTPS Endpoint URL'}</span>
              <input
                type="url"
                value={byokEndpointUrl}
                onChange={(e) => setByokEndpointUrl(e.target.value)}
                placeholder="https://api.openai.com/v1/chat/completions"
                className={inputCls}
              />
            </label>
            <label className="space-y-1 text-[11px] text-slate-500">
              <span>{isId ? 'Kunci API Anda (Memori Sesi)' : 'Your API Key (Session Memory)'}</span>
              <input
                type="password"
                autoComplete="off"
                value={byokApiKey}
                onChange={(e) => setByokApiKey(e.target.value)}
                placeholder="sk-... / AIza... / DeepL-Auth-Key"
                className={inputCls}
              />
            </label>
          </div>
        </div>
      ) : null}

      {/* Optional direct paste text */}
      <label className="block space-y-1 text-[11px] text-slate-500">
        <span>
          {isId
            ? 'Teks Dokumen Opsional (kosongkan untuk mengekstrak teks langsung dari berkas PDF/TXT/MD yang dipilih di atas)'
            : 'Optional Document Text (leave blank to extract directly from the selected PDF/TXT/MD file above)'}
        </span>
        <textarea
          rows={3}
          value={manualText}
          onChange={(e) => setManualText(e.target.value)}
          placeholder={
            isId
              ? 'Atau tempel paragraf dokumen di sini untuk uji terjemahan cepat...'
              : 'Or paste document text here for quick translation...'
          }
          className="w-full p-3 rounded-lg border border-slate-200 dark:border-[#2A303E] bg-white dark:bg-[#181C24] text-xs text-slate-900 dark:text-slate-100"
        />
      </label>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <span className="text-xs text-slate-500">{progressLabel || ''}</span>
        <button
          type="button"
          disabled={(!primaryFile && !manualText.trim()) || busy}
          onClick={() => void handleTranslate()}
          className="inline-flex items-center gap-2 h-9 px-4 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-medium disabled:opacity-40 cursor-pointer"
        >
          {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Languages className="w-4 h-4" />}
          <span>{isId ? 'Terjemahkan Dokumen' : 'Translate Document'}</span>
        </button>
      </div>

      {translatedText ? (
        <div className="rounded-xl border border-emerald-200 dark:border-emerald-900/50 bg-emerald-50/50 dark:bg-emerald-950/20 p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs font-semibold text-emerald-800 dark:text-emerald-200 flex items-center gap-1.5">
              <CheckCircle2 className="w-4 h-4" />
              <span>
                {isId ? 'Hasil Terjemahan' : 'Translated Output'} · {engineUsed}
              </span>
            </div>
            <button
              type="button"
              onClick={() => void handleDownloadExport()}
              className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-medium cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>
                {isId ? `Unduh .${exportFormat.toUpperCase()}` : `Download .${exportFormat.toUpperCase()}`}
              </span>
            </button>
          </div>
          <pre className="max-h-56 overflow-y-auto whitespace-pre-wrap text-xs text-slate-800 dark:text-slate-100 bg-white dark:bg-[#13161C] border border-slate-200 dark:border-[#232732] rounded-lg p-3 font-sans">
            {translatedText}
          </pre>
        </div>
      ) : null}
    </div>
  );
};
