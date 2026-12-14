/**
 * VZ Media Studio & VZ Photo — Centralized Access-Level Policy & Smart Detection Engine
 *
 * Pure module (zero browser/Node-only dependencies) shared identically across:
 * - React frontend (UI lock indicators, Login VZ prompts, Managed Turnstile routing)
 * - Cloudflare Workers (`studioWorkerRuntime`, `studioVoiceWorker`, `studioPhotoWorker`, `studioCollabWorker`)
 * - Local Express backend (`studioServerRoutes`, `studioVoiceExpressRoutes`)
 * - Unit tests (`node:test`)
 *
 * Core Rules:
 * 1. Local / Sandbox / Preview environments (`localhost`, `127.0.0.1`, `*.run.app`, `*.aistudio.*`,
 *    `*.pages.dev`, `*.workers.dev`) stay 100% OPEN without OIDC login or Turnstile blocks.
 * 2. Production (`*.vz.gay`) enforces strict Access Levels:
 *    - Level 0 (`public_offline`): Design Canvas, Multimedia local editor & export, Audio Mixer & WebDJ
 *      (100% local on-demand playback, zero R2 audio upload, full PWA offline support), VZ Photo Explore.
 *    - Level 1 (`public_turnstile`): Public server endpoints protected by Cloudflare Turnstile Managed + IP rate limit.
 *    - Level 2 (`authenticated`): Voice AI (STT/Translate/TTS/Dubbing/Burn-In), Mixer Voice Drop AI,
 *      Cloud Autosave `.vzstudio` & Version History, BYOS Cloud Sync, VZ Photo Upload & Boards,
 *      Real-Time Collaboration, VZ Video Handoff, Temp Media Upload — requires verified Akun VZ login
 *      + per-account daily AI quota + Smart Turnstile routing & burst escalation.
 *    - Level 3 (`admin`): Verified Admin only.
 * 3. Internal Cloudflare Worker-to-Worker Service Bindings bypass Turnstile securely via
 *    verified internal secret / `.internal` binding (never via insecure wildcard Origin allowlists).
 */

export type AccessLevel = 'public_offline' | 'public_turnstile' | 'authenticated' | 'admin';

export type TurnstilePromptMode = 'none' | 'managed_auto' | 'managed_explicit';

export type StudioFeatureId =
  | 'design_local'
  | 'multimedia_local'
  | 'mixer_webdj_local'
  | 'photo_explore'
  | 'photo_search'
  | 'voice_stt'
  | 'voice_translate'
  | 'voice_tts'
  | 'voice_burn'
  | 'mixer_voice_drop'
  | 'cloud_autosave'
  | 'byos_sync'
  | 'collab_realtime'
  | 'photo_upload'
  | 'photo_boards_write'
  | 'video_handoff'
  | 'media_temp_upload'
  | 'admin_panel';

export interface StudioFeaturePolicy {
  id: StudioFeatureId;
  level: AccessLevel;
  turnstileAction: string;
  turnstileMode: TurnstilePromptMode;
  offlineCapable: boolean;
  aiQuotaWeight: number;
  labelId: string;
  labelEn: string;
  descriptionId: string;
  descriptionEn: string;
}

/** Public Cloudflare Turnstile Client Site Key shared from `nabhan-rp/vzsupport` (Managed by Cloudflare) */
export const VZ_DEFAULT_TURNSTILE_SITE_KEY = '0x4AAAAAAGWaOorjmzmCqhEP';

/** Default expected hostnames for Cloudflare Turnstile `siteverify` hostname matching (4 web hosts + headless media) */
export const VZ_DEFAULT_TURNSTILE_EXPECTED_HOSTNAMES =
  'studio.vz.gay,studios.vz.gay,photo.vz.gay,photos.vz.gay,media.vz.gay,vz.gay';

/** Production subdomains where Access Levels & Turnstile Smart Routing are enforced */
export const VZ_PRODUCTION_HOSTNAMES = new Set<string>([
  'vz.gay',
  'studio.vz.gay',
  'studios.vz.gay',
  'photo.vz.gay',
  'photos.vz.gay',
  'media.vz.gay',
]);

