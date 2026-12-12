/**
 * VZ Convert (convert.vz.gay) — Multi-Browser / Multi-OS PWA & Device Capability Detector (v0.5.0-dev).
 *
 * Responsibilities:
 * 1. Detects OS (Windows, macOS, Linux, Android, iOS/iPadOS) and Browser family.
 * 2. Classifies browsers into:
 *    - 'full_one_click': Chromium-based browsers supporting native 1-click install & full Offline Mode
 *      (Chrome, Edge, Brave, Opera, Vivaldi, Samsung Internet, Arc).
 *    - 'manual_install_supported': Non-Chromium modern browsers supporting PWA Add-to-Dock / Home Screen
 *      & full Offline Mode via Service Worker + Cache Storage (Firefox, Safari macOS/iOS).
 *    - 'incompatible_shaded': Legacy or stripped browsers/download managers that DO NOT support PWA
 *      or reliable Offline Mode (Internet Explorer / Trident, legacy EdgeHTML, Advanced Download Manager / ADM,
 *      Opera Mini / UC Mini, In-App social WebViews, or browsers missing Service Worker / Cache Storage / Wasm).
 *      These are visually hatched/shaded (diarsir) in the UI and blocked from Offline Mode.
 * 3. Probes runtime device hardware (CPU cores, RAM estimate, Canvas image encoders for PNG/JPG/WebP/AVIF,
 *    WebAssembly, ServiceWorker, Cache Storage, CompressionStream) to dynamically compute the exact list
 *    of file formats and conversion pairs supported offline on the user's current device & browser.
 */

import { ALL_FORMATS, getFormatSpec, normalizeExtension } from '../data/formats';
import type { FormatCategory } from '../types/converter';

export type DetectedOsId = 'windows' | 'macos' | 'linux' | 'android' | 'ios' | 'unknown';

export type DetectedBrowserId =
  | 'chrome'
  | 'edge'
  | 'brave'
  | 'opera'
  | 'vivaldi'
  | 'samsung'
  | 'arc'
  | 'firefox'
  | 'safari'
  | 'ie_legacy'
  | 'adm_downloader'
  | 'uc_mini'
  | 'inapp_webview'
  | 'legacy_unsupported';

export type BrowserPwaSupportTier =
  | 'full_one_click'
  | 'manual_install_supported'
  | 'incompatible_shaded';

export interface BrowserCompatibilitySpec {
  id: DetectedBrowserId;
  name: string;
  engine: string;
  supportTier: BrowserPwaSupportTier;
  canInstallPwa: boolean;
  canRunOfflineMode: boolean;
  isShadedIncompatible: boolean;
  installMethodLabel: { id: string; en: string };
  offlineNote: { id: string; en: string };
}

