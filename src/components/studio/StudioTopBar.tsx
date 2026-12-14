import React, { useState } from 'react';
import { Globe, Lock, Menu, Moon, Sun, UserCheck, UserRound, X } from 'lucide-react';
import { STUDIO_UI_COPY } from '../../data/studioCatalog';
import type { AuthSessionUser, Language, ThemeMode } from '../../types/converter';
import type { StudioUiPreset } from '../../types/studio';
import { shouldShowProductionLoginLock, type StudioFeatureId } from '../../utils/accessPolicy';
import { PWAInstallButton } from '../pwa/PWAInstallButton';

interface StudioTopBarProps {
  activePreset: StudioUiPreset;
  lang: Language;
  theme: ThemeMode;
  authUser: AuthSessionUser;
  onNavigate: (path: string) => void;
  onToggleLang: () => void;
  onToggleTheme: () => void;
  onOpenAuth: () => void;
}

export const StudioTopBar: React.FC<StudioTopBarProps> = ({
  activePreset,
  lang,
  theme,
  authUser,
  onNavigate,
  onToggleLang,
  onToggleTheme,
  onOpenAuth,
}) => {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const t = STUDIO_UI_COPY[lang];
  const hostname = typeof window !== 'undefined' ? window.location.hostname : '';

  const navItems: Array<{
    id: StudioUiPreset;
    label: string;
    path: string;
    lockFeature?: StudioFeatureId;
  }> = [
    { id: 'studio-hub', label: t.nav.hub, path: '/' },
    { id: 'studio-multimedia', label: t.nav.multimedia, path: '/multimedia' },
    { id: 'studio-design', label: t.nav.design, path: '/design' },
    { id: 'studio-mixer', label: t.nav.mixer, path: '/mixer' },
    { id: 'studio-voice', label: t.nav.voice, path: '/voice', lockFeature: 'voice_stt' },
    { id: 'studio-storage', label: t.nav.storage, path: '/storage', lockFeature: 'byos_sync' },
    { id: 'studio-docs', label: t.nav.docs, path: '/docs' },
  ];

  const handleLinkClick = (e: React.MouseEvent<HTMLAnchorElement>, path: string) => {
    e.preventDefault();
    setMobileMenuOpen(false);
    onNavigate(path);
  };

  return (
    <header className="sticky top-0 z-40 bg-white/95 dark:bg-[#11141B]/95 backdrop-blur-sm border-b border-slate-200 dark:border-[#232732]">
      <div className="max-w-[1440px] mx-auto h-14 px-3 sm:px-6 flex items-center justify-between gap-2 lg:gap-5">
        {/* Zone 1: Single-line Brand Wordmark */}
        <a
          href="/"
          onClick={(e) => handleLinkClick(e, '/')}
          className="font-display text-base sm:text-lg font-bold tracking-tight text-slate-900 dark:text-white whitespace-nowrap shrink-0"
        >
          {t.brandStudio}
        </a>

        {/* Zone 2: Concise single-line text nav links (lg+ prevents crowding on 768px–1023px split viewports) */}
        <nav
          aria-label="Navigasi VZ Studio"
          className="hidden lg:flex items-center gap-4 text-sm font-medium"
        >
          {navItems.map((item) => {
            const isActive = activePreset === item.id;
            const showLock = item.lockFeature
              ? shouldShowProductionLoginLock({
                  featureId: item.lockFeature,
                  hostname,
                  isAuthenticated: authUser.isAuthenticated,
                })
              : false;
            return (
              <a
                key={item.id}
                href={item.path}
                onClick={(e) => handleLinkClick(e, item.path)}
                aria-current={isActive ? 'page' : undefined}
                className={`py-1 transition-colors whitespace-nowrap shrink-0 border-b-2 inline-flex items-center gap-1 ${
                  isActive
                    ? 'border-[#2563EB] text-[#2563EB] dark:text-blue-400'
                    : 'border-transparent text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
                }`}
              >
                <span>{item.label}</span>
                {showLock && (
                  <Lock
                    className="w-3 h-3 text-slate-400 dark:text-slate-500 shrink-0"
                    aria-label={lang === 'id' ? 'Perlu masuk Akun VZ' : 'Requires VZ Account'}
                  />
                )}
              </a>
            );
          })}
        </nav>

        {/* Zone 3: Compact utility, Multi-OS PWA Install & Account action */}
        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          <PWAInstallButton lang={lang} appName="VZ Studio" compact />

          <button
            type="button"
            onClick={onToggleLang}
            aria-label={lang === 'id' ? 'Switch to English' : 'Ganti ke Bahasa Indonesia'}
            className="h-9 px-2 sm:px-2.5 rounded-lg border border-slate-200 dark:border-[#2A303E] text-xs font-mono uppercase text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#1C212C] transition-colors inline-flex items-center gap-1 sm:gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Globe className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
            <span>{lang}</span>
          </button>

          <button
            type="button"
            onClick={onToggleTheme}
            aria-label={theme === 'dark' ? 'Aktifkan mode terang' : 'Aktifkan mode gelap'}
            className="h-9 w-9 rounded-lg border border-slate-200 dark:border-[#2A303E] text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#1C212C] transition-colors inline-flex items-center justify-center shrink-0 cursor-pointer"
          >
            {theme === 'dark' ? (
              <Sun className="w-4 h-4 text-amber-400" />
            ) : (
              <Moon className="w-4 h-4 text-slate-600" />
            )}
          </button>

          <button
            type="button"
            onClick={onOpenAuth}
            className="h-9 px-2.5 sm:px-3.5 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            {authUser.isAuthenticated ? (
              <>
                <UserCheck className="w-3.5 h-3.5 shrink-0" />
                <span className="max-w-[90px] sm:max-w-[110px] truncate">{authUser.name || authUser.email}</span>
              </>
            ) : (
              <>
                <UserRound className="w-3.5 h-3.5 shrink-0" />
                <span>{lang === 'id' ? 'Masuk VZ' : 'Sign In'}</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={() => setMobileMenuOpen((v) => !v)}
            aria-label="Menu navigasi"
            className="lg:hidden h-9 w-9 rounded-lg border border-slate-200 dark:border-[#2A303E] text-slate-700 dark:text-slate-200 inline-flex items-center justify-center shrink-0 cursor-pointer"
          >
            {mobileMenuOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
          </button>
        </div>
      </div>

      {/* Mobile / Split-Pane Nav Drawer */}
      {mobileMenuOpen && (
        <nav
          aria-label="Navigasi seluler VZ Studio"
          className="lg:hidden border-t border-slate-200 dark:border-[#232732] bg-white dark:bg-[#11141B] px-4 py-3 flex flex-col gap-1"
        >
          {navItems.map((item) => {
            const isActive = activePreset === item.id;
            const showLock = item.lockFeature
              ? shouldShowProductionLoginLock({
                  featureId: item.lockFeature,
                  hostname,
                  isAuthenticated: authUser.isAuthenticated,
                })
              : false;
            return (
              <a
                key={item.id}
                href={item.path}
                onClick={(e) => handleLinkClick(e, item.path)}
                className={`px-3 py-2.5 rounded-lg text-sm font-medium transition-colors flex items-center justify-between ${
                  isActive
                    ? 'bg-blue-50 dark:bg-blue-500/15 text-[#2563EB] dark:text-blue-400'
                    : 'text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-[#1A1F2A]'
                }`}
              >
                <span>{item.label}</span>
                {showLock && <Lock className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500 shrink-0" />}
              </a>
            );
          })}
          <div className="pt-2 mt-1 border-t border-slate-200 dark:border-[#232732]">
            <PWAInstallButton lang={lang} appName="VZ Studio" fullWidth />
          </div>
        </nav>
      )}
    </header>
  );
};