/** Burst threshold within a 60-second window that escalates any request to an explicit Managed Turnstile check */
export const SMART_BURST_ESCALATION_THRESHOLD = 8;

/** Default per-account daily AI credit quota in production */
export const DEFAULT_DAILY_AI_QUOTA_CREDITS = 120;

/** Default per-IP requests/minute limit for public endpoints in production */
export const DEFAULT_PUBLIC_IP_RPM_LIMIT = 30;

/** Default per-account requests/minute limit for authenticated mutations in production */
export const DEFAULT_AUTH_USER_RPM_LIMIT = 60;

export const STUDIO_FEATURE_POLICIES: Record<StudioFeatureId, StudioFeaturePolicy> = {
  design_local: {
    id: 'design_local',
    level: 'public_offline',
    turnstileAction: 'studio-public',
    turnstileMode: 'none',
    offlineCapable: true,
    aiQuotaWeight: 0,
    labelId: 'Studio Desain & Foto Lokal',
    labelEn: 'Local Design & Photo Studio',
    descriptionId: 'Sunting kanvas desain dan ekspor gambar langsung di browser, termasuk saat offline.',
    descriptionEn: 'Edit design canvases and export images directly in your browser, even offline.',
  },
  multimedia_local: {
    id: 'multimedia_local',
    level: 'public_offline',
    turnstileAction: 'studio-public',
    turnstileMode: 'none',
    offlineCapable: true,
    aiQuotaWeight: 0,
    labelId: 'Studio Multimedia Lokal',
    labelEn: 'Local Multimedia Studio',
    descriptionId: 'Sunting timeline video multi-track dan ekspor lokal langsung di perangkat Anda.',
    descriptionEn: 'Edit multi-track video timelines and export locally on your device.',
  },
  mixer_webdj_local: {
    id: 'mixer_webdj_local',
    level: 'public_offline',
    turnstileAction: 'studio-public',
    turnstileMode: 'none',
    offlineCapable: true,
    aiQuotaWeight: 0,
    labelId: 'Audio Mixer & WebDJ Lokal',
    labelEn: 'Local Audio Mixer & WebDJ',
    descriptionId: 'Putar dan remix berkas audio langsung dari perangkat tanpa unggah ke server, tersedia penuh secara offline.',
    descriptionEn: 'Play and remix local audio directly on-device with zero upload latency, fully available offline.',
  },
  photo_explore: {
    id: 'photo_explore',
    level: 'public_offline',
    turnstileAction: 'photo-public',
    turnstileMode: 'none',
    offlineCapable: true,
    aiQuotaWeight: 0,
    labelId: 'Jelajah Galeri VZ Photo',
    labelEn: 'Explore VZ Photo Gallery',
    descriptionId: 'Telusuri inspirasi visual dan galeri publik VZ Photo tanpa perlu masuk.',
    descriptionEn: 'Browse public visual inspiration and galleries on VZ Photo without signing in.',
  },
  photo_search: {
    id: 'photo_search',
    level: 'public_turnstile',
    turnstileAction: 'photo-search',
    turnstileMode: 'managed_auto',
    offlineCapable: false,
    aiQuotaWeight: 0,
    labelId: 'Pencarian Foto Web',
    labelEn: 'Web Photo Search',
    descriptionId: 'Cari referensi visual dari sumber terbuka dengan perlindungan anti-spam otomatis.',
    descriptionEn: 'Search open visual references with automatic anti-spam protection.',
  },
  voice_stt: {
    id: 'voice_stt',
    level: 'authenticated',
    turnstileAction: 'voice-transcribe',
    turnstileMode: 'managed_explicit',
    offlineCapable: false,
    aiQuotaWeight: 3,
    labelId: 'Transkripsi Suara Otomatis',
    labelEn: 'Automatic Speech Transcription',
    descriptionId: 'Masuk dengan Akun VZ untuk mengubah rekaman audio/video menjadi teks dan subtitle multi-bahasa.',
    descriptionEn: 'Sign in with your VZ Account to transcribe audio/video into multi-language text and captions.',
  },
  voice_translate: {
    id: 'voice_translate',
    level: 'authenticated',
    turnstileAction: 'voice-translate',
    turnstileMode: 'managed_auto',
    offlineCapable: false,
    aiQuotaWeight: 1,
    labelId: 'Terjemahan Subtitle Cerdas',
    labelEn: 'Smart Subtitle Translation',
    descriptionId: 'Masuk dengan Akun VZ untuk menerjemahkan subtitle ke puluhan bahasa secara otomatis.',
    descriptionEn: 'Sign in with your VZ Account to automatically translate subtitles into dozens of languages.',
  },
  voice_tts: {
    id: 'voice_tts',
    level: 'authenticated',
    turnstileAction: 'voice-tts',
    turnstileMode: 'managed_explicit',
    offlineCapable: false,
    aiQuotaWeight: 1,
    labelId: 'Ubah Teks ke Suara & Sulih Suara',
    labelEn: 'Text-to-Voice & Auto-Dubbing',
    descriptionId: 'Masuk dengan Akun VZ untuk membuat narasi suara neural dan sulih suara multi-pembicara.',
    descriptionEn: 'Sign in with your VZ Account to generate neural voice-overs and multi-speaker dubbing.',
  },
  voice_burn: {
    id: 'voice_burn',
    level: 'authenticated',
    turnstileAction: 'voice-burn',
    turnstileMode: 'managed_explicit',
    offlineCapable: false,
    aiQuotaWeight: 4,
    labelId: 'Render Hardsub Video',
    labelEn: 'Burn-In Video Subtitles',
    descriptionId: 'Masuk dengan Akun VZ untuk menanamkan subtitle langsung ke video dan menggabungkan trek sulih suara.',
    descriptionEn: 'Sign in with your VZ Account to burn subtitles directly into video and mix dubbed audio.',
  },
  mixer_voice_drop: {
    id: 'mixer_voice_drop',
    level: 'authenticated',
    turnstileAction: 'voice-tts',
    turnstileMode: 'managed_explicit',
    offlineCapable: false,
    aiQuotaWeight: 1,
    labelId: 'Voice Drop AI untuk Deck DJ',
    labelEn: 'AI Voice Drop for DJ Decks',
    descriptionId: 'Masuk dengan Akun VZ untuk membuat jingle vokal instan ke Deck A atau Deck B. Semua fitur mixer & audio lokal tetap terbuka tanpa login.',
    descriptionEn: 'Sign in with your VZ Account to generate vocal drops into Deck A or B. Local mixer and audio playback stay open without signing in.',
  },
  cloud_autosave: {
    id: 'cloud_autosave',
    level: 'authenticated',
    turnstileAction: 'studio-autosave',
    turnstileMode: 'managed_auto',
    offlineCapable: false,
    aiQuotaWeight: 0,
    labelId: 'Simpan Cloud & Riwayat Versi',
    labelEn: 'Cloud Save & Version History',
    descriptionId: 'Masuk dengan Akun VZ untuk menyimpan proyek secara otomatis ke cloud dan memulihkan riwayat versi lintas perangkat.',
    descriptionEn: 'Sign in with your VZ Account to automatically save projects to cloud and restore version history across devices.',
  },
  byos_sync: {
    id: 'byos_sync',
    level: 'authenticated',
    turnstileAction: 'studio-byos',
    turnstileMode: 'managed_auto',
    offlineCapable: false,
    aiQuotaWeight: 0,
    labelId: 'Sinkronisasi Penyimpanan Pribadi',
    labelEn: 'Personal Cloud Storage Sync',
    descriptionId: 'Masuk dengan Akun VZ untuk menghubungkan dan menyinkronkan profil penyimpanan cloud pribadi Anda.',
    descriptionEn: 'Sign in with your VZ Account to connect and sync your personal cloud storage profiles.',
  },
  collab_realtime: {
    id: 'collab_realtime',
    level: 'authenticated',
    turnstileAction: 'studio-collab',
    turnstileMode: 'managed_auto',
    offlineCapable: false,
    aiQuotaWeight: 0,
    labelId: 'Kolaborasi Real-Time & Komentar',
    labelEn: 'Real-Time Collaboration & Comments',
    descriptionId: 'Masuk dengan Akun VZ untuk membuat ruang kolaborasi tim, berbagi tautan edit, dan menulis komentar langsung.',
    descriptionEn: 'Sign in with your VZ Account to create team collaboration rooms, share editing links, and post live comments.',
  },
  photo_upload: {
    id: 'photo_upload',
    level: 'authenticated',
    turnstileAction: 'photo-upload',
    turnstileMode: 'managed_explicit',
    offlineCapable: false,
    aiQuotaWeight: 0,
    labelId: 'Unggah & Publikasi ke VZ Photo',
    labelEn: 'Upload & Publish to VZ Photo',
    descriptionId: 'Masuk dengan Akun VZ untuk mengunggah gambar, mendapatkan tautan langsung, dan mempublikasikan karya ke VZ Photo.',
    descriptionEn: 'Sign in with your VZ Account to upload images, get direct links, and publish creations to VZ Photo.',
  },
  photo_boards_write: {
    id: 'photo_boards_write',
    level: 'authenticated',
    turnstileAction: 'photo-board',
    turnstileMode: 'managed_auto',
    offlineCapable: false,
    aiQuotaWeight: 0,
    labelId: 'Kelola Papan Inspirasi & Pin',
    labelEn: 'Manage Inspiration Boards & Pins',
    descriptionId: 'Masuk dengan Akun VZ untuk membuat papan koleksi, menyimpan pin, dan menyunting detail foto.',
    descriptionEn: 'Sign in with your VZ Account to create boards, save pins, and edit photo details.',
  },
  video_handoff: {
    id: 'video_handoff',
    level: 'authenticated',
    turnstileAction: 'video-handoff',
    turnstileMode: 'managed_explicit',
    offlineCapable: false,
    aiQuotaWeight: 0,
    labelId: 'Kirim & Publikasi ke VZ Video',
    labelEn: 'Send & Publish to VZ Video',
    descriptionId: 'Masuk dengan Akun VZ untuk menyiapkan dan mengirim paket video siap tayang ke VZ Video.',
    descriptionEn: 'Sign in with your VZ Account to prepare and publish video packages to VZ Video.',
  },
  media_temp_upload: {
    id: 'media_temp_upload',
    level: 'authenticated',
    turnstileAction: 'media-upload',
    turnstileMode: 'managed_explicit',
    offlineCapable: false,
    aiQuotaWeight: 0,
    labelId: 'Tautan Pratinjau Media Sementara',
    labelEn: 'Temporary Media Preview Link',
    descriptionId: 'Masuk dengan Akun VZ untuk membuat tautan pratinjau media sementara yang aman.',
    descriptionEn: 'Sign in with your VZ Account to generate secure temporary media preview links.',
  },
  admin_panel: {
    id: 'admin_panel',
    level: 'admin',
    turnstileAction: 'admin-action',
    turnstileMode: 'none',
    offlineCapable: false,
    aiQuotaWeight: 0,
    labelId: 'Akses Administrator',
    labelEn: 'Administrator Access',
    descriptionId: 'Fitur ini hanya tersedia bagi akun administrator ekosistem VZ.',
    descriptionEn: 'This feature is restricted to VZ ecosystem administrator accounts.',
  },
};

