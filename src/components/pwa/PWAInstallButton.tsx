/**
 * Multi-OS & Multi-Browser PWA Install Button + Guided Install Modal + Offline Indicator
 *
 * Always visible in non-standalone browser tabs across Windows, macOS, Linux, Android, and iOS/iPadOS
 * (Chrome, Edge, Brave, Opera, Safari, Firefox), and hides automatically once launched as an installed app.
 */
import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  CheckCircle2,
  Download,
  Laptop,
  Share,
  Smartphone,
  WifiOff,
  X,
} from 'lucide-react';
import type { Language } from '../../types/converter';
import {
  useOnlineStatus,
  usePWAInstall,
  type PwaPlatformProfile,
} from '../../utils/usePWAInstall';

interface PWAInstallButtonProps {
  lang: Language;
  appName?: string;
  compact?: boolean;
  fullWidth?: boolean;
}

type GuideTab = 'desktop' | 'android' | 'ios' | 'macos';

function initialTabForPlatform(platform: PwaPlatformProfile): GuideTab {
  if (platform === 'ios-safari' || platform === 'ios-browser') return 'ios';
  if (platform === 'macos-safari') return 'macos';
  if (platform === 'android-chromium' || platform === 'android-firefox') return 'android';
  return 'desktop';
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({
  lang,
  appName = 'VZ Studio',
  compact = false,
  fullWidth = false,
}) => {
  const isId = lang === 'id';
  const { canPromptNative, isInstalled, platform, promptNativeInstall } = usePWAInstall();
  const [modalOpen, setModalOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<GuideTab>(() => initialTabForPlatform(platform));
  const [installFeedback, setInstallFeedback] = useState<string | null>(null);

  useEffect(() => {
    setActiveTab(initialTabForPlatform(platform));
  }, [platform]);

  useEffect(() => {
    if (!modalOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setModalOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [modalOpen]);

  // Automatically suppress once running inside installed standalone app
  if (isInstalled) {
    return null;
  }

  const handleClick = async () => {
    setInstallFeedback(null);
    if (canPromptNative) {
      const outcome = await promptNativeInstall();
      if (outcome === 'accepted') {
        setInstallFeedback(isId ? `${appName} berhasil diinstal.` : `${appName} installed.`);
        return;
      }
      if (outcome === 'dismissed') {
        return;
      }
    }
    setModalOpen(true);
  };

  const tabs: Array<{ id: GuideTab; label: string }> = [
    { id: 'desktop', label: isId ? 'Desktop (Chrome/Edge/Firefox)' : 'Desktop (Chrome/Edge/Firefox)' },
    { id: 'android', label: 'Android' },
    { id: 'ios', label: 'iPhone / iPad' },
    { id: 'macos', label: 'macOS Safari' },
  ];

  return (
    <>
      <button
        type="button"
        onClick={handleClick}
        data-testid="pwa-install-button"
        title={
          isId
            ? `Instal ${appName} sebagai aplikasi offline (PWA)`
            : `Install ${appName} as an offline app (PWA)`
        }
        className={`${
          fullWidth ? 'w-full justify-center' : ''
        } h-9 px-2.5 sm:px-3 rounded-lg border border-slate-200 dark:border-[#2A303E] bg-white dark:bg-[#151923] hover:bg-slate-50 dark:hover:bg-[#1C212C] text-xs font-semibold text-slate-800 dark:text-slate-100 transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer`}
      >
        <Download className="w-3.5 h-3.5 text-[#2563EB] dark:text-blue-400 shrink-0" />
        <span className={compact ? 'hidden sm:inline' : ''}>
          {isId ? 'Instal App' : 'Install App'}
        </span>
      </button>

      {modalOpen &&
        (typeof document !== 'undefined'
          ? createPortal(
              <div
                className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4"
                role="dialog"
                aria-modal="true"
                aria-labelledby="pwa-install-title"
                onClick={(e) => {
                  if (e.target === e.currentTarget) setModalOpen(false);
                }}
              >
                <div className="w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-2xl border border-slate-200 dark:border-[#2A303E] bg-white dark:bg-[#13161C] shadow-2xl">
            <div className="flex items-start justify-between gap-3 px-5 py-4 border-b border-slate-200 dark:border-[#232732]">
              <div className="space-y-1">
                <h2
                  id="pwa-install-title"
                  className="font-display text-base font-bold text-slate-900 dark:text-white flex items-center gap-2"
                >
                  <Download className="w-4 h-4 text-[#2563EB] dark:text-blue-400" />
                  <span>{isId ? `Instal Aplikasi ${appName}` : `Install ${appName} App`}</span>
                </h2>
                <p className="text-xs text-slate-600 dark:text-slate-400">
                  {isId
                    ? 'Akses cepat dari layar utama & bekerja offline penuh untuk Editor Desain, Multimedia lokal, serta Audio Mixer & WebDJ tanpa unggah berkas audio.'
                    : 'Launch directly from your home screen or desktop with full offline access for Design, local Multimedia, and Audio Mixer & WebDJ without uploading audio files.'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                aria-label={isId ? 'Tutup' : 'Close'}
                className="h-8 w-8 rounded-lg border border-slate-200 dark:border-[#2A303E] text-slate-500 hover:text-slate-900 dark:hover:text-white inline-flex items-center justify-center shrink-0 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4">
              {canPromptNative && (
                <button
                  type="button"
                  onClick={async () => {
                    const out = await promptNativeInstall();
                    if (out === 'accepted') setModalOpen(false);
                  }}
                  className="w-full h-10 px-4 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
                >
                  <Download className="w-4 h-4" />
                  <span>{isId ? `Instal ${appName} Sekarang` : `Install ${appName} Now`}</span>
                </button>
              )}

              {/* OS & Browser Selector Tabs */}
              <div className="flex flex-wrap gap-1.5 border-b border-slate-200 dark:border-[#232732] pb-3">
                {tabs.map((tab) => {
                  const active = activeTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setActiveTab(tab.id)}
                      className={`px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                        active
                          ? 'bg-[#2563EB] text-white'
                          : 'bg-slate-100 dark:bg-[#1A1F2A] text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-[#232A38]'
                      }`}
                    >
                      {tab.label}
                    </button>
                  );
                })}
              </div>

              {/* Tailored Multi-OS Multi-Browser Instructions */}
              <div className="rounded-xl border border-slate-200 dark:border-[#232732] bg-slate-50/70 dark:bg-[#0D1016] p-4 space-y-2.5 text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                {activeTab === 'desktop' && (
                  <>
                    <div className="flex items-center gap-2 font-semibold text-slate-900 dark:text-white">
                      <Laptop className="w-4 h-4 text-[#2563EB]" />
                      <span>Windows, Linux &amp; macOS (Chrome / Edge / Brave / Opera / Firefox)</span>
                    </div>
                    <ol className="list-decimal list-inside space-y-1.5">
                      <li>
                        {isId
                          ? 'Di Chrome, Edge, atau Brave: klik ikon Instal di ujung kanan bilah alamat (atau buka Menu ⋮ → Simpan dan bagikan → Instal sebagai aplikasi).'
                          : 'In Chrome, Edge, or Brave: click the Install icon on the right side of the address bar (or Menu ⋮ → Save and share → Install app).'}
                      </li>
                      <li>
                        {isId
                          ? 'Di Firefox Desktop: buka tab ini di jendela utama atau sematkan tab, atau gunakan menu Aplikasi Web di versi Firefox terbaru / Edge / Chrome untuk mode jendela mandiri.'
                          : 'In Firefox Desktop: use the Web App / Pin Tab option, or open in Chrome/Edge for native standalone window installation.'}
                      </li>
                      <li>
                        {isId
                          ? 'Klik Instal — aplikasi akan muncul di Start Menu, Dock, atau Desktop dan siap dipakai offline.'
                          : 'Click Install — the app will appear in your Start Menu, Dock, or Desktop ready for offline use.'}
                      </li>
                    </ol>
                  </>
                )}

                {activeTab === 'android' && (
                  <>
                    <div className="flex items-center gap-2 font-semibold text-slate-900 dark:text-white">
                      <Smartphone className="w-4 h-4 text-[#2563EB]" />
                      <span>Android (Chrome, Edge, Samsung Internet &amp; Firefox)</span>
                    </div>
                    <ol className="list-decimal list-inside space-y-1.5">
                      <li>
                        {isId
                          ? 'Ketuk ikon Menu (⋮ atau ☰) di sudut browser Anda.'
                          : 'Tap the browser Menu icon (⋮ or ☰).'}
                      </li>
                      <li>
                        {isId
                          ? 'Pilih "Instal aplikasi" atau "Tambahkan ke layar utama" (Add to Home screen).'
                          : 'Select "Install app" or "Add to Home screen".'}
                      </li>
                      <li>
                        {isId
                          ? 'Konfirmasi pemasangan agar ikon VZ Studio tampil penuh seperti aplikasi bawaan.'
                          : 'Confirm installation to launch VZ Studio full-screen like a native app.'}
                      </li>
                    </ol>
                  </>
                )}

                {activeTab === 'ios' && (
                  <>
                    <div className="flex items-center gap-2 font-semibold text-slate-900 dark:text-white">
                      <Share className="w-4 h-4 text-[#2563EB]" />
                      <span>iPhone &amp; iPad (Safari / Chrome iOS)</span>
                    </div>
                    <ol className="list-decimal list-inside space-y-1.5">
                      <li>
                        {isId
                          ? 'Buka halaman ini di Safari (atau ketuk tombol Bagikan di bilah alat bawah/atas).'
                          : 'Open this page in Safari (or tap the Share button in the toolbar).'}
                      </li>
                      <li>
                        {isId
                          ? 'Ketuk ikon Bagikan (kotak dengan panah ke atas).'
                          : 'Tap the Share icon (square with upward arrow).'}
                      </li>
                      <li>
                        {isId
                          ? 'Gulir ke bawah lalu pilih "Tambahkan ke Layar Utama" (Add to Home Screen), kemudian ketuk Tambah.'
                          : 'Scroll down, choose "Add to Home Screen", then tap Add.'}
                      </li>
                    </ol>
                  </>
                )}

                {activeTab === 'macos' && (
                  <>
                    <div className="flex items-center gap-2 font-semibold text-slate-900 dark:text-white">
                      <Laptop className="w-4 h-4 text-[#2563EB]" />
                      <span>macOS Safari (Sonoma / Sequoia &amp; terbaru)</span>
                    </div>
                    <ol className="list-decimal list-inside space-y-1.5">
                      <li>
                        {isId
                          ? 'Di bilah menu Safari atas, klik File → "Tambahkan ke Dock..." (Add to Dock).'
                          : 'In the Safari top menu bar, click File → "Add to Dock...".'}
                      </li>
                      <li>
                        {isId
                          ? 'Atau klik tombol Bagikan di bilah alamat lalu pilih "Tambahkan ke Dock".'
                          : 'Or click the Share button in the toolbar and choose "Add to Dock".'}
                      </li>
                      <li>
                        {isId
                          ? 'Klik Tambah untuk membuka VZ Studio dalam jendela aplikasi mandiri.'
                          : 'Click Add to run VZ Studio in its own standalone Dock window.'}
                      </li>
                    </ol>
                  </>
                )}
              </div>

              <div className="flex items-center gap-2 text-xs text-emerald-700 dark:text-emerald-400">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>
                  {isId
                    ? 'Audio Mixer & WebDJ menyimpan dan memutar audio langsung di perangkat Anda — instan tanpa latensi jaringan.'
                    : 'Audio Mixer & WebDJ play local audio directly on your device — instant with zero upload latency.'}
                </span>
              </div>

              {installFeedback && (
                <p className="text-xs font-medium text-emerald-700 dark:text-emerald-400">
                  {installFeedback}
                </p>
              )}

              <div className="flex justify-end pt-1">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="h-9 px-4 rounded-lg border border-slate-200 dark:border-[#2A303E] text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#1C212C] cursor-pointer"
                >
                  {isId ? 'Mengerti' : 'Got it'}
                </button>
              </div>
                </div>
              </div>
            </div>,
              document.body
            )
          : null)}
    </>
  );
};

export const OfflinePwaNotice: React.FC<{ lang: Language }> = ({ lang }) => {
  const isOnline = useOnlineStatus();
  if (isOnline) return null;
  const isId = lang === 'id';

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-4 left-4 z-50 max-w-sm rounded-xl border border-amber-300 dark:border-amber-500/40 bg-amber-50 dark:bg-[#1B1810] px-3.5 py-2.5 shadow-lg flex items-center gap-2.5 text-xs text-amber-900 dark:text-amber-200"
    >
      <WifiOff className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
      <span>
        {isId
          ? 'Mode Offline Aktif — Editor Desain, Multimedia lokal, serta Audio Mixer & WebDJ tetap dapat digunakan sepenuhnya.'
          : 'Offline Mode Active — Design, local Multimedia, and Audio Mixer & WebDJ remain fully available.'}
      </span>
    </div>
  );
};
