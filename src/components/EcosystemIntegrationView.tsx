import React, { useState } from 'react';
import {
  Check,
  Code2,
  Copy,
  KeyRound,
  Loader2,
  Send,
  ShieldCheck,
  Terminal,
  Webhook,
} from 'lucide-react';
import {
  PUBLIC_API_ENDPOINTS,
  PUBLIC_API_EXAMPLES,
  type PublicApiLangId,
} from '../data/integrationSnippets';
import type {
  AuthSessionUser,
  Language,
  OcrLanguageCode,
  SystemCapabilitiesResponse,
} from '../types/converter';
import { AdminFfmpegRoutingPanel } from './AdminFfmpegRoutingPanel';

interface EcosystemIntegrationViewProps {
  lang: Language;
  capabilities: SystemCapabilitiesResponse | null;
  authUser: AuthSessionUser;
  authBearerToken: string | null;
  onJobDispatched: () => Promise<void>;
  onNavigateToJobs: () => void;
}

export const EcosystemIntegrationView: React.FC<EcosystemIntegrationViewProps> = ({
  lang,
  capabilities,
  authUser,
  authBearerToken,
  onJobDispatched,
  onNavigateToJobs,
}) => {
  const [activeLangId, setActiveLangId] = useState<PublicApiLangId>('curl');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Public API Sandbox state (zero internal R2 keys or internal app slugs exposed)
  const [testFileName, setTestFileName] = useState('laporan-tahunan.pdf');
  const [testSourceFmt, setTestSourceFmt] = useState('pdf');
  const [testTargetFmt, setTestTargetFmt] = useState('docx');
  const [testOcrEnabled, setTestOcrEnabled] = useState(true);
  const [testOcrLang, setTestOcrLang] = useState<OcrLanguageCode>('ind+eng');
  const [dispatchBusy, setDispatchBusy] = useState(false);
  const [dispatchResponse, setDispatchResponse] = useState<string | null>(null);

  const activeExample =
    PUBLIC_API_EXAMPLES.find((ex) => ex.id === activeLangId) || PUBLIC_API_EXAMPLES[0];

  const handleCopy = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1800);
    } catch {
      // Ignore clipboard failure in restricted iframes
    }
  };

  const handleDispatchTest = async (e: React.FormEvent) => {
    e.preventDefault();
    setDispatchBusy(true);
    setDispatchResponse(null);
    try {
      const res = await fetch('/api/v1/convert/jobs', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(authBearerToken ? { Authorization: `Bearer ${authBearerToken}` } : {}),
        },
        body: JSON.stringify({
          sourceApp: 'portal',
          inputFileName: testFileName,
          sourceFormat: testSourceFmt,
          targetFormat: testTargetFmt,
          inputBytes: 248_600,
          ocrEnabled: testOcrEnabled,
          ocrLanguage: testOcrEnabled ? testOcrLang : undefined,
        }),
      });
      const json = await res.json();
      setDispatchResponse(JSON.stringify(json, null, 2));
      if (res.ok) {
        await onJobDispatched();
      }
    } catch (err) {
      setDispatchResponse(
        JSON.stringify({ error: err instanceof Error ? err.message : 'Request gagal' }, null, 2)
      );
    } finally {
      setDispatchBusy(false);
    }
  };

  const methodColor: Record<'GET' | 'POST' | 'DELETE', string> = {
    GET: 'text-emerald-700 dark:text-emerald-400',
    POST: 'text-[#2563EB] dark:text-blue-400',
    DELETE: 'text-red-600 dark:text-red-400',
  };

  return (
    <div className="space-y-8">
      {/* Public API Hero */}
      <section className="space-y-2">
        <p className="font-mono text-xs text-[#2563EB] dark:text-blue-400">
          REST API v1 · {capabilities?.totalFormats ?? 286} Format · {capabilities?.totalCategories ?? 12} Kategori · Retensi Server {capabilities?.retentionMinutes ?? 180} Menit (3 Jam)
        </p>
        <h1 className="font-display font-bold text-2xl sm:text-3xl text-slate-900 dark:text-slate-100">
          {lang === 'id' ? 'VZ Convert API untuk Pengembang' : 'VZ Convert API for Developers'}
        </h1>
        <p className="text-sm text-slate-600 dark:text-slate-400 max-w-3xl leading-relaxed">
          {lang === 'id'
            ? 'Integrasikan konversi 286 format dokumen, Adobe & Corel, presentasi, gambar/RAW, media, arsip, serta OCR 2-Mode langsung ke aplikasi web, backend, atau alur otomatisasi Anda lewat satu REST API JSON standar.'
            : 'Integrate 286 format conversions across documents, Adobe & Corel, slides, images/RAW, media, archives, and 2-Mode OCR into your web apps, backends, or automation pipelines through a single JSON REST API.'}
        </p>
      </section>

      {/* 3 Public SaaS API Pillars */}
      <section className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="rounded-xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#13161C] p-5 space-y-2">
          <div className="flex items-center gap-2 text-xs font-semibold text-[#2563EB] dark:text-blue-400">
            <Code2 className="w-4 h-4" />
            <span>{lang === 'id' ? 'SATU API · 286 FORMAT' : 'ONE API · 286 FORMATS'}</span>
          </div>
          <h2 className="font-display font-bold text-base text-slate-900 dark:text-slate-100">
            {lang === 'id' ? 'Endpoint JSON Konsisten' : 'Consistent JSON Endpoints'}
          </h2>
          <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
            {lang === 'id'
              ? 'Kirim tugas konversi dokumen, OCR multibahasa (ind, eng, jpn, ara, chi_sim), gambar RAW, e-book, hingga arsip dengan skema request dan response yang seragam.'
              : 'Submit document conversions, multi-language OCR (ind, eng, jpn, ara, chi_sim), camera RAW, e-books, and archives using one consistent request and response schema.'}
          </p>
          <p className="pt-1 font-mono text-[11px] text-slate-500">
            Base URL: https://convert.vz.gay/api/v1
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#13161C] p-5 space-y-2">
          <div className="flex items-center gap-2 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
            <KeyRound className="w-4 h-4" />
            <span>{lang === 'id' ? 'AUTENTIKASI & WEBHOOK' : 'AUTH & WEBHOOKS'}</span>
          </div>
          <h2 className="font-display font-bold text-base text-slate-900 dark:text-slate-100">
            {lang === 'id' ? 'Bearer Token & HMAC-SHA256' : 'Bearer Token & HMAC-SHA256'}
          </h2>
          <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
            {lang === 'id'
              ? 'Autentikasi via Bearer token (Akun VZ / API Key) dengan notifikasi callback asinkron bertanda tangan HMAC-SHA256 pada header X-VZ-Signature.'
              : 'Authenticate using Bearer tokens (VZ Account / API Keys) with asynchronous completion callbacks signed via HMAC-SHA256 on the X-VZ-Signature header.'}
          </p>
          <p className="pt-1 font-mono text-[11px] text-slate-500">
            Header: Authorization: Bearer &lt;token&gt;
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#13161C] p-5 space-y-2">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-300">
            <ShieldCheck className="w-4 h-4 text-[#2563EB] dark:text-blue-400" />
            <span>{lang === 'id' ? 'PRIVASI & RETENSI KETAT' : 'PRIVACY & STRICT RETENTION'}</span>
          </div>
          <h2 className="font-display font-bold text-base text-slate-900 dark:text-slate-100">
            {lang === 'id' ? 'Auto-Hapus Maksimal 3 Jam' : 'Automatic 3-Hour Deletion'}
          </h2>
          <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
            {lang === 'id'
              ? 'Berkas hasil konversi disimpan sementara secara terenkripsi dan otomatis dihapus permanen dalam maksimal 3 jam (180 menit) agar aman bagi koneksi lambat, tanpa penambangan data atau pelatihan AI.'
              : 'Converted outputs are stored temporarily with encryption and permanently purged within 3 hours (180 minutes) to give slower connections safe download headroom, with zero data mining or AI training.'}
          </p>
          <p className="pt-1 font-mono text-[11px] text-slate-500">
            TTL Maksimal: 10.800 detik (180 menit / 3 jam)
          </p>
        </div>
      </section>

      {/* 4-Tier Modular Execution Architecture (Zero-Pill Flat Table) */}
      <section className="rounded-xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#13161C] overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-[#232732] flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-display font-bold text-base text-slate-900 dark:text-slate-100">
              {lang === 'id' ? 'Arsitektur Eksekusi Modular 4-Tier (Scale-to-Zero)' : '4-Tier Modular Execution Architecture (Scale-to-Zero)'}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {lang === 'id'
                ? 'Pemisahan workload harian ringan dari container niche berat menjaga biaya idle tetap $0 dan waktu respon tetap cepat.'
                : 'Separating everyday lightweight conversions from heavy niche containers keeps idle cost at $0 and response latency low.'}
            </p>
          </div>
          <span className="font-mono text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {capabilities?.totalFormats ?? 286} format · 4 tier
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-[#232732] bg-slate-50 dark:bg-[#0F1218] text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                <th className="py-2.5 px-5">{lang === 'id' ? 'Tier & Jalur' : 'Tier & Route'}</th>
                <th className="py-2.5 px-4">{lang === 'id' ? 'Profil Resource' : 'Resource Profile'}</th>
                <th className="py-2.5 px-4">{lang === 'id' ? 'Engine & Cakupan Format' : 'Engines & Format Coverage'}</th>
                <th className="py-2.5 px-5 text-right">{lang === 'id' ? 'Siklus Hidup' : 'Lifecycle'}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-[#232732]">
              <tr className="hover:bg-slate-50/70 dark:hover:bg-[#171B23]">
                <td className="py-3 px-5 whitespace-nowrap font-medium text-slate-900 dark:text-slate-100">
                  Tier 1 · Browser / Edge
                </td>
                <td className="py-3 px-4 font-mono tabular-nums text-slate-600 dark:text-slate-300 whitespace-nowrap">
                  WASM Lokal · ≤ {capabilities?.tiers.tier1EdgeWasm.maxInputMb ?? 32} MB
                </td>
                <td className="py-3 px-4 text-slate-600 dark:text-slate-300">
                  DOCX, PDF, PPTX, XLSX, CSV/JSON/YAML, PNG/JPG/WebP/SVG, EPUB, Paket .vz*
                </td>
                <td className="py-3 px-5 text-right font-mono tabular-nums text-emerald-700 dark:text-emerald-400 whitespace-nowrap">
                  Zero-Upload · Instan
                </td>
              </tr>
              <tr className="hover:bg-slate-50/70 dark:hover:bg-[#171B23]">
                <td className="py-3 px-5 whitespace-nowrap font-medium text-slate-900 dark:text-slate-100">
                  Tier 2 · Office &amp; Asset Slim
                </td>
                <td className="py-3 px-4 font-mono tabular-nums text-slate-600 dark:text-slate-300 whitespace-nowrap">
                  basic (1 GiB) · lite (256 MiB)
                </td>
                <td className="py-3 px-4 text-slate-600 dark:text-slate-300">
                  LibreOffice nogui, Tesseract OCR (5 bahasa), Pandoc, DjVu · ImageMagick, LibRaw, HEIC/JXL, librsvg2, fontforge-nox, 39 Arsip
                </td>
                <td className="py-3 px-5 text-right font-mono tabular-nums text-slate-600 dark:text-slate-300 whitespace-nowrap">
                  Sleep 1m · Retensi 3 jam
                </td>
              </tr>
              <tr className="hover:bg-slate-50/70 dark:hover:bg-[#171B23]">
                <td className="py-3 px-5 whitespace-nowrap font-medium text-slate-900 dark:text-slate-100">
                  Tier 3 · Media Video &amp; Audio
                </td>
                <td className="py-3 px-4 font-mono tabular-nums text-slate-600 dark:text-slate-300 whitespace-nowrap">
                  standard-2 (6 GiB / 12 GB)
                </td>
                <td className="py-3 px-4 text-slate-600 dark:text-slate-300">
                  FFmpeg, SoX, FluidSynth (28 Video · 21 Audio) dengan auto-failover mesin cadangan awan + Circuit Breaker 5 menit
                </td>
                <td className="py-3 px-5 text-right font-mono tabular-nums text-slate-600 dark:text-slate-300 whitespace-nowrap">
                  Sleep 1m · Retensi 3 jam
                </td>
              </tr>
              <tr className="hover:bg-slate-50/70 dark:hover:bg-[#171B23]">
                <td className="py-3 px-5 whitespace-nowrap font-medium text-[#2563EB] dark:text-blue-400">
                  Tier 4 · Specialized Niche
                </td>
                <td className="py-3 px-4 font-mono tabular-nums text-slate-700 dark:text-slate-200 whitespace-nowrap">
                  {capabilities?.tiers.tier4SpecializedNiche?.instanceType ?? 'standard-1 (1/2 vCPU · 4 GiB RAM · 8 GB Disk)'}
                </td>
                <td className="py-3 px-4 text-slate-600 dark:text-slate-300">
                  Calibre (MOBI, AZW3, LIT, LRF, PDB, CHM) · Inkscape (CDR, VSD, AI, EMF, WMF) · GNU LibreDWG + ezdxf/matplotlib (DWG, DXF, DGN)
                </td>
                <td className="py-3 px-5 text-right font-mono tabular-nums text-slate-600 dark:text-slate-300 whitespace-nowrap">
                  {capabilities?.tiers.tier4SpecializedNiche?.scaleToZero ?? 'sleep 1m · max_instances 2'}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      {/* Public REST v1 Endpoint Reference Table */}
      <section className="rounded-xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#13161C] overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-[#232732] flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-display font-bold text-base text-slate-900 dark:text-slate-100">
              {lang === 'id' ? 'Referensi Endpoint REST API v1' : 'REST API v1 Endpoint Reference'}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {lang === 'id'
                ? 'Seluruh endpoint menggunakan format JSON UTF-8 melalui koneksi terenkripsi HTTPS.'
                : 'All endpoints accept and return UTF-8 JSON over encrypted HTTPS.'}
            </p>
          </div>
          <span className="font-mono text-xs text-slate-500 dark:text-slate-400">
            https://convert.vz.gay
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-[#232732] bg-slate-50 dark:bg-[#0F1218] text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                <th className="py-2.5 px-5">Method</th>
                <th className="py-2.5 px-4">Endpoint</th>
                <th className="py-2.5 px-4">Auth</th>
                <th className="py-2.5 px-5">{lang === 'id' ? 'Deskripsi' : 'Description'}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-[#232732]">
              {PUBLIC_API_ENDPOINTS.map((ep) => (
                <tr key={`${ep.method}-${ep.path}`} className="hover:bg-slate-50/70 dark:hover:bg-[#171B23]">
                  <td className={`py-3 px-5 font-mono font-bold whitespace-nowrap ${methodColor[ep.method]}`}>
                    {ep.method}
                  </td>
                  <td className="py-3 px-4 font-mono text-slate-900 dark:text-slate-100 whitespace-nowrap">
                    {ep.path}
                  </td>
                  <td className="py-3 px-4 text-slate-500 dark:text-slate-400 whitespace-nowrap">
                    {ep.auth}
                  </td>
                  <td className="py-3 px-5 text-slate-600 dark:text-slate-300">
                    {ep.summary[lang]}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Multi-Language Public Code Examples */}
      <section className="rounded-xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#13161C] overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-[#232732] flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display font-bold text-base text-slate-900 dark:text-slate-100">
              {lang === 'id' ? 'Panduan Cepat & Contoh Kode' : 'Quickstart & Code Examples'}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {activeExample.summary[lang]}
            </p>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {PUBLIC_API_EXAMPLES.map((ex) => (
              <button
                key={ex.id}
                type="button"
                onClick={() => setActiveLangId(ex.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                  activeLangId === ex.id
                    ? 'bg-[#2563EB] text-white'
                    : 'border border-slate-200 dark:border-[#2A303E] text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-[#1C212B]'
                }`}
              >
                {ex.label}
              </button>
            ))}
          </div>
        </div>

        <div className="p-5">
          <div className="rounded-lg border border-slate-200 dark:border-[#232732] overflow-hidden">
            <div className="px-3.5 py-2 bg-slate-50 dark:bg-[#0F1218] border-b border-slate-200 dark:border-[#232732] flex items-center justify-between text-xs">
              <span className="inline-flex items-center gap-1.5 font-mono font-medium text-slate-700 dark:text-slate-300">
                {activeLangId === 'webhook' ? (
                  <Webhook className="w-3.5 h-3.5 text-[#2563EB] dark:text-blue-400" />
                ) : (
                  <Terminal className="w-3.5 h-3.5 text-[#2563EB] dark:text-blue-400" />
                )}
                <span>{activeExample.fileName}</span>
              </span>
              <button
                type="button"
                onClick={() => handleCopy(activeExample.id, activeExample.code)}
                className="inline-flex items-center gap-1 text-slate-600 dark:text-slate-300 hover:text-[#2563EB] cursor-pointer"
              >
                {copiedKey === activeExample.id ? (
                  <Check className="w-3.5 h-3.5 text-emerald-500" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                <span>
                  {copiedKey === activeExample.id
                    ? lang === 'id'
                      ? 'Tersalin'
                      : 'Copied'
                    : lang === 'id'
                      ? 'Salin'
                      : 'Copy'}
                </span>
              </button>
            </div>
            <pre className="p-4 text-xs font-mono text-slate-800 dark:text-slate-200 overflow-x-auto bg-white dark:bg-[#0B0D11] leading-relaxed">
              {activeExample.code}
            </pre>
          </div>
        </div>
      </section>

      {/* Public API Sandbox */}
      <section className="rounded-xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#13161C] p-5 sm:p-6 space-y-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Terminal className="w-4 h-4 text-[#2563EB] dark:text-blue-400" />
            <h2 className="font-display font-bold text-base text-slate-900 dark:text-slate-100">
              {lang === 'id' ? 'API Sandbox — Uji POST /api/v1/convert/jobs' : 'API Sandbox — Test POST /api/v1/convert/jobs'}
            </h2>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {lang === 'id'
              ? 'Uji langsung struktur payload dan respons JSON dari endpoint publik tanpa meninggalkan browser.'
              : 'Test live JSON request and response payloads directly from your browser.'}
          </p>
        </div>

        <form onSubmit={handleDispatchTest} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
          <label className="space-y-1">
            <span className="font-medium text-slate-700 dark:text-slate-300">
              {lang === 'id' ? 'Nama Berkas' : 'File Name'}
            </span>
            <input
              type="text"
              value={testFileName}
              onChange={(e) => setTestFileName(e.target.value)}
              className="w-full h-9 px-2.5 rounded-lg border border-slate-200 dark:border-[#2A303E] bg-white dark:bg-[#181C24] font-mono text-slate-900 dark:text-slate-100"
            />
          </label>

          <label className="space-y-1">
            <span className="font-medium text-slate-700 dark:text-slate-300">
              {lang === 'id' ? 'Format Sumber' : 'Source Format'}
            </span>
            <select
              value={testSourceFmt}
              onChange={(e) => setTestSourceFmt(e.target.value)}
              className="w-full h-9 px-2.5 rounded-lg border border-slate-200 dark:border-[#2A303E] bg-white dark:bg-[#181C24] font-mono text-slate-900 dark:text-slate-100"
            >
              <option value="pdf">pdf</option>
              <option value="docx">docx</option>
              <option value="pptx">pptx</option>
              <option value="xlsx">xlsx</option>
              <option value="heic">heic</option>
              <option value="mp4">mp4</option>
              <option value="epub">epub</option>
              <option value="mobi">mobi (Tier 4 Niche)</option>
              <option value="cdr">cdr (Tier 4 Niche)</option>
              <option value="dwg">dwg (Tier 4 Niche)</option>
              <option value="dxf">dxf (Tier 4 Niche)</option>
              <option value="tar.gz">tar.gz</option>
            </select>
          </label>

          <label className="space-y-1">
            <span className="font-medium text-slate-700 dark:text-slate-300">
              {lang === 'id' ? 'Format Target' : 'Target Format'}
            </span>
            <select
              value={testTargetFmt}
              onChange={(e) => setTestTargetFmt(e.target.value)}
              className="w-full h-9 px-2.5 rounded-lg border border-slate-200 dark:border-[#2A303E] bg-white dark:bg-[#181C24] font-mono text-slate-900 dark:text-slate-100"
            >
              <option value="docx">docx</option>
              <option value="pdf">pdf</option>
              <option value="svg">svg</option>
              <option value="dxf">dxf</option>
              <option value="epub">epub</option>
              <option value="txt">txt</option>
              <option value="json">json</option>
              <option value="webp">webp</option>
              <option value="mp4">mp4</option>
              <option value="zip">zip</option>
            </select>
          </label>

          <label className="space-y-1">
            <span className="font-medium text-slate-700 dark:text-slate-300">
              {lang === 'id' ? 'Bahasa OCR' : 'OCR Language'}
            </span>
            <select
              disabled={!testOcrEnabled}
              value={testOcrLang}
              onChange={(e) => setTestOcrLang(e.target.value as OcrLanguageCode)}
              className="w-full h-9 px-2.5 rounded-lg border border-slate-200 dark:border-[#2A303E] bg-white dark:bg-[#181C24] font-mono text-slate-900 dark:text-slate-100 disabled:opacity-50"
            >
              <option value="ind+eng">ind+eng</option>
              <option value="ind">ind</option>
              <option value="eng">eng</option>
              <option value="jpn">jpn</option>
              <option value="ara">ara</option>
              <option value="chi_sim">chi_sim</option>
            </select>
          </label>

          <div className="sm:col-span-2 lg:col-span-4 flex flex-wrap items-center gap-3 pt-1">
            <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={testOcrEnabled}
                onChange={(e) => setTestOcrEnabled(e.target.checked)}
                className="rounded accent-[#2563EB]"
              />
              <span>{lang === 'id' ? 'Aktifkan OCR (Ekstraksi Teks Pindaian)' : 'Enable OCR (Scanned Text Extraction)'}</span>
            </label>

            <button
              type="submit"
              disabled={dispatchBusy}
              className="inline-flex items-center gap-2 h-9 px-4 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-medium cursor-pointer disabled:opacity-60"
            >
              {dispatchBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
              <span>{lang === 'id' ? 'Kirim Permintaan Uji API' : 'Send Test API Request'}</span>
            </button>

            {dispatchResponse ? (
              <button
                type="button"
                onClick={onNavigateToJobs}
                className="text-xs font-medium text-[#2563EB] dark:text-blue-400 hover:underline cursor-pointer"
              >
                {lang === 'id' ? 'Lihat di Riwayat & Antrean Job →' : 'View in Job History & Queue →'}
              </button>
            ) : null}
          </div>
        </form>

        {dispatchResponse ? (
          <pre className="p-3.5 rounded-lg border border-slate-200 dark:border-[#232732] bg-slate-50 dark:bg-[#0B0D11] font-mono text-xs text-slate-800 dark:text-slate-200 overflow-x-auto">
            {dispatchResponse}
          </pre>
        ) : null}
      </section>

      {/* Admin-Only Hybrid FFmpeg Routing & Circuit Breaker Control (never rendered for Guests or public Galbay SSO members) */}
      {authUser.isAuthenticated && authUser.isAdmin ? (
        <AdminFfmpegRoutingPanel
          lang={lang}
          authBearerToken={authBearerToken}
          adminEmail={authUser.email}
        />
      ) : null}
    </div>
  );
};

