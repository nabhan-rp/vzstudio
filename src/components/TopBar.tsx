import React from 'react';
import {
  Download,
  ExternalLink,
  Globe,
  Menu,
  Moon,
  Sun,
  UserCheck,
  UserRound,
  WifiOff,
} from 'lucide-react';
import { COPY } from '../data/i18n';
import type { AppView, AuthSessionUser, Language, ThemeMode } from '../types/converter';
import { VZ_MYACCOUNT_URL } from '../utils/vzAccountsClient';

interface TopBarProps {
  activeView: AppView;
  lang: Language;
  onToggleLang: () => void;
  theme: ThemeMode;
  onToggleTheme: () => void;
  authUser: AuthSessionUser;
  onOpenAuthModal: () => void;
  onOpenMobileSidebar: () => void;
  onOpenPwaModal: () => void;
  isPwaInstalled: boolean;
  effectiveIsOffline: boolean;
  canSupportOfflinePwa: boolean;
}

export const TopBar: React.FC<TopBarProps> = ({
  activeView,
  lang,
  onToggleLang,
  theme,
  onToggleTheme,
  authUser,
  onOpenAuthModal,
  onOpenMobileSidebar,
  onOpenPwaModal,
  isPwaInstalled,
  effectiveIsOffline,
  canSupportOfflinePwa,
}) => {
  const t = COPY[lang];

  const viewTitleMap: Record<AppView, string> = {
    converter: t.navItems.converter,
    'pdf-studio': t.navItems.pdfStudio,
    'media-studio': t.navItems.mediaStudio,
    'vz-package': t.navItems.vzPackage,
    jobs: t.navItems.jobs,
    ecosystem: t.navItems.ecosystem,
    changelog: t.navItems.changelog,
    legal: t.navItems.legal,
  };

  return (
    <header className="sticky top-0 z-30 h-14 bg-white/90 dark:bg-[#13161C]/90 backdrop-blur-sm border-b border-slate-200 dark:border-[#232732] px-4 lg:px-6 flex items-center justify-between gap-3">
      {/* Left: Mobile menu toggle + Breadcrumb */}
      <div className="flex items-center gap-2.5 min-w-0">
        <button
          type="button"
          onClick={onOpenMobileSidebar}
          aria-label="Buka menu navigasi"
          className="lg:hidden p-2 -ml-1.5 rounded-lg text-slate-600 hover:text-slate-900 hover:bg-slate-100 dark:text-slate-300 dark:hover:text-slate-100 dark:hover:bg-[#1C212B] shrink-0"
        >
          <Menu className="w-5 h-5" />
        </button>

        <div className="flex items-center gap-2 text-sm min-w-0">
          <span className="font-mono text-xs text-slate-500 dark:text-slate-400 hidden sm:inline whitespace-nowrap shrink-0">
            convert.vz.gay
          </span>
          <span className="text-slate-300 dark:text-slate-600 hidden sm:inline shrink-0">/</span>
          <span className="font-display font-semibold text-slate-900 dark:text-slate-100 truncate">
            {viewTitleMap[activeView]}
          </span>
        </div>
      </div>

      {/* Right: Compact single-line utility actions */}
      <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
        <button
          type="button"
          onClick={onOpenPwaModal}
          className={`inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
            !canSupportOfflinePwa
              ? 'border-red-300 dark:border-red-500/40 bg-red-50/70 dark:bg-red-950/30 text-red-700 dark:text-red-300'
              : effectiveIsOffline
              ? 'border-amber-300 dark:border-amber-500/40 bg-amber-50 dark:bg-amber-500/15 text-amber-800 dark:text-amber-300'
              : isPwaInstalled
              ? 'border-emerald-200 dark:border-emerald-500/40 bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
              : 'border-blue-200 dark:border-blue-500/40 bg-blue-50/80 dark:bg-blue-500/15 text-[#1D4ED8] dark:text-blue-300 hover:bg-blue-100/80 dark:hover:bg-blue-500/25'
          }`}
        >
          {effectiveIsOffline ? (
            <WifiOff className="w-3.5 h-3.5 shrink-0" />
          ) : (
            <Download className="w-3.5 h-3.5 shrink-0" />
          )}
          <span className="hidden sm:inline">
            {!canSupportOfflinePwa
              ? lang === 'id'
                ? 'PWA Nonaktif'
                : 'PWA Unsupported'
              : effectiveIsOffline
              ? isPwaInstalled
                ? lang === 'id'
                  ? 'Mode Offline PWA'
                  : 'PWA Offline Mode'
                : lang === 'id'
                ? 'Offline (Wajib PWA)'
                : 'Offline (Needs PWA)'
              : isPwaInstalled
              ? lang === 'id'
                ? 'PWA & Offline Siap'
                : 'PWA & Offline Ready'
              : lang === 'id'
              ? 'Instal PWA'
              : 'Install PWA'}
          </span>
          <span className="sm:hidden">
            {effectiveIsOffline ? 'Offline' : 'PWA'}
          </span>
        </button>

        <button
          type="button"
          onClick={onToggleLang}
          aria-label={lang === 'id' ? 'Switch language to English' : 'Ganti bahasa ke Indonesia'}
          className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border border-slate-200 dark:border-[#2A303E] bg-white dark:bg-[#181C24] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#222834] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Globe className="w-3.5 h-3.5 shrink-0 text-slate-500 dark:text-slate-400" />
          <span className="font-mono uppercase">{lang}</span>
        </button>

        <button
          type="button"
          onClick={onToggleTheme}
          aria-label={theme === 'dark' ? 'Aktifkan mode terang' : 'Aktifkan mode gelap'}
          className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border border-slate-200 dark:border-[#2A303E] bg-white dark:bg-[#181C24] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#222834] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          {theme === 'dark' ? (
            <>
              <Sun className="w-3.5 h-3.5 shrink-0 text-amber-400" />
              <span className="hidden sm:inline">{t.topBar.light}</span>
            </>
          ) : (
            <>
              <Moon className="w-3.5 h-3.5 shrink-0 text-slate-600" />
              <span className="hidden sm:inline">{t.topBar.dark}</span>
            </>
          )}
        </button>

        {authUser.isAuthenticated ? (
          <div className="inline-flex items-center gap-1 shrink-0">
            <a
              href={VZ_MYACCOUNT_URL}
              target="_blank"
              rel="noopener noreferrer"
              data-testid="header-myaccount-profile-link"
              title={
                lang === 'id'
                  ? 'Kelola Profil Akun VZ di myaccount.vz.gay'
                  : 'Manage VZ Account Profile at myaccount.vz.gay'
              }
              className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border border-blue-200 dark:border-blue-500/40 bg-blue-50 dark:bg-blue-500/15 text-[#1D4ED8] dark:text-blue-300 hover:bg-blue-100/80 dark:hover:bg-blue-500/25 text-xs font-medium transition-colors whitespace-nowrap shrink-0"
            >
              <UserCheck className="w-3.5 h-3.5 shrink-0" />
              <span className="max-w-[100px] sm:max-w-[130px] truncate">
                {authUser.name || authUser.email}
              </span>
              <ExternalLink className="w-3 h-3 shrink-0 opacity-75" />
            </a>

            <button
              type="button"
              onClick={onOpenAuthModal}
              aria-label={lang === 'id' ? 'Kelola sesi Akun VZ' : 'Manage VZ Account session'}
              className="inline-flex items-center h-8 px-2 rounded-lg border border-slate-200 dark:border-[#2A303E] bg-white dark:bg-[#181C24] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#222834] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <span>{lang === 'id' ? 'Sesi' : 'Session'}</span>
            </button>
          </div>
        ) : (
          <div className="inline-flex items-center gap-1.5 shrink-0">
            <a
              href={VZ_MYACCOUNT_URL}
              target="_blank"
              rel="noopener noreferrer"
              data-testid="header-myaccount-profile-link"
              title={
                lang === 'id'
                  ? 'Buka Profil Akun VZ di myaccount.vz.gay'
                  : 'Open VZ Account Profile at myaccount.vz.gay'
              }
              className="hidden md:inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border border-slate-200 dark:border-[#2A303E] bg-white dark:bg-[#181C24] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#222834] transition-colors whitespace-nowrap shrink-0"
            >
              <span>{lang === 'id' ? 'Profil VZ' : 'VZ Profile'}</span>
              <ExternalLink className="w-3 h-3 shrink-0 text-slate-400" />
            </a>

            <button
              type="button"
              onClick={onOpenAuthModal}
              className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border border-slate-200 dark:border-[#2A303E] bg-white dark:bg-[#181C24] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#222834] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <UserRound className="w-3.5 h-3.5 shrink-0 text-slate-500 dark:text-slate-400" />
              <span className="hidden sm:inline max-w-[130px] truncate">
                {t.topBar.ssoAccount}
              </span>
            </button>
          </div>
        )}
      </div>
    </header>
  );
};
