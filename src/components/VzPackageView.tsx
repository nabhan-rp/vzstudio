import React, { useRef, useState } from 'react';
import {
  Archive,
  CheckCircle2,
  Download,
  FileArchive,
  FilePlus2,
  Link2,
  Loader2,
  Package,
  ShieldCheck,
} from 'lucide-react';
import type { Language, VzPackageInspection } from '../types/converter';
import { UrlIngestPanel } from './UrlIngestPanel';
import {
  createSampleFile,
  executeClientConversion,
  formatBytes,
  triggerBlobDownload,
} from '../utils/browserMediaEngine';
import {
  buildVzDocPackage,
  inspectVzOrZipArchive,
  packFilesIntoZip,
} from '../utils/vzPackageEngine';

interface VzPackageViewProps {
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

export const VzPackageView: React.FC<VzPackageViewProps> = ({
  lang,
  onRecordJob,
  effectiveIsOffline = false,
  isPwaInstalled = false,
  onRequirePwaInstall,
  isAuthenticated = false,
  authBearerToken = null,
  onOpenAuthModal,
}) => {
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [inspection, setInspection] = useState<VzPackageInspection | null>(null);
  const [targetExt, setTargetExt] = useState('docx');
  const [busy, setBusy] = useState(false);
  const [converting, setConverting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showUrlPanel, setShowUrlPanel] = useState(false);
  const [convertedInfo, setConvertedInfo] = useState<{
    blob: Blob;
    fileName: string;
    bytes: number;
    durationMs: number;
  } | null>(null);

  // Quick .vzdoc builder state
  const [newDocTitle, setNewDocTitle] = useState('Catatan Arsitektur VZ Desk');
  const [newDocMarkdown, setNewDocMarkdown] = useState(
    '# Catatan Arsitektur\n\nPaket ini mematuhi spesifikasi **VZ Open Package v2.0.0** (`vz-desk-package-v2`) dan siap dibuka langsung di `docs.vz.gay` atau dikonversi ulang di `convert.vz.gay`.'
  );

  const inspectInputRef = useRef<HTMLInputElement | null>(null);
  const zipPackInputRef = useRef<HTMLInputElement | null>(null);

  const checkOfflinePwaGate = (): boolean => {
    if (effectiveIsOffline && !isPwaInstalled) {
      setError(
        lang === 'id'
          ? 'Syarat Mode Offline: Inspektor & Konverter Paket .vz* tanpa internet hanya aktif setelah Aplikasi VZ Convert (PWA) terinstal di perangkat Anda.'
          : 'Offline Mode Requirement: Offline .vz* Package Inspector & Converter is exclusively unlocked after installing the VZ Convert (PWA) app.'
      );
      onRequirePwaInstall?.();
      return false;
    }
    return true;
  };

  const runInspection = async (file: File) => {
    if (!checkOfflinePwaGate()) return;
    setBusy(true);
    setError(null);
    setConvertedInfo(null);
    setSelectedFile(file);
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const info = await inspectVzOrZipArchive(file.name, bytes);
      setInspection(info);
      setTargetExt(info.extractedSvg ? 'svg' : info.extractedRows ? 'xlsx' : 'docx');
    } catch (err) {
      setInspection(null);
      setError(err instanceof Error ? err.message : 'Gagal memeriksa paket arsip.');
    } finally {
      setBusy(false);
    }
  };

