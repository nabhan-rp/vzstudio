import React, { useState } from 'react';
import {
  CheckCircle2,
  Cpu,
  Download,
  Globe,
  HardDrive,
  Laptop,
  Lock,
  Monitor,
  ShieldAlert,
  Smartphone,
  Sparkles,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import type { Language } from '../types/converter';
import {
  BROWSER_COMPATIBILITY_CATALOG,
  type DetectedOsId,
} from '../utils/pwaDeviceCapabilities';
import type { PwaInstallAndOfflineController } from '../utils/usePwaInstallAndOffline';

interface PWAInstallGuideModalProps {
  isOpen: boolean;
  onClose: () => void;
  lang: Language;
  pwa: PwaInstallAndOfflineController;
}

type ModalSectionTab = 'guide_offline' | 'browser_matrix' | 'device_formats';

export const PWAInstallGuideModal: React.FC<PWAInstallGuideModalProps> = ({
  isOpen,
  onClose,
  lang,
  pwa,
}) => {
  const { capabilities } = pwa;
  const [activeTab, setActiveTab] = useState<ModalSectionTab>('guide_offline');
  const [selectedOsTab, setSelectedOsTab] = useState<DetectedOsId>(
    capabilities.os === 'unknown' ? 'windows' : capabilities.os
  );
  const [installFeedback, setInstallFeedback] = useState<string | null>(null);

  if (!isOpen) return null;

  const isId = lang === 'id';

  const handleOneClickInstall = async () => {
    const accepted = await pwa.triggerNativeInstall();
    if (accepted) {
      setInstallFeedback(
        isId
          ? 'VZ Convert berhasil dipasang sebagai PWA! Mode Konversi Offline kini aktif.'
          : 'VZ Convert installed as PWA! Offline Conversion Mode is now unlocked.'
      );
    } else {
      setInstallFeedback(
        isId
          ? 'Gunakan panduan sesuai browser Anda di bawah atau aktifkan verifikasi PWA setelah menambahkannya ke layar utama/dock.'
          : 'Follow the guide for your browser below or enable PWA verification after adding to home screen/dock.'
      );
    }
  };

  const osTabs: Array<{ id: DetectedOsId; label: string; icon: React.ReactNode }> = [
    { id: 'windows', label: 'Windows & Linux', icon: <Monitor className="w-3.5 h-3.5" /> },
    { id: 'macos', label: 'macOS (Mac)', icon: <Laptop className="w-3.5 h-3.5" /> },
    { id: 'android', label: 'Android', icon: <Smartphone className="w-3.5 h-3.5" /> },
    { id: 'ios', label: 'iOS / iPadOS', icon: <Smartphone className="w-3.5 h-3.5" /> },
  ];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-3 sm:p-5 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="vz-pwa-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-4xl rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#11141C] text-zinc-900 dark:text-zinc-100 shadow-2xl overflow-hidden my-auto max-h-[90vh] flex flex-col">
        {/* Top Modal Header */}
        <div className="flex items-start justify-between gap-4 px-5 py-4 border-b border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-[#0D1017]">
          <div className="flex items-center gap-3 min-w-0">
            <img
              src="/pwa-192x192.png"
              alt="VZ Convert PWA"
              className="w-10 h-10 rounded-xl border border-blue-500/30 shrink-0"
            />
            <div className="min-w-0">
              <div className="text-[11px] font-mono text-blue-600 dark:text-blue-400">
                convert.vz.gay · Progressive Web App &amp; Mode Offline Eksklusif
              </div>
              <h2 id="vz-pwa-modal-title" className="text-base sm:text-lg font-bold tracking-tight truncate">
                {isId
                  ? 'Instal Aplikasi VZ Convert (PWA) & Mode Konversi Offline'
                  : 'Install VZ Convert App (PWA) & Offline Conversion Mode'}
              </h2>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-zinc-500 hover:text-zinc-900 dark:hover:text-white hover:bg-zinc-200/60 dark:hover:bg-zinc-800 transition-colors"
            aria-label={isId ? 'Tutup panduan PWA' : 'Close PWA guide'}
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Section Navigation Tabs */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-2.5 border-b border-zinc-200 dark:border-zinc-800 bg-zinc-100/70 dark:bg-zinc-900/50">
          <div className="flex flex-wrap items-center gap-1">
            <button
              type="button"
              onClick={() => setActiveTab('guide_offline')}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                activeTab === 'guide_offline'
                  ? 'bg-blue-600 text-white'
                  : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white'
              }`}
            >
              {isId ? '1. Instalasi & Mode Offline' : '1. Install & Offline Mode'}
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('browser_matrix')}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                activeTab === 'browser_matrix'
                  ? 'bg-blue-600 text-white'
                  : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white'
              }`}
            >
              {isId
                ? '2. Verifikasi Browser (Kompatibel vs Diarsir)'
                : '2. Browser Matrix (Compatible vs Shaded)'}
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('device_formats')}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                activeTab === 'device_formats'
                  ? 'bg-blue-600 text-white'
                  : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white'
              }`}
            >
              {isId
                ? `3. Detektor Perangkat (${capabilities.offlineSupportedSourceExts.length} Format Offline)`
                : `3. Device Detector (${capabilities.offlineSupportedSourceExts.length} Offline Formats)`}
            </button>
          </div>

          <div className="text-[11px] font-mono text-zinc-500 dark:text-zinc-400">
            {capabilities.osLabel} · {capabilities.browserSpec.name}
          </div>
        </div>

        {/* Scrollable Modal Body */}
        <div className="p-5 overflow-y-auto space-y-5 text-xs sm:text-sm">
          {/* Status Banner: Incompatible Shaded Browser vs Compatible Browser */}
          {!capabilities.canSupportOfflinePwa ? (
            <div
              className="rounded-xl border border-red-500/40 p-4 text-red-950 dark:text-red-200"
              style={{
                backgroundImage:
                  'repeating-linear-gradient(-45deg, rgba(220,38,38,0.10), rgba(220,38,38,0.10) 10px, rgba(220,38,38,0.18) 10px, rgba(220,38,38,0.18) 20px)',
              }}
            >
              <div className="flex items-start gap-3">
                <ShieldAlert className="w-5 h-5 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <div className="font-bold text-sm">
                    {isId
                      ? `Browser Tidak Kompatibel untuk PWA & Mode Offline (${capabilities.browserSpec.name})`
                      : `Browser Incompatible with PWA & Offline Mode (${capabilities.browserSpec.name})`}
                  </div>
                  <p className="text-xs opacity-90">
                    {capabilities.incompatibilityReason?.[lang]}
                  </p>
                  <p className="text-xs font-medium pt-1">
                    {isId
                      ? 'Solusi: Buka convert.vz.gay melalui Google Chrome, Microsoft Edge, Brave, Opera, Mozilla Firefox, atau Apple Safari modern. Saat online, Anda tetap dapat mengonversi berkas seperti biasa.'
                      : 'Solution: Open convert.vz.gay in Google Chrome, Microsoft Edge, Brave, Opera, Mozilla Firefox, or modern Apple Safari. While online, standard conversions remain available.'}
                  </p>
                </div>
              </div>
            </div>
          ) : (
            <div className="rounded-xl border border-blue-500/30 bg-blue-50/70 dark:bg-blue-950/25 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="space-y-1">
                <div className="flex items-center gap-2 text-xs font-mono text-blue-700 dark:text-blue-300">
                  {pwa.isPwaInstalled ? (
                    <>
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                      <span>
                        {isId
                          ? 'STATUS: APLIKASI PWA TERINSTAL · MODE OFFLINE TERBUKA'
                          : 'STATUS: PWA INSTALLED · OFFLINE MODE UNLOCKED'}
                      </span>
                    </>
                  ) : (
                    <>
                      <Lock className="w-4 h-4 text-amber-600 dark:text-amber-400" />
                      <span>
                        {isId
                          ? 'STATUS: BELUM TERINSTAL · MODE OFFLINE WAJIB INSTAL PWA'
                          : 'STATUS: NOT INSTALLED · OFFLINE MODE REQUIRES PWA'}
                      </span>
                    </>
                  )}
                </div>
                <div className="font-semibold text-sm text-zinc-900 dark:text-white">
                  {isId
                    ? `Perangkat Anda (${capabilities.osLabel} · ${capabilities.browserSpec.name}) mendukung ${capabilities.offlineSupportedSourceExts.length} format sumber & ${capabilities.offlineSupportedTargetExts.length} format target secara Offline!`
                    : `Your device (${capabilities.osLabel} · ${capabilities.browserSpec.name}) supports ${capabilities.offlineSupportedSourceExts.length} source & ${capabilities.offlineSupportedTargetExts.length} target formats Offline!`}
                </div>
                <p className="text-xs text-zinc-600 dark:text-zinc-300">
                  {isId
                    ? 'Sama seperti VZ Games (games.vz.gay), VZ Desk (desk.vz.gay), dan VZ Builder (builder.vz.gay), setelah Anda menginstal PWA ke perangkat, Anda dapat mengonversi Gambar, Dokumen, Spreadsheet, PDF Studio, ZIP, dan Paket .vz* tanpa internet.'
                    : 'Just like VZ Games (games.vz.gay), VZ Desk (desk.vz.gay), and VZ Builder (builder.vz.gay), once you install the PWA, you can convert Images, Documents, Spreadsheets, PDF Studio, ZIP, and .vz* packages without internet.'}
                </p>
              </div>

              <div className="flex flex-col gap-2 shrink-0">
                {pwa.hasDeferredPrompt && !pwa.isNativeStandalone && (
                  <button
                    type="button"
                    onClick={handleOneClickInstall}
                    className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-semibold text-xs shadow-sm transition-colors cursor-pointer"
                  >
                    <Download className="w-4 h-4" />
                    {isId ? 'Pasang PWA Sekarang (1-Klik)' : 'Install PWA Now (1-Click)'}
                  </button>
                )}

                {!pwa.isNativeStandalone && (
                  <button
                    type="button"
                    onClick={() => {
                      const next = !pwa.isManualPwaActivated;
                      pwa.setManualPwaActivated(next);
                      setInstallFeedback(
                        next
                          ? isId
                            ? 'Mode PWA Terinstal diaktifkan! Anda kini dapat menggunakan konversi Mode Offline.'
                            : 'Installed PWA Mode activated! You can now use Offline Mode conversions.'
                          : isId
                          ? 'Status PWA dinonaktifkan. Mode Offline kembali dikunci.'
                          : 'PWA status deactivated. Offline Mode is locked again.'
                      );
                    }}
                    className={`inline-flex items-center justify-center gap-2 px-3.5 py-2 rounded-lg border text-xs font-medium transition-colors cursor-pointer ${
                      pwa.isManualPwaActivated
                        ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                        : 'border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 hover:bg-zinc-100 dark:hover:bg-zinc-800 text-zinc-800 dark:text-zinc-200'
                    }`}
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    {pwa.isManualPwaActivated
                      ? isId
                        ? 'PWA Terverifikasi (Klik untuk Reset)'
                        : 'PWA Verified (Click to Reset)'
                      : isId
                      ? 'Sudah Pasang di Dock/Layar Utama? Aktifkan PWA'
                      : 'Added to Dock/Home Screen? Activate PWA'}
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => pwa.setSimulatedOffline(!pwa.isSimulatedOffline)}
                  className={`inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg border text-[11px] font-mono transition-colors cursor-pointer ${
                    pwa.isSimulatedOffline
                      ? 'border-amber-500/50 bg-amber-500/15 text-amber-700 dark:text-amber-300'
                      : 'border-zinc-200 dark:border-zinc-800 text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white'
                  }`}
                >
                  {pwa.isSimulatedOffline ? (
                    <>
                      <WifiOff className="w-3.5 h-3.5" />
                      {isId ? 'Simulasi Offline: AKTIF (Matikan)' : 'Offline Sim: ON (Disable)'}
                    </>
                  ) : (
                    <>
                      <Wifi className="w-3.5 h-3.5" />
                      {isId ? 'Uji Simulasi Mode Offline' : 'Test Offline Mode Simulation'}
                    </>
                  )}
                </button>
              </div>
            </div>
          )}

          {installFeedback && (
            <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2.5 text-xs text-emerald-800 dark:text-emerald-300">
              {installFeedback}
            </div>
          )}

          {/* TAB 1: Installation Steps & Offline Showcase */}
          {activeTab === 'guide_offline' && (
            <div className="space-y-5">
              {/* Offline Mode Capabilities Summary (like games.vz.gay) */}
              <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 p-4 space-y-3 bg-zinc-50/40 dark:bg-zinc-900/30">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 font-semibold text-sm">
                    <Sparkles className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                    <span>
                      {isId
                        ? 'Apa Saja yang Bisa Dikonversi Saat Offline Setelah Instal PWA?'
                        : 'What Can Be Converted Offline After Installing the PWA?'}
                    </span>
                  </div>
                  <span className="text-[11px] font-mono text-zinc-500 dark:text-zinc-400">
                    {capabilities.hardware.deviceTierLabel[lang]}
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
                  <div className="p-3 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#141822]">
                    <div className="font-semibold text-zinc-900 dark:text-white mb-1">
                      {isId ? 'Gambar & Kanvas Lokal' : 'Images & Local Canvas'}
                    </div>
                    <p className="text-zinc-600 dark:text-zinc-400">
                      PNG, JPG/JPEG, BMP, ICO, SVG
                      {capabilities.canvasEncoders.webp ? ', WebP' : ''}
                      {capabilities.canvasEncoders.avif ? ', AVIF' : ''} → PDF, HTML, ZIP &amp; konversi lintas gambar 100% di perangkat.
                    </p>
                  </div>

                  <div className="p-3 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#141822]">
                    <div className="font-semibold text-zinc-900 dark:text-white mb-1">
                      {isId ? 'Dokumen, Tabel & Slide' : 'Documents, Tables & Slides'}
                    </div>
                    <p className="text-zinc-600 dark:text-zinc-400">
                      DOCX ↔ ODT ↔ Markdown ↔ HTML ↔ TXT ↔ PDF, CSV ↔ XLSX ↔ ODS ↔ JSON ↔ YAML ↔ XML, serta ekstraksi slide PPTX.
                    </p>
                  </div>

                  <div className="p-3 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#141822]">
                    <div className="font-semibold text-zinc-900 dark:text-white mb-1">
                      {isId ? 'PDF Studio, ZIP & Paket .vz*' : 'PDF Studio, ZIP & .vz* Packages'}
                    </div>
                    <p className="text-zinc-600 dark:text-zinc-400">
                      Merge, Split, Rotate &amp; Watermark PDF, pembungkusan arsip ZIP, serta inspeksi &amp; ekspor 17 format VZ Open Package (`.vzdoc`, `.vzsheet`, `.vzbk`).
                    </p>
                  </div>
                </div>
              </div>

              {/* Multi-OS Step-by-Step Guide */}
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="font-semibold text-sm">
                    {isId
                      ? 'Panduan Instalasi Multi-Browser & Multi-OS (Tanpa Perlu Cari Sendiri)'
                      : 'Multi-Browser & Multi-OS Installation Guide'}
                  </h3>
                  <div className="flex flex-wrap items-center gap-1 bg-zinc-100 dark:bg-zinc-900 p-1 rounded-lg">
                    {osTabs.map((tab) => (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => setSelectedOsTab(tab.id)}
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                          selectedOsTab === tab.id
                            ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-white shadow-2xs'
                            : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white'
                        }`}
                      >
                        {tab.icon}
                        <span>{tab.label}</span>
                      </button>
                    ))}
                  </div>
                </div>

                {selectedOsTab === 'windows' && (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                    <div className="p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 space-y-2">
                      <div className="font-semibold text-zinc-900 dark:text-white">
                        Chrome / Microsoft Edge / Brave / Opera (Windows &amp; Linux)
                      </div>
                      <ol className="list-decimal list-inside space-y-1.5 text-zinc-600 dark:text-zinc-300">
                        <li>
                          {isId
                            ? 'Klik tombol biru "Pasang PWA Sekarang (1-Klik)" di bagian atas jendela ini, ATAU'
                            : 'Click the blue "Install PWA Now (1-Click)" button at the top of this modal, OR'}
                        </li>
                        <li>
                          {isId
                            ? 'Klik ikon komputer dengan panah unduh (Instal VZ Convert) di sisi kanan bilah alamat (Address Bar) browser.'
                            : 'Click the monitor-with-arrow icon (Install VZ Convert) on the right side of the browser Address Bar.'}
                        </li>
                        <li>
                          {isId
                            ? 'Konfirmasi klik "Instal" — VZ Convert akan muncul di Start Menu / Desktop dan siap digunakan secara offline.'
                            : 'Confirm "Install" — VZ Convert will appear in your Start Menu / Desktop with full offline capability.'}
                        </li>
                      </ol>
                    </div>

                    <div className="p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 space-y-2">
                      <div className="font-semibold text-zinc-900 dark:text-white">
                        Mozilla Firefox (Windows &amp; Linux Desktop)
                      </div>
                      <ol className="list-decimal list-inside space-y-1.5 text-zinc-600 dark:text-zinc-300">
                        <li>
                          {isId
                            ? 'Service Worker & penyimpanan offline Firefox sudah aktif secara otomatis untuk convert.vz.gay.'
                            : 'Firefox Service Worker & offline storage are automatically active for convert.vz.gay.'}
                        </li>
                        <li>
                          {isId
                            ? 'Pasang ekstensi "Progressive Web Apps for Firefox" atau tarik ikon gembok di bilah alamat ke Desktop untuk membuat pintasan aplikasi.'
                            : 'Use "Progressive Web Apps for Firefox" or drag the address bar icon to your Desktop to create an app shortcut.'}
                        </li>
                        <li>
                          {isId
                            ? 'Klik tombol "Sudah Pasang di Dock/Layar Utama? Aktifkan PWA" di atas untuk membuka kunci Mode Offline di Firefox.'
                            : 'Click "Added to Dock/Home Screen? Activate PWA" above to unlock Offline Mode in Firefox.'}
                        </li>
                      </ol>
                    </div>
                  </div>
                )}

                {selectedOsTab === 'macos' && (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                    <div className="p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 space-y-2">
                      <div className="font-semibold text-zinc-900 dark:text-white">
                        Apple Safari (macOS Sonoma / Sequoia ke atas)
                      </div>
                      <ol className="list-decimal list-inside space-y-1.5 text-zinc-600 dark:text-zinc-300">
                        <li>
                          {isId
                            ? 'Di menu bar atas Safari, klik menu "File" → pilih "Tambah ke Dock..." (Add to Dock...) atau klik tombol Bagikan (Share) → "Tambah ke Dock".'
                            : 'In the Safari menu bar, click "File" → "Add to Dock..." or click the Share button → "Add to Dock".'}
                        </li>
                        <li>
                          {isId
                            ? 'Klik "Tambah" (Add). Aplikasi VZ Convert kini hadir di Dock Mac Anda dengan ikon mandiri.'
                            : 'Click "Add". VZ Convert is now in your Mac Dock as a standalone app.'}
                        </li>
                        <li>
                          {isId
                            ? 'Buka dari Dock Mac (otomatis terdeteksi sebagai PWA) atau klik tombol "Aktifkan PWA" di atas untuk membuka Mode Offline.'
                            : 'Launch from your Mac Dock (auto-detected as PWA) or click "Activate PWA" above to unlock Offline Mode.'}
                        </li>
                      </ol>
                    </div>

                    <div className="p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 space-y-2">
                      <div className="font-semibold text-zinc-900 dark:text-white">
                        Chrome / Edge / Brave / Opera / Arc (macOS)
                      </div>
                      <ol className="list-decimal list-inside space-y-1.5 text-zinc-600 dark:text-zinc-300">
                        <li>
                          {isId
                            ? 'Klik tombol "Pasang PWA Sekarang (1-Klik)" di atas, atau klik ikon "Instal VZ Convert" di sisi kanan bilah alamat.'
                            : 'Click "Install PWA Now (1-Click)" above, or click the "Install VZ Convert" icon in the address bar.'}
                        </li>
                        <li>
                          {isId
                            ? 'Aplikasi akan tersimpan di folder Chrome Apps / Launchpad Mac dan dapat dijalankan 100% tanpa internet.'
                            : 'The app will be added to Launchpad / Applications and runs 100% offline.'}
                        </li>
                      </ol>
                    </div>
                  </div>
                )}

                {selectedOsTab === 'android' && (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                    <div className="p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 space-y-2">
                      <div className="font-semibold text-zinc-900 dark:text-white">
                        Chrome / Brave / Edge / Opera / Samsung Internet (Android)
                      </div>
                      <ol className="list-decimal list-inside space-y-1.5 text-zinc-600 dark:text-zinc-300">
                        <li>
                          {isId
                            ? 'Ketuk tombol biru "Pasang PWA Sekarang (1-Klik)" di bagian atas pop-up ini.'
                            : 'Tap the blue "Install PWA Now (1-Click)" button at the top of this dialog.'}
                        </li>
                        <li>
                          {isId
                            ? 'Jika prompt belum muncul, ketuk menu browser lalu pilih "Instal aplikasi" (Install app) atau "Tambahkan ke layar utama".'
                            : 'If prompted manually, open the browser menu and tap "Install app" or "Add to Home screen".'}
                        </li>
                        <li>
                          {isId
                            ? 'Buka VZ Convert dari laci aplikasi Android Anda untuk menikmati konversi Mode Offline penuh.'
                            : 'Launch VZ Convert from your Android app drawer for full Offline Mode conversions.'}
                        </li>
                      </ol>
                    </div>

                    <div className="p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 space-y-2">
                      <div className="font-semibold text-zinc-900 dark:text-white">
                        Mozilla Firefox (Android)
                      </div>
                      <ol className="list-decimal list-inside space-y-1.5 text-zinc-600 dark:text-zinc-300">
                        <li>
                          {isId
                            ? 'Ketuk menu Firefox lalu pilih "Instal" (Install) atau "Tambahkan ke layar beranda" (Add to Home screen).'
                            : 'Open the Firefox menu and tap "Install" or "Add to Home screen".'}
                        </li>
                        <li>
                          {isId
                            ? 'Saat dibuka dari ikon layar utama, VZ Convert otomatis berjalan dalam mode standalone & mengaktifkan Mode Offline.'
                            : 'When opened from the home screen icon, VZ Convert automatically runs in standalone mode & unlocks Offline Mode.'}
                        </li>
                      </ol>
                    </div>
                  </div>
                )}

                {selectedOsTab === 'ios' && (
                  <div className="p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 space-y-2 text-xs">
                    <div className="font-semibold text-zinc-900 dark:text-white">
                      Apple Safari &amp; Chrome (iPhone / iPad — iOS &amp; iPadOS 16.4+)
                    </div>
                    <ol className="list-decimal list-inside space-y-1.5 text-zinc-600 dark:text-zinc-300">
                      <li>
                        {isId
                          ? 'Ketuk tombol "Bagikan" (Share — ikon kotak dengan panah ke atas) di bilah navigasi Safari/Chrome.'
                          : 'Tap the "Share" button (square with upward arrow) in the Safari/Chrome toolbar.'}
                      </li>
                      <li>
                        {isId
                          ? 'Gulir ke bawah dan ketuk "Tambah ke Layar Utama" (Add to Home Screen).'
                          : 'Scroll down and tap "Add to Home Screen".'}
                      </li>
                      <li>
                        {isId
                          ? 'Ketuk "Tambah" (Add) di pojok kanan atas. Buka VZ Convert langsung dari ikon di Home Screen iPhone/iPad Anda untuk mengaktifkan Mode Offline penuh!'
                          : 'Tap "Add" in the top-right corner. Launch VZ Convert from your iPhone/iPad Home Screen icon to unlock full Offline Mode!'}
                      </li>
                    </ol>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* TAB 2: Browser Compatibility Matrix (Compatible vs Shaded Incompatible) */}
          {activeTab === 'browser_matrix' && (
            <div className="space-y-4">
              <div className="space-y-1">
                <h3 className="font-semibold text-sm">
                  {isId
                    ? 'Matriks Verifikasi Kompatibilitas Browser & Lingkungan Eksekusi'
                    : 'Browser & Execution Environment Compatibility Matrix'}
                </h3>
                <p className="text-xs text-zinc-600 dark:text-zinc-400">
                  {isId
                    ? 'Browser yang diarsir (seperti Internet Explorer, Advanced Download Manager / ADM, Opera Mini, atau WebView aplikasi sosial) tidak mendukung Service Worker/WebAssembly offline sehingga Mode Offline dinonaktifkan secara otomatis.'
                    : 'Shaded/hatched browsers (such as Internet Explorer, Advanced Download Manager / ADM, Opera Mini, or social in-app WebViews) lack offline Service Worker/WebAssembly support and automatically disable Offline Mode.'}
                </p>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {BROWSER_COMPATIBILITY_CATALOG.map((item) => {
                  const isCurrent = item.id === capabilities.browserId;
                  return (
                    <div
                      key={item.id}
                      className={`rounded-xl border p-3.5 transition-colors ${
                        item.isShadedIncompatible
                          ? 'border-zinc-300 dark:border-zinc-800 text-zinc-500 dark:text-zinc-400'
                          : isCurrent
                          ? 'border-blue-500 bg-blue-50/50 dark:bg-blue-950/20'
                          : 'border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#141822]'
                      }`}
                      style={
                        item.isShadedIncompatible
                          ? {
                              backgroundImage:
                                'repeating-linear-gradient(-45deg, rgba(161,161,170,0.08), rgba(161,161,170,0.08) 8px, rgba(161,161,170,0.18) 8px, rgba(161,161,170,0.18) 16px)',
                            }
                          : undefined
                      }
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="font-semibold text-xs sm:text-sm flex items-center gap-2">
                            <span className={item.isShadedIncompatible ? 'line-through opacity-80' : ''}>
                              {item.name}
                            </span>
                            {isCurrent && (
                              <span className="text-[10px] font-mono text-blue-600 dark:text-blue-400">
                                {isId ? '· Browser Anda' : '· Your Browser'}
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] font-mono text-zinc-500 dark:text-zinc-400">
                            {item.engine} · {item.installMethodLabel[lang]}
                          </div>
                        </div>

                        <div className="text-[11px] font-mono shrink-0">
                          {item.isShadedIncompatible ? (
                            <span className="text-red-600 dark:text-red-400 font-semibold">
                              {isId ? 'DIARSIR · NONAKTIF' : 'SHADED · DISABLED'}
                            </span>
                          ) : item.supportTier === 'full_one_click' ? (
                            <span className="text-emerald-600 dark:text-emerald-400 font-semibold">
                              {isId ? '1-KLIK + OFFLINE' : '1-CLICK + OFFLINE'}
                            </span>
                          ) : (
                            <span className="text-blue-600 dark:text-blue-400 font-semibold">
                              {isId ? 'DOCK/HOME + OFFLINE' : 'DOCK/HOME + OFFLINE'}
                            </span>
                          )}
                        </div>
                      </div>

                      <p className="mt-2 text-xs opacity-90">{item.offlineNote[lang]}</p>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* TAB 3: Device & Runtime Offline Format Detector */}
          {activeTab === 'device_formats' && (
            <div className="space-y-4">
              {/* Hardware & Runtime API Telemetry Grid */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
                <div className="p-3 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50/60 dark:bg-zinc-900/40">
                  <div className="flex items-center gap-1.5 text-zinc-500 dark:text-zinc-400 mb-1">
                    <Globe className="w-3.5 h-3.5" />
                    <span>OS &amp; Browser</span>
                  </div>
                  <div className="font-mono font-semibold truncate">
                    {capabilities.osLabel} · {capabilities.browserSpec.name}
                  </div>
                </div>

                <div className="p-3 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50/60 dark:bg-zinc-900/40">
                  <div className="flex items-center gap-1.5 text-zinc-500 dark:text-zinc-400 mb-1">
                    <Cpu className="w-3.5 h-3.5" />
                    <span>CPU &amp; Memori</span>
                  </div>
                  <div className="font-mono font-semibold">
                    {capabilities.hardware.cpuCores} Core · ~{capabilities.hardware.deviceMemoryGb} GB RAM
                  </div>
                </div>

                <div className="p-3 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50/60 dark:bg-zinc-900/40">
                  <div className="flex items-center gap-1.5 text-zinc-500 dark:text-zinc-400 mb-1">
                    <HardDrive className="w-3.5 h-3.5" />
                    <span>{isId ? 'Batas Aman Offline' : 'Safe Offline Limit'}</span>
                  </div>
                  <div className="font-mono font-semibold text-blue-600 dark:text-blue-400">
                    {capabilities.hardware.recommendedOfflineMaxMb} MB / file
                  </div>
                </div>

                <div className="p-3 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50/60 dark:bg-zinc-900/40">
                  <div className="flex items-center gap-1.5 text-zinc-500 dark:text-zinc-400 mb-1">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>API Runtime Offline</span>
                  </div>
                  <div className="font-mono font-semibold">
                    SW: {capabilities.runtimeApis.serviceWorker ? 'OK' : 'NO'} · Wasm:{' '}
                    {capabilities.runtimeApis.webAssembly ? 'OK' : 'NO'}
                  </div>
                </div>
              </div>

              {/* Canvas Image Encoder Support */}
              <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 p-3.5 space-y-2">
                <div className="font-semibold text-xs">
                  {isId
                    ? 'Deteksi Encoder Kanvas Gambar pada Browser Anda:'
                    : 'Detected Image Canvas Encoders on Your Browser:'}
                </div>
                <div className="flex flex-wrap items-center gap-3 text-xs font-mono">
                  <span>PNG: {capabilities.canvasEncoders.png ? 'DIDUKUNG' : 'TIDAK'}</span>
                  <span>·</span>
                  <span>JPEG: {capabilities.canvasEncoders.jpeg ? 'DIDUKUNG' : 'TIDAK'}</span>
                  <span>·</span>
                  <span>WebP: {capabilities.canvasEncoders.webp ? 'DIDUKUNG' : 'TIDAK DIDUKUNG BROWSER INI'}</span>
                  <span>·</span>
                  <span>AVIF: {capabilities.canvasEncoders.avif ? 'DIDUKUNG' : 'FALLBACK PNG/WEBP'}</span>
                  <span>·</span>
                  <span>BMP &amp; ICO: {capabilities.canvasEncoders.bmp ? 'DIDUKUNG' : 'TIDAK'}</span>
                </div>
              </div>

              {/* Dynamic Offline Format List */}
              <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 p-4 space-y-3">
                <div className="font-semibold text-xs sm:text-sm">
                  {isId
                    ? `Daftar Ekstensi yang Dapat Dikonversi Saat Offline di Perangkat Ini (${capabilities.offlineSupportedSourceExts.length} Format Sumber → ${capabilities.offlineSupportedTargetExts.length} Format Target):`
                    : `Extensions Convertible Offline on This Device (${capabilities.offlineSupportedSourceExts.length} Source Formats → ${capabilities.offlineSupportedTargetExts.length} Target Formats):`}
                </div>
                {capabilities.offlineSupportedSourceExts.length === 0 ? (
                  <p className="text-xs text-red-600 dark:text-red-400">
                    {isId
                      ? 'Tidak ada format offline yang aktif karena browser ini tidak kompatibel dengan Service Worker / PWA.'
                      : 'No offline formats available because this browser does not support Service Worker / PWA.'}
                  </p>
                ) : (
                  <div className="font-mono text-xs leading-relaxed text-zinc-700 dark:text-zinc-300 wrap-break-word">
                    {capabilities.offlineSupportedSourceExts
                      .map((ext) => `.${ext.toUpperCase()}`)
                      .join(' · ')}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Modal Footer */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 border-t border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-[#0D1017] text-xs">
          <div className="text-zinc-500 dark:text-zinc-400">
            {isId
              ? 'Panduan ini hanya terbuka saat Anda menekan tombol PWA (tidak pernah muncul otomatis menutupi layar).'
              : 'This guide only opens when you click the PWA button (never auto-popups over your screen).'}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 rounded-lg bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 font-semibold hover:opacity-90 transition-opacity cursor-pointer"
          >
            {isId ? 'Tutup Panduan' : 'Close Guide'}
          </button>
        </div>
      </div>
    </div>
  );
};
