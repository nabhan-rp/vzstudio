import React from 'react';
import {
  ArrowLeftRight,
  Crop,
  Download,
  ExternalLink,
  FileClock,
  FileStack,
  History,
  Network,
  Package,
  Plus,
  Scale,
  ShieldCheck,
  X,
} from 'lucide-react';
import { APP_VERSION, COPY } from '../data/i18n';
import type { AppView, Language } from '../types/converter';

interface SidebarProps {
  activeView: AppView;
  onSelectView: (view: AppView) => void;
  onTriggerAddFiles: () => void;
  lang: Language;
  queueCount: number;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  onOpenAuthModal: () => void;
  onOpenPwaModal: () => void;
  isPwaInstalled: boolean;
  offlineFormatCount: number;
}

export const Sidebar: React.FC<SidebarProps> = ({
  activeView,
  onSelectView,
  onTriggerAddFiles,
  lang,
  queueCount,
  mobileOpen,
  onCloseMobile,
  onOpenAuthModal,
  onOpenPwaModal,
  isPwaInstalled,
  offlineFormatCount,
}) => {
  const t = COPY[lang];

  const workspaceItems: Array<{ id: AppView; label: string; icon: React.ComponentType<{ className?: string }>; count?: number }> = [
    { id: 'converter', label: t.navItems.converter, icon: ArrowLeftRight, count: queueCount || undefined },
    { id: 'pdf-studio', label: t.navItems.pdfStudio, icon: FileStack },
    { id: 'media-studio', label: t.navItems.mediaStudio, icon: Crop },
    { id: 'vz-package', label: t.navItems.vzPackage, icon: Package },
  ];

  const ecosystemItems: Array<{ id: AppView; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'jobs', label: t.navItems.jobs, icon: History },
    { id: 'ecosystem', label: t.navItems.ecosystem, icon: Network },
    { id: 'changelog', label: t.navItems.changelog, icon: FileClock },
    { id: 'legal', label: t.navItems.legal, icon: Scale },
  ];

  const handleNavClick = (view: AppView) => {
    onSelectView(view);
    onCloseMobile();
  };

  const sidebarContent = (
    <div className="flex h-full flex-col bg-white dark:bg-[#13161C] border-r border-slate-200 dark:border-[#232732] select-none">
      {/* Brand Header */}
      <div className="flex items-center justify-between h-14 px-4 border-b border-slate-200 dark:border-[#232732] shrink-0">
        <button
          type="button"
          onClick={() => handleNavClick('converter')}
          className="flex items-center gap-2.5 text-left group min-w-0 cursor-pointer"
        >
          <img
            src="/favicon.svg"
            alt="VZ Convert Monogram"
            referrerPolicy="no-referrer"
            className="h-8 w-8 shrink-0 rounded-lg shadow-xs"
          />
          <div className="min-w-0">
            <div className="font-display font-bold text-[15px] leading-tight text-slate-900 dark:text-slate-100 truncate">
              {t.brandTitle}
            </div>
            <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400 truncate">
              {t.brandSubtitle}
            </div>
          </div>
        </button>

        <button
          type="button"
          onClick={onCloseMobile}
          aria-label="Tutup navigasi"
          className="lg:hidden p-1.5 rounded-lg text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-[#1C212B]"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Primary CTA */}
      <div className="p-3.5">
        <button
          type="button"
          onClick={() => {
            onSelectView('converter');
            onTriggerAddFiles();
            onCloseMobile();
          }}
          className="w-full flex items-center justify-center gap-2 h-10 px-3.5 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] active:bg-[#1E40AF] text-white text-sm font-medium transition-colors cursor-pointer"
        >
          <Plus className="w-4 h-4 shrink-0" />
          <span>{t.newConvertBtn}</span>
        </button>
      </div>

      {/* Navigation Sections */}
      <nav className="flex-1 overflow-y-auto px-3 pb-4 space-y-6" aria-label="Navigasi utama VZ Convert">
        <div>
          <p className="px-2.5 mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            {t.navGroups.workspace}
          </p>
          <ul className="space-y-0.5">
            {workspaceItems.map((item) => {
              const Icon = item.icon;
              const isActive = activeView === item.id;
              return (
                <li key={item.id}>
                  <button
                    type="button"
                    onClick={() => handleNavClick(item.id)}
                    aria-current={isActive ? 'page' : undefined}
                    className={`w-full flex items-center justify-between gap-2.5 px-2.5 py-2 rounded-lg text-[13.5px] font-medium transition-colors cursor-pointer ${
                      isActive
                        ? 'bg-blue-50 text-[#1D4ED8] dark:bg-blue-500/15 dark:text-blue-300'
                        : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-[#1C212B] dark:hover:text-slate-100'
                    }`}
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      <Icon className="w-4 h-4 shrink-0" />
                      <span className="truncate">{item.label}</span>
                    </span>
                    {item.count ? (
                      <span className="font-mono text-xs tabular-nums text-[#2563EB] dark:text-blue-300 font-semibold">
                        {item.count}
                      </span>
                    ) : null}
                  </button>
                </li>
              );
            })}
          </ul>
        </div>

        <div>
          <p className="px-2.5 mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            {t.navGroups.ecosystem}
          </p>
          <ul className="space-y-0.5">
            {ecosystemItems.map((item) => {
              const Icon = item.icon;
              const isActive = activeView === item.id;
              return (
                <li key={item.id}>
                  <button
                    type="button"
                    onClick={() => handleNavClick(item.id)}
                    aria-current={isActive ? 'page' : undefined}
                    className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-[13.5px] font-medium transition-colors cursor-pointer ${
                      isActive
                        ? 'bg-blue-50 text-[#1D4ED8] dark:bg-blue-500/15 dark:text-blue-300'
                        : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-[#1C212B] dark:hover:text-slate-100'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span className="truncate">{item.label}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      </nav>

      {/* Bottom Ecosystem Links & PWA Offline Trigger */}
      <div className="p-3 border-t border-slate-200 dark:border-[#232732] space-y-1.5 shrink-0">
        <button
          type="button"
          onClick={() => {
            onOpenPwaModal();
            onCloseMobile();
          }}
          className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-xs font-medium text-[#1D4ED8] dark:text-blue-300 bg-blue-50/70 dark:bg-blue-500/10 hover:bg-blue-100/80 dark:hover:bg-blue-500/20 transition-colors cursor-pointer"
        >
          <span className="flex items-center gap-2 min-w-0 truncate">
            <Download className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">
              {isPwaInstalled
                ? lang === 'id'
                  ? 'PWA Aktif · Mode Offline'
                  : 'PWA Active · Offline Mode'
                : lang === 'id'
                ? 'Instal PWA & Mode Offline'
                : 'Install PWA & Offline Mode'}
            </span>
          </span>
          <span className="font-mono text-[10px] tabular-nums shrink-0">
            {offlineFormatCount} fmt
          </span>
        </button>

        <button
          type="button"
          onClick={() => {
            onOpenAuthModal();
            onCloseMobile();
          }}
          className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-xs font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-100 dark:text-slate-400 dark:hover:text-slate-100 dark:hover:bg-[#1C212B] transition-colors cursor-pointer"
        >
          <ShieldCheck className="w-3.5 h-3.5 shrink-0 text-[#2563EB] dark:text-blue-400" />
          <span className="truncate">Akun VZ · accounts.vz.gay</span>
        </button>

        <a
          href="https://myaccount.vz.gay"
          target="_blank"
          rel="noopener noreferrer"
          className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-xs font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-100 dark:text-slate-400 dark:hover:text-slate-100 dark:hover:bg-[#1C212B] transition-colors"
        >
          <span className="truncate">
            {lang === 'id' ? 'Profil Akun · myaccount.vz.gay' : 'Account Profile · myaccount.vz.gay'}
          </span>
          <ExternalLink className="w-3.5 h-3.5 shrink-0" />
        </a>

        <a
          href="https://vz.gay/services"
          target="_blank"
          rel="noopener noreferrer"
          className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-xs font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-100 dark:text-slate-400 dark:hover:text-slate-100 dark:hover:bg-[#1C212B] transition-colors"
        >
          <span className="truncate">{t.topBar.portalLink}</span>
          <ExternalLink className="w-3.5 h-3.5 shrink-0" />
        </a>

        <div className="px-2.5 pt-1 font-mono text-[11px] text-slate-400 dark:text-slate-500">
          {APP_VERSION} · galbay
        </div>
      </div>
    </div>
  );

  return (
    <>
      {/* Desktop persistent sidebar */}
      <aside className="hidden lg:block w-[260px] shrink-0 h-screen sticky top-0">
        {sidebarContent}
      </aside>

      {/* Mobile slide-over drawer */}
      {mobileOpen ? (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-950/50 backdrop-blur-[1px]"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <aside className="relative z-10 w-[272px] max-w-[85vw] h-full shadow-xl">
            {sidebarContent}
          </aside>
        </div>
      ) : null}
    </>
  );
};
