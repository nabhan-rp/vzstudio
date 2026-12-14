import React, { useState } from 'react';
import {
  ArrowRight,
  AudioLines,
  Cloud,
  Disc3,
  Film,
  Layers,
  Lock,
  Users,
} from 'lucide-react';
import { STUDIO_MEDIA_ASSETS, STUDIO_UI_COPY } from '../../data/studioCatalog';
import type { Language } from '../../types/converter';
import type { ConnectedByosProfile } from '../../types/studio';
import { shouldShowProductionLoginLock, type StudioFeatureId } from '../../utils/accessPolicy';
import { generateProjectSlug } from '../../utils/studioRouter';

interface StudioHubViewProps {
  lang: Language;
  byosProfiles: ConnectedByosProfile[];
  onNavigate: (path: string) => void;
  isAuthenticated?: boolean;
  onRequireFeatureLogin?: (featureId: StudioFeatureId) => void;
}

export const StudioHubView: React.FC<StudioHubViewProps> = ({
  lang,
  byosProfiles,
  onNavigate,
  isAuthenticated = false,
  onRequireFeatureLogin,
}) => {
  const isId = lang === 'id';
  const t = STUDIO_UI_COPY[lang];
  const [collabSlug, setCollabSlug] = useState('');
  const [collabStudio, setCollabStudio] = useState<'design' | 'multimedia' | 'mixer'>('design');
  const currentHostname = typeof window !== 'undefined' ? window.location.hostname : '';
  const isVoiceLocked = shouldShowProductionLoginLock({
    featureId: 'voice_stt',
    hostname: currentHostname,
    isAuthenticated,
  });
  const isByosLocked = shouldShowProductionLoginLock({
    featureId: 'byos_sync',
    hostname: currentHostname,
    isAuthenticated,
  });
  const isCollabLocked = shouldShowProductionLoginLock({
    featureId: 'collab_realtime',
    hostname: currentHostname,
    isAuthenticated,
  });

  const handleJoinCollabRoom = (e: React.FormEvent) => {
    e.preventDefault();
    if (isCollabLocked && onRequireFeatureLogin) {
      onRequireFeatureLogin('collab_realtime');
      return;
    }
    const cleaned = collabSlug
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_-]/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '');
    const targetSlug = cleaned || generateProjectSlug(collabStudio === 'multimedia' ? 'video' : collabStudio === 'mixer' ? 'mix' : 'design');
    onNavigate(`/${collabStudio}/${targetSlug}`);
  };

  const studioModules = [
    {
      id: 'multimedia',
      title: isId ? 'Studio Multimedia' : 'Multimedia Studio',
      subtitle: isId ? 'Video & Audio Multi-Track' : 'Multi-Track Video & Audio',
      description: isId
        ? 'Sunting video berlapis, potong klip presisi pada timeline, tambah teks judul, atur transisi, color grading, dan ekspor langsung ke perangkat atau siapkan publikasi VZ Video.'
        : 'Edit layered videos, split clips precisely on the timeline, add motion titles, apply color grades, and export locally or prepare VZ Video publishing.',
      cta: isId ? 'Buka Editor Video' : 'Open Video Editor',
      path: `/multimedia/${generateProjectSlug('video')}`,
      image: STUDIO_MEDIA_ASSETS.bromoDawn,
      imageAlt: 'Pratinjau Studio Multimedia VZ Studio',
      icon: Film,
    },
    {
      id: 'design',
      title: isId ? 'Studio Desain & Foto' : 'Design & Photo Studio',
      subtitle: isId ? 'Kanvas Grafis & Sunting Foto' : 'Graphic Canvas & Photo Editor',
      description: isId
        ? 'Susun poster, feed media sosial, dan koreksi warna foto berlapis seperti perpaduan editor foto dan desain grafis modern. Ekspor PNG, WebP, JPG, SVG, PDF, atau publikasikan ke VZ Photo.'
        : 'Compose posters, social graphics, and layered photo color adjustments in one responsive canvas. Export PNG, WebP, JPG, SVG, PDF, or publish to VZ Photo.',
      cta: isId ? 'Buka Kanvas Desain' : 'Open Design Canvas',
      path: `/design/${generateProjectSlug('design')}`,
      image: STUDIO_MEDIA_ASSETS.archBrutalist,
      imageAlt: 'Pratinjau Studio Desain & Foto VZ Studio',
      icon: Layers,
    },
    {
      id: 'mixer',
      title: isId ? 'Studio Mixer & DJ' : 'Audio Mixer & DJ Studio',
      subtitle: isId ? 'Dual-Deck Remix & Sampler' : 'Dual-Deck Remix & Sampler',
      description: isId
        ? 'Kendalikan dua deck audio sekaligus dengan jog wheel, pengatur tempo BPM, EQ 3-band, filter, crossfader mulus, 8 pad sampler langsung, dan perekam hasil remix ke berkas WAV.'
        : 'Control two live audio decks with jog wheels, BPM pitch sliders, 3-band EQ, sweep filter, smooth crossfader, 8 performance sampler pads, and direct WAV mix recording.',
      cta: isId ? 'Buka Meja Mixer' : 'Open DJ Mixer',
      path: `/mixer/${generateProjectSlug('mix')}`,
      image: STUDIO_MEDIA_ASSETS.vinylTurntable,
      imageAlt: 'Pratinjau Studio Mixer Audio VZ Studio',
      icon: Disc3,
    },
    {
      id: 'voice',
      title: isId ? 'Studio Suara & CC' : 'Voice & CC Studio',
      subtitle: isId ? 'Transkripsi, Subtitle & Sulih Suara' : 'STT, Subtitles & Auto-Dubbing',
      description: isId
        ? 'Transkripsi audio otomatis, buat subtitle/CC SRT & VTT, ubah teks ke suara multi-bahasa, hingga sulih suara cerdas yang menjaga musik latar tetap jernih.'
        : 'Transcribe audio automatically, edit SRT/VTT captions, generate multi-language voice-overs, and run smart dubbing while preserving background music.',
      cta: isId ? 'Buka Studio Suara' : 'Open Voice Studio',
      path: `/voice/${generateProjectSlug('voice')}`,
      image: STUDIO_MEDIA_ASSETS.culinaryCoffee,
      imageAlt: 'Pratinjau Studio Suara & CC VZ Studio',
      icon: AudioLines,
    },
  ];

  const templates = [
    {
      title: isId ? 'Kampanye Lanskap 16:9' : '16:9 Landscape Campaign',
      meta: isId ? 'Desain · 1280 × 720 px' : 'Design · 1280 × 720 px',
      image: STUDIO_MEDIA_ASSETS.bromoDawn,
      path: '/design/kampanye-nusantara',
    },
    {
      title: isId ? 'Poster Pameran Arsitektur' : 'Architecture Exhibition Poster',
      meta: isId ? 'Desain · 1200 × 1600 px' : 'Design · 1200 × 1600 px',
      image: STUDIO_MEDIA_ASSETS.archBrutalist,
      path: '/design/poster-arch',
    },
    {
      title: isId ? 'Reels Sorotan Editorial' : 'Editorial Highlight Reel',
      meta: isId ? 'Multimedia · 3 Track · 30 FPS' : 'Multimedia · 3 Tracks · 30 FPS',
      image: STUDIO_MEDIA_ASSETS.culinaryCoffee,
      path: '/multimedia/sorotan-editorial',
    },
    {
      title: isId ? 'Sesi Remix Lo-Fi & House' : 'Lo-Fi & House Remix Set',
      meta: isId ? 'Mixer · 2 Deck · 120 BPM' : 'Mixer · 2 Decks · 120 BPM',
      image: STUDIO_MEDIA_ASSETS.vinylTurntable,
      path: '/mixer/sesi-malam',
    },
  ];

  return (
    <div className="max-w-[1360px] mx-auto px-4 sm:px-6 lg:px-8 py-10 sm:py-14 space-y-16">
      {/* Hero Split — Strict 2-column balanced layout */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-stretch">
        <div className="lg:col-span-6 flex flex-col justify-center space-y-5">
          <p className="text-sm font-medium text-[#2563EB] dark:text-blue-400">
            studio.vz.gay · {isId ? 'Ekosistem Kreatif VZ' : 'VZ Creative Suite'}
          </p>
          <h1 className="font-display text-3xl sm:text-5xl font-bold tracking-tight text-slate-900 dark:text-white leading-[1.12] text-balance">
            {t.hubHeroTitle}
          </h1>
          <p className="text-base text-slate-600 dark:text-slate-400 leading-relaxed max-w-xl">
            {t.hubHeroSubtitle}
          </p>
          <div className="flex flex-wrap items-center gap-3 pt-2">
            <button
              type="button"
              onClick={() => onNavigate(`/design/${generateProjectSlug('design')}`)}
              className="h-11 px-5 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-sm font-semibold transition-colors inline-flex items-center gap-2 whitespace-nowrap cursor-pointer"
            >
              <span>{t.hubPrimaryCta}</span>
              <ArrowRight className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => {
                if (isByosLocked && onRequireFeatureLogin) {
                  onRequireFeatureLogin('byos_sync');
                  return;
                }
                onNavigate('/storage');
              }}
              className="h-11 px-5 rounded-lg border border-slate-200 dark:border-[#2A303E] bg-white dark:bg-[#151923] hover:bg-slate-50 dark:hover:bg-[#1E2433] text-slate-800 dark:text-slate-100 text-sm font-semibold transition-colors inline-flex items-center gap-2 whitespace-nowrap cursor-pointer"
            >
              <Cloud className="w-4 h-4 text-[#2563EB] dark:text-blue-400" />
              <span>{t.hubSecondaryCta}</span>
              {isByosLocked && <Lock className="w-3.5 h-3.5 opacity-70" />}
            </button>
          </div>
        </div>

        <div className="lg:col-span-6">
          <div className="relative h-[340px] sm:h-[420px] lg:h-[460px] rounded-2xl overflow-hidden border border-slate-200 dark:border-[#232732] bg-slate-900">
            <img
              src={STUDIO_MEDIA_ASSETS.streetRain}
              alt={isId ? 'Karya fotografi visual VZ Studio' : 'VZ Studio visual showcase'}
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-slate-950/85 via-slate-950/25 to-transparent flex flex-col justify-end p-6">
              <p className="text-xs font-mono text-blue-300">
                {isId ? 'Kanvas Berlapis · Timeline Video · Dual-Deck Audio' : 'Layered Canvas · Video Timeline · Dual-Deck Audio'}
              </p>
              <p className="font-display text-xl font-semibold text-white mt-1">
                {isId
                  ? 'Bekerja bersama tim secara langsung tanpa memasang perangkat lunak berat.'
                  : 'Collaborate live with your team without installing heavy desktop apps.'}
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Full-width Studio Modules Row (3 Flagship Workspaces) */}
      <section className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2 border-b border-slate-200 dark:border-[#232732] pb-4">
          <div>
            <h2 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
              {isId ? 'Pilih Ruang Kerja Studio' : 'Choose Your Creative Studio'}
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
              {isId
                ? 'Setiap studio memiliki tautan proyek unik agar tim Anda dapat berkolaborasi bersama.'
                : 'Each studio generates a shareable project link for real-time team collaboration.'}
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-6">
          {studioModules.map((mod) => {
            const Icon = mod.icon;
            return (
              <article
                key={mod.id}
                className="group rounded-2xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#13161C] overflow-hidden flex flex-col transition-colors hover:border-slate-300 dark:hover:border-[#32394A]"
              >
                <div className="aspect-[16/10] bg-slate-900 overflow-hidden">
                  <img
                    src={mod.image}
                    alt={mod.imageAlt}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                  />
                </div>
                <div className="p-6 flex-1 flex flex-col justify-between gap-5">
                  <div className="space-y-2.5">
                    <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                      <Icon className="w-4 h-4 text-[#2563EB] dark:text-blue-400 shrink-0" />
                      <span>{mod.subtitle}</span>
                    </div>
                    <h3 className="font-display text-xl font-bold text-slate-900 dark:text-white">
                      {mod.title}
                    </h3>
                    <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                      {mod.description}
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() => onNavigate(mod.path)}
                    className="w-full h-10 px-4 rounded-lg bg-slate-900 hover:bg-[#2563EB] dark:bg-[#1E2432] dark:hover:bg-[#2563EB] text-white text-sm font-semibold transition-colors inline-flex items-center justify-center gap-2 cursor-pointer"
                  >
                    {mod.id === 'voice' && isVoiceLocked && <Lock className="w-3.5 h-3.5 opacity-80" />}
                    <span>{mod.cta}</span>
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      </section>

      {/* Collaborative Room Launcher + Connected BYOS Strip */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <form
          onSubmit={handleJoinCollabRoom}
          className="lg:col-span-7 rounded-2xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#13161C] p-6 space-y-4"
        >
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
            <Users className="w-4 h-4 text-[#2563EB] dark:text-blue-400" />
            <span>{isId ? 'Buka atau Gabung Ruang Kolaborasi' : 'Open or Join Collaborative Room'}</span>
          </div>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            {isId
              ? 'Masukkan nama slug proyek untuk membuka ruang kerja bersama tim secara langsung.'
              : 'Enter a project slug to open a shared live studio room with your collaborators.'}
          </p>
          <div className="flex flex-col sm:flex-row gap-2.5">
            <select
              aria-label={isId ? 'Pilih jenis studio' : 'Select studio type'}
              value={collabStudio}
              onChange={(e) => setCollabStudio(e.target.value as 'design' | 'multimedia' | 'mixer')}
              className="h-10 px-3 rounded-lg border border-slate-200 dark:border-[#2A303E] bg-white dark:bg-[#0E1117] text-sm text-slate-800 dark:text-slate-100"
            >
              <option value="design">{isId ? 'Desain' : 'Design'}</option>
              <option value="multimedia">{isId ? 'Multimedia' : 'Multimedia'}</option>
              <option value="mixer">{isId ? 'Mixer Audio' : 'Audio Mixer'}</option>
            </select>
            <input
              type="text"
              value={collabSlug}
              onChange={(e) => setCollabSlug(e.target.value)}
              placeholder={isId ? 'contoh: kampanye-ramadan-2026' : 'e.g. spring-campaign-2026'}
              className="flex-1 h-10 px-3 rounded-lg border border-slate-200 dark:border-[#2A303E] bg-white dark:bg-[#0E1117] text-sm font-mono text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#2563EB]/40"
            />
            <button
              type="submit"
              className="h-10 px-4 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-sm font-semibold transition-colors inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              {isCollabLocked && <Lock className="w-3.5 h-3.5 opacity-85" />}
              <span>{isId ? 'Masuk Ruang' : 'Enter Room'}</span>
            </button>
          </div>
        </form>

        <div className="lg:col-span-5 rounded-2xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#13161C] p-6 flex flex-col justify-between gap-4">
          <div className="space-y-2">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
              <Cloud className="w-4 h-4 text-[#2563EB] dark:text-blue-400" />
              <span>{isId ? 'Penyimpanan Cloud Pribadi (BYOS)' : 'Your Own Cloud Storage (BYOS)'}</span>
            </div>
            <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
              {isId
                ? `${byosProfiles.length} penyimpanan tertaut · Mendukung Google Drive, OneDrive, Dropbox, Box, Yandex Disk, pCloud, MEGA, Sync, Nextcloud (Self-Hosted), S3, IPFS & Magnet.`
                : `${byosProfiles.length} storage linked · Supports Google Drive, OneDrive, Dropbox, Box, Yandex Disk, pCloud, MEGA, Sync, Nextcloud (Self-Hosted), S3, IPFS & Magnet.`}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                if (isByosLocked && onRequireFeatureLogin) {
                  onRequireFeatureLogin('byos_sync');
                  return;
                }
                onNavigate('/storage');
              }}
              className="flex-1 h-10 px-4 rounded-lg border border-slate-200 dark:border-[#2A303E] hover:bg-slate-50 dark:hover:bg-[#1E2432] text-sm font-semibold text-slate-800 dark:text-slate-100 transition-colors inline-flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer"
            >
              {isByosLocked && <Lock className="w-3.5 h-3.5 opacity-70" />}
              <span>{isId ? 'Kelola Penyimpanan Cloud' : 'Manage Cloud Storage'}</span>
              <ArrowRight className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => onNavigate('/docs')}
              className="h-10 px-3.5 rounded-lg border border-slate-200 dark:border-[#2A303E] hover:border-[#2563EB] text-xs font-semibold text-[#2563EB] dark:text-blue-400 transition-colors whitespace-nowrap cursor-pointer"
            >
              {isId ? 'Panduan Setup' : 'Setup Docs'}
            </button>
          </div>
        </div>
      </section>

      {/* Starter Templates Grid */}
      <section className="space-y-5">
        <div className="flex items-center justify-between border-b border-slate-200 dark:border-[#232732] pb-3">
          <h2 className="font-display text-xl font-bold text-slate-900 dark:text-white">
            {isId ? 'Templat Siap Pakai' : 'Quick-Start Templates'}
          </h2>
          <span className="text-xs text-slate-500 dark:text-slate-400">
            {isId ? 'Klik untuk langsung menyunting' : 'Click to edit immediately'}
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
          {templates.map((tpl) => (
            <button
              key={tpl.path}
              type="button"
              onClick={() => onNavigate(tpl.path)}
              className="group text-left rounded-xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#13161C] overflow-hidden hover:border-[#2563EB] transition-colors cursor-pointer"
            >
              <div className="aspect-[4/3] bg-slate-900 overflow-hidden">
                <img
                  src={tpl.image}
                  alt={tpl.title}
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-105"
                />
              </div>
              <div className="p-4 space-y-1">
                <p className="font-semibold text-sm text-slate-900 dark:text-white truncate">
                  {tpl.title}
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 font-mono">
                  {tpl.meta}
                </p>
              </div>
            </button>
          ))}
        </div>
      </section>

      {/* Clean VZ Ecosystem Footer */}
      <footer className="pt-8 border-t border-slate-200 dark:border-[#232732] flex flex-col sm:flex-row sm:items-center justify-between gap-4 text-xs text-slate-500 dark:text-slate-400">
        <div className="space-y-1">
          <p className="font-semibold text-slate-700 dark:text-slate-300">
            VZ Studio · studio.vz.gay
          </p>
          <p>
            PT Galeri Langkah Bahagia Yuwana (galbay) ·{' '}
            {isId ? 'Pratinjau render sementara otomatis terhapus dalam 1–3 jam.' : 'Temporary render previews auto-delete in 1–3 hours.'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-4">
          <a
            href="/docs"
            onClick={(e) => {
              e.preventDefault();
              onNavigate('/docs');
            }}
            className="hover:text-[#2563EB] dark:hover:text-blue-400 transition-colors font-medium text-slate-700 dark:text-slate-300"
          >
            {isId ? 'Panduan BYOS (/docs)' : 'BYOS Docs (/docs)'}
          </a>
          <a
            href="/docs/cors-generator"
            onClick={(e) => {
              e.preventDefault();
              onNavigate('/docs/cors-generator');
            }}
            className="hover:text-[#2563EB] dark:hover:text-blue-400 transition-colors"
          >
            {isId ? 'Generator CORS' : 'CORS Generator'}
          </a>
          <a
            href="/photo"
            onClick={(e) => {
              e.preventDefault();
              onNavigate('/photo');
            }}
            className="hover:text-[#2563EB] dark:hover:text-blue-400 transition-colors"
          >
            VZ Photo (photo.vz.gay)
          </a>
          <a
            href="https://www.vz.gay"
            target="_blank"
            rel="noopener noreferrer"
            className="hover:text-[#2563EB] dark:hover:text-blue-400 transition-colors"
          >
            vz.gay
          </a>
          <a
            href="https://desk.vz.gay"
            target="_blank"
            rel="noopener noreferrer"
            className="hover:text-[#2563EB] dark:hover:text-blue-400 transition-colors"
          >
            VZ Desk
          </a>
          <a
            href="https://convert.vz.gay"
            target="_blank"
            rel="noopener noreferrer"
            className="hover:text-[#2563EB] dark:hover:text-blue-400 transition-colors"
          >
            VZ Convert
          </a>
        </div>
      </footer>
    </div>
  );
};