export function normalizeHostname(raw: string | null | undefined): string {
  if (!raw) return '';
  return raw
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/\/.*$/, '')
    .replace(/:\d+$/, '')
    .replace(/^\[|\]$/g, '');
}

/**
 * Returns `true` for local development, sandbox, and preview hosts where
 * OIDC (`accounts.vz.gay`) and production Turnstile secrets are intentionally not connected.
 */
export function isOpenNonProductionHost(rawHostname: string | null | undefined): boolean {
  const host = normalizeHostname(rawHostname);
  if (!host) return true;
  if (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '0.0.0.0' ||
    host === '::1' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.run.app') ||
    host.endsWith('.aistudio.google.com') ||
    host.endsWith('.googleusercontent.com') ||
    host.endsWith('.pages.dev') ||
    host.endsWith('.workers.dev')
  ) {
    return true;
  }
  return false;
}

/**
 * Determines whether Production Access Levels & Cloudflare Turnstile Smart Routing
 * MUST be enforced for the current hostname.
 * - Strictly `true` on production `*.vz.gay` hosts (`studio.vz.gay`, `multimedia.vz.gay`,
 *   `design.vz.gay`, `mixer.vz.gay`, `media.vz.gay`, `photo.vz.gay`, `photos.vz.gay`, `vz.gay`).
 * - Strictly `false` on local, sandbox, and preview hosts (`localhost`, `127.0.0.1`,
 *   `*.run.app`, `*.aistudio.*`, `*.pages.dev`, `*.workers.dev`).
 */