export const BROWSER_COMPATIBILITY_CATALOG: BrowserCompatibilitySpec[] = [
  {
    id: 'chrome',
    name: 'Google Chrome',
    engine: 'Blink / Chromium',
    supportTier: 'full_one_click',
    canInstallPwa: true,
    canRunOfflineMode: true,
    isShadedIncompatible: false,
    installMethodLabel: {
      id: 'Instal 1-Klik Otomatis (Prompt Native)',
      en: '1-Click Native Install Prompt',
    },
    offlineNote: {
      id: 'Dukungan penuh Service Worker, Cache Storage, WebP/AVIF Canvas & Mode Offline PWA.',
      en: 'Full Service Worker, Cache Storage, WebP/AVIF Canvas & PWA Offline Mode support.',
    },
  },
  {
    id: 'edge',
    name: 'Microsoft Edge',
    engine: 'Blink / Chromium',
    supportTier: 'full_one_click',
    canInstallPwa: true,
    canRunOfflineMode: true,
    isShadedIncompatible: false,
    installMethodLabel: {
      id: 'Instal 1-Klik / Aplikasi Windows & macOS',
      en: '1-Click App Install (Windows & macOS)',
    },
    offlineNote: {
      id: 'Terintegrasi dengan Taskbar/Start Menu & mendukung penuh Mode Offline PWA.',
      en: 'Integrates with Taskbar/Start Menu & fully supports PWA Offline Mode.',
    },
  },
  {
    id: 'brave',
    name: 'Brave Browser',
    engine: 'Blink / Chromium',
    supportTier: 'full_one_click',
    canInstallPwa: true,
    canRunOfflineMode: true,
    isShadedIncompatible: false,
    installMethodLabel: {
      id: 'Instal 1-Klik Otomatis (Prompt Native)',
      en: '1-Click Native Install Prompt',
    },
    offlineNote: {
      id: 'Kompatibel penuh dengan Mode Offline PWA & enkripsi penyimpanan lokal.',
      en: 'Fully compatible with PWA Offline Mode & local storage caching.',
    },
  },
  {
    id: 'opera',
    name: 'Opera / Opera GX',
    engine: 'Blink / Chromium',
    supportTier: 'full_one_click',
    canInstallPwa: true,
    canRunOfflineMode: true,
    isShadedIncompatible: false,
    installMethodLabel: {
      id: 'Instal 1-Klik / Pasang Aplikasi PWA',
      en: '1-Click Install / PWA App',
    },
    offlineNote: {
      id: 'Opera modern (Chromium) kompatibel penuh dengan instalasi PWA & Mode Offline.',
      en: 'Modern Opera (Chromium) is fully compatible with PWA install & Offline Mode.',
    },
  },
  {
    id: 'samsung',
    name: 'Samsung Internet',
    engine: 'Blink / Chromium (Android)',
    supportTier: 'full_one_click',
    canInstallPwa: true,
    canRunOfflineMode: true,
    isShadedIncompatible: false,
    installMethodLabel: {
      id: 'Instal 1-Klik / Tambah ke Layar Utama',
      en: '1-Click Install / Add to Home Screen',
    },
    offlineNote: {
      id: 'Mendukung paket WebAPK Android & konversi Mode Offline penuh.',
      en: 'Supports Android WebAPK packaging & full Offline Mode conversions.',
    },
  },
  {
    id: 'firefox',
    name: 'Mozilla Firefox',
    engine: 'Gecko / Quantum',
    supportTier: 'manual_install_supported',
    canInstallPwa: true,
    canRunOfflineMode: true,
    isShadedIncompatible: false,
    installMethodLabel: {
      id: 'Instal di Android / Pintasan Desktop + Aktivasi Manual',
      en: 'Android Install / Desktop Shortcut + Manual Activation',
    },
    offlineNote: {
      id: 'Kompatibel Mode Offline (Service Worker + Cache Storage + Wasm aktif). Gunakan tombol aktivasi PWA di panduan untuk Firefox Desktop.',
      en: 'Offline Mode compatible (Service Worker + Cache Storage + Wasm active). Use manual PWA activation in guide for Firefox Desktop.',
    },
  },
  {
    id: 'safari',
    name: 'Apple Safari (iOS 16.4+ / macOS Sonoma+)',
    engine: 'WebKit',
    supportTier: 'manual_install_supported',
    canInstallPwa: true,
    canRunOfflineMode: true,
    isShadedIncompatible: false,
    installMethodLabel: {
      id: 'Bagikan → Tambah ke Layar Utama / Tambah ke Dock',
      en: 'Share → Add to Home Screen / Add to Dock',
    },
    offlineNote: {
      id: 'Mendukung Web App standalone di iPhone, iPad & Mac beserta Mode Offline PWA.',
      en: 'Supports standalone Web App on iPhone, iPad & Mac with PWA Offline Mode.',
    },
  },
  {
    id: 'adm_downloader',
    name: 'Advanced Download Manager (ADM) / IDM Browser',
    engine: 'Stripped Downloader WebView',
    supportTier: 'incompatible_shaded',
    canInstallPwa: false,
    canRunOfflineMode: false,
    isShadedIncompatible: true,
    installMethodLabel: {
      id: 'Tidak Didukung (Diarsir · WebView Pengunduh)',
      en: 'Not Supported (Shaded · Downloader WebView)',
    },
    offlineNote: {
      id: 'Browser bawaan aplikasi download manager tidak mendukung instalasi WebAPK/PWA maupun persistensi Service Worker Offline.',
      en: 'Built-in download manager browsers do not support WebAPK/PWA installation or persistent offline Service Workers.',
    },
  },
  {
    id: 'ie_legacy',
    name: 'Internet Explorer / Legacy EdgeHTML',
    engine: 'Trident / EdgeHTML (Usang)',
    supportTier: 'incompatible_shaded',
    canInstallPwa: false,
    canRunOfflineMode: false,
    isShadedIncompatible: true,
    installMethodLabel: {
      id: 'Tidak Didukung (Diarsir · Browser Jadul)',
      en: 'Not Supported (Shaded · Legacy Browser)',
    },
    offlineNote: {
      id: 'Tidak memiliki dukungan WebAssembly, Service Worker modern, maupun Web App Manifest. Mode Offline dinonaktifkan.',
      en: 'Lacks WebAssembly, modern Service Worker, and Web App Manifest support. Offline Mode is disabled.',
    },
  },
  {
    id: 'uc_mini',
    name: 'Opera Mini / UC Browser Mini',
    engine: 'Proxy Compression Browser',
    supportTier: 'incompatible_shaded',
    canInstallPwa: false,
    canRunOfflineMode: false,
    isShadedIncompatible: true,
    installMethodLabel: {
      id: 'Tidak Didukung (Diarsir · Browser Proxy)',
      en: 'Not Supported (Shaded · Proxy Browser)',
    },
    offlineNote: {
      id: 'Merender halaman lewat server kompresi eksternal sehingga tidak dapat menjalankan engine konversi lokal secara offline.',
      en: 'Renders pages via external compression proxies and cannot execute local offline conversion engines.',
    },
  },
  {
    id: 'inapp_webview',
    name: 'In-App Browser (Instagram / Line / FB / TikTok)',
    engine: 'Ephemeral Social WebView',
    supportTier: 'incompatible_shaded',
    canInstallPwa: false,
    canRunOfflineMode: false,
    isShadedIncompatible: true,
    installMethodLabel: {
      id: 'Tidak Didukung (Buka di Chrome / Safari / Firefox)',
      en: 'Not Supported (Open in Chrome / Safari / Firefox)',
    },
    offlineNote: {
      id: 'WebView aplikasi sosial menghapus cache saat ditutup dan memblokir instalasi PWA. Buka convert.vz.gay di browser utama Anda.',
      en: 'Social in-app WebViews clear cache on close and block PWA installs. Open convert.vz.gay in your main browser.',
    },
  },
];

