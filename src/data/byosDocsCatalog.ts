/**
 * VZ Media Studio — Public User-Facing BYOS Self-Setup Documentation Catalog
 *
 * Strictly end-user documentation for configuring personal Bring Your Own Storage (BYOS)
 * providers (Nextcloud, S3/R2/MinIO/B2/Wasabi, IPFS, BitTorrent/Magnet, Local Device).
 * Zero internal operator, deployment, or infrastructure secrets.
 */
import type { Language } from '../types/converter';
import type { ByosProviderId } from '../types/studio';

export type DocsGroupId = 'getting-started' | 'self-hosted-s3' | 'decentralized-local' | 'tools-help';

export interface DocsLocalizedText {
  id: string;
  en: string;
}

export interface DocsStepItem {
  title: DocsLocalizedText;
  description: DocsLocalizedText;
  hint?: DocsLocalizedText;
}

export interface DocsCodeTab {
  id: string;
  label: string;
  filename?: string;
  language: string;
  code: string;
}

export interface DocsCallout {
  variant: 'info' | 'warning' | 'tip';
  title: DocsLocalizedText;
  body: DocsLocalizedText;
}

export interface DocsFaqItem {
  question: DocsLocalizedText;
  answer: DocsLocalizedText;
}

export interface DocsSection {
  id: string;
  title: DocsLocalizedText;
  paragraphs?: DocsLocalizedText[];
  bullets?: DocsLocalizedText[];
  steps?: DocsStepItem[];
  codeTabs?: DocsCodeTab[];
  callout?: DocsCallout;
  embedCorsGenerator?: {
    defaultMode: 'nextcloud' | 's3';
    defaultTarget: 'cloudflare' | 'nginx' | 'caddy' | 'apache' | 's3-json';
  };
  faqs?: DocsFaqItem[];
}

export interface ByosDocsTopic {
  slug: string;
  group: DocsGroupId;
  providerId?: ByosProviderId;
  readMinutes: number;
  updatedAt: string;
  title: DocsLocalizedText;
  shortTitle: DocsLocalizedText;
  summary: DocsLocalizedText;
  seoTitle: DocsLocalizedText;
  seoDescription: DocsLocalizedText;
  keywords: string[];
  sections: DocsSection[];
}

export const BYOS_DOCS_GROUPS: Array<{ id: DocsGroupId; label: DocsLocalizedText }> = [
  { id: 'getting-started', label: { id: 'Mulai Cepat', en: 'Getting Started' } },
  { id: 'self-hosted-s3', label: { id: 'Self-Hosted & S3', en: 'Self-Hosted & S3' } },
  { id: 'decentralized-local', label: { id: 'Terdesentralisasi & Lokal', en: 'Decentralized & Local' } },
  { id: 'tools-help', label: { id: 'Alat & Pemecahan Masalah', en: 'Tools & Troubleshooting' } },
];

export const PROVIDER_TO_DOCS_SLUG: Partial<Record<ByosProviderId, string>> = {
  nextcloud: 'nextcloud',
  's3-compatible': 's3-compatible',
  ipfs: 'ipfs',
  torrent: 'torrent-magnet',
  'custom-byos': 'penyimpanan-lokal',
};

