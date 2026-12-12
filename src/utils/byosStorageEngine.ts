/**
 * VZ Studio — Bring Your Own Storage (BYOS) Engine
 *
 * Phase 1 zero-bloat storage strategy:
 * - Permanent creative projects & assets stay in the user's own cloud storage
 *   (Google Drive, OneDrive, Dropbox, Box, Yandex Disk, pCloud, MEGA, Sync.com,
 *    Nextcloud / Self-Hosted WebDAV, S3 / S3-Compatible, IPFS, BitTorrent / Magnet, Custom BYOS).
 * - Temporary processing/preview buffers auto-expire in 1–3 hours.
 */
import JSZip from 'jszip';
import type {
  ByosProviderDefinition,
  ByosProviderId,
  ConnectedByosProfile,
} from '../types/studio';

export const BYOS_PROVIDERS: ByosProviderDefinition[] = [
  {
    id: 'google-drive',
    name: 'Google Drive',
    category: 'cloud',
    protocol: 'oauth2',
    supportsDirectWrite: true,
    supportsDirectRead: true,
    placeholderEndpoint: 'drive.google.com/drive/folders/...',
    description: {
      id: 'Simpan proyek & impor video, foto, serta audio langsung dari Google Drive pribadi Anda.',
      en: 'Save projects and import video, photo, and audio assets directly from your Google Drive.',
    },
  },
  {
    id: 'onedrive',
    name: 'Microsoft OneDrive',
    category: 'cloud',
    protocol: 'oauth2',
    supportsDirectWrite: true,
    supportsDirectRead: true,
    placeholderEndpoint: 'onedrive.live.com/Apps/VZStudio',
    description: {
      id: 'Sinkronisasi folder kreatif dengan akun Microsoft OneDrive & SharePoint.',
      en: 'Sync creative project folders with Microsoft OneDrive & SharePoint.',
    },
  },
  {
    id: 'dropbox',
    name: 'Dropbox',
    category: 'cloud',
    protocol: 'oauth2',
    supportsDirectWrite: true,
    supportsDirectRead: true,
    placeholderEndpoint: '/Apps/VZ-Studio',
    description: {
      id: 'Akses cepat berkas media tim dan ekspor render langsung ke folder Dropbox.',
      en: 'Quickly open team media and export renders directly to your Dropbox folder.',
    },
  },
  {
    id: 'box',
    name: 'Box',
    category: 'cloud',
    protocol: 'oauth2',
    supportsDirectWrite: true,
    supportsDirectRead: true,
    placeholderEndpoint: 'app.box.com/folder/...',
    description: {
      id: 'Penyimpanan kolaborasi bisnis Box untuk proyek desain & dokumen kreatif.',
      en: 'Business cloud storage via Box for design projects and shared assets.',
    },
  },
  {
    id: 'yandex-disk',
    name: 'Yandex Disk',
    category: 'cloud',
    protocol: 'webdav',
    supportsDirectWrite: true,
    supportsDirectRead: true,
    placeholderEndpoint: 'https://webdav.yandex.com/VZ-Studio',
    description: {
      id: 'Hubungkan Yandex Disk melalui WebDAV atau tautan publik untuk pustaka media besar.',
      en: 'Connect Yandex Disk via WebDAV or public links for large media libraries.',
    },
  },
  {
    id: 'pcloud',
    name: 'pCloud',
    category: 'cloud',
    protocol: 'webdav',
    supportsDirectWrite: true,
    supportsDirectRead: true,
    placeholderEndpoint: 'https://ewebdav.pcloud.com/VZ-Studio',
    description: {
      id: 'Integrasi pCloud (US/EU) untuk penyimpanan jangka panjang aset video dan audio.',
      en: 'pCloud (US/EU) integration for long-term video and audio project libraries.',
    },
  },
  {
    id: 'mega',
    name: 'MEGA',
    category: 'cloud',
    protocol: 'custom-http',
    supportsDirectWrite: true,
    supportsDirectRead: true,
    placeholderEndpoint: 'https://mega.nz/folder/...',
    description: {
      id: 'Impor dan arsipkan berkas terenkripsi end-to-end dari akun MEGA Anda.',
      en: 'Import and archive end-to-end encrypted media bundles with your MEGA account.',
    },
  },
  {
    id: 'sync',
    name: 'Sync.com',
    category: 'cloud',
    protocol: 'custom-http',
    supportsDirectWrite: true,
    supportsDirectRead: true,
    placeholderEndpoint: 'https://ln5.sync.com/dl/...',
    description: {
      id: 'Tautkan folder privat Sync.com untuk aset desain yang mengutamakan privasi.',
      en: 'Link private Sync.com folders for privacy-first creative media storage.',
    },
  },
  {
    id: 'nextcloud',
    name: 'Nextcloud (Cloud & Self-Hosted)',
    category: 'self-hosted',
    protocol: 'webdav',
    supportsDirectWrite: true,
    supportsDirectRead: true,
    placeholderEndpoint: 'https://cloud.domainanda.com/remote.php/dav/files/user/',
    description: {
      id: 'Mendukung Nextcloud terkelola maupun server self-hosted milik Anda sendiri via WebDAV.',
      en: 'Supports managed Nextcloud or your own self-hosted Nextcloud server via WebDAV.',
    },
  },
  {
    id: 's3-compatible',
    name: 'S3 / S3-Compatible API',
    category: 'object-storage',
    protocol: 's3-sigv4',
    supportsDirectWrite: true,
    supportsDirectRead: true,
    placeholderEndpoint: 'https://s3.region.amazonaws.com / MinIO / B2 / Wasabi / R2 pribadi',
    description: {
      id: 'Sambungkan bucket S3 pribadi Anda (AWS S3, Wasabi, Backblaze B2, MinIO, R2 pribadi).',
      en: 'Connect your own S3-compatible bucket (AWS S3, Wasabi, Backblaze B2, MinIO, personal R2).',
    },
  },
  {
    id: 'ipfs',
    name: 'IPFS (CID & Gateway)',
    category: 'decentralized',
    protocol: 'ipfs-cid',
    supportsDirectWrite: true,
    supportsDirectRead: true,
    placeholderEndpoint: 'ipfs://bafybeigdyrzt... atau https://ipfs.io/ipfs/...',
    description: {
      id: 'Muat aset berdasarkan CID IPFS atau pin proyek kreatif ke gateway IPFS pilihan Anda.',
      en: 'Load media by IPFS CID or pin creative assets to your preferred IPFS gateway.',
    },
  },
  {
    id: 'torrent',
    name: 'BitTorrent / Magnet URI',
    category: 'decentralized',
    protocol: 'magnet-uri',
    supportsDirectWrite: false,
    supportsDirectRead: true,
    placeholderEndpoint: 'magnet:?xt=urn:btih:...',
    description: {
      id: 'Resolusi metadata berkas publik dari tautan Magnet URI atau berkas .torrent.',
      en: 'Resolve public media assets from Magnet URIs or .torrent descriptor files.',
    },
  },
  {
    id: 'custom-byos',
    name: 'Bring Your Own Storage (WebDAV / Folder Lokal)',
    category: 'local',
    protocol: 'local-fs',
    supportsDirectWrite: true,
    supportsDirectRead: true,
    placeholderEndpoint: 'https://storage.anda.com/webdav atau Folder Perangkat Lokal',
    description: {
      id: 'Gunakan server WebDAV kustom, endpoint HTTPS pribadi, atau simpan langsung ke folder lokal.',
      en: 'Use any custom WebDAV server, personal HTTPS endpoint, or direct local device folder.',
    },
  },
];