export interface RuntimeEnvOverride {
  userAgent?: string;
  hasServiceWorker?: boolean;
  hasCacheStorage?: boolean;
  hasWebAssembly?: boolean;
  hasCompressionStream?: boolean;
  hasIndexedDb?: boolean;
  cpuCores?: number;
  deviceMemoryGb?: number;
  canvasWebpSupported?: boolean;
  canvasAvifSupported?: boolean;
}

export interface DeviceOfflineCapabilities {
  os: DetectedOsId;
  osLabel: string;
  browserId: DetectedBrowserId;
  browserSpec: BrowserCompatibilitySpec;
  runtimeApis: {
    serviceWorker: boolean;
    cacheStorage: boolean;
    webAssembly: boolean;
    compressionStream: boolean;
    indexedDb: boolean;
    fileReaderBlob: boolean;
  };
  canvasEncoders: {
    png: boolean;
    jpeg: boolean;
    webp: boolean;
    avif: boolean;
    bmp: boolean;
    ico: boolean;
    svg: boolean;
  };
  hardware: {
    cpuCores: number;
    deviceMemoryGb: number;
    recommendedOfflineMaxMb: number;
    deviceTierLabel: { id: string; en: string };
  };
  canSupportOfflinePwa: boolean;
  incompatibilityReason?: { id: string; en: string };
  offlineSupportedSourceExts: string[];
  offlineSupportedTargetExts: string[];
  offlineSupportedCategories: FormatCategory[];
}