export const BYOS_DOCS_TOPICS: ByosDocsTopic[] = [
  {
    slug: 'pengantar-byos',
    group: 'getting-started',
    readMinutes: 3,
    updatedAt: '2026-12-13',
    title: {
      id: 'Pengantar Penyimpanan Mandiri (BYOS)',
      en: 'Bring Your Own Storage (BYOS) Overview',
    },
    shortTitle: {
      id: 'Pengantar BYOS',
      en: 'BYOS Overview',
    },
    summary: {
      id: 'Pahami cara kerja penyimpanan pribadi di VZ Studio, retensi pratinjau sementara 1–3 jam, serta aturan keamanan endpoint HTTPS.',
      en: 'Understand how personal cloud storage works in VZ Studio, 1–3 hour temporary previews, and HTTPS endpoint security rules.',
    },
    seoTitle: {
      id: 'Panduan BYOS VZ Studio — Simpan Proyek di Cloud Pribadi Anda',
      en: 'VZ Studio BYOS Guide — Store Projects in Your Own Cloud',
    },
    seoDescription: {
      id: 'Pelajari cara menautkan Nextcloud self-hosted, bucket S3/R2/MinIO, IPFS, Magnet Torrent, dan folder lokal ke VZ Media Studio secara aman tanpa lock-in.',
      en: 'Learn how to connect self-hosted Nextcloud, S3/R2/MinIO buckets, IPFS, Magnet Torrents, and local folders to VZ Media Studio securely without vendor lock-in.',
    },
    keywords: ['byos', 'storage', 'penyimpanan', 'privasi', 'ssrf', 'https', 'vzstudio', 'temp', 'retensi'],
    sections: [
      {
        id: 'mengapa-byos',
        title: {
          id: 'Mengapa Memakai Penyimpanan Pribadi?',
          en: 'Why Bring Your Own Storage?',
        },
        paragraphs: [
          {
            id: 'VZ Media Studio dirancang agar berkas proyek kreatif (.vzstudio), video mentah, foto berlapis, dan rekaman audio tetap berada di bawah kendali penuh Anda. Penyimpanan sementara hanya digunakan untuk pratinjau cepat dan dibersihkan otomatis setiap 1–3 jam.',
            en: 'VZ Media Studio is built so your creative project bundles (.vzstudio), raw video clips, layered designs, and audio mixes stay completely under your control. Temporary buffers are strictly used for short previews and automatically cleared every 1–3 hours.',
          },
          {
            id: 'Untuk penyedia self-hosted maupun terdesentralisasi seperti Nextcloud, S3-Compatible (R2 pribadi, MinIO, Backblaze B2, Wasabi, AWS S3), IPFS, BitTorrent, serta folder perangkat lokal, Anda dapat mengaturnya sendiri langsung dari halaman /storage tanpa memerlukan persetujuan admin pusat.',
            en: 'For self-hosted and decentralized providers such as Nextcloud, S3-Compatible buckets (personal R2, MinIO, Backblaze B2, Wasabi, AWS S3), IPFS, BitTorrent, and local device folders, you can configure everything directly from /storage with zero central admin setup.',
          },
        ],
        bullets: [
          {
            id: 'Nextcloud & Nextcloud Self-Hosted — akses langsung via WebDAV menggunakan App Password dan header CORS.',
            en: 'Nextcloud & Self-Hosted Nextcloud — direct WebDAV access using an App Password and CORS headers.',
          },
          {
            id: 'S3 & S3-Compatible — kompatibel dengan Cloudflare R2 pribadi, MinIO, Backblaze B2, Wasabi, dan AWS S3.',
            en: 'S3 & S3-Compatible — works with personal Cloudflare R2, MinIO, Backblaze B2, Wasabi, and AWS S3.',
          },
          {
            id: 'IPFS & BitTorrent/Magnet — muat aset berdasarkan CID konten atau Magnet URI publik yang terverifikasi.',
            en: 'IPFS & BitTorrent/Magnet — load media assets from content-addressed IPFS CIDs or public Magnet URIs.',
          },
          {
            id: 'Folder Perangkat Lokal — ekspor dan buka kembali paket portabel .vzstudio secara offline kapan saja.',
            en: 'Local Device Folders — export and reopen portable .vzstudio project archives completely offline anytime.',
          },
        ],
      },
      {
        id: 'aturan-keamanan-endpoint',
        title: {
          id: 'Aturan Keamanan Endpoint & Validasi Anti-SSRF',
          en: 'Endpoint Security & Anti-SSRF Rules',
        },
        paragraphs: [
          {
            id: 'Setiap alamat endpoint eksternal yang Anda masukkan pada formulir /storage diperiksa secara otomatis untuk melindungi peramban dan jaringan lokal Anda.',
            en: 'Every external storage endpoint you enter in /storage is automatically validated to protect both your browser and private networks.',
          },
        ],
        bullets: [
          {
            id: 'Wajib HTTPS dengan sertifikat TLS valid (http:// tidak diizinkan untuk server eksternal).',
            en: 'HTTPS with a valid TLS certificate is required (plain http:// is rejected for external servers).',
          },
          {
            id: 'Alamat lokal & jaringan privat otomatis ditolak: localhost, 127.0.0.1, ::1, 10.x.x.x, 172.16–31.x.x, 192.168.x.x, 169.254.x.x, serta domain *.local dan *.internal.',
            en: 'Local and private network hosts are automatically blocked: localhost, 127.0.0.1, ::1, 10.x.x.x, 172.16–31.x.x, 192.168.x.x, 169.254.x.x, plus *.local and *.internal domains.',
          },
          {
            id: 'Kredensial profil penyimpanan disimpan di peramban Anda sendiri dan tidak dibagikan ke ruang kolaborasi publik.',
            en: 'Storage profile credentials stay inside your own browser profile and are never broadcast to public collaboration rooms.',
          },
        ],
        callout: {
          variant: 'info',
          title: {
            id: 'Butuh bantuan menulis aturan CORS?',
            en: 'Need help writing CORS headers?',
          },
          body: {
            id: 'Gunakan Generator Snippet CORS interaktif di panduan ini untuk menghasilkan konfigurasi Cloudflare Transform Rule, Nginx, Caddy, Apache, maupun JSON CORS bucket S3 dalam sekali klik.',
            en: 'Use the interactive CORS Snippet Generator in these docs to generate ready-to-paste Cloudflare Transform Rules, Nginx, Caddy, Apache, or S3 CORS JSON configurations in one click.',
          },
        },
      },
      {
        id: 'alur-cepat',
        title: {
          id: 'Ringkasan 3 Langkah Memulai',
          en: '3-Step Quick Start',
        },
        steps: [
          {
            title: { id: 'Siapkan Server atau Penyimpanan Pilihan', en: 'Prepare Your Chosen Storage' },
            description: {
              id: 'Buat App Password (untuk Nextcloud) atau kebijakan CORS bucket (untuk S3/R2/MinIO), atau siapkan CID IPFS / Magnet URI Anda.',
              en: 'Create an App Password (for Nextcloud), add a bucket CORS policy (for S3/R2/MinIO), or prepare your IPFS CID / Magnet URI.',
            },
          },
          {
            title: { id: 'Tautkan Profil di Halaman /storage', en: 'Link Your Profile in /storage' },
            description: {
              id: 'Buka menu Cloud Saya (/storage), pilih jenis penyedia, beri nama profil, masukkan endpoint HTTPS valid, dan simpan.',
              en: 'Open My Cloud (/storage), choose your provider, give the profile a label, enter the valid HTTPS endpoint, and connect.',
            },
          },
          {
            title: { id: 'Ekspor & Buka Kembali Proyek .vzstudio', en: 'Export & Reopen .vzstudio Projects' },
            description: {
              id: 'Di Studio Desain, Multimedia, maupun Mixer Audio, gunakan profil tertaut untuk menyimpan dan memulihkan paket proyek kapan saja.',
              en: 'Inside Design, Multimedia, or Audio Mixer studios, use your linked storage profile to save and restore project bundles anytime.',
            },
          },
        ],
      },
    ],
  },
  {
    slug: 'nextcloud',
    group: 'self-hosted-s3',
    providerId: 'nextcloud',
    readMinutes: 5,
    updatedAt: '2026-12-13',
    title: {
      id: 'Nextcloud & Nextcloud Self-Hosted (WebDAV)',
      en: 'Nextcloud & Self-Hosted Nextcloud (WebDAV)',
    },
    shortTitle: {
      id: 'Nextcloud Self-Hosted',
      en: 'Nextcloud Self-Hosted',
    },
    summary: {
      id: 'Panduan lengkap membuat App Password di akun Nextcloud pribadi Anda, membuka CORS WebDAV di Cloudflare/Nginx/Caddy/Apache, dan menautkannya ke VZ Studio.',
      en: 'Complete guide to creating an App Password on your Nextcloud server, enabling WebDAV CORS in Cloudflare/Nginx/Caddy/Apache, and linking it to VZ Studio.',
    },
    seoTitle: {
      id: 'Setup Nextcloud Self-Hosted & CORS WebDAV — Panduan VZ Studio',
      en: 'Self-Hosted Nextcloud & WebDAV CORS Setup — VZ Studio Docs',
    },
    seoDescription: {
      id: 'Langkah mudah menghubungkan Nextcloud publik maupun self-hosted via WebDAV ke studio.vz.gay: buat App Password dan atur header CORS Nginx, Caddy, Apache, atau Cloudflare.',
      en: 'Step-by-step guide to connecting hosted or self-hosted Nextcloud via WebDAV to studio.vz.gay: create an App Password and configure CORS in Nginx, Caddy, Apache, or Cloudflare.',
    },
    keywords: ['nextcloud', 'webdav', 'app password', 'self-hosted', 'cors', 'nginx', 'caddy', 'apache', 'cloudflare', 'remote.php'],
    sections: [
      {
        id: 'tentang-nextcloud',
        title: {
          id: 'Di Mana Pengaturan Nextcloud Berada?',
          en: 'Where Do Nextcloud Settings Live?',
        },
        paragraphs: [
          {
            id: 'Nextcloud adalah platform cloud mandiri yang berjalan di server Anda sendiri atau penyedia hosting Nextcloud pilihan Anda (misalnya https://cloud.domainanda.com). Anda tidak perlu mendaftar apa pun di situs nextcloud.com — seluruh pengaturan dilakukan langsung di alamat server Nextcloud Anda dan reverse proxy di depannya.',
            en: 'Nextcloud is a self-hosted cloud platform running on your own server or chosen Nextcloud host (for example https://cloud.yourdomain.com). You never need to register an app on nextcloud.com — all configuration lives directly on your Nextcloud instance and its reverse proxy.',
          },
        ],
        callout: {
          variant: 'tip',
          title: {
            id: 'Format Alamat Endpoint WebDAV Nextcloud',
            en: 'Nextcloud WebDAV Endpoint Format',
          },
          body: {
            id: 'Alamat standar WebDAV Nextcloud berbentuk https://cloud.domainanda.com/remote.php/dav/files/<username>/. Anda bisa melihat alamat persisnya di pojok kiri bawah menu Files → Files settings pada Nextcloud Anda.',
            en: 'Standard Nextcloud WebDAV URLs follow https://cloud.yourdomain.com/remote.php/dav/files/<username>/. You can copy the exact URL from the bottom-left Files settings panel inside your Nextcloud web interface.',
          },
        },
      },
      {
        id: 'buat-app-password',
        title: {
          id: 'Langkah 1 — Buat App Password di Nextcloud',
          en: 'Step 1 — Create an App Password in Nextcloud',
        },
        paragraphs: [
          {
            id: 'Selalu gunakan App Password khusus (bukan kata sandi login utama Anda) agar akses VZ Media Studio mudah dicabut kapan saja dari daftar perangkat.',
            en: 'Always generate a dedicated App Password instead of using your main account password so you can revoke VZ Media Studio access independently at any time.',
          },
        ],
        steps: [
          {
            title: { id: 'Masuk ke Server Nextcloud Anda', en: 'Sign In to Your Nextcloud Instance' },
            description: {
              id: 'Buka alamat Nextcloud pribadi Anda (contoh: https://cloud.domainanda.com) lalu klik foto profil di pojok kanan atas.',
              en: 'Open your Nextcloud server URL (e.g. https://cloud.yourdomain.com) and click your profile avatar in the top-right corner.',
            },
          },
          {
            title: { id: 'Buka Personal Settings → Security', en: 'Open Personal Settings → Security' },
            description: {
              id: 'Pilih menu Personal settings (Pengaturan Pribadi), lalu klik tab Security (Keamanan) di bilah samping kiri.',
              en: 'Select Personal settings, then click the Security tab in the left navigation bar.',
            },
          },
          {
            title: { id: 'Buat App Password Baru', en: 'Create New App Password' },
            description: {
              id: 'Gulir ke bagian bawah (Devices & sessions), ketik nama aplikasi "VZ Media Studio", lalu klik Create new app password.',
              en: 'Scroll down to Devices & sessions, type "VZ Media Studio" as the app name, and click Create new app password.',
            },
            hint: {
              id: 'Simpan username dan sandi acak yang muncul — Nextcloud hanya menampilkannya satu kali.',
              en: 'Copy the generated username and token — Nextcloud only displays the password once.',
            },
          },
        ],
      },
      {
        id: 'atur-cors-nextcloud',
        title: {
          id: 'Langkah 2 — Izinkan CORS WebDAV pada Reverse Proxy / Cloudflare',
          en: 'Step 2 — Enable WebDAV CORS on Your Reverse Proxy or Cloudflare',
        },
        paragraphs: [
          {
            id: 'Pengaturan CORS tidak ada di menu tampilan web Nextcloud, melainkan dipasang di lapisan web server/proxy yang melayani domain Nextcloud Anda (Cloudflare Transform Rule, Nginx, Caddy, atau Apache) agar peramban dari https://studio.vz.gay diizinkan mengirim metode WebDAV seperti PROPFIND, MKCOL, GET, PUT, dan DELETE.',
            en: 'CORS headers are not configured inside the Nextcloud web UI — they belong on the web server or proxy in front of your Nextcloud domain (Cloudflare Transform Rule, Nginx, Caddy, or Apache) so browsers on https://studio.vz.gay can issue WebDAV methods (PROPFIND, MKCOL, GET, PUT, DELETE).',
          },
        ],
        embedCorsGenerator: {
          defaultMode: 'nextcloud',
          defaultTarget: 'cloudflare',
        },
      },
      {
        id: 'tautkan-nextcloud',
        title: {
          id: 'Langkah 3 — Tautkan di Halaman /storage',
          en: 'Step 3 — Link in /storage',
        },
        steps: [
          {
            title: { id: 'Pilih Kartu Nextcloud (Cloud & Self-Hosted)', en: 'Select Nextcloud (Cloud & Self-Hosted)' },
            description: {
              id: 'Buka https://studio.vz.gay/storage, filter kategori Self-Hosted atau pilih langsung kartu Nextcloud.',
              en: 'Open https://studio.vz.gay/storage, filter by Self-Hosted or select the Nextcloud provider card directly.',
            },
          },
          {
            title: { id: 'Isi Endpoint WebDAV HTTPS & Folder Proyek', en: 'Enter HTTPS WebDAV Endpoint & Project Folder' },
            description: {
              id: 'Masukkan URL https://cloud.domainanda.com/remote.php/dav/files/<username>/ dan folder tujuan misalnya /VZ-Studio, lalu klik Tautkan Penyimpanan.',
              en: 'Paste https://cloud.yourdomain.com/remote.php/dav/files/<username>/ and set the target folder such as /VZ-Studio, then click Connect Storage.',
            },
          },
        ],
      },
      {
        id: 'faq-nextcloud',
        title: { id: 'Pertanyaan Umum Nextcloud', en: 'Nextcloud FAQ' },
        faqs: [
          {
            question: {
              id: 'Apakah saya bisa memakai Nextcloud di jaringan lokal (192.168.x.x) atau localhost?',
              en: 'Can I connect a local LAN Nextcloud (192.168.x.x) or localhost?',
            },
            answer: {
              id: 'Tidak langsung lewat IP privat karena proteksi anti-SSRF dan kebijakan keamanan HTTPS peramban. Pasang domain HTTPS publik (misalnya melalui Cloudflare Tunnel atau reverse proxy ber-TLS) agar dapat ditautkan dengan aman.',
              en: 'Not via private LAN IPs due to anti-SSRF and browser HTTPS rules. Expose your server over a valid public HTTPS domain (such as via a TLS reverse proxy or Cloudflare Tunnel) before connecting.',
            },
          },
          {
            question: {
              id: 'Bagaimana jika saya memakai penyedia Nextcloud terkelola tanpa akses Nginx/Cloudflare?',
              en: 'What if I use a managed Nextcloud host without Nginx/Cloudflare access?',
            },
            answer: {
              id: 'Jika penyedia hosting Anda tidak mengaktifkan header CORS pada /remote.php/dav/, peramban akan memblokir akses WebDAV langsung. Anda tetap dapat mengunduh paket proyek .vzstudio lalu menyinkronkannya melalui aplikasi desktop Nextcloud.',
              en: 'If your managed host does not expose CORS headers on /remote.php/dav/, browsers will block direct WebDAV calls. You can still export portable .vzstudio bundles and sync them through the Nextcloud desktop client.',
            },
          },
        ],
      },
    ],
  },
  {
    slug: 's3-compatible',
    group: 'self-hosted-s3',
    providerId: 's3-compatible',
    readMinutes: 5,
    updatedAt: '2026-12-13',
    title: {
      id: 'S3 & S3-Compatible (R2 Pribadi, MinIO, B2, Wasabi, AWS S3)',
      en: 'S3 & S3-Compatible (Personal R2, MinIO, B2, Wasabi, AWS S3)',
    },
    shortTitle: {
      id: 'S3 / R2 / MinIO',
      en: 'S3 / R2 / MinIO',
    },
    summary: {
      id: 'Cara menyiapkan kebijakan CORS JSON, endpoint HTTPS, dan akses bucket pribadi pada Cloudflare R2, MinIO self-hosted, Backblaze B2, Wasabi, dan Amazon S3.',
      en: 'How to configure bucket CORS JSON, HTTPS endpoints, and scoped access on personal Cloudflare R2, self-hosted MinIO, Backblaze B2, Wasabi, and Amazon S3.',
    },
    seoTitle: {
      id: 'Setup S3, Cloudflare R2 Pribadi, MinIO & Backblaze B2 — VZ Studio',
      en: 'S3, Personal R2, MinIO & Backblaze B2 Setup — VZ Studio Docs',
    },
    seoDescription: {
      id: 'Panduan lengkap konfigurasi CORS JSON dan endpoint HTTPS untuk menautkan bucket Cloudflare R2 pribadi, MinIO, Backblaze B2, Wasabi, dan AWS S3 ke studio.vz.gay.',
      en: 'Complete guide to configuring bucket CORS JSON and HTTPS endpoints to connect personal Cloudflare R2, MinIO, Backblaze B2, Wasabi, and AWS S3 to studio.vz.gay.',
    },
    keywords: ['s3', 'r2', 'cloudflare r2', 'minio', 'backblaze b2', 'wasabi', 'aws', 'bucket', 'cors json', 'object storage'],
    sections: [
      {
        id: 'penyedia-s3-didukung',
        title: {
          id: 'Format Endpoint S3 yang Didukung',
          en: 'Supported S3 Endpoint Formats',
        },
        paragraphs: [
          {
            id: 'Semua layanan penyimpanan objek yang mendukung S3 API melalui HTTPS publik dapat dihubungkan sebagai profil penyimpanan proyek Anda.',
            en: 'Any object storage service exposing an S3-compatible API over public HTTPS can be connected as your project storage profile.',
          },
        ],
        bullets: [
          {
            id: 'Cloudflare R2 pribadi: https://<account-id>.r2.cloudflarestorage.com atau Custom Domain bucket HTTPS Anda.',
            en: 'Personal Cloudflare R2: https://<account-id>.r2.cloudflarestorage.com or your bucket HTTPS Custom Domain.',
          },
          {
            id: 'MinIO Self-Hosted: https://s3.domainanda.com (wajib HTTPS publik via Nginx/Caddy/Cloudflare).',
            en: 'Self-Hosted MinIO: https://s3.yourdomain.com (must be public HTTPS behind Nginx/Caddy/Cloudflare).',
          },
          {
            id: 'Backblaze B2: https://s3.<region>.backblazeb2.com (contoh: s3.us-west-004.backblazeb2.com).',
            en: 'Backblaze B2: https://s3.<region>.backblazeb2.com (e.g. s3.us-west-004.backblazeb2.com).',
          },
          {
            id: 'Wasabi & Amazon S3: https://s3.<region>.wasabisys.com atau https://s3.<region>.amazonaws.com.',
            en: 'Wasabi & Amazon S3: https://s3.<region>.wasabisys.com or https://s3.<region>.amazonaws.com.',
          },
        ],
      },
      {
        id: 'pasang-cors-s3',
        title: {
          id: 'Langkah 1 — Pasang Kebijakan CORS pada Bucket',
          en: 'Step 1 — Apply a Bucket CORS Policy',
        },
        paragraphs: [
          {
            id: 'Agar browser dari https://studio.vz.gay dapat mengunggah dan membaca berkas proyek langsung ke bucket Anda, tambahkan kebijakan CORS JSON pada pengaturan bucket (di Cloudflare R2 → Settings → CORS Policy, AWS S3 → Permissions → CORS, Backblaze B2 → Bucket Settings → CORS Rules, atau env MINIO_API_CORS_ALLOW_ORIGIN di MinIO).',
            en: 'So browsers on https://studio.vz.gay can upload and read project files directly to your bucket, attach a CORS JSON policy in your bucket settings (Cloudflare R2 → Settings → CORS Policy, AWS S3 → Permissions → CORS, Backblaze B2 → Bucket Settings → CORS Rules, or MINIO_API_CORS_ALLOW_ORIGIN on MinIO).',
          },
        ],
        embedCorsGenerator: {
          defaultMode: 's3',
          defaultTarget: 's3-json',
        },
      },
      {
        id: 'prinsip-kunci-aman',
        title: {
          id: 'Langkah 2 — Gunakan Kunci Akses Terbatas (Least Privilege)',
          en: 'Step 2 — Use Bucket-Scoped Least-Privilege Credentials',
        },
        steps: [
          {
            title: { id: 'Buat Bucket Khusus Proyek Kreatif', en: 'Create a Dedicated Creative Bucket' },
            description: {
              id: 'Pisahkan bucket untuk proyek studio (misalnya vz-studio-projects) dari data sensitif atau cadangan sistem lainnya.',
              en: 'Keep studio projects in a dedicated bucket (such as vz-studio-projects) separate from unrelated backups or sensitive data.',
            },
          },
          {
            title: { id: 'Batasi Izin Token Hanya ke 1 Bucket', en: 'Scope Token Permissions to One Bucket' },
            description: {
              id: 'Berikan izin Object Read & Write khusus untuk bucket tersebut saja — hindari memakai root key akun.',
              en: 'Grant Object Read & Write only to that specific bucket — never use account-wide root keys.',
            },
          },
          {
            title: { id: 'Tautkan Endpoint & Nama Bucket di /storage', en: 'Connect Endpoint & Bucket Name in /storage' },
            description: {
              id: 'Buka /storage, pilih S3 / S3-Compatible API, isi URL endpoint HTTPS dan nama bucket pada kolom Folder Proyek / Nama Bucket.',
              en: 'Open /storage, select S3 / S3-Compatible API, enter your HTTPS endpoint URL and bucket name in the Project Folder / Bucket field.',
            },
          },
        ],
      },
    ],
  },
  {
    slug: 'ipfs',
    group: 'decentralized-local',
    providerId: 'ipfs',
    readMinutes: 4,
    updatedAt: '2026-12-13',
    title: {
      id: 'IPFS (CID & Pinning Gateway)',
      en: 'IPFS (CID & Pinning Gateways)',
    },
    shortTitle: {
      id: 'IPFS & Gateway',
      en: 'IPFS & Gateways',
    },
    summary: {
      id: 'Muat aset media melalui Content Identifier (CID) IPFS atau hubungkan gateway HTTPS pribadi (Kubo, Pinata, Filebase, Storacha).',
      en: 'Load media assets via IPFS Content Identifiers (CIDs) or connect your dedicated HTTPS IPFS gateway (Kubo, Pinata, Filebase, Storacha).',
    },
    seoTitle: {
      id: 'Panduan IPFS & Gateway BYOS — VZ Media Studio',
      en: 'IPFS & Gateway BYOS Guide — VZ Media Studio Docs',
    },
    seoDescription: {
      id: 'Cara menghubungkan ipfs:// CID dan gateway HTTPS IPFS pribadi (Kubo, Pinata, Filebase) ke VZ Media Studio untuk penyimpanan media terdesentralisasi.',
      en: 'How to connect ipfs:// CIDs and private HTTPS IPFS gateways (Kubo, Pinata, Filebase) to VZ Media Studio for decentralized media storage.',
    },
    keywords: ['ipfs', 'cid', 'bafy', 'gateway', 'pinata', 'kubo', 'filebase', 'decentralized', 'web3'],
    sections: [
      {
        id: 'format-cid-gateway',
        title: {
          id: 'Format Alamat IPFS yang Diterima',
          en: 'Accepted IPFS Address Formats',
        },
        paragraphs: [
          {
            id: 'VZ Media Studio menerima dua format utama untuk profil IPFS di halaman /storage: alamat URI berbasis CID konten secara langsung maupun URL gateway HTTPS pribadi Anda.',
            en: 'VZ Media Studio accepts two formats for IPFS profiles in /storage: direct content-addressed CID URIs or your own HTTPS gateway URL.',
          },
        ],
        codeTabs: [
          {
            id: 'ipfs-uri',
            label: 'IPFS CID URI',
            language: 'text',
            code: `ipfs://bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi`,
          },
          {
            id: 'ipfs-gateway',
            label: 'Custom HTTPS Gateway',
            language: 'text',
            code: `https://ipfs.domainanda.com/ipfs/bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi`,
          },
        ],
      },
      {
        id: 'setup-gateway-kubo',
        title: {
          id: 'Mengaktifkan CORS pada Node Kubo Self-Hosted',
          en: 'Enabling CORS on Self-Hosted Kubo Nodes',
        },
        paragraphs: [
          {
            id: 'Jika Anda menjalankan node IPFS Kubo sendiri di belakang domain HTTPS publik, pastikan header CORS gateway mengizinkan origin https://studio.vz.gay agar kanvas desain dan timeline video dapat membaca media tanpa tainted canvas.',
            en: 'If you run your own Kubo IPFS node behind a public HTTPS domain, allow https://studio.vz.gay in gateway CORS headers so the design canvas and video timeline can read media cleanly without canvas taint errors.',
          },
        ],
        codeTabs: [
          {
            id: 'kubo-cli',
            label: 'Kubo CLI Config',
            filename: 'terminal',
            language: 'bash',
            code: `ipfs config --json Gateway.HTTPHeaders.Access-Control-Allow-Origin '["https://studio.vz.gay"]'
ipfs config --json Gateway.HTTPHeaders.Access-Control-Allow-Methods '["GET", "HEAD", "OPTIONS"]'
ipfs config --json Gateway.HTTPHeaders.Access-Control-Allow-Headers '["Range", "Content-Type"]'`,
          },
        ],
        callout: {
          variant: 'warning',
          title: {
            id: 'Pastikan Berkas Sudah Di-Pin',
            en: 'Make Sure Assets Are Pinned',
          },
          body: {
            id: 'Data IPFS yang tidak di-pin pada node aktif atau layanan pinning dapat hilang saat garbage collection. Selalu pin CID aset penting Anda sebelum memakainya di proyek tim.',
            en: 'Unpinned IPFS objects can disappear after garbage collection. Always pin important project CIDs on an active node or pinning service before relying on them in team projects.',
          },
        },
      },
    ],
  },
  {
    slug: 'torrent-magnet',
    group: 'decentralized-local',
    providerId: 'torrent',
    readMinutes: 3,
    updatedAt: '2026-12-13',
    title: {
      id: 'BitTorrent & Magnet URI',
      en: 'BitTorrent & Magnet URIs',
    },
    shortTitle: {
      id: 'BitTorrent / Magnet',
      en: 'BitTorrent / Magnet',
    },
    summary: {
      id: 'Panduan menautkan aset media publik berbasis Magnet URI (xt=urn:btih:...) untuk distribusi berkas besar secara peer-to-peer.',
      en: 'Guide to linking public media assets via Magnet URIs (xt=urn:btih:...) for peer-to-peer distribution of large project packs.',
    },
    seoTitle: {
      id: 'Panduan BitTorrent & Magnet URI BYOS — VZ Media Studio',
      en: 'BitTorrent & Magnet URI BYOS Guide — VZ Media Studio Docs',
    },
    seoDescription: {
      id: 'Pelajari format Magnet URI yang didukung VZ Media Studio dan praktik terbaik tracker WebSocket HTTPS untuk berbagi aset media kreatif berkapasitas besar.',
      en: 'Learn the Magnet URI format supported by VZ Media Studio and best practices for HTTPS WebSocket trackers when sharing large creative asset packs.',
    },
    keywords: ['torrent', 'bittorrent', 'magnet', 'btih', 'webtorrent', 'p2p', 'tracker'],
    sections: [
      {
        id: 'format-magnet-uri',
        title: {
          id: 'Format Magnet URI Valid',
          en: 'Valid Magnet URI Format',
        },
        paragraphs: [
          {
            id: 'Profil BitTorrent / Magnet di /storage bersifat baca-saja (read-only) dan cocok untuk mendistribusikan paket stok video, koleksi sampel audio, atau arsip proyek kolaborasi berukuran besar secara publik.',
            en: 'BitTorrent / Magnet profiles in /storage are read-only and ideal for distributing public stock footage packs, audio sample kits, or large collaborative project archives.',
          },
        ],
        codeTabs: [
          {
            id: 'magnet-example',
            label: 'Contoh Magnet URI',
            language: 'text',
            code: `magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567&dn=Paket-Sampel-Audio-VZ&tr=wss%3A%2F%2Ftracker.domainanda.com`,
          },
        ],
        bullets: [
          {
            id: 'Harus diawali dengan magnet:?xt=urn:btih: diikuti hash info (minimal 20 karakter heksadesimal/base32).',
            en: 'Must begin with magnet:?xt=urn:btih: followed by a valid info hash (at least 20 hex/base32 characters).',
          },
          {
            id: 'Untuk pemutaran langsung di peramban (WebTorrent), sertakan tracker WebSocket aman (wss://...) dan aktifkan WebSeed HTTPS bila tersedia.',
            en: 'For browser-based peer discovery (WebTorrent), include secure WebSocket trackers (wss://...) and an HTTPS WebSeed when available.',
          },
        ],
      },
    ],
  },
  {
    slug: 'penyimpanan-lokal',
    group: 'decentralized-local',
    providerId: 'custom-byos',
    readMinutes: 3,
    updatedAt: '2026-12-13',
    title: {
      id: 'Folder Perangkat Lokal & Paket Portabel .vzstudio',
      en: 'Local Device Folders & Portable .vzstudio Bundles',
    },
    shortTitle: {
      id: 'Folder Lokal & .vzstudio',
      en: 'Local Folder & .vzstudio',
    },
    summary: {
      id: 'Simpan dan buka kembali proyek Desain, Multimedia, maupun Mixer Audio 100% di komputer Anda tanpa server cloud melalui arsip portabel .vzstudio.',
      en: 'Save and reopen Design, Multimedia, and Audio Mixer projects 100% on your own computer without any cloud server using portable .vzstudio archives.',
    },
    seoTitle: {
      id: 'Penyimpanan Lokal & Paket Proyek .vzstudio — VZ Media Studio',
      en: 'Local Storage & .vzstudio Project Bundles — VZ Media Studio Docs',
    },
    seoDescription: {
      id: 'Cara menyimpan proyek VZ Studio secara lokal di perangkat Anda dalam paket portabel .vzstudio dan memindahkannya bebas antar perangkat maupun cloud pribadi.',
      en: 'How to store VZ Studio projects locally on your computer as portable .vzstudio archives and move them freely across devices or personal clouds.',
    },
    keywords: ['lokal', 'local', 'offline', 'vzstudio', 'arsip', 'backup', 'perangkat', 'webdav kustom'],
    sections: [
      {
        id: 'mode-perangkat-lokal',
        title: {
          id: 'Mengaktifkan Mode Perangkat Lokal',
          en: 'Enabling Local Device Mode',
        },
        steps: [
          {
            title: { id: 'Buka /storage dan Pilih Kustom & Lokal', en: 'Open /storage and Choose Custom & Local' },
            description: {
              id: 'Pilih kartu "Bring Your Own Storage (WebDAV / Folder Lokal)" pada halaman /storage.',
              en: 'Select the "Bring Your Own Storage (WebDAV / Local Folder)" card on /storage.',
            },
          },
          {
            title: { id: 'Klik Tombol "Gunakan Perangkat Lokal"', en: 'Click "Use Local Device"' },
            description: {
              id: 'Tombol pintasan akan mengisi endpoint local-device secara otomatis. Beri nama profil (misalnya "Laptop Kerja") lalu klik Tautkan Penyimpanan.',
              en: 'The shortcut fills in local-device automatically. Label your profile (for example "Work Laptop") and click Connect Storage.',
            },
          },
          {
            title: { id: 'Simpan & Cadangkan Paket .vzstudio', en: 'Save & Back Up .vzstudio Archives' },
            description: {
              id: 'Setiap proyek yang diekspor ke paket .vzstudio berisi manifest proyek, susunan layer/timeline/deck, serta aset pendukung dalam format ZIP standar yang mudah dicadangkan ke flashdisk, NAS, atau Syncthing.',
              en: 'Each exported .vzstudio bundle is a standard ZIP archive containing project metadata, layers/timeline/deck state, and bundled assets — easy to back up to a USB drive, NAS, or Syncthing.',
            },
          },
        ],
      },
      {
        id: 'webdav-kustom',
        title: {
          id: 'Menggunakan Server WebDAV Kustom Lainnya',
          en: 'Connecting Any Other Custom WebDAV Server',
        },
        paragraphs: [
          {
            id: 'Selain folder lokal, kartu yang sama juga mendukung server WebDAV kustom (seperti ownCloud, Seafile, Synology WebDAV, atau Caddy WebDAV) selama dapat diakses melalui HTTPS publik dan memiliki header CORS yang mengizinkan https://studio.vz.gay.',
            en: 'Alongside local folders, the same provider card supports any custom WebDAV server (such as ownCloud, Seafile, Synology WebDAV, or Caddy WebDAV) as long as it is served over public HTTPS with CORS headers allowing https://studio.vz.gay.',
          },
        ],
      },
    ],
  },
  {
    slug: 'cors-generator',
    group: 'tools-help',
    readMinutes: 2,
    updatedAt: '2026-12-13',
    title: {
      id: 'Generator Snippet CORS & Validator Endpoint',
      en: 'Interactive CORS Snippet Generator & Endpoint Validator',
    },
    shortTitle: {
      id: 'Generator CORS',
      en: 'CORS Generator',
    },
    summary: {
      id: 'Buat konfigurasi header CORS siap tempel untuk Cloudflare Transform Rule, Nginx, Caddy, Apache, dan S3/R2/MinIO JSON sekaligus uji validitas URL endpoint Anda.',
      en: 'Generate ready-to-paste CORS configs for Cloudflare Transform Rules, Nginx, Caddy, Apache, and S3/R2/MinIO JSON, and test your endpoint URL against anti-SSRF rules.',
    },
    seoTitle: {
      id: 'Generator Snippet CORS (Nextcloud, S3, R2, MinIO) — VZ Studio',
      en: 'CORS Snippet Generator (Nextcloud, S3, R2, MinIO) — VZ Studio',
    },
    seoDescription: {
      id: 'Alat interaktif gratis untuk membuat konfigurasi CORS Cloudflare, Nginx, Caddy, Apache, dan bucket S3/R2/MinIO agar terhubung mulus ke studio.vz.gay.',
      en: 'Free interactive tool to generate CORS snippets for Cloudflare, Nginx, Caddy, Apache, and S3/R2/MinIO buckets for seamless connection to studio.vz.gay.',
    },
    keywords: ['generator', 'cors', 'cloudflare', 'nginx', 'caddy', 'apache', 's3', 'json', 'validator', 'ssrf'],
    sections: [
      {
        id: 'generator-interaktif',
        title: {
          id: 'Susun Konfigurasi CORS untuk Server Anda',
          en: 'Generate CORS Configuration for Your Server',
        },
        paragraphs: [
          {
            id: 'Masukkan domain server self-hosted atau nama bucket Anda di bawah ini. Seluruh proses berjalan 100% di peramban Anda — domain dan nama bucket tidak dikirim ke server mana pun.',
            en: 'Enter your self-hosted domain or bucket name below. Everything runs 100% locally in your browser — your domain and bucket name are never sent to any server.',
          },
        ],
        embedCorsGenerator: {
          defaultMode: 'nextcloud',
          defaultTarget: 'nginx',
        },
      },
    ],
  },
  {
    slug: 'troubleshooting',
    group: 'tools-help',
    readMinutes: 4,
    updatedAt: '2026-12-13',
    title: {
      id: 'Pemecahan Masalah Koneksi BYOS',
      en: 'BYOS Connection Troubleshooting',
    },
    shortTitle: {
      id: 'Pemecahan Masalah',
      en: 'Troubleshooting',
    },
    summary: {
      id: 'Solusi cepat untuk kendala CORS preflight OPTIONS, penolakan IP privat anti-SSRF, sertifikat HTTPS, dan error autentikasi 401/403 pada WebDAV maupun S3.',
      en: 'Quick fixes for CORS preflight OPTIONS errors, anti-SSRF private IP rejections, HTTPS certificate issues, and 401/403 WebDAV or S3 auth errors.',
    },
    seoTitle: {
      id: 'Pemecahan Masalah BYOS, CORS & WebDAV — Panduan VZ Studio',
      en: 'BYOS, CORS & WebDAV Troubleshooting — VZ Studio Docs',
    },
    seoDescription: {
      id: 'Atasi error CORS preflight OPTIONS, blokir IP lokal anti-SSRF, sertifikat TLS, dan 401/403 saat menautkan Nextcloud atau bucket S3 ke VZ Media Studio.',
      en: 'Fix CORS preflight OPTIONS failures, anti-SSRF local IP blocks, TLS issues, and 401/403 errors when linking Nextcloud or S3 buckets to VZ Media Studio.',
    },
    keywords: ['error', 'troubleshoot', 'masalah', 'options', 'preflight', '401', '403', 'ssl', 'tls', 'cors', 'ssrf'],
    sections: [
      {
        id: 'masalah-umum',
        title: {
          id: 'Daftar Kendala & Cara Mengatasinya',
          en: 'Common Issues & Solutions',
        },
        faqs: [
          {
            question: {
              id: 'Browser menampilkan "Blocked by CORS policy" pada permintaan OPTIONS',
              en: 'Browser reports "Blocked by CORS policy" on OPTIONS preflight',
            },
            answer: {
              id: 'Pastikan reverse proxy Anda membalas permintaan metode OPTIONS langsung dengan status 204 No Content beserta header Access-Control-Allow-Origin: https://studio.vz.gay, Access-Control-Allow-Methods (termasuk PROPFIND & MKCOL untuk WebDAV), dan Access-Control-Allow-Headers (Authorization, Content-Type, Depth).',
              en: 'Ensure your reverse proxy responds directly to HTTP OPTIONS requests with 204 No Content plus Access-Control-Allow-Origin: https://studio.vz.gay, Access-Control-Allow-Methods (including PROPFIND & MKCOL for WebDAV), and Access-Control-Allow-Headers (Authorization, Content-Type, Depth).',
            },
          },
          {
            question: {
              id: 'Formulir /storage menolak URL dengan pesan "Alamat jaringan lokal/privat tidak diizinkan"',
              en: '/storage rejects my URL with "Local/private network addresses are not allowed"',
            },
            answer: {
              id: 'Ini adalah proteksi keamanan anti-SSRF. Jangan masukkan alamat seperti http://192.168.1.10 atau localhost:8080. Arahkan domain publik ber-HTTPS (misalnya https://cloud.domainanda.com) ke server Anda, atau gunakan mode Perangkat Lokal untuk penyimpanan offline.',
              en: 'This is expected anti-SSRF protection. Do not enter addresses like http://192.168.1.10 or localhost:8080. Expose your server over a valid public HTTPS domain (e.g. https://cloud.yourdomain.com), or use Local Device mode for offline storage.',
            },
          },
          {
            question: {
              id: 'Nextcloud mengembalikan 401 Unauthorized meski password benar',
              en: 'Nextcloud returns 401 Unauthorized even with the right password',
            },
            answer: {
              id: 'Jika 2FA (Two-Factor Authentication) aktif pada akun Nextcloud Anda, kata sandi utama tidak dapat dipakai untuk WebDAV. Buat App Password baru di Personal settings → Security → Devices & sessions, dan pastikan header Authorization diteruskan oleh reverse proxy.',
              en: 'When 2FA is enabled on Nextcloud, your regular login password will not work for WebDAV. Create a dedicated App Password under Personal settings → Security → Devices & sessions, and verify your proxy forwards the Authorization header.',
            },
          },
          {
            question: {
              id: 'Unggahan ke S3 / R2 / MinIO gagal saat membaca ETag',
              en: 'Uploads to S3 / R2 / MinIO fail when reading ETag',
            },
            answer: {
              id: 'Tambahkan "ETag" di dalam daftar ExposeHeaders pada kebijakan CORS JSON bucket Anda agar browser dapat memverifikasi integritas unggahan multipart.',
              en: 'Include "ETag" inside ExposeHeaders in your bucket CORS JSON policy so the browser can verify multipart upload integrity.',
            },
          },
        ],
      },
    ],
  },
];