const PRIVATE_HOST_PATTERNS = [
  /^localhost$/i,
  /^127\./,
  /^10\./,
  /^192\.168\./,
  /^169\.254\./,
  /^0\.0\.0\.0$/,
  /^::1$/,
  /^172\.(1[6-9]|2\d|3[0-1])\./,
  /\.internal$/i,
  /\.local$/i,
];

export interface ByosValidationResult {
  valid: boolean;
  normalizedEndpoint: string;
  error?: string;
}

export function validateByosEndpoint(
  providerId: ByosProviderId,
  rawEndpoint: string
): ByosValidationResult {
  const trimmed = (rawEndpoint || '').trim();
  if (!trimmed) {
    return {
      valid: false,
      normalizedEndpoint: '',
      error: 'Masukkan alamat folder, tautan, CID, atau endpoint penyimpanan Anda.',
    };
  }

  if (providerId === 'ipfs') {
    const cidMatch = trimmed.match(/^(?:ipfs:\/\/)?([a-zA-Z0-9]{46,}|bafy[a-z2-7]{20,})(?:\/.*)?$/i);
    if (cidMatch) {
      return { valid: true, normalizedEndpoint: `ipfs://${cidMatch[1]}` };
    }
    if (!/^https:\/\//i.test(trimmed)) {
      return {
        valid: false,
        normalizedEndpoint: '',
        error: 'Gunakan CID IPFS valid (ipfs://bafy...) atau gateway HTTPS.',
      };
    }
  }

  if (providerId === 'torrent') {
    if (/^magnet:\?xt=urn:btih:[a-zA-Z0-9]{20,}/i.test(trimmed)) {
      return { valid: true, normalizedEndpoint: trimmed };
    }
    return {
      valid: false,
      normalizedEndpoint: '',
      error: 'Gunakan format Magnet URI valid (magnet:?xt=urn:btih:...).',
    };
  }

  // Allow relative path labels for OAuth cloud folders like "/Apps/VZ-Studio"
  if (
    (providerId === 'google-drive' ||
      providerId === 'onedrive' ||
      providerId === 'dropbox' ||
      providerId === 'box') &&
    trimmed.startsWith('/') &&
    !trimmed.startsWith('//')
  ) {
    return { valid: true, normalizedEndpoint: trimmed };
  }

  if (providerId === 'custom-byos' && trimmed.toLowerCase() === 'local-device') {
    return { valid: true, normalizedEndpoint: 'local-device' };
  }

  const candidateUrl = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(candidateUrl);
    if (parsed.protocol !== 'https:') {
      return {
        valid: false,
        normalizedEndpoint: '',
        error: 'Endpoint penyimpanan eksternal harus menggunakan HTTPS.',
      };
    }
    if (PRIVATE_HOST_PATTERNS.some((rx) => rx.test(parsed.hostname))) {
      return {
        valid: false,
        normalizedEndpoint: '',
        error: 'Alamat jaringan lokal/privat tidak diizinkan sebagai endpoint cloud.',
      };
    }
    return { valid: true, normalizedEndpoint: parsed.toString() };
  } catch {
    return {
      valid: false,
      normalizedEndpoint: '',
      error: 'Format tautan atau endpoint penyimpanan tidak valid.',
    };
  }
}

