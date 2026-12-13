import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  BookOpen,
  CheckCircle2,
  Cloud,
  FolderOpen,
  HardDrive,
  Link2,
  Plus,
  Server,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import { PROVIDER_TO_DOCS_SLUG } from '../../data/byosDocsCatalog';
import type { Language } from '../../types/converter';
import type { ByosProviderId, ConnectedByosProfile } from '../../types/studio';
import { BYOS_PROVIDERS, validateByosEndpoint } from '../../utils/byosStorageEngine';

interface CloudStorageHubViewProps {
  lang: Language;
  profiles: ConnectedByosProfile[];
  onAddProfile: (profile: ConnectedByosProfile) => void;
  onRemoveProfile: (id: string) => void;
  onNavigate?: (path: string) => void;
  onClose?: () => void;
  variant?: 'page' | 'modal';
}

export const CloudStorageHubView: React.FC<CloudStorageHubViewProps> = ({
  lang,
  profiles,
  onAddProfile,
  onRemoveProfile,
  onNavigate,
  onClose,
  variant = 'page',
}) => {
  const isId = lang === 'id';
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [activeProviderId, setActiveProviderId] = useState<ByosProviderId>(() => {
    if (typeof window !== 'undefined') {
      const requested = new URLSearchParams(window.location.search).get('provider');
      if (requested && BYOS_PROVIDERS.some((p) => p.id === requested)) {
        return requested as ByosProviderId;
      }
    }
    return 'google-drive';
  });
  const [label, setLabel] = useState('');
  const [endpoint, setEndpoint] = useState('');
  const [folderName, setFolderName] = useState('/VZ-Studio');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const requested = new URLSearchParams(window.location.search).get('provider');
    if (requested && BYOS_PROVIDERS.some((p) => p.id === requested)) {
      setActiveProviderId(requested as ByosProviderId);
    }
  }, []);

  const activeProvider = useMemo(
    () => BYOS_PROVIDERS.find((p) => p.id === activeProviderId) || BYOS_PROVIDERS[0],
    [activeProviderId]
  );

  const activeProviderDocSlug = PROVIDER_TO_DOCS_SLUG[activeProviderId] || null;

  const filteredProviders = useMemo(() => {
    if (selectedCategory === 'all') return BYOS_PROVIDERS;
    return BYOS_PROVIDERS.filter((p) => p.category === selectedCategory);
  }, [selectedCategory]);

  const handleConnect = (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSuccessMsg(null);

    const validation = validateByosEndpoint(activeProviderId, endpoint);
    if (!validation.valid) {
      setErrorMsg(validation.error || 'Endpoint tidak valid.');
      return;
    }

    const newProfile: ConnectedByosProfile = {
      id: `byos-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      providerId: activeProviderId,
      label: label.trim() || `${activeProvider.name} Saya`,
      endpointOrAccount: validation.normalizedEndpoint,
      bucketOrFolder: folderName.trim() || '/VZ-Studio',
      connectedAt: new Date().toISOString(),
      status: 'connected',
    };

    onAddProfile(newProfile);
    setLabel('');
    setEndpoint('');
    setSuccessMsg(
      isId
        ? `${newProfile.label} berhasil ditautkan untuk impor & simpan proyek.`
        : `${newProfile.label} linked for project import & export.`
    );
  };

  const categories = [
    { id: 'all', label: isId ? 'Semua (13)' : 'All (13)' },
    { id: 'cloud', label: isId ? 'Cloud Populer' : 'Cloud Drives' },
    { id: 'self-hosted', label: 'Self-Hosted' },
    { id: 'object-storage', label: 'S3 API' },
    { id: 'decentralized', label: 'IPFS & Torrent' },
    { id: 'local', label: isId ? 'Kustom & Lokal' : 'Custom & Local' },
  ];

  const content = (
    <div className="space-y-8">
      {/* Header */}
      <div className="flex items-start justify-between gap-4 border-b border-slate-200 dark:border-[#232732] pb-6">
        <div className="space-y-2 max-w-3xl">
          <p className="text-xs font-medium text-[#2563EB] dark:text-blue-400">
            {isId ? 'Bring Your Own Storage (BYOS)' : 'Bring Your Own Storage (BYOS)'}
          </p>
          <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white text-balance">
            {isId
              ? 'Simpan Proyek Langsung di Penyimpanan Cloud Pribadi Anda'
              : 'Store Projects Directly in Your Own Cloud Storage'}
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
            {isId
              ? 'VZ Studio tidak mengunci berkas karya Anda. Sambungkan Google Drive, OneDrive, Dropbox, Box, Yandex Disk, pCloud, MEGA, Sync.com, Nextcloud (termasuk self-hosted), bucket S3, IPFS, Magnet Torrent, atau folder perangkat Anda. Pratinjau render sementara otomatis dihapus dalam 1–3 jam.'
              : 'VZ Studio keeps your creative work in your hands. Connect Google Drive, OneDrive, Dropbox, Box, Yandex Disk, pCloud, MEGA, Sync.com, Nextcloud (including self-hosted), S3-compatible buckets, IPFS, Magnet Torrents, or your own folder. Temporary render previews auto-delete within 1–3 hours.'}
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {onNavigate && (
            <a
              href={activeProviderDocSlug ? `/docs/${activeProviderDocSlug}` : '/docs'}
              onClick={(e) => {
                e.preventDefault();
                onNavigate(activeProviderDocSlug ? `/docs/${activeProviderDocSlug}` : '/docs');
              }}
              className="h-9 px-3.5 rounded-lg border border-slate-200 dark:border-[#2A303E] bg-white dark:bg-[#141821] hover:border-[#2563EB] text-xs font-semibold text-slate-800 dark:text-slate-100 inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
            >
              <BookOpen className="w-3.5 h-3.5 text-[#2563EB] dark:text-blue-400" />
              <span>{isId ? 'Panduan Setup BYOS' : 'BYOS Setup Docs'}</span>
            </a>
          )}
          {variant === 'modal' && onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label={isId ? 'Tutup panel penyimpanan' : 'Close storage modal'}
              className="p-2 rounded-lg text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-[#1E232E] cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          )}
        </div>
      </div>

      {/* Connected Storage Profiles */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
            {isId ? `Penyimpanan Tertaut (${profiles.length})` : `Connected Storage (${profiles.length})`}
          </h2>
          <span className="text-xs text-slate-500 dark:text-slate-400">
            {isId ? 'Kendali penuh berkas · Tanpa penyimpanan permanen pihak ketiga' : 'Full file ownership · Zero permanent third-party lock-in'}
          </span>
        </div>

        {profiles.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-300 dark:border-[#2A303E] p-6 text-center bg-slate-50/70 dark:bg-[#141821]">
            <Cloud className="w-7 h-7 text-slate-400 mx-auto mb-2" />
            <p className="text-sm font-medium text-slate-700 dark:text-slate-200">
              {isId ? 'Belum ada cloud storage yang ditautkan' : 'No cloud storage connected yet'}
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              {isId
                ? 'Pilih salah satu dari 13 penyedia di bawah ini untuk mulai menyimpan paket proyek .vzstudio atau hasil ekspor langsung ke penyimpanan Anda.'
                : 'Select one of the 13 providers below to save .vzstudio bundles or rendered media directly to your own storage.'}
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {profiles.map((prof) => {
              const def = BYOS_PROVIDERS.find((p) => p.id === prof.providerId);
              return (
                <div
                  key={prof.id}
                  className="rounded-xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#141821] p-4 flex flex-col justify-between gap-3"
                >
                  <div className="space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-sm text-slate-900 dark:text-white truncate">
                        {prof.label}
                      </span>
                      <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 dark:text-emerald-400 shrink-0">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        {isId ? 'Siap' : 'Ready'}
                      </span>
                    </div>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {def?.name || prof.providerId} · {prof.bucketOrFolder}
                    </p>
                    <p className="font-mono text-[11px] text-slate-600 dark:text-slate-400 truncate">
                      {prof.endpointOrAccount}
                    </p>
                  </div>
                  <div className="flex items-center justify-between pt-2 border-t border-slate-100 dark:border-[#1E232E]">
                    <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                      {new Date(prof.connectedAt).toLocaleDateString(isId ? 'id-ID' : 'en-US')}
                    </span>
                    <button
                      type="button"
                      onClick={() => onRemoveProfile(prof.id)}
                      aria-label={`Putuskan ${prof.label}`}
                      className="inline-flex items-center gap-1 text-xs text-red-600 hover:text-red-700 dark:text-red-400 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      {isId ? 'Putuskan' : 'Disconnect'}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Provider Directory + Connection Form */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-7 space-y-4">
          <div className="flex flex-wrap items-center gap-1.5 p-1 rounded-lg bg-slate-100 dark:bg-[#161A23] w-fit">
            {categories.map((cat) => (
              <button
                key={cat.id}
                type="button"
                onClick={() => setSelectedCategory(cat.id)}
                className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                  selectedCategory === cat.id
                    ? 'bg-white dark:bg-[#232938] text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {cat.label}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {filteredProviders.map((prov) => {
              const isSelected = prov.id === activeProviderId;
              return (
                <button
                  key={prov.id}
                  type="button"
                  onClick={() => {
                    setActiveProviderId(prov.id);
                    setErrorMsg(null);
                    setSuccessMsg(null);
                  }}
                  className={`text-left p-4 rounded-xl border transition-colors cursor-pointer ${
                    isSelected
                      ? 'border-[#2563EB] bg-blue-50/60 dark:bg-blue-500/10'
                      : 'border-slate-200 dark:border-[#232732] bg-white dark:bg-[#141821] hover:border-slate-300 dark:hover:border-[#32394A]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-sm text-slate-900 dark:text-white">
                      {prov.name}
                    </span>
                    {prov.category === 'self-hosted' || prov.category === 'object-storage' ? (
                      <Server className="w-4 h-4 text-slate-400 shrink-0" />
                    ) : prov.category === 'local' ? (
                      <HardDrive className="w-4 h-4 text-slate-400 shrink-0" />
                    ) : (
                      <FolderOpen className="w-4 h-4 text-slate-400 shrink-0" />
                    )}
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-400 mt-1.5 leading-relaxed">
                    {prov.description[lang]}
                  </p>
                </button>
              );
            })}
          </div>
        </div>

        {/* Connect Form */}
        <div className="lg:col-span-5 rounded-xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#141821] p-5 space-y-4">
          <div className="space-y-2">
            <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              {isId ? `Tautkan ${activeProvider.name}` : `Connect ${activeProvider.name}`}
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {activeProvider.description[lang]}
            </p>
            {onNavigate && activeProviderDocSlug && (
              <a
                href={`/docs/${activeProviderDocSlug}`}
                onClick={(e) => {
                  e.preventDefault();
                  onNavigate(`/docs/${activeProviderDocSlug}`);
                }}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-[#2563EB] dark:text-blue-400 hover:underline pt-0.5"
              >
                <BookOpen className="w-3.5 h-3.5 shrink-0" />
                <span>
                  {isId
                    ? 'Lihat panduan setup mandiri & generator CORS'
                    : 'Read self-setup guide & CORS generator'}
                </span>
                <ArrowRight className="w-3 h-3 shrink-0" />
              </a>
            )}
          </div>

          <form onSubmit={handleConnect} className="space-y-3.5">
            <div>
              <label
                htmlFor="byos-label"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
              >
                {isId ? 'Nama Profil Penyimpanan' : 'Storage Profile Label'}
              </label>
              <input
                id="byos-label"
                type="text"
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                placeholder={`${activeProvider.name} Kerja`}
                className="w-full h-10 px-3 rounded-lg border border-slate-200 dark:border-[#2A303E] bg-white dark:bg-[#0E1117] text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#2563EB]/40"
              />
            </div>

            <div>
              <label
                htmlFor="byos-endpoint"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
              >
                {activeProvider.id === 'ipfs'
                  ? 'IPFS CID / Gateway URL'
                  : activeProvider.id === 'torrent'
                  ? 'Magnet URI'
                  : isId
                  ? 'Tautan Folder / Endpoint Cloud / WebDAV / S3'
                  : 'Cloud Folder URL / WebDAV / S3 Endpoint'}
              </label>
              <input
                id="byos-endpoint"
                type="text"
                value={endpoint}
                onChange={(e) => setEndpoint(e.target.value)}
                placeholder={activeProvider.placeholderEndpoint}
                className="w-full h-10 px-3 rounded-lg border border-slate-200 dark:border-[#2A303E] bg-white dark:bg-[#0E1117] text-sm font-mono text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#2563EB]/40"
              />
            </div>

            <div>
              <label
                htmlFor="byos-folder"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
              >
                {isId ? 'Folder Proyek / Nama Bucket' : 'Project Folder / Bucket Name'}
              </label>
              <input
                id="byos-folder"
                type="text"
                value={folderName}
                onChange={(e) => setFolderName(e.target.value)}
                placeholder="/VZ-Studio"
                className="w-full h-10 px-3 rounded-lg border border-slate-200 dark:border-[#2A303E] bg-white dark:bg-[#0E1117] text-sm font-mono text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#2563EB]/40"
              />
            </div>

            {errorMsg && (
              <p role="alert" className="text-xs font-medium text-red-600 dark:text-red-400">
                {errorMsg}
              </p>
            )}

            {successMsg && (
              <p role="status" className="text-xs font-medium text-emerald-700 dark:text-emerald-400">
                {successMsg}
              </p>
            )}

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="submit"
                className="flex-1 h-10 px-4 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-sm font-semibold transition-colors inline-flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>{isId ? 'Tautkan Penyimpanan' : 'Connect Storage'}</span>
              </button>
              {activeProvider.id === 'custom-byos' && (
                <button
                  type="button"
                  onClick={() => setEndpoint('local-device')}
                  className="h-10 px-3 rounded-lg border border-slate-200 dark:border-[#2A303E] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#1E232E] whitespace-nowrap cursor-pointer"
                >
                  {isId ? 'Gunakan Perangkat Lokal' : 'Use Local Device'}
                </button>
              )}
            </div>
          </form>

          <div className="pt-3 border-t border-slate-100 dark:border-[#1E232E] flex items-start gap-2.5 text-xs text-slate-500 dark:text-slate-400">
            <ShieldCheck className="w-4 h-4 text-[#2563EB] shrink-0 mt-0.5" />
            <p className="leading-relaxed">
              {isId
                ? 'Kredensial sesi pribadi tetap berada di perangkat Anda. Hasil pratinjau sementara otomatis dibersihkan setiap 1–3 jam.'
                : 'Personal storage links stay in your browser profile. Temporary preview buffers are automatically cleared every 1–3 hours.'}
            </p>
          </div>

          <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
            <Link2 className="w-3.5 h-3.5 shrink-0" />
            <span>
              {isId
                ? 'Mendukung ekspor paket proyek portabel .vzstudio ke semua penyedia.'
                : 'Supports portable .vzstudio project bundles across all providers.'}
            </span>
          </div>
        </div>
      </section>
    </div>
  );

  if (variant === 'modal') {
    return (
      <div
        role="dialog"
        aria-modal="true"
        aria-label={isId ? 'Pengelola Penyimpanan Cloud' : 'Cloud Storage Manager'}
        className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4"
      >
        <div className="w-full max-w-5xl max-h-[90vh] overflow-y-auto rounded-2xl bg-white dark:bg-[#11141B] border border-slate-200 dark:border-[#232732] p-6 shadow-2xl">
          {content}
        </div>
      </div>
    );
  }

  return <div className="max-w-6xl mx-auto px-4 sm:px-6 py-10">{content}</div>;
};
