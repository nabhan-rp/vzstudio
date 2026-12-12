import React, { useMemo, useState } from 'react';
import { Check, Copy, ExternalLink, Search } from 'lucide-react';
import {
  APP_VERSION,
  CHANGELOG_ENTRIES,
  type ChangelogCategoryTag,
} from '../data/i18n';
import type { Language } from '../types/converter';

interface ChangelogViewProps {
  lang: Language;
}

const TAG_LABELS: Record<ChangelogCategoryTag | 'all', { id: string; en: string }> = {
  all: { id: 'Semua Rilis', en: 'All Releases' },
  architecture: { id: 'Arsitektur & 4-Tier Container', en: 'Architecture & 4-Tier Containers' },
  formats: { id: 'Format & OCR', en: 'Formats & OCR' },
  security: { id: 'Keamanan & Akun VZ', en: 'Security & VZ Account' },
  seo: { id: 'SEO & AI Crawler', en: 'SEO & AI Crawlers' },
};

export const ChangelogView: React.FC<ChangelogViewProps> = ({ lang }) => {
  const [selectedTag, setSelectedTag] = useState<ChangelogCategoryTag | 'all'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [copiedVersion, setCopiedVersion] = useState<string | null>(null);

  const filteredEntries = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return CHANGELOG_ENTRIES.filter((entry) => {
      if (selectedTag !== 'all' && !entry.tags.includes(selectedTag)) {
        return false;
      }
      if (!q) return true;
      const haystack = [
        entry.version,
        entry.date,
        entry.title[lang],
        entry.summaryMetrics[lang],
        ...entry.highlights[lang],
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [selectedTag, searchQuery, lang]);

  const handleCopyVersionLink = async (version: string) => {
    try {
      const origin = typeof window !== 'undefined' ? window.location.origin : 'https://convert.vz.gay';
      const url = `${origin}/changelog#${version}`;
      await navigator.clipboard.writeText(url);
      setCopiedVersion(version);
      setTimeout(() => setCopiedVersion((prev) => (prev === version ? null : prev)), 2000);
    } catch {
      // Ignore clipboard failures
    }
  };

  return (
    <div className="space-y-6">
      {/* Header Section */}
      <section className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-slate-200 dark:border-[#232732] pb-5">
        <div className="space-y-1.5">
          <p className="font-mono text-xs text-[#2563EB] dark:text-blue-400">
            convert.vz.gay/changelog · SemVer Dev Channel · {APP_VERSION}
          </p>
          <h1 className="font-display font-bold text-2xl sm:text-3xl text-slate-900 dark:text-slate-100">
            {lang === 'id'
              ? 'Changelog & Riwayat Versi Pengembangan'
              : 'Development Version Changelog & Release History'}
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 max-w-3xl">
            {lang === 'id'
              ? `Catatan evolusi teknis VZ Convert dari v0.1.0-dev hingga ${APP_VERSION} mencakup arsitektur Hybrid Multi-Pool 4-Tier (scale-to-zero, penjadwal multi-slot & Smart Quota Guard), Mode Konversi Offline PWA, autentikasi Akun VZ OIDC PKCE, serta indeks AI crawler.`
              : `Technical release history for VZ Convert from v0.1.0-dev to ${APP_VERSION} covering the Hybrid Multi-Pool 4-Tier architecture (scale-to-zero, multi-slot scheduler & Smart Quota Guard), PWA Offline Conversion Mode, VZ Account OIDC PKCE hardening, and AI crawler manifests.`}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <a
            href="/llms.txt"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border border-slate-200 dark:border-[#2A303E] bg-white dark:bg-[#13161C] text-xs font-mono text-slate-700 dark:text-slate-300 hover:border-[#2563EB] dark:hover:border-blue-400 transition-colors whitespace-nowrap"
          >
            <span>llms.txt</span>
            <ExternalLink className="w-3 h-3 opacity-70" />
          </a>
          <a
            href="/llms-full.txt"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border border-slate-200 dark:border-[#2A303E] bg-white dark:bg-[#13161C] text-xs font-mono text-slate-700 dark:text-slate-300 hover:border-[#2563EB] dark:hover:border-blue-400 transition-colors whitespace-nowrap"
          >
            <span>llms-full.txt</span>
            <ExternalLink className="w-3 h-3 opacity-70" />
          </a>
        </div>
      </section>

      {/* Filter & Search Bar */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {(['all', 'architecture', 'formats', 'security', 'seo'] as const).map((tag) => {
            const active = selectedTag === tag;
            return (
              <button
                key={tag}
                type="button"
                onClick={() => setSelectedTag(tag)}
                className={`h-8 px-3 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  active
                    ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                    : 'bg-white dark:bg-[#13161C] border border-slate-200 dark:border-[#232732] text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-[#1C212B]'
                }`}
              >
                {TAG_LABELS[tag][lang]}
              </button>
            );
          })}
        </div>

        <div className="relative w-full md:w-72 shrink-0">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={
              lang === 'id'
                ? 'Cari versi, LibreDWG, JWKS, llms...'
                : 'Search version, LibreDWG, JWKS, llms...'
            }
            className="w-full h-9 pl-9 pr-3 rounded-lg border border-slate-200 dark:border-[#2A303E] bg-white dark:bg-[#13161C] text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-[#2563EB]"
          />
        </div>
      </div>

      {/* Release Timeline List */}
      {filteredEntries.length === 0 ? (
        <div className="rounded-xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#13161C] p-8 text-center space-y-2">
          <p className="text-sm font-medium text-slate-800 dark:text-slate-200">
            {lang === 'id'
              ? 'Tidak ada catatan rilis yang cocok dengan pencarian Anda.'
              : 'No release notes match your current filter or search query.'}
          </p>
          <button
            type="button"
            onClick={() => {
              setSelectedTag('all');
              setSearchQuery('');
            }}
            className="inline-flex items-center h-8 px-3 rounded-lg bg-[#2563EB] text-white text-xs font-medium cursor-pointer"
          >
            {lang === 'id' ? 'Reset Filter' : 'Reset Filters'}
          </button>
        </div>
      ) : (
        <div className="space-y-4">
          {filteredEntries.map((release, index) => {
            const isLatest = index === 0 && release.version === APP_VERSION;
            return (
              <article
                key={release.version}
                id={release.version}
                className="rounded-xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#13161C] p-6 space-y-3.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 dark:border-[#1E232E] pb-3">
                  <div className="flex flex-wrap items-center gap-2 text-xs font-mono tabular-nums">
                    <span className="text-sm font-bold text-[#2563EB] dark:text-blue-400">
                      {release.version}
                    </span>
                    <span className="text-slate-400" aria-hidden="true">
                      ·
                    </span>
                    <time dateTime={release.date} className="text-slate-500 dark:text-slate-400">
                      {release.date}
                    </time>
                    {isLatest ? (
                      <>
                        <span className="text-slate-400" aria-hidden="true">
                          ·
                        </span>
                        <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                          {lang === 'id' ? 'Rilis Aktif Saat Ini' : 'Current Active Release'}
                        </span>
                      </>
                    ) : null}
                    <span className="text-slate-400 hidden sm:inline" aria-hidden="true">
                      ·
                    </span>
                    <span className="text-slate-500 dark:text-slate-400 hidden sm:inline">
                      {release.tags.map((t) => TAG_LABELS[t][lang]).join(' / ')}
                    </span>
                  </div>

                  <button
                    type="button"
                    onClick={() => handleCopyVersionLink(release.version)}
                    className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md border border-slate-200 dark:border-[#2A303E] text-[11px] font-mono text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-[#1C212B] transition-colors cursor-pointer"
                  >
                    {copiedVersion === release.version ? (
                      <>
                        <Check className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
                        <span>{lang === 'id' ? 'Tersalin' : 'Copied'}</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3 h-3 opacity-70" />
                        <span>#{release.version}</span>
                      </>
                    )}
                  </button>
                </div>

                <div className="space-y-1.5">
                  <h2 className="font-display font-bold text-lg text-slate-900 dark:text-slate-100">
                    {release.title[lang]}
                  </h2>
                  <p className="font-mono text-xs text-slate-500 dark:text-slate-400">
                    {release.summaryMetrics[lang]}
                  </p>
                </div>

                <ul className="list-disc pl-5 space-y-2 text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
                  {release.highlights[lang].map((point, idx) => (
                    <li key={idx}>{point}</li>
                  ))}
                </ul>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
};