export const DEFAULT_BYOS_DOCS_SLUG = BYOS_DOCS_TOPICS[0].slug;

export function findByosDocsTopic(slug: string | null | undefined): ByosDocsTopic | null {
  if (!slug) return BYOS_DOCS_TOPICS[0];
  const normalized = slug.trim().toLowerCase().replace(/^\/+|\/+$/g, '');
  if (!normalized || normalized === 'index') return BYOS_DOCS_TOPICS[0];
  return BYOS_DOCS_TOPICS.find((t) => t.slug === normalized) || null;
}

export interface DocsSearchHit {
  topicSlug: string;
  sectionId: string | null;
  title: string;
  sectionTitle: string | null;
  excerpt: string;
  groupLabel: string;
}

export function searchByosDocs(rawQuery: string, lang: Language): DocsSearchHit[] {
  const query = rawQuery.trim().toLowerCase();
  const groupLabelMap = new Map(BYOS_DOCS_GROUPS.map((g) => [g.id, g.label[lang]]));

  if (!query) {
    return BYOS_DOCS_TOPICS.map((topic) => ({
      topicSlug: topic.slug,
      sectionId: null,
      title: topic.title[lang],
      sectionTitle: null,
      excerpt: topic.summary[lang],
      groupLabel: groupLabelMap.get(topic.group) || topic.group,
    }));
  }

  const tokens = query.split(/\s+/).filter(Boolean);
  const hits: Array<{ score: number; hit: DocsSearchHit }> = [];

  for (const topic of BYOS_DOCS_TOPICS) {
    const groupLabel = groupLabelMap.get(topic.group) || topic.group;
    const topicHaystack = [
      topic.title.id,
      topic.title.en,
      topic.summary.id,
      topic.summary.en,
      ...topic.keywords,
    ]
      .join(' ')
      .toLowerCase();

    if (tokens.every((tok) => topicHaystack.includes(tok))) {
      const titleBoost = topic.title[lang].toLowerCase().includes(query) ? 20 : 10;
      hits.push({
        score: titleBoost,
        hit: {
          topicSlug: topic.slug,
          sectionId: null,
          title: topic.title[lang],
          sectionTitle: null,
          excerpt: topic.summary[lang],
          groupLabel,
        },
      });
    }

    for (const sec of topic.sections) {
      const secTextParts: string[] = [sec.title.id, sec.title.en];
      sec.paragraphs?.forEach((p) => secTextParts.push(p.id, p.en));
      sec.bullets?.forEach((b) => secTextParts.push(b.id, b.en));
      sec.steps?.forEach((s) => secTextParts.push(s.title.id, s.title.en, s.description.id, s.description.en));
      sec.faqs?.forEach((f) => secTextParts.push(f.question.id, f.question.en, f.answer.id, f.answer.en));
      const secHaystack = `${secTextParts.join(' ')} ${topic.keywords.join(' ')}`.toLowerCase();

      if (tokens.every((tok) => secHaystack.includes(tok))) {
        const excerptSource =
          sec.paragraphs?.[0]?.[lang] ||
          sec.steps?.[0]?.description[lang] ||
          sec.faqs?.[0]?.question[lang] ||
          topic.summary[lang];
        const secBoost = sec.title[lang].toLowerCase().includes(query) ? 15 : 5;
        hits.push({
          score: secBoost,
          hit: {
            topicSlug: topic.slug,
            sectionId: sec.id,
            title: topic.title[lang],
            sectionTitle: sec.title[lang],
            excerpt: excerptSource.slice(0, 140),
            groupLabel,
          },
        });
      }
    }
  }

  // Deduplicate by topicSlug + sectionId and sort by highest score
  const seen = new Set<string>();
  return hits
    .sort((a, b) => b.score - a.score)
    .filter(({ hit }) => {
      const key = `${hit.topicSlug}#${hit.sectionId || ''}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, 12)
    .map((h) => h.hit);
}
