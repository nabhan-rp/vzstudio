import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Check,
  ChevronRight,
  Copy,
  HardDrive,
  Info,
  Lightbulb,
  Menu,
  Search,
  X,
} from 'lucide-react';
import {
  BYOS_DOCS_GROUPS,
  BYOS_DOCS_TOPICS,
  findByosDocsTopic,
  searchByosDocs,
  type ByosDocsTopic,
  type DocsCodeTab,
} from '../../data/byosDocsCatalog';
import type { Language } from '../../types/converter';
import { resolveStudioRouteSeo } from '../../utils/byosDocsSeoAndGenerator';
import { ByosCorsGeneratorWidget } from './ByosCorsGeneratorWidget';

interface ByosDocsPortalViewProps {
  slug: string | null;
  lang: Language;
  onNavigate: (path: string) => void;
}

const DocsCodeTabs: React.FC<{ tabs: DocsCodeTab[]; lang: Language }> = ({ tabs, lang }) => {
  const isId = lang === 'id';
  const [activeId, setActiveId] = useState(tabs[0]?.id || '');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!tabs.some((t) => t.id === activeId)) {
      setActiveId(tabs[0]?.id || '');
    }
  }, [tabs, activeId]);

  const activeTab = tabs.find((t) => t.id === activeId) || tabs[0];
  if (!activeTab) return null;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(activeTab.code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div className="rounded-xl border border-slate-200 dark:border-[#232732] bg-[#0F131B] text-slate-100 overflow-hidden">
      <div className="px-3 py-2 border-b border-slate-800/80 flex items-center justify-between gap-2">
        <div className="flex items-center gap-1 overflow-x-auto">
          {tabs.map((tab) => {
            const isSelected = tab.id === activeTab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveId(tab.id)}
                className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                  isSelected
                    ? 'bg-slate-800 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
          {activeTab.filename && (
            <span className="hidden sm:inline font-mono text-[11px] text-slate-500 pl-2">
              {activeTab.filename}
            </span>
          )}
        </div>
        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-100 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          {copied ? (
            <>
              <Check className="w-3.5 h-3.5 text-emerald-400" />
              <span>{isId ? 'Tersalin' : 'Copied'}</span>
            </>
          ) : (
            <>
              <Copy className="w-3.5 h-3.5 text-slate-300" />
              <span>{isId ? 'Salin' : 'Copy'}</span>
            </>
          )}
        </button>
      </div>
      <pre className="p-4 text-xs font-mono leading-relaxed overflow-x-auto text-slate-200">
        <code>{activeTab.code}</code>
      </pre>
    </div>
  );
};

export const ByosDocsPortalView: React.FC<ByosDocsPortalViewProps> = ({
  slug,
  lang,
  onNavigate,
}) => {
  const isId = lang === 'id';
  const matchedTopic = useMemo(() => findByosDocsTopic(slug), [slug]);
  const isNotFound = Boolean(slug && !matchedTopic);
  const topic: ByosDocsTopic = matchedTopic || BYOS_DOCS_TOPICS[0];

  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [activeSearchIdx, setActiveSearchIdx] = useState(0);
  const [activeSectionId, setActiveSectionId] = useState<string>(topic.sections[0]?.id || '');
  const searchInputRef = useRef<HTMLInputElement>(null);

  const searchHits = useMemo(() => searchByosDocs(searchQuery, lang), [searchQuery, lang]);

  // Keep client-side SEO meta tags, canonical link, and JSON-LD synced per topic/language
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const targetPath = slug ? `/docs/${slug}` : '/docs';
    const seo = resolveStudioRouteSeo(targetPath, lang);

    document.title = seo.title;
    const setMeta = (selector: string, attr: 'name' | 'property', key: string, value: string) => {
      let el = document.querySelector<HTMLMetaElement>(selector);
      if (!el) {
        el = document.createElement('meta');
        el.setAttribute(attr, key);
        document.head.appendChild(el);
      }
      el.content = value;
    };

    setMeta('meta[name="description"]', 'name', 'description', seo.description);
    setMeta('meta[property="og:type"]', 'property', 'og:type', seo.ogType);
    setMeta('meta[property="og:title"]', 'property', 'og:title', seo.title);
    setMeta('meta[property="og:description"]', 'property', 'og:description', seo.description);
    setMeta('meta[property="og:url"]', 'property', 'og:url', seo.canonicalUrl);
    setMeta('meta[name="twitter:title"]', 'name', 'twitter:title', seo.title);
    setMeta('meta[name="twitter:description"]', 'name', 'twitter:description', seo.description);
    setMeta('meta[name="twitter:url"]', 'name', 'twitter:url', seo.canonicalUrl);

    let canonical = document.querySelector<HTMLLinkElement>('link[rel="canonical"]');
    if (!canonical) {
      canonical = document.createElement('link');
      canonical.rel = 'canonical';
      document.head.appendChild(canonical);
    }
    canonical.href = seo.canonicalUrl;

    let ldScript = document.getElementById('vz-route-jsonld') as HTMLScriptElement | null;
    if (!ldScript) {
      ldScript = document.createElement('script');
      ldScript.id = 'vz-route-jsonld';
      ldScript.type = 'application/ld+json';
      document.head.appendChild(ldScript);
    }
    ldScript.textContent = JSON.stringify(seo.jsonLd);
  }, [slug, lang]);

  // Global keyboard shortcut (Cmd/Ctrl+K or `/` outside inputs) to open quick search
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen((prev) => !prev);
      } else if (
        e.key === '/' &&
        !searchOpen &&
        document.activeElement?.tagName !== 'INPUT' &&
        document.activeElement?.tagName !== 'TEXTAREA'
      ) {
        e.preventDefault();
        setSearchOpen(true);
      } else if (e.key === 'Escape' && searchOpen) {
        setSearchOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [searchOpen]);

  useEffect(() => {
    if (searchOpen) {
      setActiveSearchIdx(0);
      window.setTimeout(() => searchInputRef.current?.focus(), 20);
    }
  }, [searchOpen]);

  // Scroll-spy for right-hand "On this page" TOC
  useEffect(() => {
    setActiveSectionId(topic.sections[0]?.id || '');
    if (typeof IntersectionObserver === 'undefined') return;
    const headings = topic.sections
      .map((s) => document.getElementById(s.id))
      .filter((el): el is HTMLElement => Boolean(el));
    if (headings.length === 0) return;

    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((en) => en.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        if (visible[0]?.target.id) {
          setActiveSectionId(visible[0].target.id);
        }
      },
      { rootMargin: '-88px 0px -65% 0px', threshold: 0.1 }
    );

    headings.forEach((h) => observer.observe(h));
    return () => observer.disconnect();
  }, [topic]);

  // Jump to hash anchor when present
  useEffect(() => {
    const hash = typeof window !== 'undefined' ? window.location.hash.replace(/^#/, '') : '';
    if (!hash) return;
    const el = document.getElementById(hash);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      setActiveSectionId(hash);
    }
  }, [topic.slug]);

  const navigateToDoc = (targetSlug: string, sectionId?: string | null) => {
    setMobileNavOpen(false);
    setSearchOpen(false);
    setSearchQuery('');
    const nextPath = targetSlug === 'pengantar-byos' ? '/docs' : `/docs/${targetSlug}`;
    onNavigate(nextPath);
    if (sectionId) {
      window.setTimeout(() => {
        const el = document.getElementById(sectionId);
        if (el) {
          el.scrollIntoView({ behavior: 'smooth', block: 'start' });
          setActiveSectionId(sectionId);
        }
      }, 60);
    }
  };

  const navigateToStorage = (providerId?: string) => {
    if (providerId && typeof window !== 'undefined') {
      window.history.pushState({}, '', `/storage?provider=${encodeURIComponent(providerId)}`);
    }
    onNavigate('/storage');
  };

  const currentIdx = BYOS_DOCS_TOPICS.findIndex((t) => t.slug === topic.slug);
  const prevTopic = currentIdx > 0 ? BYOS_DOCS_TOPICS[currentIdx - 1] : null;
  const nextTopic =
    currentIdx >= 0 && currentIdx < BYOS_DOCS_TOPICS.length - 1
      ? BYOS_DOCS_TOPICS[currentIdx + 1]
      : null;

  const groupLabel =
    BYOS_DOCS_GROUPS.find((g) => g.id === topic.group)?.label[lang] || topic.group;

  const renderSidebarNav = () => (
    <div className="space-y-6">
      <button
        type="button"
        onClick={() => setSearchOpen(true)}
        className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-[#252A36] bg-white dark:bg-[#131720] hover:border-slate-300 dark:hover:border-[#343B4D] text-xs text-slate-500 dark:text-slate-400 flex items-center justify-between gap-2 transition-colors cursor-pointer"
      >
        <span className="inline-flex items-center gap-2 truncate">
          <Search className="w-3.5 h-3.5 shrink-0" />
          <span className="truncate">{isId ? 'Cari panduan...' : 'Search docs...'}</span>
        </span>
        <kbd className="font-mono text-[10px] text-slate-400 dark:text-slate-500 shrink-0">⌘K</kbd>
      </button>

      <nav aria-label={isId ? 'Daftar topik panduan BYOS' : 'BYOS documentation topics'} className="space-y-5">
        {BYOS_DOCS_GROUPS.map((group) => {
          const groupTopics = BYOS_DOCS_TOPICS.filter((t) => t.group === group.id);
          return (
            <div key={group.id} className="space-y-1.5">
              <p className="px-2.5 text-xs font-semibold text-slate-900 dark:text-slate-100">
                {group.label[lang]}
              </p>
              <ul className="space-y-0.5">
                {groupTopics.map((item) => {
                  const isActive = !isNotFound && item.slug === topic.slug;
                  const href = item.slug === 'pengantar-byos' ? '/docs' : `/docs/${item.slug}`;
                  return (
                    <li key={item.slug}>
                      <a
                        href={href}
                        onClick={(e) => {
                          e.preventDefault();
                          navigateToDoc(item.slug);
                        }}
                        aria-current={isActive ? 'page' : undefined}
                        className={`block px-2.5 py-1.5 rounded-lg text-sm transition-colors ${
                          isActive
                            ? 'bg-blue-50/80 dark:bg-blue-500/15 text-[#2563EB] dark:text-blue-400 font-medium'
                            : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100/70 dark:hover:bg-[#171B24]'
                        }`}
                      >
                        {item.shortTitle[lang]}
                      </a>
                    </li>
                  );
                })}
              </ul>
            </div>
          );
        })}
      </nav>

      <div className="pt-4 border-t border-slate-200 dark:border-[#232732]">
        <button
          type="button"
          onClick={() => navigateToStorage(topic.providerId)}
          className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-[#262C3A] bg-white dark:bg-[#131720] hover:border-[#2563EB] text-xs font-medium text-slate-700 dark:text-slate-200 flex items-center justify-between gap-2 transition-colors cursor-pointer"
        >
          <span className="inline-flex items-center gap-2 truncate">
            <HardDrive className="w-3.5 h-3.5 text-[#2563EB] dark:text-blue-400 shrink-0" />
            <span className="truncate">{isId ? 'Buka Cloud Saya (/storage)' : 'Open My Cloud (/storage)'}</span>
          </span>
          <ArrowRight className="w-3.5 h-3.5 shrink-0 text-slate-400" />
        </button>
      </div>
    </div>
  );

  return (
    <div className="bg-[#FAFAFA] dark:bg-[#0B0D11] min-h-[calc(100vh-3.5rem)] overflow-x-clip">
      {/* Mobile secondary bar (compact, non-sticky so sticky height stays well under 15%) */}
      <div className="lg:hidden border-b border-slate-200 dark:border-[#232732] bg-white dark:bg-[#11141B] px-4 py-2.5 flex items-center justify-between gap-3">
        <button
          type="button"
          onClick={() => setMobileNavOpen(true)}
          className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer"
        >
          <Menu className="w-4 h-4" />
          <span className="truncate">{topic.shortTitle[lang]}</span>
        </button>
        <button
          type="button"
          onClick={() => setSearchOpen(true)}
          aria-label={isId ? 'Cari panduan' : 'Search docs'}
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-[#2A303E] text-xs text-slate-600 dark:text-slate-300 cursor-pointer"
        >
          <Search className="w-3.5 h-3.5" />
          <span>{isId ? 'Cari' : 'Search'}</span>
        </button>
      </div>

      {/* Mobile Sidebar Drawer */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-950/50 backdrop-blur-xs"
            onClick={() => setMobileNavOpen(false)}
          />
          <aside className="relative z-10 w-72 max-w-[85vw] bg-white dark:bg-[#11141B] border-r border-slate-200 dark:border-[#232732] p-5 overflow-y-auto">
            <div className="flex items-center justify-between pb-4 mb-4 border-b border-slate-200 dark:border-[#232732]">
              <span className="font-display text-sm font-semibold text-slate-900 dark:text-white inline-flex items-center gap-2">
                <BookOpen className="w-4 h-4 text-[#2563EB] dark:text-blue-400" />
                {isId ? 'Panduan BYOS' : 'BYOS Docs'}
              </span>
              <button
                type="button"
                onClick={() => setMobileNavOpen(false)}
                aria-label={isId ? 'Tutup menu panduan' : 'Close docs menu'}
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-[#1B202C] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            {renderSidebarNav()}
          </aside>
        </div>
      )}

      {/* Mintlify-Style 3-Column Desktop Grid */}
      <div className="max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8 flex items-start gap-8 xl:gap-12">
        {/* Column 1: Left Navigation Sidebar */}
        <aside className="hidden lg:block w-64 shrink-0 sticky top-14 h-[calc(100vh-3.5rem)] overflow-y-auto py-8 pr-4 border-r border-slate-200/80 dark:border-[#1E232E]">
          {renderSidebarNav()}
        </aside>

        {/* Column 2: Main Reading Surface */}
        <article className="w-full flex-1 min-w-0 max-w-3xl py-8 sm:py-10 space-y-10 break-words">
          {isNotFound ? (
            <div className="rounded-xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#11141B] p-8 space-y-5">
              <p className="text-xs font-medium text-[#2563EB] dark:text-blue-400">
                {isId ? 'Panduan tidak ditemukan' : 'Guide not found'}
              </p>
              <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white text-balance">
                {isId
                  ? `Topik "${slug}" tidak tersedia di dokumentasi BYOS`
                  : `Topic "${slug}" is not in the BYOS docs`}
              </h1>
              <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                {isId
                  ? 'Pilih salah satu panduan setup penyimpanan mandiri di bawah ini atau gunakan pencarian cepat.'
                  : 'Pick one of the self-hosted storage guides below or open quick search.'}
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
                {BYOS_DOCS_TOPICS.map((item) => (
                  <button
                    key={item.slug}
                    type="button"
                    onClick={() => navigateToDoc(item.slug)}
                    className="text-left p-4 rounded-xl border border-slate-200 dark:border-[#232732] hover:border-[#2563EB] bg-slate-50/70 dark:bg-[#161B25] transition-colors cursor-pointer"
                  >
                    <p className="text-sm font-semibold text-slate-900 dark:text-white">
                      {item.shortTitle[lang]}
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 line-clamp-2">
                      {item.summary[lang]}
                    </p>
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <>
              {/* Article Header */}
              <header className="space-y-4 border-b border-slate-200 dark:border-[#232732] pb-7">
                <nav
                  aria-label="Breadcrumb"
                  className="flex flex-wrap items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400"
                >
                  <a
                    href="/"
                    onClick={(e) => {
                      e.preventDefault();
                      onNavigate('/');
                    }}
                    className="hover:text-slate-900 dark:hover:text-white transition-colors"
                  >
                    VZ Studio
                  </a>
                  <span aria-hidden="true">/</span>
                  <a
                    href="/docs"
                    onClick={(e) => {
                      e.preventDefault();
                      navigateToDoc('pengantar-byos');
                    }}
                    className="hover:text-slate-900 dark:hover:text-white transition-colors"
                  >
                    {isId ? 'Panduan BYOS' : 'BYOS Docs'}
                  </a>
                  <span aria-hidden="true">/</span>
                  <span className="text-[#2563EB] dark:text-blue-400 font-medium">{groupLabel}</span>
                </nav>

                <h1 className="font-display text-2xl sm:text-4xl font-bold tracking-tight text-slate-900 dark:text-white leading-tight text-balance">
                  {topic.title[lang]}
                </h1>

                <p className="text-base text-slate-600 dark:text-slate-400 leading-relaxed">
                  {topic.summary[lang]}
                </p>

                <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                  <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                    <span>
                      {topic.readMinutes} {isId ? 'mnt baca' : 'min read'}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>
                      {isId ? 'Diperbarui' : 'Updated'} {topic.updatedAt}
                    </span>
                  </div>

                  {topic.providerId && (
                    <button
                      type="button"
                      onClick={() => navigateToStorage(topic.providerId)}
                      className="h-9 px-3.5 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold transition-colors inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                    >
                      <span>{isId ? 'Hubungkan di /storage' : 'Connect in /storage'}</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </header>

              {/* Sections */}
              <div className="space-y-11">
                {topic.sections.map((section) => (
                  <section
                    key={section.id}
                    id={section.id}
                    className="scroll-mt-20 space-y-4"
                  >
                    <h2 className="font-display text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
                      {section.title[lang]}
                    </h2>

                    {section.paragraphs?.map((para, idx) => (
                      <p
                        key={idx}
                        className="text-[15px] text-slate-700 dark:text-slate-300 leading-7"
                      >
                        {para[lang]}
                      </p>
                    ))}

                    {section.bullets && section.bullets.length > 0 && (
                      <ul className="space-y-2.5 pl-5 list-disc text-[15px] text-slate-700 dark:text-slate-300 leading-7 marker:text-[#2563EB] dark:marker:text-blue-400">
                        {section.bullets.map((bullet, idx) => (
                          <li key={idx}>{bullet[lang]}</li>
                        ))}
                      </ul>
                    )}

                    {/* Mintlify-style Vertical Stepper */}
                    {section.steps && section.steps.length > 0 && (
                      <ol className="space-y-5 pt-1">
                        {section.steps.map((step, idx) => (
                          <li key={idx} className="relative pl-10">
                            <span
                              aria-hidden="true"
                              className="absolute left-0 top-0.5 w-7 h-7 rounded-full border border-slate-200 dark:border-[#2A3142] bg-white dark:bg-[#131720] text-xs font-mono font-semibold text-[#2563EB] dark:text-blue-400 flex items-center justify-center tabular-nums"
                            >
                              {idx + 1}
                            </span>
                            <div className="space-y-1.5">
                              <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                                {step.title[lang]}
                              </h3>
                              <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                                {step.description[lang]}
                              </p>
                              {step.hint && (
                                <p className="text-xs text-slate-500 dark:text-slate-400 pt-0.5">
                                  {step.hint[lang]}
                                </p>
                              )}
                            </div>
                          </li>
                        ))}
                      </ol>
                    )}

                    {/* Tabbed Code Blocks */}
                    {section.codeTabs && section.codeTabs.length > 0 && (
                      <DocsCodeTabs tabs={section.codeTabs} lang={lang} />
                    )}

                    {/* Embedded Interactive CORS Generator + Anti-SSRF Validator */}
                    {section.embedCorsGenerator && (
                      <ByosCorsGeneratorWidget
                        lang={lang}
                        defaultMode={section.embedCorsGenerator.defaultMode}
                        defaultTarget={section.embedCorsGenerator.defaultTarget}
                      />
                    )}

                    {/* Clean Hairline Callout (strictly all-around hairline border, NO border-l-4) */}
                    {section.callout && (
                      <div
                        className={`rounded-xl border p-4 flex items-start gap-3 ${
                          section.callout.variant === 'warning'
                            ? 'border-amber-200 dark:border-amber-900/60 bg-amber-50/60 dark:bg-amber-950/25'
                            : section.callout.variant === 'tip'
                            ? 'border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/60 dark:bg-emerald-950/25'
                            : 'border-blue-200 dark:border-blue-900/60 bg-blue-50/60 dark:bg-blue-950/25'
                        }`}
                      >
                        {section.callout.variant === 'warning' ? (
                          <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                        ) : section.callout.variant === 'tip' ? (
                          <Lightbulb className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                        ) : (
                          <Info className="w-4 h-4 text-[#2563EB] dark:text-blue-400 shrink-0 mt-0.5" />
                        )}
                        <div className="min-w-0 flex-1 space-y-1 text-sm break-words">
                          <p className="font-semibold text-slate-900 dark:text-white">
                            {section.callout.title[lang]}
                          </p>
                          <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
                            {section.callout.body[lang]}
                          </p>
                        </div>
                      </div>
                    )}

                    {/* FAQ Accordion */}
                    {section.faqs && section.faqs.length > 0 && (
                      <div className="divide-y divide-slate-200 dark:divide-[#232732] rounded-xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#11141B]">
                        {section.faqs.map((faq, idx) => (
                          <details key={idx} open={idx === 0} className="group p-4 sm:p-5">
                            <summary className="list-none flex items-center justify-between gap-3 cursor-pointer text-sm font-semibold text-slate-900 dark:text-white">
                              <span>{faq.question[lang]}</span>
                              <ChevronRight className="w-4 h-4 text-slate-400 shrink-0 transition-transform group-open:rotate-90" />
                            </summary>
                            <p className="mt-3 text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                              {faq.answer[lang]}
                            </p>
                          </details>
                        ))}
                      </div>
                    )}
                  </section>
                ))}
              </div>

              {/* Prev / Next Topic Cards */}
              <nav
                aria-label={isId ? 'Navigasi artikel' : 'Article pagination'}
                className="pt-8 border-t border-slate-200 dark:border-[#232732] grid grid-cols-1 sm:grid-cols-2 gap-4"
              >
                {prevTopic ? (
                  <a
                    href={prevTopic.slug === 'pengantar-byos' ? '/docs' : `/docs/${prevTopic.slug}`}
                    onClick={(e) => {
                      e.preventDefault();
                      navigateToDoc(prevTopic.slug);
                    }}
                    className="group p-4 rounded-xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#11141B] hover:border-[#2563EB] transition-colors flex flex-col gap-1"
                  >
                    <span className="text-xs text-slate-500 dark:text-slate-400 inline-flex items-center gap-1">
                      <ArrowLeft className="w-3.5 h-3.5" />
                      {isId ? 'Sebelumnya' : 'Previous'}
                    </span>
                    <span className="font-display text-sm font-semibold text-slate-900 dark:text-white group-hover:text-[#2563EB] dark:group-hover:text-blue-400">
                      {prevTopic.shortTitle[lang]}
                    </span>
                  </a>
                ) : (
                  <div />
                )}

                {nextTopic ? (
                  <a
                    href={`/docs/${nextTopic.slug}`}
                    onClick={(e) => {
                      e.preventDefault();
                      navigateToDoc(nextTopic.slug);
                    }}
                    className="group p-4 rounded-xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#11141B] hover:border-[#2563EB] transition-colors flex flex-col items-end text-right gap-1"
                  >
                    <span className="text-xs text-slate-500 dark:text-slate-400 inline-flex items-center gap-1">
                      {isId ? 'Berikutnya' : 'Next'}
                      <ArrowRight className="w-3.5 h-3.5" />
                    </span>
                    <span className="font-display text-sm font-semibold text-slate-900 dark:text-white group-hover:text-[#2563EB] dark:group-hover:text-blue-400">
                      {nextTopic.shortTitle[lang]}
                    </span>
                  </a>
                ) : (
                  <div />
                )}
              </nav>
            </>
          )}
        </article>

        {/* Column 3: Right "On This Page" Sticky TOC */}
        {!isNotFound && (
          <aside className="hidden xl:block w-56 shrink-0 sticky top-14 h-[calc(100vh-3.5rem)] overflow-y-auto py-8 pl-4">
            <div className="space-y-4">
              <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                {isId ? 'Di halaman ini' : 'On this page'}
              </p>
              <ul className="space-y-2 border-l border-slate-200 dark:border-[#232732]">
                {topic.sections.map((sec) => {
                  const isCurrent = activeSectionId === sec.id;
                  return (
                    <li key={sec.id}>
                      <a
                        href={`#${sec.id}`}
                        onClick={(e) => {
                          e.preventDefault();
                          const el = document.getElementById(sec.id);
                          if (el) {
                            el.scrollIntoView({ behavior: 'smooth', block: 'start' });
                            setActiveSectionId(sec.id);
                          }
                        }}
                        className={`block pl-3.5 -ml-px border-l text-xs leading-relaxed transition-colors ${
                          isCurrent
                            ? 'border-[#2563EB] text-[#2563EB] dark:text-blue-400 font-medium'
                            : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                        }`}
                      >
                        {sec.title[lang]}
                      </a>
                    </li>
                  );
                })}
              </ul>

              <div className="pt-4 border-t border-slate-200 dark:border-[#232732] space-y-2">
                <a
                  href="/docs/cors-generator"
                  onClick={(e) => {
                    e.preventDefault();
                    navigateToDoc('cors-generator');
                  }}
                  className="block text-xs text-slate-600 dark:text-slate-400 hover:text-[#2563EB] dark:hover:text-blue-400 transition-colors"
                >
                  {isId ? 'Generator Snippet CORS →' : 'CORS Snippet Generator →'}
                </a>
                <a
                  href="/storage"
                  onClick={(e) => {
                    e.preventDefault();
                    navigateToStorage(topic.providerId);
                  }}
                  className="block text-xs text-slate-600 dark:text-slate-400 hover:text-[#2563EB] dark:hover:text-blue-400 transition-colors"
                >
                  {isId ? 'Buka Pengelola /storage →' : 'Open /storage Manager →'}
                </a>
              </div>
            </div>
          </aside>
        )}
      </div>

      {/* Quick Search Dialog (Cmd+K / `/`) */}
      {searchOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={isId ? 'Pencarian dokumentasi BYOS' : 'Search BYOS documentation'}
          className="fixed inset-0 z-50 bg-slate-950/55 backdrop-blur-xs flex items-start justify-center pt-[12vh] px-4"
          onClick={() => setSearchOpen(false)}
        >
          <div
            className="w-full max-w-xl rounded-2xl border border-slate-200 dark:border-[#262C3A] bg-white dark:bg-[#11141B] shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-2.5 px-4 h-12 border-b border-slate-200 dark:border-[#232732]">
              <Search className="w-4 h-4 text-slate-400 shrink-0" />
              <input
                ref={searchInputRef}
                type="text"
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setActiveSearchIdx(0);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'ArrowDown') {
                    e.preventDefault();
                    setActiveSearchIdx((i) => Math.min(searchHits.length - 1, i + 1));
                  } else if (e.key === 'ArrowUp') {
                    e.preventDefault();
                    setActiveSearchIdx((i) => Math.max(0, i - 1));
                  } else if (e.key === 'Enter' && searchHits[activeSearchIdx]) {
                    e.preventDefault();
                    const chosen = searchHits[activeSearchIdx];
                    navigateToDoc(chosen.topicSlug, chosen.sectionId);
                  }
                }}
                placeholder={
                  isId
                    ? 'Cari Nextcloud, CORS, Nginx, MinIO, R2, IPFS, Magnet...'
                    : 'Search Nextcloud, CORS, Nginx, MinIO, R2, IPFS, Magnet...'
                }
                className="flex-1 bg-transparent text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setSearchOpen(false)}
                aria-label={isId ? 'Tutup pencarian' : 'Close search'}
                className="p-1 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="max-h-80 overflow-y-auto p-2">
              {searchHits.length === 0 ? (
                <div className="py-8 px-4 text-center space-y-3">
                  <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
                    {isId
                      ? `Tidak ada hasil untuk "${searchQuery}"`
                      : `No results found for "${searchQuery}"`}
                  </p>
                  <div className="flex flex-wrap items-center justify-center gap-2">
                    {['nextcloud', 's3-compatible', 'cors-generator', 'troubleshooting'].map((s) => {
                      const t = findByosDocsTopic(s);
                      if (!t) return null;
                      return (
                        <button
                          key={s}
                          type="button"
                          onClick={() => navigateToDoc(s)}
                          className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-[#2A303E] text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-[#2563EB] cursor-pointer"
                        >
                          {t.shortTitle[lang]}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : (
                <ul className="space-y-1">
                  {searchHits.map((hit, idx) => {
                    const isHighlighted = idx === activeSearchIdx;
                    return (
                      <li key={`${hit.topicSlug}-${hit.sectionId || 'root'}`}>
                        <button
                          type="button"
                          onMouseEnter={() => setActiveSearchIdx(idx)}
                          onClick={() => navigateToDoc(hit.topicSlug, hit.sectionId)}
                          className={`w-full text-left px-3 py-2.5 rounded-xl transition-colors cursor-pointer ${
                            isHighlighted
                              ? 'bg-blue-50 dark:bg-blue-500/15'
                              : 'hover:bg-slate-50 dark:hover:bg-[#171B24]'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                              {hit.sectionTitle ? `${hit.title} · ${hit.sectionTitle}` : hit.title}
                            </span>
                            <span className="text-[11px] text-slate-400 shrink-0">
                              {hit.groupLabel}
                            </span>
                          </div>
                          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 line-clamp-1">
                            {hit.excerpt}
                          </p>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