export function detectOsFromUserAgent(uaRaw: string): { os: DetectedOsId; osLabel: string } {
  const ua = uaRaw.toLowerCase();
  if (/iphone|ipad|ipod/.test(ua) || (/macintosh/.test(ua) && typeof navigator !== 'undefined' && navigator.maxTouchPoints > 1)) {
    return { os: 'ios', osLabel: 'iOS / iPadOS' };
  }
  if (/android/.test(ua)) {
    return { os: 'android', osLabel: 'Android' };
  }
  if (/windows nt/.test(ua)) {
    return { os: 'windows', osLabel: 'Windows' };
  }
  if (/macintosh|mac os x/.test(ua)) {
    return { os: 'macos', osLabel: 'macOS' };
  }
  if (/linux|x11|ubuntu|fedora|debian|arch/.test(ua)) {
    return { os: 'linux', osLabel: 'Linux' };
  }
  return { os: 'unknown', osLabel: 'Desktop / Mobile OS' };
}

export function detectBrowserFromUserAgent(uaRaw: string): DetectedBrowserId {
  const ua = uaRaw || '';
  const lower = ua.toLowerCase();

  // 1. Check incompatible legacy browsers, download managers, proxy browsers, and in-app webviews first
  if (/msie\s|trident\/|edge\/1[2-8]\./i.test(ua)) {
    return 'ie_legacy';
  }
  if (/\badm\b|advanced download manager|loader-droid|idm\/|fdm\//i.test(ua)) {
    return 'adm_downloader';
  }
  if (/opera mini|ucweb|ubrowser|ucbrowser\/.*mini/i.test(ua)) {
    return 'uc_mini';
  }
  if (/fban|fbav|instagram|line\/|micromessenger|tiktok| musical_ly/i.test(ua)) {
    return 'inapp_webview';
  }

  // 2. Check compatible modern browsers
  if (/samsungbrowser\//i.test(ua)) {
    return 'samsung';
  }
  if (/opr\/|opera\//i.test(ua)) {
    return 'opera';
  }
  if (/edg\/|edga\/|edgios\//i.test(ua)) {
    return 'edge';
  }
  if (/vivaldi\//i.test(ua)) {
    return 'vivaldi';
  }
  if (/brave\//i.test(ua) || (typeof navigator !== 'undefined' && 'brave' in navigator)) {
    return 'brave';
  }
  if (/firefox\/|fxios\//i.test(ua)) {
    return 'firefox';
  }
  if (/chrome\/|crios\/|chromium\//i.test(ua) && !/edg\/|opr\/|samsungbrowser\//i.test(ua)) {
    return 'chrome';
  }
  if (/safari\//i.test(ua) && !/chrome\/|crios\/|android/i.test( lower )) {
    // Check for very old Safari (< 14) that lacks modern PWA offline storage
    const verMatch = ua.match(/Version\/(\d+)/i);
    if (verMatch && Number(verMatch[1]) < 14) {
      return 'legacy_unsupported';
    }
    return 'safari';
  }

  return 'chrome';
}

function getBrowserSpec(browserId: DetectedBrowserId): BrowserCompatibilitySpec {
  const found = BROWSER_COMPATIBILITY_CATALOG.find((b) => b.id === browserId);
  if (found) return found;
  if (browserId === 'vivaldi' || browserId === 'arc') {
    return {
      ...BROWSER_COMPATIBILITY_CATALOG[0],
      id: browserId,
      name: browserId === 'vivaldi' ? 'Vivaldi Browser' : 'Arc Browser',
    };
  }
  return {
    id: 'legacy_unsupported',
    name: 'Browser Lawas / Tidak Kompatibel',
    engine: 'Legacy Web Engine',
    supportTier: 'incompatible_shaded',
    canInstallPwa: false,
    canRunOfflineMode: false,
    isShadedIncompatible: true,
    installMethodLabel: {
      id: 'Tidak Didukung (Diarsir · API Offline Tidak Tersedia)',
      en: 'Not Supported (Shaded · Offline APIs Missing)',
    },
    offlineNote: {
      id: 'Browser ini tidak menyediakan Service Worker, Cache Storage, atau WebAssembly untuk Mode Offline.',
      en: 'This browser does not provide Service Worker, Cache Storage, or WebAssembly for Offline Mode.',
    },
  };
}

let cachedCanvasProbe: { webp: boolean; avif: boolean } | null = null;

