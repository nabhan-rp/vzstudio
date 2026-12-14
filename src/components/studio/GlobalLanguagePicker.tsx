import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, Globe, Search, X } from 'lucide-react';
import type { Language } from '../../types/converter';
import {
  findLanguageEntry,
  GLOBAL_LANGUAGE_CATALOG,
  listLanguagesForCapability,
  type LanguageCapabilityEntry,
  type LanguageRegionGroup,
} from '../../utils/voiceLanguageMatrix';

export interface GlobalLanguagePickerProps {
  value: string; // BCP-47 code or 'auto'
  onChange: (code: string) => void;
  lang: Language;
  /** 'all' shows complete union; 'stt' shows STT-capable (both + stt-only); 'tts' shows TTS-capable (both + tts-only) */
  capabilityMode?: 'all' | 'stt' | 'tts';
  allowAutoDetect?: boolean;
  label?: string;
  compact?: boolean;
  id?: string;
}

const REGION_ORDER: LanguageRegionGroup[] = [
  'nusantara',
  'asia',
  'europe',
  'middle-east-africa',
  'americas-pacific',
  'classical-other',
];

const REGION_LABELS: Record<LanguageRegionGroup, { id: string; en: string }> = {
  nusantara: { id: 'Nusantara & Asia Tenggara', en: 'Nusantara & Southeast Asia' },
  asia: { id: 'Asia Timur & Selatan', en: 'East & South Asia' },
  europe: { id: 'Eropa', en: 'Europe' },
  'middle-east-africa': { id: 'Timur Tengah & Afrika', en: 'Middle East & Africa' },
  'americas-pacific': { id: 'Amerika & Pasifik', en: 'Americas & Pacific' },
  'classical-other': { id: 'Bahasa Klasik & Khusus', en: 'Classical & Specialized' },
};

