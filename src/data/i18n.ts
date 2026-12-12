import type { Language } from '../types/converter';

export const APP_VERSION = 'v0.8.0-dev';

export const ECOSYSTEM_LINKS = [
  { label: 'vz.gay', desc: { id: 'Portal Utama', en: 'Main Portal' }, url: 'https://vz.gay' },
  { label: 'myaccount.vz.gay', desc: { id: 'Profil Akun VZ', en: 'VZ Account Profile' }, url: 'https://myaccount.vz.gay' },
  { label: 'desk.vz.gay', desc: { id: 'VZ Desk (17 Aplikasi)', en: 'VZ Desk (17 Apps)' }, url: 'https://desk.vz.gay' },
  { label: 'builder.vz.gay', desc: { id: 'VZ Builder (3-in-1)', en: 'VZ Builder (3-in-1)' }, url: 'https://builder.vz.gay' },
  { label: 'fit.vz.gay', desc: { id: 'VZ Fit & Health', en: 'VZ Fit & Health' }, url: 'https://fit.vz.gay' },
  { label: 'data.vz.gay', desc: { id: 'VZ Data (Drive)', en: 'VZ Data (Drive)' }, url: 'https://data.vz.gay' },
  { label: 'files.vz.gay', desc: { id: 'VZ Files', en: 'VZ Files' }, url: 'https://files.vz.gay' },
  { label: 'mail.vz.gay', desc: { id: 'VZ Mail & Links', en: 'VZ Mail & Links' }, url: 'https://mail.vz.gay' },
  { label: 'work.vz.gay', desc: { id: 'VZ Work (Segera Hadir)', en: 'VZ Work (Coming Soon)' }, url: 'https://work.vz.gay' },
];

export const LEGAL_CONTACTS = {
  abuse: 'abuse@imy.li',
  legal: 'legal@vz.gay',
  privacy: 'privacy@vz.gay',
};

export interface CopyDict {
  brandTitle: string;
  brandSubtitle: string;
  newConvertBtn: string;
  navGroups: {
    workspace: string;
    ecosystem: string;
  };
  navItems: {
    converter: string;
    pdfStudio: string;
    mediaStudio: string;
    vzPackage: string;
    jobs: string;
    ecosystem: string;
    changelog: string;
    legal: string;
  };
  topBar: {
    light: string;
    dark: string;
    ssoAccount: string;
    guestMode: string;
    portalLink: string;
  };
  hero: {
    kicker: string;
    title: string;
    subtitle: string;
    privacyNote: string;
  };
  dropzone: {
    title: string;
    subtitle: string;
    browseBtn: string;
    sampleLabel: string;
  };
  queue: {
    title: string;
    convertAll: string;
    clearCompleted: string;
    download: string;
    preview: string;
    remove: string;
    convertOne: string;
    offloadCloud: string;
    emptyTitle: string;
    emptyBody: string;
  };
  tiers: {
    browser_edge: string;
    cf_worker: string;
    cf_container: string;
    azure_media_worker: string;
    cf_niche_container: string;
  };
  footer: {
    tagline: string;
    operator: string;
    ecosystemHeading: string;
    legalHeading: string;
    infraHeading: string;
    compliance: string;
  };
}