export function isProductionAccessEnforced(
  rawHostname: string | null | undefined,
  explicitMode?: 'auto' | 'production' | 'open'
): boolean {
  if (explicitMode === 'open') return false;
  if (explicitMode === 'production') return true;
  const host = normalizeHostname(rawHostname);
  if (!host || isOpenNonProductionHost(host)) {
    return false;
  }
  return VZ_PRODUCTION_HOSTNAMES.has(host) || host.endsWith('.vz.gay');
}

export interface AccessEvaluationInput {
  featureId: StudioFeatureId;
  hostname?: string | null;
  explicitMode?: 'auto' | 'production' | 'open';
  isAuthenticated?: boolean;
  isAdmin?: boolean;
  isOnline?: boolean;
  hasRecentTurnstilePass?: boolean;
  recentRequestBurstCount?: number;
  isInternalServiceBinding?: boolean;
}

export type AccessDecisionReason =
  | 'service_binding_bypass'
  | 'open_non_production'
  | 'offline_pwa_local'
  | 'offline_requires_network'
  | 'public_allowed'
  | 'authenticated_allowed'
  | 'login_required'
  | 'admin_required';

export interface AccessEvaluationResult {
  allowed: boolean;
  enforcedProduction: boolean;
  requiresLogin: boolean;
  requiresAdmin: boolean;
  turnstilePrompt: TurnstilePromptMode;
  turnstileAction: string;
  escalatedByBurst: boolean;
  offlineBlocked: boolean;
  reason: AccessDecisionReason;
  policy: StudioFeaturePolicy;
}