/**
 * Packs a VZ Studio project (Design, Multimedia, or Mixer) into a portable `.vzstudio` ZIP archive
 * so users can store and reopen projects in their own BYOS cloud storage without vendor lock-in.
 */
export async function buildPortableVzStudioBundle(params: {
  studioKind: 'design' | 'multimedia' | 'mixer';
  projectSlug: string;
  title: string;
  statePayload: Record<string, unknown>;
  extraFiles?: Array<{ name: string; data: Uint8Array | string }>;
}): Promise<Blob> {
  const zip = new JSZip();
  const manifest = {
    schema: 'vz-studio-project/v1',
    studioKind: params.studioKind,
    projectSlug: params.projectSlug,
    title: params.title,
    exportedAt: new Date().toISOString(),
    storageModel: 'bring-your-own-storage',
  };

  zip.file('manifest.vz.txt', JSON.stringify(manifest, null, 2));
  zip.file('project-state.vz.txt', JSON.stringify(params.statePayload, null, 2));

  if (params.extraFiles?.length) {
    const assetsFolder = zip.folder('assets');
    for (const f of params.extraFiles) {
      const safeName = f.name.replace(/[^a-zA-Z0-9._-]/g, '_');
      assetsFolder?.file(safeName, f.data);
    }
  }

  return zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
}

const BYOS_PROFILES_STORAGE_KEY = 'vz_studio_byos_profiles_v1';

export function loadSavedByosProfiles(): ConnectedByosProfile[] {
  if (typeof window === 'undefined' || !window.localStorage) return [];
  try {
    const raw = window.localStorage.getItem(BYOS_PROFILES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is ConnectedByosProfile =>
        Boolean(item && typeof item.id === 'string' && typeof item.providerId === 'string')
    );
  } catch {
    return [];
  }
}

export function saveByosProfiles(profiles: ConnectedByosProfile[]): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(BYOS_PROFILES_STORAGE_KEY, JSON.stringify(profiles));
  } catch {
    // Ignore storage quota errors
  }
}