export const COPY: Record<Language, CopyDict> = {
  id: {
    brandTitle: 'VZ Convert',
    brandSubtitle: 'convert.vz.gay',
    newConvertBtn: 'Tambah Berkas',
    navGroups: {
      workspace: 'Mesin Konversi',
      ecosystem: 'Akun & Pengembang',
    },
    navItems: {
      converter: 'Konverter Multi-Ekstensi',
      pdfStudio: 'PDF Studio & OCR',
      mediaStudio: 'Media Studio Lite',
      vzPackage: 'VZ Package & Arsip',
      jobs: 'Riwayat & Antrean Job',
      ecosystem: 'API & Pengembang',
      changelog: 'Changelog (Dev)',
      legal: 'Legal, Privasi & Rilis',
    },
    topBar: {
      light: 'Terang',
      dark: 'Gelap',
      ssoAccount: 'Akun VZ',
      guestMode: 'Mode Publik',
      portalLink: 'Portal vz.gay',
    },
    hero: {
      kicker: 'convert.vz.gay · 286 Format · 12 Kategori · OCR 2-Mode & PDF Studio · Auto-Hapus 1–3 Jam',
      title: 'Konversi dokumen, Adobe/Corel, RAW, media & paket .vz* tanpa instalasi',
      subtitle:
        'Mendukung katalog lengkap 286 format lintas 12 kategori (Dokumen, Adobe & Corel Suite, Gambar/RAW, Video, Audio, Spreadsheet, Slide, E-book, Arsip .zst/.rar, Vektor, CAD, Fon & Paket VZ) dengan OCR 2-Mode (Ekstrak Teks & Searchable PDF + PIN Anti-Copy).',
      privacyNote: 'Pemrosesan lokal browser · Auto-hapus 1 jam (ringan) / 3 jam (media besar) · Tombol Hapus Permanen instan',
    },
    dropzone: {
      title: 'Tarik & lepas berkas di sini, atau pilih dari perangkat',
      subtitle: 'DOCX, PDF, INDD/IDML, AI/XD/ASE, CDR/CDT/CPT/WPG, HEIC, CR3, MP4, FLAC, RAR, ZST, 7Z, SVG, DWG, WOFF2, serta 20 paket .vz* & .vzbk',
      browseBtn: 'Pilih Berkas',
      sampleLabel: 'Atau uji instan dengan berkas contoh:',
    },
    queue: {
      title: 'Antrean Konversi Aktif',
      convertAll: 'Konversi Semua',
      clearCompleted: 'Bersihkan Selesai',
      download: 'Unduh',
      preview: 'Pratinjau',
      remove: 'Hapus',
      convertOne: 'Konversi',
      offloadCloud: 'Proses di Cloud',
      emptyTitle: 'Belum ada berkas di antrean',
      emptyBody: 'Unggah berkas atau klik salah satu berkas contoh di atas untuk mencoba konversi & toggle OCR secara langsung.',
    },
    tiers: {
      browser_edge: 'Browser Lokal (Instan)',
      cf_worker: 'Edge Engine',
      cf_container: 'Tier 2 · Cloud Engine (Dokumen, OCR & Aset)',
      azure_media_worker: 'Tier 3 · Cloud Media Engine (Video/Audio)',
      cf_niche_container: 'Tier 4 · Cloud Niche Engine (E-book/Vektor/CAD)',
    },
    footer: {
      tagline:
        'Layanan SaaS konversi 286 format berkas multi-ekstensi (termasuk Adobe & Corel), PDF Studio & OCR 2-Mode, dan REST API v1 dalam ekosistem layanan vz.gay.',
      operator: 'Dioperasikan oleh PT Galeri Langkah Bahagia Yuwana ("galbay") · Republik Indonesia',
      ecosystemHeading: 'Ekosistem vz.gay',
      legalHeading: 'Legal & Pengembang',
      infraHeading: 'Keamanan & Privasi',
      compliance: 'Patuh TLD .gay · UU PDP & UU ITE (RI) · © 2026 PT Galeri Langkah Bahagia Yuwana (galbay).',
    },
  },
  en: {
    brandTitle: 'VZ Convert',
    brandSubtitle: 'convert.vz.gay',
    newConvertBtn: 'Add Files',
    navGroups: {
      workspace: 'Conversion Engine',
      ecosystem: 'Account & Developers',
    },
    navItems: {
      converter: 'Multi-Extension Converter',
      pdfStudio: 'PDF Studio & OCR',
      mediaStudio: 'Media Studio Lite',
      vzPackage: 'VZ Package & Archives',
      jobs: 'Job History & Queue',
      ecosystem: 'API & Developers',
      changelog: 'Changelog (Dev)',
      legal: 'Legal, Privacy & Releases',
    },
    topBar: {
      light: 'Light',
      dark: 'Dark',
      ssoAccount: 'VZ Account',
      guestMode: 'Public Mode',
      portalLink: 'vz.gay Portal',
    },
    hero: {
      kicker: 'convert.vz.gay · 286 Formats · 12 Categories · 2-Mode OCR & PDF Studio · 1h–3h Auto-Delete',
      title: 'Convert documents, Adobe/Corel, RAW, media & .vz* packages with zero installs',
      subtitle:
        'Covers 286 formats across 12 categories (Documents, Adobe & Corel Suites, Images/RAW, Video, Audio, Spreadsheets, Slides, E-books, .zst/.rar Archives, Vector, CAD, Fonts & VZ Native) with 2-Mode OCR (Text Extract & Searchable PDF + Anti-Copy PIN).',
      privacyNote: 'Local browser processing · 1h (lightweight) / 3h (heavy media) auto-delete · Instant Delete Now button',
    },
    dropzone: {
      title: 'Drag & drop files here, or browse from your device',
      subtitle: 'DOCX, PDF, INDD/IDML, AI/XD/ASE, CDR/CDT/CPT/WPG, HEIC, CR3, MP4, FLAC, RAR, ZST, 7Z, SVG, DWG, WOFF2, plus 20 .vz* & .vzbk formats',
      browseBtn: 'Choose Files',
      sampleLabel: 'Or test immediately with a sample file:',
    },
    queue: {
      title: 'Active Conversion Queue',
      convertAll: 'Convert All',
      clearCompleted: 'Clear Completed',
      download: 'Download',
      preview: 'Preview',
      remove: 'Remove',
      convertOne: 'Convert',
      offloadCloud: 'Process in Cloud',
      emptyTitle: 'No files in queue yet',
      emptyBody: 'Drop files above or load a sample file to test conversions and OCR toggling right away.',
    },
    tiers: {
      browser_edge: 'Local Browser (Instant)',
      cf_worker: 'Edge Engine',
      cf_container: 'Tier 2 · Cloud Engine (Docs, OCR & Assets)',
      azure_media_worker: 'Tier 3 · Cloud Media Engine (Video/Audio)',
      cf_niche_container: 'Tier 4 · Cloud Niche Engine (E-book/Vector/CAD)',
    },
    footer: {
      tagline:
        'Multi-extension 286-format file conversion SaaS (including Adobe & Corel suites), PDF Studio & 2-Mode OCR, and REST API v1 within the vz.gay ecosystem.',
      operator: 'Operated by PT Galeri Langkah Bahagia Yuwana ("galbay") · Republic of Indonesia',
      ecosystemHeading: 'vz.gay Ecosystem',
      legalHeading: 'Legal & Developers',
      infraHeading: 'Security & Privacy',
      compliance: 'Compliant with .gay TLD · UU PDP & UU ITE (RI) · © 2026 PT Galeri Langkah Bahagia Yuwana (galbay).',
    },
  },
};

