import React from 'react';
import { ExternalLink } from 'lucide-react';
import { APP_VERSION, COPY, ECOSYSTEM_LINKS, LEGAL_CONTACTS } from '../data/i18n';
import type { AppView, Language } from '../types/converter';

interface BrandFooterProps {
  lang: Language;
  onSelectView: (view: AppView) => void;
  onOpenPwaModal: () => void;
  isPwaInstalled: boolean;
}

export const BrandFooter: React.FC<BrandFooterProps> = ({
  lang,
  onSelectView,
  onOpenPwaModal,
  isPwaInstalled,
}) => {
  const t = COPY[lang];

  return (
    <footer className="mt-12 border-t border-slate-200 dark:border-[#232732] bg-white dark:bg-[#13161C]">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-10">
        <div className="grid grid-cols-1 md:grid-cols-12 gap-8">
          {/* Brand & Operator */}
          <div className="md:col-span-5 space-y-3">
            <div className="flex items-center gap-2.5">
              <img
                src="/favicon.svg"
                alt="VZ Convert Monogram"
                referrerPolicy="no-referrer"
                className="h-7 w-7 rounded-md shrink-0"
              />
              <span className="font-display font-bold text-slate-900 dark:text-slate-100">
                VZ Convert
              </span>
              <span className="font-mono text-xs text-slate-500 dark:text-slate-400">
                convert.vz.gay · {APP_VERSION}
              </span>
            </div>
            <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
              {t.footer.tagline}
            </p>
            <p className="text-xs font-medium text-slate-700 dark:text-slate-300">
              {t.footer.operator}
            </p>
          </div>

          {/* Ecosystem Links */}
          <div className="md:col-span-3 space-y-2.5">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              {t.footer.ecosystemHeading}
            </h3>
            <ul className="space-y-1.5 text-sm">
              {ECOSYSTEM_LINKS.map((item) => (
                <li key={item.label}>
                  <a
                    href={item.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 text-slate-600 hover:text-[#2563EB] dark:text-slate-400 dark:hover:text-blue-400 transition-colors"
                  >
                    <span className="font-mono text-xs">{item.label}</span>
                    <span className="text-slate-400 dark:text-slate-600">·</span>
                    <span className="text-xs">{item.desc[lang]}</span>
                    <ExternalLink className="w-3 h-3 opacity-60 shrink-0" />
                  </a>
                </li>
              ))}
            </ul>
          </div>

          {/* Legal, Changelog & Infrastructure */}
          <div className="md:col-span-4 space-y-4">
            <div className="space-y-2">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                {t.footer.legalHeading}
              </h3>
              <div className="flex flex-wrap gap-x-4 gap-y-1.5 text-xs">
                <button
                  type="button"
                  onClick={onOpenPwaModal}
                  className="font-medium text-[#2563EB] dark:text-blue-400 hover:underline underline-offset-2 cursor-pointer"
                >
                  {isPwaInstalled
                    ? lang === 'id'
                      ? 'PWA & Mode Offline (Aktif)'
                      : 'PWA & Offline Mode (Active)'
                    : lang === 'id'
                    ? 'Instal Aplikasi PWA & Mode Offline'
                    : 'Install PWA App & Offline Mode'}
                </button>
                <button
                  type="button"
                  onClick={() => onSelectView('changelog')}
                  className="font-medium text-[#2563EB] dark:text-blue-400 hover:underline underline-offset-2 cursor-pointer"
                >
                  {lang === 'id' ? `Changelog (${APP_VERSION})` : `Changelog (${APP_VERSION})`}
                </button>
                <button
                  type="button"
                  onClick={() => onSelectView('legal')}
                  className="text-slate-600 hover:text-[#2563EB] dark:text-slate-400 dark:hover:text-blue-400 underline-offset-2 hover:underline cursor-pointer"
                >
                  {lang === 'id' ? 'Syarat & Privasi (UU PDP)' : 'Terms & Privacy (UU PDP)'}
                </button>
                <button
                  type="button"
                  onClick={() => onSelectView('legal')}
                  className="text-slate-600 hover:text-[#2563EB] dark:text-slate-400 dark:hover:text-blue-400 underline-offset-2 hover:underline cursor-pointer"
                >
                  {lang === 'id' ? 'Lapor Abuse / DMCA' : 'Report Abuse / DMCA'}
                </button>
                <button
                  type="button"
                  onClick={() => onSelectView('ecosystem')}
                  className="text-slate-600 hover:text-[#2563EB] dark:text-slate-400 dark:hover:text-blue-400 underline-offset-2 hover:underline cursor-pointer"
                >
                  {lang === 'id' ? 'Dokumentasi API v1' : 'API v1 Docs'}
                </button>
                <a
                  href="/llms.txt"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-mono text-slate-600 hover:text-[#2563EB] dark:text-slate-400 dark:hover:text-blue-400 underline-offset-2 hover:underline"
                >
                  llms.txt
                </a>
                <a
                  href="/llms-full.txt"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-mono text-slate-600 hover:text-[#2563EB] dark:text-slate-400 dark:hover:text-blue-400 underline-offset-2 hover:underline"
                >
                  llms-full.txt
                </a>
              </div>
              <p className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                {LEGAL_CONTACTS.abuse} · {LEGAL_CONTACTS.legal} · {LEGAL_CONTACTS.privacy}
              </p>
            </div>

            <div className="space-y-1.5 pt-2 border-t border-slate-100 dark:border-[#1E232E]">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                {t.footer.infraHeading}
              </h3>
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                {lang === 'id'
                  ? 'Enkripsi TLS 1.3 · Akun VZ OIDC PKCE (accounts.vz.gay) · Komputasi Terisolasi · Auto-Hapus 1–3 Jam & Hapus Instan · Profil di myaccount.vz.gay'
                  : 'TLS 1.3 Encryption · VZ Account OIDC PKCE (accounts.vz.gay) · Isolated Compute · 1h–3h Auto-Delete & Instant Purge · Profile at myaccount.vz.gay'}
              </p>
            </div>
          </div>
        </div>

        <div className="mt-8 pt-5 border-t border-slate-200 dark:border-[#232732] flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
          <p>{t.footer.compliance}</p>
          <p className="font-mono text-[11px]">
            Zero Permanent File Retention · Auto-Hapus 1 Jam (Ringan) / 3 Jam (Berat)
          </p>
        </div>
      </div>
    </footer>
  );
};