/**
 * Evaluates Access Level + Offline PWA + Smart Turnstile Routing & Burst Detection
 * deterministically for any Studio or Photo feature.
 */
export function evaluateFeatureAccess(input: AccessEvaluationInput): AccessEvaluationResult {
  const policy = STUDIO_FEATURE_POLICIES[input.featureId];
  const isOnline = input.isOnline !== false;
  const isAuthenticated = Boolean(input.isAuthenticated);
  const isAdmin = Boolean(input.isAdmin);
  const burstCount = Math.max(0, Number(input.recentRequestBurstCount || 0));

  // 1. Trusted Cloudflare Worker-to-Worker Service Binding bypasses Turnstile & public gate
  if (input.isInternalServiceBinding) {
    return {
      allowed: true,
      enforcedProduction: true,
      requiresLogin: false,
      requiresAdmin: false,
      turnstilePrompt: 'none',
      turnstileAction: policy.turnstileAction,
      escalatedByBurst: false,
      offlineBlocked: false,
      reason: 'service_binding_bypass',
      policy,
    };
  }

  // 2. Offline PWA awareness — local editors & Audio Mixer/WebDJ NEVER block offline
  if (!isOnline) {
    if (policy.offlineCapable) {
      return {
        allowed: true,
        enforcedProduction: isProductionAccessEnforced(input.hostname, input.explicitMode),
        requiresLogin: false,
        requiresAdmin: false,
        turnstilePrompt: 'none',
        turnstileAction: policy.turnstileAction,
        escalatedByBurst: false,
        offlineBlocked: false,
        reason: 'offline_pwa_local',
        policy,
      };
    }
    return {
      allowed: false,
      enforcedProduction: isProductionAccessEnforced(input.hostname, input.explicitMode),
      requiresLogin: false,
      requiresAdmin: false,
      turnstilePrompt: 'none',
      turnstileAction: policy.turnstileAction,
      escalatedByBurst: false,
      offlineBlocked: true,
      reason: 'offline_requires_network',
      policy,
    };
  }

  const enforcedProduction = isProductionAccessEnforced(input.hostname, input.explicitMode);

  // 3. Local / Sandbox / Preview stays 100% open without login or Turnstile friction
  if (!enforcedProduction) {
    return {
      allowed: true,
      enforcedProduction: false,
      requiresLogin: false,
      requiresAdmin: false,
      turnstilePrompt: 'none',
      turnstileAction: policy.turnstileAction,
      escalatedByBurst: false,
      offlineBlocked: false,
      reason: 'open_non_production',
      policy,
    };
  }

  // 4. Production Access Level enforcement
  if (policy.level === 'admin' && !isAdmin) {
    return {
      allowed: false,
      enforcedProduction: true,
      requiresLogin: !isAuthenticated,
      requiresAdmin: true,
      turnstilePrompt: 'none',
      turnstileAction: policy.turnstileAction,
      escalatedByBurst: false,
      offlineBlocked: false,
      reason: 'admin_required',
      policy,
    };
  }

  if (policy.level === 'authenticated' && !isAuthenticated) {
    return {
      allowed: false,
      enforcedProduction: true,
      requiresLogin: true,
      requiresAdmin: false,
      turnstilePrompt: 'none',
      turnstileAction: policy.turnstileAction,
      escalatedByBurst: false,
      offlineBlocked: false,
      reason: 'login_required',
      policy,
    };
  }

  // 5. Smart Routing & Smart Detection for Cloudflare Turnstile (Managed by Cloudflare)
  const escalatedByBurst = burstCount >= SMART_BURST_ESCALATION_THRESHOLD;
  let turnstilePrompt: TurnstilePromptMode = 'none';

  if (policy.level === 'public_offline') {
    turnstilePrompt = 'none';
  } else if (escalatedByBurst || policy.turnstileMode === 'managed_explicit') {
    turnstilePrompt = 'managed_explicit';
  } else if (policy.turnstileMode === 'managed_auto') {
    turnstilePrompt = input.hasRecentTurnstilePass ? 'none' : 'managed_auto';
  }

  return {
    allowed: true,
    enforcedProduction: true,
    requiresLogin: false,
    requiresAdmin: false,
    turnstilePrompt,
    turnstileAction: policy.turnstileAction,
    escalatedByBurst,
    offlineBlocked: false,
    reason: policy.level === 'authenticated' || policy.level === 'admin' ? 'authenticated_allowed' : 'public_allowed',
    policy,
  };
}