export type ChangelogCategoryTag = 'architecture' | 'formats' | 'security' | 'seo';

export interface ChangelogReleaseEntry {
  version: string;
  date: string;
  channel: 'dev';
  tags: ChangelogCategoryTag[];
  summaryMetrics: { id: string; en: string };
  title: { id: string; en: string };
  highlights: { id: string[]; en: string[] };
}

export const CHANGELOG_ENTRIES: ChangelogReleaseEntry[] = [
  {
    version: 'v0.8.0-dev',
    date: '2026-12-09',
    channel: 'dev',
    tags: ['formats', 'architecture', 'security', 'seo'],
    summaryMetrics: {
      id: '286 Format (+32 Adobe & Corel) · Akun VZ OIDC PKCE & myaccount.vz.gay · OCR 2-Mode Searchable PDF · Konversi Tautan URL',
      en: '286 Formats (+32 Adobe & Corel) · VZ Account OIDC PKCE & myaccount.vz.gay · 2-Mode OCR Searchable PDF · URL Link Conversion',
    },
    title: {
      id: 'Migrasi Akun VZ (accounts.vz.gay & myaccount.vz.gay), Konversi dari Tautan URL, 32 Format Adobe & Corel (286 Total) & OCR 2-Mode',
      en: 'VZ Account Migration (accounts.vz.gay & myaccount.vz.gay), URL Link Conversion, 32 New Adobe & Corel Formats (286 Total) & 2-Mode OCR',
    },
    highlights: {
      id: [
        'Beralih penuh ke autentikasi terpusat Akun VZ (accounts.vz.gay) berbasis OIDC PKCE (S256), mempertahankan riwayat konversi lama lewat dual-identity lookup, serta menautkan profil pengguna langsung ke myaccount.vz.gay dengan ringkasan aktivitas read-only.',
        'Memperluas katalog menjadi 286 format lintas 12 kategori dengan penambahan 32 ekstensi keluarga Adobe & Corel: Publishing & Form (INDD, IDML, INDT, FM, MIF, XMP, XFDF, FDF, PRPROJ, AEPX), Vektor & UI (AIT, XD, FXG, CDT, CMX, CSL, WPG, CCX, DES), Aset & Raster (ASE, ACO, ACT, GRD, ABR, CUBE, CPT, PSP, PSPIMAGE, RIF), Office Corel (QPW, SHW), serta video F4V.',
        'Menghadirkan OCR PDF 2-Mode di PDF Studio & Opsi Lanjutan: Ekstrak Teks (.txt/.md) dan Searchable Text PDF rapi (Dual-Layer Sandwiched & Reflowed Clean PDF), plus opsi Kunci Salin Teks (Anti-Copy PIN).',
        'Menyinkronkan keempat pool mesin konversi awan (Media /split & /merge, Office 2-Mode OCR, Asset /merge-archive + zstd/rar, Niche Adobe/Corel + Inkscape/LibreOffice) dengan perutean 50:50 Round-Robin & failover otomatis.',
      ],
      en: [
        'Migrated fully to centralized VZ Account authentication (accounts.vz.gay) using OIDC PKCE (S256), preserving historical conversion records via dual-identity lookup, and linked user profiles directly to myaccount.vz.gay with a strictly read-only activity summary.',
        'Expanded the catalog to 286 formats across 12 categories by adding 32 Adobe & Corel extensions: Publishing & Forms (INDD, IDML, INDT, FM, MIF, XMP, XFDF, FDF, PRPROJ, AEPX), Vector & UI (AIT, XD, FXG, CDT, CMX, CSL, WPG, CCX, DES), Assets & Raster (ASE, ACO, ACT, GRD, ABR, CUBE, CPT, PSP, PSPIMAGE, RIF), Corel Office (QPW, SHW), and F4V video.',
        'Launched 2-Mode PDF OCR in PDF Studio and Advanced Options: preserving Text Extraction (.txt/.md) alongside Searchable Text PDF in both Dual-Layer Sandwiched and Reflowed Clean A4 sub-modes, plus an optional Anti-Copy PIN lock.',
        'Synchronized all 4 cloud conversion engine pools (Media /split & /merge, Office 2-Mode OCR, Asset /merge-archive + zstd/rar, Niche Adobe/Corel + Inkscape/LibreOffice) with 50:50 Round-Robin routing and automatic failover.',
      ],
    },
  },
  {
    version: 'v0.7.0-dev',
    date: '2026-12-07',
    channel: 'dev',
    tags: ['formats', 'architecture', 'security'],
    summaryMetrics: {
      id: 'Perbaikan Callback Akun · PDF Studio Lengkap + VZ Forms · Split/Merge Media & Arsip · .zst/.lz4/.br & Ekstrak .rar',
      en: 'Account Callback Fix · Complete PDF Studio + VZ Forms · Split/Merge Media & Archives · .zst/.lz4/.br & .rar Extract',
    },
    title: {
      id: 'Perbaikan Callback Akun, PDF Studio Lengkap + Integrasi VZ Forms, Split/Merge Media & Arsip serta Dukungan .zst/.rar',
      en: 'Account Callback Fix, Complete PDF Studio + VZ Forms Integration, Media/Archive Split & Merge, and .zst/.rar Support',
    },
    highlights: {
      id: [
        'Memperbaiki bug callback login yang sebelumnya terjebak dengan parameter ?code= di URL, mengoptimalkan bottom-sheet akun mobile + bottom navbar bergaya ekosistem vz.gay, serta menambahkan unggahan chunk adaptif 5 MiB (mobile/low-end) / 20 MiB (desktop).',
        'Menghadirkan PDF Studio Lengkap ala iLovePDF & Smallpdf: Atur Halaman drag-and-drop (Organize), Kompres, Edit/Tanda Tangan/Anotasi/Nomor Halaman, Crop, Redact Sensor, Flatten Form, Deteksi & Isi Formulir PDF + Ekspor skema .vzform ke VZ Forms (forms.vz.gay), Bandingkan 2 PDF (Compare), Repair PDF, PDF/A ISO, serta Translate Dokumen 2-Mode (Gratis & BYOK API dengan SSRF guard).',
        'Menambahkan Split & Merge Video/Audio (rentang waktu detik/menit+frame, bagi rata N bagian, atau per durasi tetap) dengan unduhan ZIP / ZIP-in-ZIP, preset resolusi hingga 144p/96p + custom & FPS slow-motion, penggabungan arsip lintas ekstensi, dukungan .zst/.lz4/.br/.m4r/.mka/.heics, serta ekstrak .rar (input-only).',
      ],
      en: [
        'Fixed the login callback stuck ?code= URL issue, optimized the mobile account bottom-sheet and vz.gay-style bottom navbar, and added adaptive chunked uploads (5 MiB mobile/low-end, 20 MiB desktop).',
        'Built a comprehensive PDF Studio inspired by iLovePDF & Smallpdf: visual drag-and-drop Organize Pages, Compress, Sign/Annotate/Page Numbers, Crop, Redact, Flatten, Interactive PDF Forms + .vzform export to VZ Forms (forms.vz.gay), Side-by-side Compare, Repair, PDF/A ISO, and 2-Mode Document Translate (Free & BYOK API with SSRF protection).',
        'Added Video/Audio Split & Merge (time ranges with frames, N equal parts, or fixed duration) with ZIP / ZIP-in-ZIP downloads, video resolutions down to 144p/96p + custom & slow-motion FPS, cross-extension archive merging, .zst/.lz4/.br/.m4r/.mka/.heics support, and input-only .rar extraction.',
      ],
    },
  },
  {
    version: 'v0.6.0-dev',
    date: '2026-12-07',
    channel: 'dev',
    tags: ['architecture', 'formats', 'security'],
    summaryMetrics: {
      id: 'Hybrid Multi-Pool Scale-to-0 · Multi-Slot 4/4 & 2/2 · Smart Quota Guard',
      en: 'Scale-to-0 Hybrid Multi-Pool · 4/4 & 2/2 Multi-Slot Queue · Smart Quota Guard',
    },
    title: {
      id: 'Arsitektur Hybrid Multi-Pool Scale-to-Zero, Penjadwal Antrean Multi-Slot & Proteksi Kuota Bersama',
      en: 'Scale-to-Zero Hybrid Multi-Pool Architecture, Multi-Slot Queue Scheduler & Shared Quota Guard',
    },
    highlights: {
      id: [
        'Memperluas arsitektur eksekusi ke Smart Hybrid Multi-Pool lintas 4 engine komputasi terisolasi (Office, Asset/RAW/Archive, Media FFmpeg, dan Specialized Niche) dengan konfigurasi scale-to-zero serta perutean adaptif otomatis.',
        'Menambahkan Smart Quota Guard otomatis untuk menjaga pemakaian bulanan tetap dalam batas aman agar layanan dalam ekosistem vz.gay tetap terlindungi dengan pergeseran beban otomatis.',
        'Meningkatkan kapasitas eksekusi paralel melalui Penjadwal Antrean Multi-Slot (4/4 slot untuk Office & Asset, 2/2 slot untuk Media & Niche) dengan jalur prioritas pengguna Akun VZ (accounts.vz.gay), anti-starvation aging 90 detik bagi pengguna publik, serta panel status kapasitas langsung.',
        'Memperbaiki perutean Zero-Deadlock untuk konversi arsip lintas format (.zip ke .7z/.tar.gz) dan dokumen e-book (.docx ke .epub), serta memastikan navigasi langsung SPA pada tautan berbagi sementara /s/:token.',
      ],
      en: [
        'Expanded execution into a Scale-to-Zero Smart Hybrid Multi-Pool architecture across all 4 isolated compute engines (Office, Asset/RAW/Archive, Media FFmpeg, and Specialized Niche) with adaptive routing.',
        'Implemented an automated Smart Quota Guard that keeps monthly capacity safely balanced to protect sibling services across the vz.gay ecosystem.',
        'Upgraded parallel execution throughput with a Multi-Slot Queue Scheduler (4/4 slots for Office & Asset, 2/2 slots for Media & Niche) featuring a priority lane for VZ Account (accounts.vz.gay) users, 90-second anti-starvation aging for public jobs, and live queue status panels.',
        'Resolved Zero-Deadlock cloud routing for cross-archive conversions (.zip to .7z/.tar.gz) and document-to-ebook jobs (.docx to .epub), and fixed direct SPA navigation for temporary /s/:token share links.',
      ],
    },
  },
  {
    version: 'v0.5.0-dev',
    date: '2026-12-06',
    channel: 'dev',
    tags: ['architecture', 'formats', 'security'],
    summaryMetrics: {
      id: 'PWA Multi-OS/Browser · Tombol Instal 1-Klik & Panduan · Detektor Perangkat & Mode Offline Eksklusif PWA',
      en: 'Multi-OS/Browser PWA · 1-Click Install & Guide · Device Detector & PWA-Exclusive Offline Mode',
    },
    title: {
      id: 'Progressive Web App (PWA) Multi-Browser/Multi-OS, Detektor Kompatibilitas Perangkat & Mode Konversi Offline Eksklusif PWA',
      en: 'Multi-Browser/Multi-OS Progressive Web App (PWA), Device Compatibility Detector & PWA-Exclusive Offline Conversion Mode',
    },
    highlights: {
      id: [
        'Menambahkan kepatuhan penuh PWA lintas platform (/manifest.webmanifest, Service Worker Workbox precaching, ikon PNG 192×192, 512×512, maskable 512×512, dan apple-touch-icon.png 180×180 untuk iOS/iPadOS Safari).',
        'Menghadirkan tombol "Instal PWA" non-intrusif di TopBar, Sidebar, dan Footer beserta modal panduan instalasi multi-OS/browser (Windows, macOS, Linux, Android, iOS/iPadOS; Chrome, Edge, Brave, Opera, Safari, Firefox) bergaya ekosistem vz.gay tanpa auto-popup yang mengganggu.',
        'Membangun Detektor Kompatibilitas Perangkat & Browser secara runtime (memeriksa encoder Canvas PNG/JPEG/WebP/AVIF, WebAssembly, Service Worker, Cache Storage, core CPU & estimasi RAM) serta mengarsir browser tidak kompatibel (Internet Explorer, Advanced Download Manager/ADM, Opera Mini/UC Mini, dan WebView aplikasi sosial).',
        'Mengaktifkan Mode Konversi Offline eksklusif setelah PWA terinstal untuk Gambar, Dokumen, Spreadsheet/Tabel, Slide PPTX, Arsip ZIP, PDF Studio, dan 17 format Paket .vz* sesuai kemampuan perangkat.',
      ],
      en: [
        'Added full cross-platform PWA compliance (/manifest.webmanifest, Workbox precaching Service Worker, 192×192, 512×512, 512×512 maskable PNG icons, and 180×180 apple-touch-icon.png for iOS/iPadOS Safari).',
        'Mounted non-intrusive "Install PWA" buttons in the TopBar, Sidebar, and Footer with a multi-OS/browser installation guide modal (Windows, macOS, Linux, Android, iOS/iPadOS; Chrome, Edge, Brave, Opera, Safari, Firefox) following vz.gay ecosystem conventions with zero auto-popup nagging.',
        'Built a runtime Device & Browser Compatibility Detector (probing Canvas PNG/JPEG/WebP/AVIF encoders, WebAssembly, Service Worker, Cache Storage, CPU cores & RAM) while visually shading/hatching incompatible browsers (Internet Explorer, Advanced Download Manager/ADM, Opera Mini/UC Mini, and social in-app WebViews).',
        'Unlocked PWA-exclusive Offline Conversion Mode once the PWA is installed for Images, Documents, Spreadsheets/Tables, PPTX Slides, ZIP Archives, PDF Studio, and 17 .vz* Open Package formats tailored to device capabilities.',
      ],
    },
  },
  {
    version: 'v0.4.0-dev',
    date: '2026-12-06',
    channel: 'dev',
    tags: ['seo', 'security', 'architecture'],
    summaryMetrics: {
      id: 'OG Card Dinamis 1200×630 · 7 Varian llms/llvm · Verifikasi JWKS & Cache SHA-256 · CSP & CSRF',
      en: 'Dynamic 1200×630 OG Card · 7 llms/llvm Variants · JWKS Verification & SHA-256 Cache · CSP & CSRF',
    },
    title: {
      id: 'Optimasi SEO, Kartu Sosial OpenGraph Dinamis (/api/og), Indeks AI Crawler & Penguatan Keamanan Akun VZ',
      en: 'SEO Optimization, Dynamic OpenGraph Social Cards (/api/og), AI Crawler Indexes & VZ Account Security Hardening',
    },
    highlights: {
      id: [
        'Menambahkan ikon monogram VZ Convert (/favicon.svg, /favicon-convert.svg, /apple-touch-icon.svg, /api/icon) serta generator kartu gambar pratinjau OpenGraph dinamis 1200×630 (/api/og) yang menyesuaikan rute dan pasangan format konversi.',
        'Menyediakan seluruh varian manifest indeks AI crawler dwibahasa (/llms.txt, /llms-full.txt, /llms-full, /llvm.txt, /llvm, /llvm-full.txt, /llvm-full), /humans.txt, /robots.txt, /sitemap.xml, serta Schema.org JSON-LD @graph di index.html.',
        'Memperkuat keamanan sesi Akun VZ (accounts.vz.gay) dengan verifikasi tanda tangan kriptografi JWKS, cache sesi berbasis digest SHA-256 yang dibersihkan otomatis saat keluar (POST /api/auth/logout), proteksi CSRF Origin & X-Requested-With, checksum integritas penyimpanan lokal, serta header keamanan HTTP (CSP, HSTS, X-Content-Type-Options, Referrer-Policy, Permissions-Policy).',
        'Menghadirkan halaman khusus /changelog interaktif untuk menelusuri riwayat versi pengembangan SemVer v0.1.0-dev hingga terbaru dengan filter kategori dan pencarian instan.',
      ],
      en: [
        'Added the VZ Convert monogram icon (/favicon.svg, /favicon-convert.svg, /apple-touch-icon.svg, /api/icon) and a dynamic 1200×630 OpenGraph social preview card generator (/api/og) tailored per route and conversion format pair.',
        'Published all bilingual AI crawler index manifest variants (/llms.txt, /llms-full.txt, /llms-full, /llvm.txt, /llvm, /llvm-full.txt, /llvm-full), /humans.txt, /robots.txt, /sitemap.xml, and Schema.org JSON-LD @graph structured data in index.html.',
        'Hardened VZ Account (accounts.vz.gay) session security with cryptographic JWKS verification, SHA-256 hashed session caching with instant eviction on sign-out (POST /api/auth/logout), Origin & X-Requested-With CSRF protection, localStorage integrity checksums, and strict HTTP security headers (CSP, HSTS, X-Content-Type-Options, Referrer-Policy, Permissions-Policy).',
        'Launched a dedicated interactive /changelog route covering SemVer development releases from v0.1.0-dev onward with category filtering and live search.',
      ],
    },
  },
  {
    version: 'v0.3.0-dev',
    date: '2026-12-06',
    channel: 'dev',
    tags: ['architecture', 'formats'],
    summaryMetrics: {
      id: 'Tier 4 Specialized Niche Engine · LibreDWG + Calibre + Inkscape · Scale-to-Zero 1m',
      en: 'Tier 4 Specialized Niche Engine · LibreDWG + Calibre + Inkscape · Scale-to-Zero 1m',
    },
    title: {
      id: 'Arsitektur Modular 4-Tier & Tier 4 Specialized Niche Engine (Scale-to-Zero)',
      en: 'Modular 4-Tier Compute Architecture & Tier 4 Specialized Niche Engine (Scale-to-Zero)',
    },
    highlights: {
      id: [
        'Membangun Tier 4 Specialized Niche Engine terisolasi dengan kebijakan scale-to-zero otomatis (biaya idle nol saat tidak digunakan).',
        'Mengintegrasikan Calibre (ebook-convert untuk .mobi, .azw3, .lit, .lrf, .pdb, .chm), Inkscape (.cdr, .vsd, .ai, .emf, .wmf), serta kompilasi multi-stage GNU LibreDWG (dwg2dxf, dwg2SVG, dxf2dwg) + Python ezdxf/matplotlib untuk konversi CAD 2 arah (.dwg ↔ .dxf → .svg/.pdf/.png).',
        'Merampingkan seluruh paket mesin Office, Asset/RAW/Arsip (librsvg2 & fontforge-nox), dan Media FFmpeg agar waktu cold-start tetap ringkas dan cepat.',
      ],
      en: [
        'Introduced an isolated Tier 4 Specialized Niche Engine with automatic 1-minute scale-to-zero (zero idle overhead when unused).',
        'Integrated Calibre (ebook-convert for .mobi, .azw3, .lit, .lrf, .pdb, .chm), Inkscape (.cdr, .vsd, .ai, .emf, .wmf), and multi-stage compiled GNU LibreDWG (dwg2dxf, dwg2SVG, dxf2dwg) + Python ezdxf/matplotlib for bidirectional CAD conversion (.dwg ↔ .dxf → .svg/.pdf/.png).',
        'Optimized Office, Asset/RAW/Archive (librsvg2 & fontforge-nox), and Media FFmpeg compute packages for compact builds and fast cold starts.',
      ],
    },
  },
  {
    version: 'v0.2.0-dev',
    date: '2026-12-05',
    channel: 'dev',
    tags: ['formats', 'architecture', 'security'],
    summaryMetrics: {
      id: '245 Format · 12 Kategori · Toggle OCR 6 Bahasa · Hybrid FFmpeg Failover · Tautan Berbagi 3 Jam',
      en: '245 Formats · 12 Categories · 6-Language OCR Toggle · Hybrid FFmpeg Failover · 3-Hour Share Links',
    },
    title: {
      id: 'Katalog 245 Format (12 Kategori), Toggle OCR, Hybrid FFmpeg & Tautan Berbagi Sementara 3 Jam',
      en: '245-Format Catalog (12 Categories), Toggleable OCR, Hybrid FFmpeg & 3-Hour Temporary Share Links',
    },
    highlights: {
      id: [
        'Memperluas katalog format menjadi 245 ekstensi di 12 kategori (Dokumen 23, Gambar/RAW 51, Video 28, Audio 21, Spreadsheet & Data 12, Presentasi/Slide 11, E-book 22, Arsip 39 termasuk .tar.gz/.tar.bz2/.tar.xz, Vektor 10, CAD 3, Fon 5, serta 20 Paket VZ).',
        'Menambahkan sakelar (toggle on/off) OCR beserta pilihan 6 bahasa (Indonesia + Inggris, Jepang, Arab, Mandarin) untuk PDF, PPT/PPTX/ODP/KEY, DjVu, dan gambar pindaian, serta ekstraktor slide .pptx dan .epub lokal.',
        'Menyediakan fitur tautan berbagi sementara (/s/:token) melalui domain CDN khusus (convert.vz.cdn.jajanserver.biz.id) dengan masa berlaku ketat 3 jam (180 menit) dan pencabutan instan (revoke token).',
        'Meluncurkan dokumentasi REST API v1 publik beserta API Sandbox, kontrol failover media khusus admin, dan verifikasi Webhook HMAC-SHA256.',
      ],
      en: [
        'Expanded the format catalog to 245 extensions across 12 categories (Documents 23, Images/RAW 51, Video 28, Audio 21, Spreadsheets & Data 12, Slides 11, E-books 22, Archives 39 including .tar.gz/.tar.bz2/.tar.xz, Vector 10, CAD 3, Fonts 5, and 20 VZ Native packages).',
        'Added toggleable OCR switches with 6-language support (ind+eng, ind, eng, jpn, ara, chi_sim) for PDF, PPT/PPTX/ODP/KEY, DjVu, and scans, plus native browser .pptx and .epub extraction.',
        'Implemented 3-hour temporary share links (/s/:token) backed by custom CDN domain (convert.vz.cdn.jajanserver.biz.id) with instant token revocation.',
        'Launched the public REST API v1 developer portal with an interactive Sandbox, admin-only media failover routing, and HMAC-SHA256 webhook verification.',
      ],
    },
  },
  {
    version: 'v0.1.0-dev',
    date: '2026-12-05',
    channel: 'dev',
    tags: ['formats', 'security'],
    summaryMetrics: {
      id: 'Rilis Perdana · Mesin Lokal Browser · PDF Studio · VZ Open Package v2.0.0 · Akun VZ',
      en: 'Initial Release · Local Browser Engine · PDF Studio · VZ Open Package v2.0.0 · VZ Account',
    },
    title: {
      id: 'Rilis Perdana VZ Convert (convert.vz.gay)',
      en: 'Initial Release of VZ Convert (convert.vz.gay)',
    },
    highlights: {
      id: [
        'Mesin konversi lokal instan di browser untuk Dokumen, Data/Tabel, Gambar, Audio WAV, PDF Studio (Merge, Split, Rotate, Watermark), dan paket VZ Open Package v2.0.0 (.vzdoc, .vzsheet, .vzslide, .vzbk).',
        'Autentikasi opsional Akun VZ (accounts.vz.gay) dengan kuota 4x lebih besar dibanding mode publik, riwayat antrean konversi, dan kepatuhan privasi UU PDP & UU ITE.',
      ],
      en: [
        'Instant local browser conversion engine for Documents, Spreadsheets/Data, Images, WAV Audio, PDF Studio (Merge, Split, Rotate, Watermark), and VZ Open Package v2.0.0 (.vzdoc, .vzsheet, .vzslide, .vzbk).',
        'Optional VZ Account authentication (accounts.vz.gay) unlocking 4x higher file quotas over public mode, conversion job history, and UU PDP & UU ITE privacy compliance.',
      ],
    },
  },
];

