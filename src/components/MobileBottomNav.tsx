import React from 'react';
import { ArrowLeftRight, FileStack, History, Menu, Package } from 'lucide-react';
import type { AppView, Language } from '../types/converter';

interface MobileBottomNavProps {
  activeView: AppView;
  lang: Language;
  queueCount: number;
  mobileSidebarOpen: boolean;
  onSelectView: (view: AppView) => void;
  onOpenMenu: () => void;
}

/**
 * Fixed mobile & PWA bottom navigation bar matching the VZ ecosystem pattern
 * (desk.vz.gay, mail.vz.gay, builder.vz.gay). Hidden on desktop (`lg:hidden`).
 */
export const MobileBottomNav: React.FC<MobileBottomNavProps> = ({
  activeView,
  lang,
  queueCount,
  mobileSidebarOpen,
  onSelectView,
  onOpenMenu,
}) => {
  const isId = lang === 'id';
  const isSecondaryViewActive =
    mobileSidebarOpen ||
    activeView === 'media-studio' ||
    activeView === 'ecosystem' ||
    activeView === 'changelog' ||
    activeView === 'legal';

  const items: Array<{
    id: string;
    label: string;
    icon: React.ReactNode;
    active: boolean;
    badge?: number;
    onClick: () => void;
  }> = [
    {
      id: 'converter',
      label: isId ? 'Konverter' : 'Convert',
      icon: <ArrowLeftRight className="w-5 h-5" />,
      active: !mobileSidebarOpen && activeView === 'converter',
      badge: queueCount > 0 ? queueCount : undefined,
      onClick: () => onSelectView('converter'),
    },
    {
      id: 'pdf-studio',
      label: 'PDF Studio',
      icon: <FileStack className="w-5 h-5" />,
      active: !mobileSidebarOpen && activeView === 'pdf-studio',
      onClick: () => onSelectView('pdf-studio'),
    },
    {
      id: 'vz-package',
      label: isId ? 'Paket VZ' : 'VZ Pack',
      icon: <Package className="w-5 h-5" />,
      active: !mobileSidebarOpen && activeView === 'vz-package',
      onClick: () => onSelectView('vz-package'),
    },
    {
      id: 'jobs',
      label: isId ? 'Riwayat' : 'History',
      icon: <History className="w-5 h-5" />,
      active: !mobileSidebarOpen && activeView === 'jobs',
      onClick: () => onSelectView('jobs'),
    },
    {
      id: 'menu',
      label: 'Menu',
      icon: <Menu className="w-5 h-5" />,
      active: isSecondaryViewActive,
      onClick: onOpenMenu,
    },
  ];

  return (
    <nav
      aria-label={isId ? 'Navigasi utama seluler' : 'Mobile primary navigation'}
      data-testid="mobile-bottom-nav"
      className="lg:hidden fixed bottom-0 inset-x-0 z-40 bg-white/95 dark:bg-[#13161C]/95 backdrop-blur-md border-t border-slate-200 dark:border-[#232732] pb-[env(safe-area-inset-bottom)]"
    >
      <div className="grid grid-cols-5 h-14 max-w-lg mx-auto px-1">
        {items.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={item.onClick}
            aria-current={item.active ? 'page' : undefined}
            className={`relative flex flex-col items-center justify-center gap-0.5 min-h-[44px] rounded-lg transition-colors cursor-pointer select-none ${
              item.active
                ? 'text-[#2563EB] dark:text-blue-400 font-semibold'
                : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
            }`}
          >
            {item.active ? (
              <span
                aria-hidden="true"
                className="absolute top-0 inset-x-3 h-0.5 rounded-b-full bg-[#2563EB] dark:bg-blue-400"
              />
            ) : null}
            <span className="relative inline-flex items-center justify-center">
              {item.icon}
              {item.badge !== undefined ? (
                <span className="absolute -top-1.5 -right-2.5 min-w-[16px] h-4 px-1 rounded-full bg-[#2563EB] text-white text-[10px] font-mono font-bold leading-4 text-center tabular-nums">
                  {item.badge > 99 ? '99+' : item.badge}
                </span>
              ) : null}
            </span>
            <span className="text-[10px] leading-tight tracking-tight truncate max-w-full px-0.5">
              {item.label}
            </span>
          </button>
        ))}
      </div>
    </nav>
  );
};