export const GlobalLanguagePicker: React.FC<GlobalLanguagePickerProps> = ({
  value,
  onChange,
  lang,
  capabilityMode = 'all',
  allowAutoDetect = false,
  label,
  compact = false,
  id,
}) => {
  const isId = lang === 'id';
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [subFilter, setSubFilter] = useState<'all' | 'both' | 'stt-only' | 'tts-only'>('all');
  const rootRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onDocMouseDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDocMouseDown);
    document.addEventListener('keydown', onKeyDown);
    setTimeout(() => searchInputRef.current?.focus(), 10);
    return () => {
      document.removeEventListener('mousedown', onDocMouseDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const selectedEntry = useMemo(
    () => (value === 'auto' ? null : findLanguageEntry(value)),
    [value]
  );

  const filteredLanguages = useMemo(() => {
    const base = listLanguagesForCapability(capabilityMode, search);
    if (subFilter === 'all') return base;
    return base.filter((entry) => entry.supportKind === subFilter);
  }, [capabilityMode, search, subFilter]);

  const grouped = useMemo(() => {
    const map = new Map<LanguageRegionGroup, LanguageCapabilityEntry[]>();
    for (const region of REGION_ORDER) map.set(region, []);
    for (const item of filteredLanguages) {
      map.get(item.regionGroup)?.push(item);
    }
    return REGION_ORDER.map((region) => ({
      region,
      title: isId ? REGION_LABELS[region].id : REGION_LABELS[region].en,
      items: map.get(region) || [],
    })).filter((g) => g.items.length > 0);
  }, [filteredLanguages, isId]);

  const counts = useMemo(() => {
    const base = listLanguagesForCapability(capabilityMode, '');
    return {
      total: base.length,
      both: base.filter((e) => e.supportKind === 'both').length,
      sttOnly: base.filter((e) => e.supportKind === 'stt-only').length,
      ttsOnly: base.filter((e) => e.supportKind === 'tts-only').length,
    };
  }, [capabilityMode]);

  const supportTagLabel = (entry: LanguageCapabilityEntry) => {
    if (entry.supportKind === 'both') {
      return isId ? 'Transkripsi & Suara' : 'STT & Voice';
    }
    if (entry.supportKind === 'stt-only') {
      return isId ? 'Transkripsi Saja' : 'STT Only';
    }
    return isId ? 'Suara Saja' : 'Voice Only';
  };

  const supportTagClass = (entry: LanguageCapabilityEntry) => {
    if (entry.supportKind === 'both') {
      return 'text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-500/15 border-blue-200 dark:border-blue-500/30';
    }
    if (entry.supportKind === 'stt-only') {
      return 'text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-500/15 border-amber-200 dark:border-amber-500/30';
    }
    return 'text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-500/15 border-emerald-200 dark:border-emerald-500/30';
  };

  return (
    <div ref={rootRef} className="relative">
      {label && (
        <label
          htmlFor={id}
          className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5"
        >
          {label}
        </label>
      )}
      <button
        id={id}
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-haspopup="listbox"
        className={`w-full ${
          compact ? 'h-9 px-2.5 text-xs' : 'h-10 px-3 text-sm'
        } rounded-lg border border-slate-200 dark:border-[#2A303E] bg-white dark:bg-[#0E1117] text-slate-900 dark:text-slate-100 hover:border-slate-300 dark:hover:border-[#3A4356] transition-colors flex items-center justify-between gap-2 text-left cursor-pointer`}
      >
        <span className="flex items-center gap-2 min-w-0 truncate">
          <Globe className="w-3.5 h-3.5 text-[#2563EB] dark:text-blue-400 shrink-0" />
          {value === 'auto' ? (
            <span className="truncate font-medium">
              {isId ? 'Deteksi Bahasa Otomatis' : 'Auto-Detect Language'}
            </span>
          ) : selectedEntry ? (
            <span className="truncate flex items-center gap-1.5">
              <span className="font-medium truncate">
                {isId ? selectedEntry.nameId : selectedEntry.nameEn}
              </span>
              <span className="text-slate-400 dark:text-slate-500 text-xs font-mono shrink-0">
                {selectedEntry.code}
              </span>
            </span>
          ) : (
            <span className="truncate font-mono">{value}</span>
          )}
        </span>
        <ChevronDown className={`w-4 h-4 text-slate-400 shrink-0 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>

      {open && (
        <div
          role="listbox"
          className="absolute left-0 right-0 mt-1.5 z-50 min-w-[300px] sm:min-w-[360px] rounded-xl border border-slate-200 dark:border-[#2A303E] bg-white dark:bg-[#13161C] shadow-xl overflow-hidden"
        >
          {/* Search input */}
          <div className="p-2.5 border-b border-slate-200 dark:border-[#232732] space-y-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                ref={searchInputRef}
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={
                  isId
                    ? `Cari ${GLOBAL_LANGUAGE_CATALOG.length}+ bahasa atau negara (mis. Jawa, Jepang, Maori)...`
                    : `Search ${GLOBAL_LANGUAGE_CATALOG.length}+ languages or countries...`
                }
                className="w-full h-9 pl-8 pr-7 rounded-lg border border-slate-200 dark:border-[#2A303E] bg-slate-50 dark:bg-[#0E1117] text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#2563EB]/40"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch('')}
                  aria-label="Hapus pencarian"
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {/* Capability filter strip */}
            <div className="flex flex-wrap items-center gap-1">
              <button
                type="button"
                onClick={() => setSubFilter('all')}
                className={`px-2 py-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer ${
                  subFilter === 'all'
                    ? 'bg-[#2563EB] text-white'
                    : 'bg-slate-100 dark:bg-[#1C212C] text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-[#252B39]'
                }`}
              >
                {isId ? 'Semua' : 'All'} ({counts.total})
              </button>
              <button
                type="button"
                onClick={() => setSubFilter('both')}
                className={`px-2 py-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer ${
                  subFilter === 'both'
                    ? 'bg-[#2563EB] text-white'
                    : 'bg-slate-100 dark:bg-[#1C212C] text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-[#252B39]'
                }`}
              >
                {isId ? 'STT & Suara' : 'STT & Voice'} ({counts.both})
              </button>
              {counts.sttOnly > 0 && (
                <button
                  type="button"
                  onClick={() => setSubFilter('stt-only')}
                  className={`px-2 py-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer ${
                    subFilter === 'stt-only'
                      ? 'bg-[#2563EB] text-white'
                      : 'bg-slate-100 dark:bg-[#1C212C] text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-[#252B39]'
                  }`}
                >
                  {isId ? 'Transkripsi Saja' : 'STT Only'} ({counts.sttOnly})
                </button>
              )}
              {counts.ttsOnly > 0 && (
                <button
                  type="button"
                  onClick={() => setSubFilter('tts-only')}
                  className={`px-2 py-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer ${
                    subFilter === 'tts-only'
                      ? 'bg-[#2563EB] text-white'
                      : 'bg-slate-100 dark:bg-[#1C212C] text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-[#252B39]'
                  }`}
                >
                  {isId ? 'Suara Saja' : 'Voice Only'} ({counts.ttsOnly})
                </button>
              )}
            </div>
          </div>

          {/* Language list */}
          <div className="max-h-72 overflow-y-auto divide-y divide-slate-100 dark:divide-[#1E232E]">
            {allowAutoDetect && !search.trim() && (
              <button
                type="button"
                onClick={() => {
                  onChange('auto');
                  setOpen(false);
                }}
                className={`w-full px-3 py-2 text-left flex items-center justify-between gap-2 hover:bg-slate-50 dark:hover:bg-[#1A1F2B] transition-colors cursor-pointer ${
                  value === 'auto' ? 'bg-blue-50/70 dark:bg-blue-500/10' : ''
                }`}
              >
                <div>
                  <p className="text-xs font-semibold text-slate-900 dark:text-white">
                    {isId ? 'Deteksi Bahasa Otomatis' : 'Auto-Detect Spoken Language'}
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    {isId ? 'Kenali bahasa pembicara secara otomatis dari audio' : 'Automatically identify spoken language'}
                  </p>
                </div>
                {value === 'auto' && <Check className="w-4 h-4 text-[#2563EB] shrink-0" />}
              </button>
            )}

            {grouped.length === 0 ? (
              <div className="px-4 py-6 text-center text-xs text-slate-500 dark:text-slate-400">
                {isId ? 'Bahasa tidak ditemukan untuk kata kunci tersebut.' : 'No matching languages found.'}
              </div>
            ) : (
              grouped.map((group) => (
                <div key={group.region}>
                  <div className="px-3 py-1.5 bg-slate-50 dark:bg-[#0F1218] text-[10px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 sticky top-0">
                    {group.title}
                  </div>
                  {group.items.map((entry) => {
                    const isSelected = entry.code.toLowerCase() === value.toLowerCase();
                    return (
                      <button
                        key={entry.code}
                        type="button"
                        onClick={() => {
                          onChange(entry.code);
                          setOpen(false);
                        }}
                        className={`w-full px-3 py-2 text-left flex items-center justify-between gap-2 hover:bg-slate-50 dark:hover:bg-[#1A1F2B] transition-colors cursor-pointer ${
                          isSelected ? 'bg-blue-50/70 dark:bg-blue-500/10' : ''
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                              {isId ? entry.nameId : entry.nameEn}
                            </span>
                            <span className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                              · {entry.nativeName}
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                            {entry.countryLabel} · <span className="font-mono">{entry.code}</span>
                          </p>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <span
                            className={`px-1.5 py-0.5 rounded border text-[10px] font-medium whitespace-nowrap ${supportTagClass(entry)}`}
                          >
                            {supportTagLabel(entry)}
                          </span>
                          {isSelected && <Check className="w-3.5 h-3.5 text-[#2563EB]" />}
                        </div>
                      </button>
                    );
                  })}
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
};