/**
 * Helper for UI components: returns `true` when a feature button should display a
 * subtle lock icon and open the Login VZ prompt upon click in production.
 */
export function shouldShowProductionLoginLock(params: {
  featureId: StudioFeatureId;
  hostname?: string | null;
  explicitMode?: 'auto' | 'production' | 'open';
  isAuthenticated?: boolean;
}): boolean {
  const decision = evaluateFeatureAccess({
    featureId: params.featureId,
    hostname: params.hostname,
    explicitMode: params.explicitMode,
    isAuthenticated: params.isAuthenticated,
    isOnline: true,
  });
  return decision.enforcedProduction && decision.requiresLogin;
}

/**
 * Helper for UI components: returns the effective Turnstile prompt mode for an action
 * (always `'none'` in local/sandbox/preview or offline mode).
 */
export function resolveClientTurnstileMode(params: {
  featureId: StudioFeatureId;
  hostname?: string | null;
  explicitMode?: 'auto' | 'production' | 'open';
  isAuthenticated?: boolean;
  isOnline?: boolean;
  hasRecentTurnstilePass?: boolean;
  recentRequestBurstCount?: number;
}): TurnstilePromptMode {
  const decision = evaluateFeatureAccess(params);
  if (!decision.allowed) return 'none';
  return decision.turnstilePrompt;
}