  const handleInspectFromUrl = async (rawUrl: string) => {
    setError(null);
    const res = await fetch('/api/v1/url/fetch-file', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'XMLHttpRequest',
        ...(authBearerToken ? { Authorization: `Bearer ${authBearerToken}` } : {}),
      },
      body: JSON.stringify({ url: rawUrl, mode: 'raw' }),
    });
    if (!res.ok) {
      const errBody = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Error(
        errBody.error ||
          (lang === 'id'
            ? 'Gagal menarik paket .vz* / arsip dari tautan URL di sisi server.'
            : 'Failed to pull .vz* package / archive from remote URL on the server.')
      );
    }
    const rawNameHeader = res.headers.get('X-VZ-File-Name');
    const decodedName = rawNameHeader ? decodeURIComponent(rawNameHeader) : 'remote-package.vzdoc';
    const blob = await res.blob();
    const fetchedFile = new File([blob], decodedName, {
      type: res.headers.get('Content-Type') || 'application/zip',
    });
    setShowUrlPanel(false);
    await runInspection(fetchedFile);
  };

  const handleLoadSampleVzDoc = async () => {
    const sample = await createSampleFile('vzdoc');
    await runInspection(sample);
  };

  const handleConvertInspected = async () => {
    if (!selectedFile) return;
    if (!checkOfflinePwaGate()) return;
    setConverting(true);
    setError(null);
    try {
      const res = await executeClientConversion(
        selectedFile,
        inspection?.extension || 'vzdoc',
        targetExt,
        {}
      );
      setConvertedInfo({
        blob: res.blob,
        fileName: res.outputFileName,
        bytes: res.outputBytes,
        durationMs: res.durationMs,
      });
      if (!effectiveIsOffline) {
        await onRecordJob({
          inputFileName: selectedFile.name,
          sourceFormat: inspection?.extension || 'vzdoc',
          targetFormat: targetExt,
          inputBytes: selectedFile.size,
          outputBytes: res.outputBytes,
          durationMs: res.durationMs,
        });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Konversi paket gagal.');
    } finally {
      setConverting(false);
    }
  };

  const handleBuildVzDoc = async () => {
    if (!checkOfflinePwaGate()) return;
    setError(null);
    const pkg = await buildVzDocPackage({
      title: newDocTitle.trim() || 'Dokumen VZ',
      markdown: newDocMarkdown,
      author: 'VZ Convert (convert.vz.gay)',
    });
    const copy = new Uint8Array(pkg.bytes.byteLength);
    copy.set(pkg.bytes);
    const blob = new Blob([copy.buffer], { type: 'application/vnd.vzdesk.doc+zip' });
    const slug = (newDocTitle || 'dokumen-vz').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    const fileName = `${slug || 'dokumen-vz'}.vzdoc`;
    triggerBlobDownload(blob, fileName);
    const file = new File([blob], fileName, { type: 'application/vnd.vzdesk.doc+zip' });
    await runInspection(file);
  };

  const handlePackZipFiles = async (fileList: FileList) => {
    if (!checkOfflinePwaGate()) return;
    setError(null);
    const entries = await Promise.all(
      Array.from(fileList).map(async (f) => ({
        name: f.name,
        bytes: new Uint8Array(await f.arrayBuffer()),
      }))
    );
    const packedBytes = await packFilesIntoZip(entries);
    const copy = new Uint8Array(packedBytes.byteLength);
    copy.set(packedBytes);
    const blob = new Blob([copy.buffer], { type: 'application/zip' });
    const file = new File([blob], 'vz-packed-archive.zip', { type: 'application/zip' });
    triggerBlobDownload(blob, file.name);
    await runInspection(file);
  };

  const convertOptions = inspection?.extractedSvg
    ? ['svg', 'png', 'webp', 'jpg', 'pdf', 'html', 'md', 'json']
    : inspection?.extractedRows
      ? ['xlsx', 'ods', 'csv', 'tsv', 'json', 'yaml', 'pdf', 'docx', 'md', 'html']
      : ['docx', 'odt', 'pdf', 'epub', 'html', 'md', 'txt', 'json'];

  return (
    <div className="space-y-6">
      <section className="space-y-1.5">
        <p className="font-mono text-xs text-[#2563EB] dark:text-blue-400">
          VZ Open Package v2.0.0 · .vz* (17 Ekstensi) · .vzcite · .vzdesk · .vzbk · .zip
        </p>
        <h1 className="font-display font-bold text-2xl text-slate-900 dark:text-slate-100">
          {lang === 'id' ? 'Inspektor VZ Package & Arsip Aman' : 'VZ Package & Safe Archive Inspector'}
        </h1>
        <p className="text-sm text-slate-600 dark:text-slate-400 max-w-3xl">
          {lang === 'id'
            ? 'Verifikasi integritas SHA-256, periksa manifest.json dan struktur berkas internal paket VZ Desk / cadangan VZ Builder (.vzbk) / ZIP dengan proteksi Anti-Zip-Slip, lalu konversi langsung ke format standar.'
            : 'Verify SHA-256 checksums, inspect manifest.json and internal file trees of VZ Desk packages, VZ Builder backups (.vzbk), or ZIP archives with Anti-Zip-Slip protection, and convert directly to standard formats.'}
        </p>
      </section>

      {/* Inspector Card */}
      <div className="rounded-xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#13161C] p-5 sm:p-6 space-y-5">
        <input
          ref={inspectInputRef}
          type="file"
          className="hidden"
          onChange={(e) => {
            if (e.target.files?.[0]) {
              runInspection(e.target.files[0]);
              e.target.value = '';
            }
          }}
        />
        <input
          ref={zipPackInputRef}
          type="file"
          multiple
          className="hidden"
          onChange={(e) => {
            if (e.target.files && e.target.files.length > 0) {
              handlePackZipFiles(e.target.files);
              e.target.value = '';
            }
          }}
        />

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => inspectInputRef.current?.click()}
            className="inline-flex items-center gap-2 h-9 px-4 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-medium cursor-pointer"
          >
            <Package className="w-4 h-4" />
            <span>{lang === 'id' ? 'Periksa Paket .vz* / .vzbk / .zip' : 'Inspect .vz* / .vzbk / .zip'}</span>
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
            <span>
              {lang === 'id'
                ? 'Inspeksi dari Tautan (URL / VZ Desk)'
                : 'Inspect from Link (URL / VZ Desk)'}
            </span>
          </button>

          <button
            type="button"
            onClick={handleLoadSampleVzDoc}
            className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg border border-slate-200 dark:border-[#2A303E] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#1C212B] cursor-pointer"
          >
            <FilePlus2 className="w-3.5 h-3.5 text-[#2563EB] dark:text-blue-400" />
            <span>{lang === 'id' ? 'Muat Contoh .vzdoc' : 'Load Sample .vzdoc'}</span>
          </button>

          <button
            type="button"
            onClick={() => zipPackInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg border border-slate-200 dark:border-[#2A303E] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#1C212B] cursor-pointer"
          >
            <Archive className="w-3.5 h-3.5 text-slate-500" />
            <span>{lang === 'id' ? 'Kemas Berkas ke ZIP' : 'Pack Files into ZIP'}</span>
          </button>
        </div>

        {showUrlPanel ? (
          <UrlIngestPanel
            lang={lang}
            mode="vz_package"
            isAuthenticated={isAuthenticated}
            onOpenAuthModal={onOpenAuthModal}
            onSubmitSingleUrl={handleInspectFromUrl}
            onClose={() => setShowUrlPanel(false)}
          />
        ) : null}

        {busy ? (
          <div className="flex items-center gap-2 text-xs text-[#2563EB]">
            <Loader2 className="w-4 h-4 animate-spin" />
            <span>{lang === 'id' ? 'Memverifikasi arsip & SHA-256...' : 'Verifying archive & SHA-256...'}</span>
          </div>
        ) : null}

        {error ? (
          <p className="text-xs font-medium text-red-600 dark:text-red-400">{error}</p>
        ) : null}

        {inspection ? (
          <div className="space-y-5 pt-2 border-t border-slate-200 dark:border-[#232732]">
            {/* Key Metadata Grid */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
              <div className="rounded-lg border border-slate-200 dark:border-[#232732] bg-slate-50 dark:bg-[#0F1218] p-3 space-y-1">
                <div className="text-slate-500 dark:text-slate-400">Judul & Aplikasi</div>
                <div className="font-semibold text-slate-900 dark:text-slate-100 truncate">{inspection.docTitle}</div>
                <div className="font-mono text-[11px] text-[#2563EB] dark:text-blue-400">
                  {inspection.appName} {inspection.subdomain ? `· ${inspection.subdomain}` : ''}
                </div>
              </div>

              <div className="rounded-lg border border-slate-200 dark:border-[#232732] bg-slate-50 dark:bg-[#0F1218] p-3 space-y-1">
                <div className="text-slate-500 dark:text-slate-400">Skema & MIME</div>
                <div className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                  {inspection.packageKind} {inspection.schemaVersion ? `v${inspection.schemaVersion}` : ''}
                </div>
                <div className="font-mono text-[11px] text-slate-500 truncate">{inspection.mimeType}</div>
              </div>

              <div className="rounded-lg border border-slate-200 dark:border-[#232732] bg-slate-50 dark:bg-[#0F1218] p-3 space-y-1">
                <div className="text-slate-500 dark:text-slate-400">Integritas SHA-256</div>
                <div className="flex items-center gap-1.5 text-emerald-600 dark:text-emerald-400 font-medium">
                  <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                  <span>Terverifikasi · Anti Zip-Slip</span>
                </div>
                <div className="font-mono text-[11px] text-slate-600 dark:text-slate-300 truncate" title={inspection.sha256}>
                  {inspection.sha256.slice(0, 24)}…
                </div>
              </div>

              <div className="rounded-lg border border-slate-200 dark:border-[#232732] bg-slate-50 dark:bg-[#0F1218] p-3 space-y-1">
                <div className="text-slate-500 dark:text-slate-400">Ukuran & Entri</div>
                <div className="font-mono font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                  {formatBytes(inspection.totalBytes)} · {inspection.entries.length} berkas
                </div>
                <div className="font-mono text-[11px] text-slate-500 truncate">{inspection.fileName}</div>
              </div>
            </div>

            {/* Direct Convert Action Bar */}
            <div className="rounded-lg border border-blue-200/80 dark:border-blue-500/30 bg-blue-50/50 dark:bg-blue-500/10 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="space-y-0.5">
                <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  {lang === 'id' ? 'Konversi Paket Ini ke Format Standar' : 'Convert This Package to a Standard Format'}
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-400">
                  {lang === 'id'
                    ? 'Ekstrak isi paket dan ubah langsung menjadi DOCX, ODT, PDF, HTML, Markdown, atau Excel.'
                    : 'Extract package contents and convert directly to DOCX, ODT, PDF, HTML, Markdown, or Excel.'}
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <select
                  aria-label="Target format konversi paket"
                  value={targetExt}
                  onChange={(e) => setTargetExt(e.target.value)}
                  className="h-9 px-3 rounded-lg border border-slate-200 dark:border-[#2A303E] bg-white dark:bg-[#181C24] font-mono text-xs uppercase font-semibold text-slate-900 dark:text-slate-100"
                >
                  {convertOptions.map((ext) => (
                    <option key={ext} value={ext}>
                      .{ext.toUpperCase()}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={converting}
                  onClick={handleConvertInspected}
                  className="inline-flex items-center gap-1.5 h-9 px-4 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-medium cursor-pointer disabled:opacity-60"
                >
                  {converting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : null}
                  <span>{lang === 'id' ? 'Konversi Paket' : 'Convert Package'}</span>
                </button>
              </div>
            </div>

            {convertedInfo ? (
              <div className="rounded-lg border border-emerald-200 dark:border-emerald-500/30 bg-emerald-50/70 dark:bg-emerald-500/10 p-3.5 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2 text-xs text-emerald-800 dark:text-emerald-300 font-medium">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span className="font-mono">{convertedInfo.fileName}</span>
                  <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                    ({formatBytes(convertedInfo.bytes)} · {convertedInfo.durationMs} ms)
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => triggerBlobDownload(convertedInfo.blob, convertedInfo.fileName)}
                  className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-medium cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>{lang === 'id' ? 'Unduh Hasil' : 'Download Output'}</span>
                </button>
              </div>
            ) : null}

            {/* File Tree & Content Preview */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className="rounded-lg border border-slate-200 dark:border-[#232732] overflow-hidden">
                <div className="px-3.5 py-2.5 bg-slate-50 dark:bg-[#0F1218] border-b border-slate-200 dark:border-[#232732] text-xs font-semibold text-slate-700 dark:text-slate-300 flex items-center gap-2">
                  <FileArchive className="w-3.5 h-3.5" />
                  <span>{lang === 'id' ? 'Struktur Berkas Internal' : 'Internal File Tree'}</span>
                </div>
                <ul className="divide-y divide-slate-100 dark:divide-[#1D222D] max-h-60 overflow-auto text-xs font-mono">
                  {inspection.entries.map((entry) => (
                    <li key={entry.path} className="px-3.5 py-2 flex items-center justify-between gap-2">
                      <span className="text-slate-700 dark:text-slate-300 truncate">{entry.path}</span>
                      <span className="text-slate-400 tabular-nums shrink-0">{formatBytes(entry.sizeBytes)}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <div className="rounded-lg border border-slate-200 dark:border-[#232732] overflow-hidden">
                <div className="px-3.5 py-2.5 bg-slate-50 dark:bg-[#0F1218] border-b border-slate-200 dark:border-[#232732] text-xs font-semibold text-slate-700 dark:text-slate-300">
                  {lang === 'id' ? 'Pratinjau Konten Terekstrak' : 'Extracted Content Preview'}
                </div>
                <pre className="p-3.5 text-xs font-mono text-slate-700 dark:text-slate-300 whitespace-pre-wrap break-words max-h-60 overflow-auto leading-relaxed">
                  {inspection.contentPreview}
                </pre>
              </div>
            </div>
          </div>
        ) : null}
      </div>

      {/* Quick VZ Open Package v2.0.0 (.vzdoc) Creator */}
      <div className="rounded-xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#13161C] p-5 sm:p-6 space-y-4">
        <div>
          <h2 className="font-display font-semibold text-base text-slate-900 dark:text-slate-100">
            {lang === 'id' ? 'Buat Paket VZ Open Package v2.0.0 (.vzdoc)' : 'Build a VZ Open Package v2.0.0 (.vzdoc)'}
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {lang === 'id'
              ? 'Kemas Markdown ke dalam kontainer .vzdoc resmi (mimetype STORE + manifest.json + SHA-256) yang siap dibuka di docs.vz.gay.'
              : 'Pack Markdown into an official .vzdoc container (STORE mimetype + manifest.json + SHA-256) ready for docs.vz.gay.'}
          </p>
        </div>

        <div className="grid grid-cols-1 gap-3">
          <input
            type="text"
            value={newDocTitle}
            onChange={(e) => setNewDocTitle(e.target.value)}
            placeholder="Judul dokumen"
            className="h-9 px-3 rounded-lg border border-slate-200 dark:border-[#2A303E] bg-white dark:bg-[#181C24] text-sm text-slate-900 dark:text-slate-100"
          />
          <textarea
            rows={4}
            value={newDocMarkdown}
            onChange={(e) => setNewDocMarkdown(e.target.value)}
            className="p-3 rounded-lg border border-slate-200 dark:border-[#2A303E] bg-white dark:bg-[#181C24] font-mono text-xs text-slate-900 dark:text-slate-100 leading-relaxed"
          />
        </div>

        <button
          type="button"
          onClick={handleBuildVzDoc}
          className="inline-flex items-center gap-2 h-9 px-4 rounded-lg bg-slate-900 hover:bg-slate-800 dark:bg-slate-100 dark:hover:bg-white text-white dark:text-slate-900 text-xs font-medium cursor-pointer"
        >
          <Download className="w-3.5 h-3.5" />
          <span>{lang === 'id' ? 'Buat & Unduh .vzdoc' : 'Build & Download .vzdoc'}</span>
        </button>
      </div>
    </div>
  );
};