function probeCanvasEncoders(override?: RuntimeEnvOverride): { webp: boolean; avif: boolean } {
  if (typeof override?.canvasWebpSupported === 'boolean' || typeof override?.canvasAvifSupported === 'boolean') {
    return {
      webp: override?.canvasWebpSupported ?? true,
      avif: override?.canvasAvifSupported ?? false,
    };
  }
  if (cachedCanvasProbe) return cachedCanvasProbe;
  if (typeof document === 'undefined' || typeof document.createElement !== 'function') {
    return { webp: true, avif: false };
  }
  try {
    const canvas = document.createElement('canvas');
    canvas.width = 2;
    canvas.height = 2;
    const webpData = canvas.toDataURL('image/webp');
    const avifData = canvas.toDataURL('image/avif');
    cachedCanvasProbe = {
      webp: webpData.startsWith('data:image/webp'),
      avif: avifData.startsWith('data:image/avif'),
    };
    return cachedCanvasProbe;
  } catch {
    return { webp: false, avif: false };
  }
}

export function detectDeviceOfflineCapabilities(override?: RuntimeEnvOverride): DeviceOfflineCapabilities {
  const ua =
    override?.userAgent ??
    (typeof navigator !== 'undefined' ? navigator.userAgent : 'Mozilla/5.0 (X11; Linux x86_64) Chrome/130.0.0.0');

  const { os, osLabel } = detectOsFromUserAgent(ua);
  const rawBrowserId = detectBrowserFromUserAgent(ua);

  const hasServiceWorker =
    override?.hasServiceWorker ?? (typeof navigator !== 'undefined' && 'serviceWorker' in navigator);
  const hasCacheStorage =
    override?.hasCacheStorage ?? (typeof globalThis !== 'undefined' && 'caches' in globalThis);
  const hasWebAssembly =
    override?.hasWebAssembly ?? (typeof WebAssembly === 'object' && typeof WebAssembly.instantiate === 'function');
  const hasCompressionStream =
    override?.hasCompressionStream ?? typeof CompressionStream !== 'undefined';
  const hasIndexedDb =
    override?.hasIndexedDb ?? typeof indexedDB !== 'undefined';
  const hasFileReaderBlob = typeof Blob !== 'undefined';

  const coreApisReady = hasServiceWorker && hasCacheStorage && hasWebAssembly && hasFileReaderBlob;

  // If a browser pretends to be modern via UA but lacks ServiceWorker/CacheStorage/Wasm, downgrade to legacy_unsupported
  const effectiveBrowserId: DetectedBrowserId =
    !coreApisReady && rawBrowserId !== 'ie_legacy' && rawBrowserId !== 'adm_downloader' && rawBrowserId !== 'uc_mini' && rawBrowserId !== 'inapp_webview'
      ? 'legacy_unsupported'
      : rawBrowserId;

  const browserSpec = getBrowserSpec(effectiveBrowserId);
  const canSupportOfflinePwa = browserSpec.canRunOfflineMode && coreApisReady;

  const cpuCores =
    override?.cpuCores ??
    (typeof navigator !== 'undefined' && navigator.hardwareConcurrency ? navigator.hardwareConcurrency : 4);
  const deviceMemoryGb =
    override?.deviceMemoryGb ??
    (typeof navigator !== 'undefined' && 'deviceMemory' in navigator
      ? Number((navigator as unknown as { deviceMemory?: number }).deviceMemory || 4)
      : 4);

  const recommendedOfflineMaxMb =
    deviceMemoryGb >= 8 && cpuCores >= 6 ? 128 : deviceMemoryGb >= 4 ? 64 : 24;

  const deviceTierLabel =
    recommendedOfflineMaxMb >= 128
      ? {
          id: `Performa Tinggi (${cpuCores} Core · ~${deviceMemoryGb} GB RAM · Maks Offline ${recommendedOfflineMaxMb} MB)`,
          en: `High Performance (${cpuCores} Cores · ~${deviceMemoryGb} GB RAM · Max Offline ${recommendedOfflineMaxMb} MB)`,
        }
      : recommendedOfflineMaxMb >= 64
      ? {
          id: `Standar Produktivitas (${cpuCores} Core · ~${deviceMemoryGb} GB RAM · Maks Offline ${recommendedOfflineMaxMb} MB)`,
          en: `Standard Productivity (${cpuCores} Cores · ~${deviceMemoryGb} GB RAM · Max Offline ${recommendedOfflineMaxMb} MB)`,
        }
      : {
          id: `Hemat Memori (${cpuCores} Core · ~${deviceMemoryGb} GB RAM · Maks Offline ${recommendedOfflineMaxMb} MB)`,
          en: `Memory Saver (${cpuCores} Cores · ~${deviceMemoryGb} GB RAM · Max Offline ${recommendedOfflineMaxMb} MB)`,
        };

  const canvasProbe = probeCanvasEncoders(override);
  const canvasEncoders = {
    png: canSupportOfflinePwa,
    jpeg: canSupportOfflinePwa,
    webp: canSupportOfflinePwa && canvasProbe.webp,
    avif: canSupportOfflinePwa && canvasProbe.avif,
    bmp: canSupportOfflinePwa,
    ico: canSupportOfflinePwa,
    svg: canSupportOfflinePwa,
  };

  if (!canSupportOfflinePwa) {
    return {
      os,
      osLabel,
      browserId: effectiveBrowserId,
      browserSpec,
      runtimeApis: {
        serviceWorker: hasServiceWorker,
        cacheStorage: hasCacheStorage,
        webAssembly: hasWebAssembly,
        compressionStream: hasCompressionStream,
        indexedDb: hasIndexedDb,
        fileReaderBlob: hasFileReaderBlob,
      },
      canvasEncoders,
      hardware: {
        cpuCores,
        deviceMemoryGb,
        recommendedOfflineMaxMb: 0,
        deviceTierLabel,
      },
      canSupportOfflinePwa: false,
      incompatibilityReason: browserSpec.offlineNote,
      offlineSupportedSourceExts: [],
      offlineSupportedTargetExts: [],
      offlineSupportedCategories: [],
    };
  }

  // Dynamically build the offline-capable source and target extensions based on detected browser/device support
  const offlineImageSources = ['png', 'jpg', 'jpeg', 'gif', 'bmp', 'ico', 'svg'];
  if (canvasEncoders.webp || effectiveBrowserId !== 'ie_legacy') {
    offlineImageSources.push('webp');
  }
  if (canvasEncoders.avif || effectiveBrowserId === 'chrome' || effectiveBrowserId === 'edge' || effectiveBrowserId === 'firefox' || effectiveBrowserId === 'opera' || effectiveBrowserId === 'brave') {
    offlineImageSources.push('avif');
  }

  const offlineImageTargets = ['png', 'jpg', 'jpeg', 'bmp', 'ico', 'svg', 'pdf', 'html', 'txt', 'json', 'zip'];
  if (canvasEncoders.webp) offlineImageTargets.push('webp');
  if (canvasEncoders.avif) offlineImageTargets.push('avif');

  const offlineDocExts = [
    'txt',
    'md',
    'markdown',
    'html',
    'htm',
    'json',
    'yaml',
    'yml',
    'xml',
    'ini',
    'cfg',
    'conf',
    'env',
    'log',
    'rtf',
    'docx',
    'odt',
    'pdf',
    'tex',
    'bib',
    'srt',
    'vtt',
  ];

  const offlineSpreadsheetExts = ['csv', 'tsv', 'xlsx', 'ods', 'json', 'yaml', 'yml', 'xml'];
  const offlinePresentationSources = ['pptx', 'ppsx'];
  const offlineArchiveExts = ['zip'];
  const offlineVectorExts = ['svg', 'svgz'];
  const offlineVzNativeExts = ALL_FORMATS.filter((f) => f.category === 'vz_native').map((f) => f.ext);

  const sourceSet = new Set<string>([
    ...offlineImageSources,
    ...offlineDocExts,
    ...offlineSpreadsheetExts,
    ...offlinePresentationSources,
    ...offlineArchiveExts,
    ...offlineVectorExts,
    ...offlineVzNativeExts,
  ]);

  const targetSet = new Set<string>([
    ...offlineImageTargets,
    ...offlineDocExts,
    ...offlineSpreadsheetExts,
    ...offlineArchiveExts,
    ...offlineVzNativeExts,
  ]);

  const offlineSupportedCategories: FormatCategory[] = [
    'document',
    'image',
    'spreadsheet',
    'presentation',
    'archive',
    'vector',
    'vz_native',
  ];

  return {
    os,
    osLabel,
    browserId: effectiveBrowserId,
    browserSpec,
    runtimeApis: {
      serviceWorker: hasServiceWorker,
      cacheStorage: hasCacheStorage,
      webAssembly: hasWebAssembly,
      compressionStream: hasCompressionStream,
      indexedDb: hasIndexedDb,
      fileReaderBlob: hasFileReaderBlob,
    },
    canvasEncoders,
    hardware: {
      cpuCores,
      deviceMemoryGb,
      recommendedOfflineMaxMb,
      deviceTierLabel,
    },
    canSupportOfflinePwa: true,
    offlineSupportedSourceExts: Array.from(sourceSet),
    offlineSupportedTargetExts: Array.from(targetSet),
    offlineSupportedCategories,
  };
}

/**
 * Checks whether a specific source -> target conversion pair can run 100% offline
 * on the current browser & device once the PWA is installed.
 */
export function isConversionPairSupportedOffline(
  sourceExtRaw: string,
  targetExtRaw: string,
  caps: DeviceOfflineCapabilities,
  ocrRequested = false
): { supported: boolean; reason?: { id: string; en: string } } {
  if (!caps.canSupportOfflinePwa) {
    return {
      supported: false,
      reason: caps.incompatibilityReason || {
        id: 'Browser ini tidak mendukung PWA & Mode Offline.',
        en: 'This browser does not support PWA & Offline Mode.',
      },
    };
  }

  if (ocrRequested) {
    return {
      supported: false,
      reason: {
        id: 'Ekstraksi OCR 6 bahasa membutuhkan mesin Tesseract di Container Cloud (online).',
        en: '6-language OCR extraction requires Tesseract in the Cloud Container (online).',
      },
    };
  }

  const src = normalizeExtension(sourceExtRaw);
  const tgt = normalizeExtension(targetExtRaw);
  const srcSpec = getFormatSpec(src);
  const tgtSpec = getFormatSpec(tgt);

  if (!srcSpec || !tgtSpec) {
    return {
      supported: false,
      reason: { id: 'Format tidak dikenali.', en: 'Unrecognized format.' },
    };
  }

  if (!caps.offlineSupportedSourceExts.includes(src)) {
    return {
      supported: false,
      reason: {
        id: `Format sumber .${src.toUpperCase()} memerlukan container cloud (LibreOffice / FFmpeg / Calibre / LibreDWG) dan harus dijalankan saat online.`,
        en: `Source format .${src.toUpperCase()} requires a cloud container (LibreOffice / FFmpeg / Calibre / LibreDWG) and must run online.`,
      },
    };
  }

  if (!caps.offlineSupportedTargetExts.includes(tgt)) {
    return {
      supported: false,
      reason: {
        id: `Format target .${tgt.toUpperCase()} tidak didukung oleh encoder lokal browser Anda saat offline.`,
        en: `Target format .${tgt.toUpperCase()} is not supported by your browser's local offline encoder.`,
      },
    };
  }

  // Image source -> Image target must respect the browser's Canvas encoder capability
  if (srcSpec.category === 'image' && tgtSpec.category === 'image') {
    if (tgt === 'webp' && !caps.canvasEncoders.webp) {
      return {
        supported: false,
        reason: {
          id: 'Browser pada perangkat Anda tidak mendukung encoding Canvas WebP secara offline.',
          en: 'Your device browser does not support offline Canvas WebP encoding.',
        },
      };
    }
    if (tgt === 'avif' && !caps.canvasEncoders.avif) {
      return {
        supported: false,
        reason: {
          id: 'Browser pada perangkat Anda tidak mendukung encoding Canvas AVIF secara offline.',
          en: 'Your device browser does not support offline Canvas AVIF encoding.',
        },
      };
    }
  }

  return { supported: true };
}
