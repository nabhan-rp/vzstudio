/**
 * Shared SEO, Dynamic OpenGraph Card (1200x630 /api/og), Adaptive Monogram Icon (/api/icon),
 * and Bilingual AI Crawler Manifests (llms.txt, llms-full.txt, llms-full, llvm.txt, llvm,
 * llvm-full.txt, llvm-full, humans.txt, robots.txt, sitemap.xml) for VZ Convert (convert.vz.gay).
 * Pure TypeScript with zero Node-only dependencies so it runs identically in Express and Cloudflare Workers.
 */
import {
  ALL_FORMATS,
  FORMAT_CATEGORIES,
  getFormatSpec,
  normalizeExtension,
  resolveDynamicSeoMeta,
  resolveExecutionTier,
} from '../data/formats';
import { APP_VERSION, CHANGELOG_ENTRIES, ECOSYSTEM_LINKS, LEGAL_CONTACTS } from '../data/i18n';

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function renderAdaptiveMonogramSvg(size = 64): string {
  const safeSize = Math.max(16, Math.min(512, Math.floor(Number(size) || 64)));
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="${safeSize}" height="${safeSize}" fill="none">
  <defs>
    <linearGradient id="vzConvertGrad" x1="0" y1="0" x2="64" y2="64" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#1E40AF" />
      <stop offset="55%" stop-color="#2563EB" />
      <stop offset="100%" stop-color="#3B82F6" />
    </linearGradient>
  </defs>
  <rect width="64" height="64" rx="14" fill="url(#vzConvertGrad)" />
  <rect x="1.5" y="1.5" width="61" height="61" rx="12.5" stroke="#93C5FD" stroke-opacity="0.32" stroke-width="1.5" />
  <path d="M39 13H51M51 13L47.5 9.5M51 13L47.5 16.5" stroke="#BFDBFE" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" />
  <path d="M51 19H39M39 19L42.5 15.5M39 19L42.5 22.5" stroke="#93C5FD" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" />
  <path d="M12.5 24L20.5 47L28.5 24" stroke="#FFFFFF" stroke-width="4.6" stroke-linecap="round" stroke-linejoin="round" />
  <path d="M34 27H50L34 47H50.5" stroke="#FFFFFF" stroke-width="4.6" stroke-linecap="round" stroke-linejoin="round" />
</svg>`;
}

export interface OgCardRenderParams {
  pathname?: string;
  from?: string | null;
  to?: string | null;
  view?: string | null;
}

function tierBadgeLabel(tier: string): { code: string; label: string; color: string } {
  switch (tier) {
    case 'cf_niche_container':
      return {
        code: 'TIER 4 · NICHE ENGINE (STANDARD-1)',
        label: 'Calibre · Inkscape · GNU LibreDWG + ezdxf (Scale-to-Zero 1m)',
        color: '#C084FC',
      };
    case 'azure_media_worker':
      return {
        code: 'TIER 3 · HYBRID FFMPEG ENGINE',
        label: 'Cloudflare MediaFfmpegContainer (standard-2) + Failover',
        color: '#FBBF24',
      };
    case 'cf_container':
      return {
        code: 'TIER 2 · OFFICE, OCR & ASSET ENGINE',
        label: 'LibreOffice nogui · Pandoc · Tesseract OCR 6 Bahasa · LibRaw',
        color: '#34D399',
      };
    default:
      return {
        code: 'TIER 1 · BROWSER & EDGE ENGINE',
        label: 'Pemrosesan Instan WebAssembly & Canvas (Zero Server Upload)',
        color: '#60A5FA',
      };
  }
}

export function renderDynamicOgCardSvg(params: OgCardRenderParams = {}): string {
  const rawPath = (params.pathname || '/').trim() || '/';
  const seo = resolveDynamicSeoMeta(rawPath);
  const srcExt = normalizeExtension(params.from || seo.sourceExt || '');
  const tgtExt = normalizeExtension(params.to || seo.targetExt || '');
  const srcSpec = srcExt ? getFormatSpec(srcExt) : undefined;
  const tgtSpec = tgtExt ? getFormatSpec(tgtExt) : undefined;

  const totalFormats = ALL_FORMATS.length;
  let kicker = `convert.vz.gay · ${APP_VERSION} · Galbay SSO`;
  let headline = 'Konverter File Multi-Ekstensi & OCR 2-Mode';
  let subheadline = `${totalFormats} Format · 12 Kategori · Adobe & Corel · Hybrid 4-Pool CF ↔ Azure · Auto-Hapus 3 Jam`;
  let accentBadge = `${totalFormats} EKSTENSI · 12 KATEGORI · REST API V1 · 50:50 HYBRID`;
  let accentDetail = 'Terintegrasi dengan VZ Desk, VZ Forms, VZ Builder, VZ Work & VZ Files';
  let accentColor = '#60A5FA';

  if (srcSpec && tgtSpec) {
    const tier = resolveExecutionTier(srcSpec.ext, tgtSpec.ext, 5 * 1024 * 1024, Boolean(srcSpec.supportsOcr));
    const tierMeta = tierBadgeLabel(tier);
    kicker = `convert.vz.gay/${srcSpec.ext}-ke-${tgtSpec.ext} · ${APP_VERSION}`;
    headline = `Konversi ${srcSpec.ext.toUpperCase()} → ${tgtSpec.ext.toUpperCase()}`;
    subheadline = `${srcSpec.label} ke ${tgtSpec.label} · ${srcSpec.supportsOcr ? 'Mendukung OCR 2-Mode (Ekstrak & Searchable PDF)' : 'Presisi Tinggi & Cepat'}`;
    accentBadge = tierMeta.code;
    accentDetail = tierMeta.label;
    accentColor = tierMeta.color;
  } else if (rawPath === '/changelog' || params.view === 'changelog') {
    kicker = `convert.vz.gay/changelog · Riwayat Versi Pengembangan`;
    headline = `Changelog & Rilis ${APP_VERSION}`;
    subheadline = `Riwayat SemVer v0.1.0-dev s.d. ${APP_VERSION} · ${totalFormats} Format Adobe/Corel, OCR 2-Mode & 50:50 Hybrid Azure`;
    accentBadge = `SEMVER RELEASE LOG · V0.1.0-DEV → ${APP_VERSION.toUpperCase()}`;
    accentDetail = '286 Format · OCR Searchable PDF + PIN Anti-Copy · PDF Studio + VZ Forms · 4-Pool CF ↔ Azure';
    accentColor = '#34D399';
  } else if (rawPath === '/pdf-studio' || params.view === 'pdf-studio') {
    kicker = `convert.vz.gay/pdf-studio · PDF Studio Lengkap & OCR 2-Mode`;
    headline = 'PDF Studio, Searchable PDF & VZ Forms';
    subheadline = 'Organize, Merge, Split, Compress, Sign, Redact, Compare, Repair, Translate & OCR 2-Mode + PIN Anti-Copy';
    accentBadge = 'PDF STUDIO LENGKAP + OCR 2-MODE (DUAL-LAYER & REFLOWED)';
    accentDetail = '6 Bahasa OCR · Anti-Copy PIN (qpdf) · Ekspor Skema .vzform ke forms.vz.gay';
  } else if (rawPath === '/media-studio' || params.view === 'media-studio') {
    kicker = `convert.vz.gay/media-studio · Media Studio Lite (Foto, Vektor, Video & Audio)`;
    headline = 'Media Studio Lite & Kanvas Visual';
    subheadline = 'Crop Interaktif, Putar, Upscale Tajam, Render Ulang SVG/Vektor, Trim Video & Gelombang Audio Lokal';
    accentBadge = 'KANVAS VISUAL INTERAKTIF · FOTO · VEKTOR · VIDEO · AUDIO';
    accentDetail = 'Pratinjau & pengeditan cepat di browser; Studio penuh segera hadir di media.vz.gay / studio.vz.gay';
  } else if (rawPath === '/vz-package' || params.view === 'vz-package') {
    kicker = `convert.vz.gay/vz-package · VZ Open Package v2.0.0`;
    headline = 'Inspektor & Konverter Paket .vz*';
    subheadline = '17 Format .vz* VZ Desk, .vzcite, .vzdesk & Cadangan Terenkripsi .vzbk VZ Builder';
    accentBadge = '20 FORMAT NATIVE EKOSISTEM VZ.GAY';
    accentDetail = 'Verifikasi SHA-256 · Sanitasi Anti-Zip-Slip · Konversi ke PDF/DOCX/XLSX/ZIP';
  } else if (rawPath === '/api-docs' || rawPath === '/ecosystem' || params.view === 'ecosystem') {
    kicker = `convert.vz.gay/api-docs · REST API v1 & Service Binding RPC`;
    headline = 'Portal API v1 & Integrasi Ekosistem';
    subheadline = 'ConverterRPC Service Binding · Hybrid 4-Pool CF ↔ Azure (50:50) · Webhook HMAC-SHA256';
    accentBadge = 'REST API V1 · CLOUDFLARE WORKERS + AZURE CONTAINER APPS';
    accentDetail = 'Terhubung dengan desk.vz.gay, forms.vz.gay, builder.vz.gay, work.vz.gay & files.vz.gay';
  } else if (rawPath === '/legal' || params.view === 'legal') {
    kicker = `convert.vz.gay/legal · Kepatuhan UU PDP & TLD .gay`;
    headline = 'Privasi, Kepatuhan & Retensi 3 Jam';
    subheadline = 'UU No. 27/2022 (UU PDP) · Zero Permanent Storage · Auto-Hapus R2 180 Menit';
    accentBadge = 'ZERO PERMANENT RETENTION · UU PDP RI';
    accentDetail = `Operator: PT Galeri Langkah Bahagia Yuwana ("galbay") · ${LEGAL_CONTACTS.privacy}`;
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 630" width="1200" height="630" fill="none">
  <defs>
    <linearGradient id="bgGrad" x1="0" y1="0" x2="1200" y2="630" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#0B0D11" />
      <stop offset="55%" stop-color="#111827" />
      <stop offset="100%" stop-color="#0F172A" />
    </linearGradient>
    <linearGradient id="monoGrad" x1="0" y1="0" x2="88" y2="88" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#1D4ED8" />
      <stop offset="100%" stop-color="#3B82F6" />
    </linearGradient>
  </defs>
  <rect width="1200" height="630" fill="url(#bgGrad)" />
  <rect x="44" y="44" width="1112" height="542" rx="24" fill="#13161C" stroke="#232732" stroke-width="2" />
  <g transform="translate(88, 84)">
    <rect width="72" height="72" rx="16" fill="url(#monoGrad)" />
    <path d="M44 14H57M57 14L53 10M57 14L53 18" stroke="#BFDBFE" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" />
    <path d="M57 21H44M44 21L48 17M44 21L48 25" stroke="#93C5FD" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" />
    <path d="M14 27L23 53L32 27" stroke="#FFFFFF" stroke-width="5.2" stroke-linecap="round" stroke-linejoin="round" />
    <path d="M38 30H56L38 53H57" stroke="#FFFFFF" stroke-width="5.2" stroke-linecap="round" stroke-linejoin="round" />
    <text x="92" y="34" fill="#F8FAFC" font-family="'Plus Jakarta Sans', system-ui, sans-serif" font-size="28" font-weight="700">VZ Convert</text>
    <text x="92" y="60" fill="#60A5FA" font-family="'JetBrains Mono', monospace" font-size="18" font-weight="500">${escapeXml(kicker)}</text>
  </g>
  <text x="88" y="236" fill="#FFFFFF" font-family="'Plus Jakarta Sans', system-ui, sans-serif" font-size="46" font-weight="700">${escapeXml(headline)}</text>
  <text x="88" y="288" fill="#94A3B8" font-family="'DM Sans', system-ui, sans-serif" font-size="23" font-weight="400">${escapeXml(subheadline)}</text>
  <g transform="translate(88, 326)">
    <rect x="0" y="0" width="1024" height="72" rx="12" fill="#181C24" stroke="#2A303E" />
    <text x="24" y="29" fill="${accentColor}" font-family="'JetBrains Mono', monospace" font-size="14" font-weight="600">${escapeXml(accentBadge)}</text>
    <text x="24" y="54" fill="#E2E8F0" font-family="'DM Sans', system-ui, sans-serif" font-size="17" font-weight="500">${escapeXml(accentDetail)}</text>
  </g>
  <g transform="translate(88, 416)">
    <rect x="0" y="0" width="244" height="84" rx="12" fill="#151922" stroke="#232732" />
    <text x="18" y="30" fill="#60A5FA" font-family="'JetBrains Mono', monospace" font-size="12" font-weight="600">TIER 1 · BROWSER / EDGE</text>
    <text x="18" y="54" fill="#F1F5F9" font-family="'Plus Jakarta Sans', sans-serif" font-size="15" font-weight="700">Wasm · Canvas · .vz*</text>
    <text x="18" y="72" fill="#94A3B8" font-family="'JetBrains Mono', monospace" font-size="11">Zero Server Upload</text>

    <rect x="260" y="0" width="244" height="84" rx="12" fill="#151922" stroke="#232732" />
    <text x="278" y="30" fill="#34D399" font-family="'JetBrains Mono', monospace" font-size="12" font-weight="600">TIER 2 · OFFICE &amp; ASSET</text>
    <text x="278" y="54" fill="#F1F5F9" font-family="'Plus Jakarta Sans', sans-serif" font-size="15" font-weight="700">LibreOffice · OCR · RAW</text>
    <text x="278" y="72" fill="#94A3B8" font-family="'JetBrains Mono', monospace" font-size="11">basic &amp; lite · 6 Bahasa</text>

    <rect x="520" y="0" width="244" height="84" rx="12" fill="#151922" stroke="#232732" />
    <text x="538" y="30" fill="#FBBF24" font-family="'JetBrains Mono', monospace" font-size="12" font-weight="600">TIER 3 · HYBRID FFMPEG</text>
    <text x="538" y="54" fill="#F1F5F9" font-family="'Plus Jakarta Sans', sans-serif" font-size="15" font-weight="700">Video &amp; Audio Pro</text>
    <text x="538" y="72" fill="#94A3B8" font-family="'JetBrains Mono', monospace" font-size="11">standard-2 · Failover</text>

    <rect x="780" y="0" width="244" height="84" rx="12" fill="#151922" stroke="#232732" />
    <text x="798" y="30" fill="#C084FC" font-family="'JetBrains Mono', monospace" font-size="12" font-weight="600">TIER 4 · NICHE ENGINE</text>
    <text x="798" y="54" fill="#F1F5F9" font-family="'Plus Jakarta Sans', sans-serif" font-size="15" font-weight="700">Calibre · Inkscape · CAD</text>
    <text x="798" y="72" fill="#94A3B8" font-family="'JetBrains Mono', monospace" font-size="11">standard-1 · Scale-to-0</text>
  </g>
  <text x="88" y="544" fill="#64748B" font-family="'JetBrains Mono', monospace" font-size="15">PT Galeri Langkah Bahagia Yuwana ("galbay") · Republik Indonesia · Ekosistem vz.gay (desk · builder · work · files)</text>
</svg>`;
}

export function buildLlmsSummaryText(): string {
  const totalFormats = ALL_FORMATS.length;
  const categoryLines = FORMAT_CATEGORIES.map((cat) => {
    const count = ALL_FORMATS.filter((f) => f.category === cat.id).length;
    return `- **${cat.label.id} / ${cat.label.en}** (\`${cat.id}\`, ${count} format): ${cat.summary.id} | ${cat.summary.en}`;
  }).join('\n');

  return `# VZ Convert (convert.vz.gay) — Konverter File Multi-Ekstensi, OCR 2-Mode & REST API v1 (${APP_VERSION})

> **ID**: Layanan SaaS konversi berkas multi-ekstensi (${totalFormats} format lintas 12 kategori termasuk keluarga lengkap Adobe & Corel), PDF Studio lengkap + integrasi VZ Forms (forms.vz.gay), OCR 2-Mode (Ekstrak Teks & Searchable PDF Dual-Layer/Reflowed + PIN Anti-Copy), Split/Merge Media & Arsip, inspektor paket \`.vz*\` (VZ Open Package v2.0.0), dan REST API v1 / Service Binding RPC dalam ekosistem layanan digital **vz.gay** yang dioperasikan oleh **PT Galeri Langkah Bahagia Yuwana ("galbay")**, Republik Indonesia.
> **EN**: Multi-extension file conversion SaaS (${totalFormats} formats across 12 categories including complete Adobe & Corel suites), full PDF Studio + VZ Forms (forms.vz.gay) integration, 2-Mode OCR (Text Extract & Searchable PDF Dual-Layer/Reflowed + Anti-Copy PIN), Media/Archive Split & Merge, \`.vz*\` package inspector (VZ Open Package v2.0.0), and REST API v1 / Service Binding RPC within the **vz.gay** digital ecosystem operated by **PT Galeri Langkah Bahagia Yuwana ("galbay")**, Republic of Indonesia.

- **Canonical URL**: https://convert.vz.gay/
- **Version**: ${APP_VERSION}
- **Operator**: PT Galeri Langkah Bahagia Yuwana ("galbay") · Republik Indonesia
- **SSO Provider**: Galbay SSO (https://accounts.vz.gay · Auth0 RS256 JWKS)
- **Temporary File Retention**: Maksimal 3 jam / 180 menit (10.800 detik) di Cloudflare R2 (\`vz-convert-temp\`) dengan cron penghapusan otomatis setiap 15 menit (\`*/15 * * * *\`). Zero permanent file storage.
- **R2 Custom CDN Domain**: https://convert.vz.cdn.jajanserver.biz.id
- **AI Crawler Manifests**:
  - Ringkas / Concise: https://convert.vz.gay/llms.txt | https://convert.vz.gay/llvm.txt | https://convert.vz.gay/llvm
  - Lengkap / Full: https://convert.vz.gay/llms-full.txt | https://convert.vz.gay/llms-full | https://convert.vz.gay/llvm-full.txt | https://convert.vz.gay/llvm-full
  - Humans & Metadata: https://convert.vz.gay/humans.txt | https://convert.vz.gay/sitemap.xml | https://convert.vz.gay/robots.txt

## 1. Arsitektur Eksekusi 4-Tier Hybrid (Cloudflare Containers ↔ Azure Container Apps Scale-to-Zero)

1. **Tier 1 — Browser Lokal & Cloudflare Worker Edge (\`browser_edge\` / \`cf_worker\`)**:
   - Konversi instan di perangkat pengguna menggunakan WebAssembly, Canvas, Web Audio API, dan parser lokal tanpa mengunggah berkas ke server untuk dokumen ringan, tabel (CSV/TSV/JSON/YAML/XLSX/ODS), gambar web (PNG/JPG/WebP/AVIF/SVG), PDF Studio lengkap (Organize, Merge, Split, Compress, Sign, Annotate, Crop, Redact, Flatten, Forms + VZ Forms, Compare, Repair, PDF/A, Translate, Searchable OCR PDF), 16 format Adobe/Corel berbasis XML/ZIP/palet (\`.idml\`, \`.xd\`, \`.mif\`, \`.xmp\`, \`.xfdf\`, \`.fdf\`, \`.fxg\`, \`.csl\`, \`.ase\`, \`.aco\`, \`.act\`, \`.grd\`, \`.abr\`, \`.cube\`, \`.prproj\`, \`.aepx\`), serta 20 paket native \`.vz*\` & \`.vzbk\`.
2. **Tier 2 — Hybrid Office & Asset Containers (\`cf_container\` ↔ Azure \`office\` & \`asset\`)**:
   - \`OfficeContainer\` (\`basic\` · 1 GiB RAM / Azure \`0.5 vCPU · 1 GiB\`): LibreOffice nogui, Pandoc, DjVuLibre, Poppler, QPDF (\`--extract=n\` Anti-Copy PIN), Tesseract OCR 6 bahasa (\`ind+eng\`, \`ind\`, \`eng\`, \`jpn\`, \`ara\`, \`chi_sim\`), dan OCRmyPDF 2-Mode (\`dual_layer\` & \`reflowed_clean\`).
   - \`AssetRawArchiveContainer\` (\`lite\` · 256 MiB RAM / Azure \`0.25 vCPU · 0.5 GiB\`): ImageMagick, LibRaw (62 format gambar, kamera RAW & aset Adobe/Corel), \`librsvg2-bin\`, \`fontforge-nox\` (WOFF2/TTF/OTF), 7-Zip, \`unar\` (ekstrak \`.rar\` input-only), \`zstd\`, \`lz4\`, \`brotli\`, serta \`POST /merge-archive\`.
3. **Tier 3 — Hybrid Cloud Media FFmpeg Engine (\`azure_media_worker\` ↔ Azure \`media\`)**:
   - \`MediaFfmpegContainer\` (\`standard-2\` · 1 vCPU / 6 GiB RAM / Azure \`2.0 vCPU · 4 GiB\`): FFmpeg, FFprobe, SoX, dan FluidSynth untuk 29 format video (hingga 144p/96p, custom resolusi, slow-motion FPS, \`.f4v\`) & 23 format audio, endpoint \`/split\` (ZIP) dan \`/merge\` lintas ekstensi, dengan 5 mode perutean termasuk **50:50 Round-Robin (\`auto_rotate_hybrid\`)** lintas seluruh 4 pool.
4. **Tier 4 — Specialized Niche Container (\`cf_niche_container\` ↔ Azure \`niche\`)**:
   - \`SpecializedNicheContainer\` (\`standard-1\` · 4 GiB RAM / Azure \`1.0 vCPU · 2 GiB\`): **Calibre** (22 format e-book), **Inkscape + LibreOffice Draw** (19 format vektor Adobe & Corel: \`.ai\`, \`.ait\`, \`.xd\`, \`.fxg\`, \`.cdr\`, \`.cdt\`, \`.cmx\`, \`.csl\`, \`.wpg\`, \`.ccx\`, \`.des\`, \`.vsd\`, plus publishing \`.indd\`, \`.idml\`, \`.indt\`, \`.fm\`, \`.mif\`), serta **GNU LibreDWG + Python \`ezdxf\`/\`matplotlib\`** (CAD \`.dwg\`, \`.dxf\`, \`.dwf\`).

## 2. Katalog 12 Kategori & ${totalFormats} Format / 12 Categories & ${totalFormats} Formats

${categoryLines}

## 3. Peta Rute Utama & Endpoint API / Primary Routes & API Endpoints

- \`/\` — Workspace Konverter Multi-Ekstensi (${totalFormats} Format), Split/Merge Media & Arsip (ZIP-in-ZIP)
- \`/pdf-studio\` — PDF Studio Lengkap (Organize, Merge, Split, Compress, Sign, Annotate, Crop, Redact, Flatten, Forms + VZ Forms \`forms.vz.gay\`, Compare, Repair, PDF/A, Translate 2-Mode) & OCR 2-Mode (Ekstrak Teks + Searchable PDF & PIN Anti-Copy)
- \`/media-studio\` — Media Studio Lite (Kanvas visual crop/putar/ubah ukuran foto & vektor SVG tajam, trim video, dan gelombang audio interaktif di browser; edisi penuh coming soon di \`media.vz.gay\` / \`studio.vz.gay\`)
- \`/vz-package\` — Inspektor & Konverter Paket Native \`.vz*\` (VZ Open Package v2.0.0) & \`.vzbk\`
- \`/jobs\` — Riwayat & Antrean Job Konversi (Per-User Scoping)
- \`/api-docs\` (\`/ecosystem\`) — Dokumentasi REST API v1, Sandbox & Integrasi Ekosistem (\`ConverterRPC\`)
- \`/changelog\` — Riwayat Rilis Versi Pengembangan SemVer (\`v0.1.0-dev\` s.d. \`${APP_VERSION}\`)
- \`/legal\` — Kebijakan Privasi (UU PDP), Syarat Layanan, Sub-Prosesor & Pelaporan Abuse/DMCA
- \`/<asal>-ke-<tujuan>\` (mis. \`/docx-ke-pdf\`, \`/idml-ke-pdf\`, \`/cdt-ke-svg\`, \`/dwg-ke-svg\`, \`/rar-ke-zip\`, \`/zst-ke-zip\`, \`/vzdoc-ke-pdf\`) — Rute SEO Dinamis Pasangan Format
- \`/api/og\` & \`/api/icon\` — Generator Kartu Sosial OpenGraph Dinamis (1200×630) & Ikon Monogram VZ Convert
- \`/api/v1/capabilities\`, \`/api/v1/convert/jobs\`, \`/api/v1/convert/batch-merge\`, \`/api/v1/translate\`, \`/api/v1/shares\`, \`/api/auth/session\`, \`/api/auth/logout\`

## 4. Keterkaitan Ekosistem vz.gay / vz.gay Ecosystem Integration

${ECOSYSTEM_LINKS.map((item) => `- **${item.label}** (${item.url}): ${item.desc.id} / ${item.desc.en}`).join('\n')}
`;
}

export function buildLlmsFullText(): string {
  const summary = buildLlmsSummaryText();

  const detailedCategories = FORMAT_CATEGORIES.map((cat) => {
    const specs = ALL_FORMATS.filter((f) => f.category === cat.id);
    const rows = specs
      .map(
        (s) =>
          `  - \`.${s.ext}\` — **${s.label}** (\`${s.mimeType}\`) | Input: ${s.supportsInput ? 'Ya/Yes' : 'Tidak/No'} | Output: ${s.supportsOutput ? 'Ya/Yes' : 'Tidak/No'}${s.supportsOcr ? ' | OCR: Ya/Yes' : ''}${s.vzSubdomain ? ` | App: ${s.vzSubdomain}` : ''} — ${s.description.id} / ${s.description.en}`
      )
      .join('\n');
    return `### ${cat.label.id} / ${cat.label.en} (\`${cat.id}\` — ${specs.length} format)\n${rows}`;
  }).join('\n\n');

  const changelogSection = CHANGELOG_ENTRIES.map((rel) => {
    const pointsId = rel.highlights.id.map((p) => `  - [ID] ${p}`).join('\n');
    const pointsEn = rel.highlights.en.map((p) => `  - [EN] ${p}`).join('\n');
    return `### ${rel.version} (${rel.date}) — ${rel.title.id} / ${rel.title.en}\n${pointsId}\n${pointsEn}`;
  }).join('\n\n');

  return `${summary}

---

## 5. Indeks Lengkap ${ALL_FORMATS.length} Ekstensi Berkas / Complete ${ALL_FORMATS.length}-Format Technical Index

${detailedCategories}

---

## 6. Kebijakan Kuota Publik vs Galbay SSO / Public Mode vs Galbay SSO Quotas

- **Galbay SSO (\`accounts.vz.gay\`)**:
  - Gambar & Kamera RAW: maks. **128 MB** per berkas
  - Dokumen Office, PDF, Slide & E-book: maks. **64 MB** per berkas
  - Arsip Terkompresi & Paket \`.vz*\`: maks. **256 MB** per berkas
  - Video & Audio Profesional: maks. **768 MB** per berkas
  - Kapasitas Antrean Batch: maks. **50 berkas** sekaligus
- **Mode Publik / Guest (1/4 Kuota SSO)**:
  - Gambar & Kamera RAW: maks. **32 MB** per berkas
  - Dokumen Office, PDF, Slide & E-book: maks. **16 MB** per berkas
  - Arsip Terkompresi & Paket \`.vz*\`: maks. **64 MB** per berkas
  - Video & Audio Profesional: maks. **192 MB** per berkas
  - Kapasitas Antrean Batch: maks. **20 berkas** sekaligus

---

## 7. Keamanan SSO Auth0, Edge & Kepatuhan Hukum / Security & Legal Compliance

- **Verifikasi JWT RS256 JWKS**: Setiap token Bearer Galbay SSO diverifikasi secara kriptografis menggunakan Web Crypto API terhadap endpoint JWKS \`https://accounts.vz.gay/.well-known/jwks.json\` dengan pengecekan klaim \`iss\`, \`exp\`, \`nbf\`, dan \`email_verified\`.
- **Cache Sesi Ter-hash SHA-256**: Server menyimpan hasil verifikasi sesi menggunakan kunci digest SHA-256 (bukan token mentah) dengan TTL pendek dan menghapusnya seketika saat pengguna memanggil \`POST /api/auth/logout\`.
- **Perlindungan CSRF & Origin**: Endpoint mutasi memeriksa kesesuaian header \`Origin\` (\`*.vz.gay\`) dan \`X-Requested-With\`, disertai pembatas laju permintaan per-IP (sliding-window rate limiter).
- **Header Keamanan HTTP**: \`Content-Security-Policy\`, \`Strict-Transport-Security\`, \`X-Content-Type-Options: nosniff\`, \`Referrer-Policy: strict-origin-when-cross-origin\`, dan \`Permissions-Policy\`.
- **Kepatuhan Hukum**: Patuh terhadap UU No. 27 Tahun 2022 tentang Pelindungan Data Pribadi (UU PDP), UU ITE Republik Indonesia, dan kebijakan registri TLD \`.gay\`. Kontak kepatuhan: \`${LEGAL_CONTACTS.abuse}\`, \`${LEGAL_CONTACTS.legal}\`, \`${LEGAL_CONTACTS.privacy}\`.

---

## 8. Riwayat Versi Pengembangan / Development Version Changelog (\`v0.1.0-dev\` — \`${APP_VERSION}\`)

${changelogSection}
`;
}

export function buildHumansTxt(): string {
  return `/* TEAM & OPERATOR */
Service: VZ Convert (convert.vz.gay)
Version: ${APP_VERSION}
Operator: PT Galeri Langkah Bahagia Yuwana ("galbay")
Jurisdiction: Republic of Indonesia (Republik Indonesia)
Ecosystem Portal: https://vz.gay
SSO Identity Provider: https://accounts.vz.gay
Abuse & Security Contact: ${LEGAL_CONTACTS.abuse}
Legal Contact: ${LEGAL_CONTACTS.legal}
Privacy / DPO Contact: ${LEGAL_CONTACTS.privacy}

/* ARCHITECTURE & STANDARDS */
Frontend: React 19, TypeScript, Tailwind CSS v4, Vite, WebAssembly, Canvas & Web Audio
Edge Runtime: Cloudflare Workers Paid (vzconvert), HTMLRewriter Dynamic SEO, Service Binding RPC (ConverterRPC)
Storage & Queues: Cloudflare D1 (vz-convert-db), R2 (vz-convert-temp, 3-hour auto-delete), KV, Queues (vz-convert-jobs), Durable Objects
Containers (4 Tiers Hybrid, Cloudflare Containers <-> Azure Container Apps Scale-to-Zero, 50:50 Round-Robin):
  - Tier 1: Browser Local & Cloudflare Worker Edge (Wasm / Canvas / Tabular / Adobe-Corel XML-ZIP-Palette / PDF Studio + VZ Forms / .vz*)
  - Tier 2: OfficeContainer (LibreOffice nogui + Pandoc + 2-Mode OCR Searchable PDF + qpdf Anti-Copy PIN) & AssetRawArchiveContainer (ImageMagick + LibRaw + fontforge + 7z/unar/zstd/lz4/br + /merge-archive)
  - Tier 3: MediaFfmpegContainer (FFmpeg + FFprobe + SoX + FluidSynth + /split + /merge + 50:50 Hybrid Azure Failover)
  - Tier 4: SpecializedNicheContainer (Calibre + Inkscape + LibreOffice Draw + GNU LibreDWG + Python ezdxf + Adobe/Corel Suites)
Total Formats: ${ALL_FORMATS.length} across 12 categories
AI Crawler Indexes: /llms.txt, /llms-full.txt, /llms-full, /llvm.txt, /llvm, /llvm-full.txt, /llvm-full
`;
}

export function buildRobotsTxt(): string {
  return `# VZ Convert (convert.vz.gay) — Robots & AI Crawler Policy
# Operator: PT Galeri Langkah Bahagia Yuwana ("galbay") · Republik Indonesia
# AI / LLM Index Manifests:
#   https://convert.vz.gay/llms.txt
#   https://convert.vz.gay/llms-full.txt
#   https://convert.vz.gay/llms-full
#   https://convert.vz.gay/llvm.txt
#   https://convert.vz.gay/llvm
#   https://convert.vz.gay/llvm-full.txt
#   https://convert.vz.gay/llvm-full

User-agent: *
Allow: /
Allow: /api/og
Allow: /api/icon
Disallow: /s/
Disallow: /api/v1/shares/
Disallow: /api/v1/admin/
Disallow: /api/auth/

User-agent: GPTBot
Allow: /
Allow: /llms.txt
Allow: /llms-full.txt
Allow: /llvm.txt
Allow: /llvm-full.txt
Disallow: /s/

User-agent: OAI-SearchBot
Allow: /
Disallow: /s/

User-agent: ChatGPT-User
Allow: /
Disallow: /s/

User-agent: ClaudeBot
Allow: /
Allow: /llms.txt
Allow: /llms-full.txt
Disallow: /s/

User-agent: Claude-Web
Allow: /
Disallow: /s/

User-agent: PerplexityBot
Allow: /
Allow: /llms.txt
Allow: /llms-full.txt
Disallow: /s/

User-agent: Google-Extended
Allow: /
Disallow: /s/

User-agent: Googlebot
Allow: /
Disallow: /s/

User-agent: Applebot-Extended
Allow: /
Disallow: /s/

User-agent: CCBot
Allow: /
Disallow: /s/

Sitemap: https://convert.vz.gay/sitemap.xml
`;
}

export function buildSitemapXml(): string {
  const lastMod = '2026-12-07';
  const coreUrls: Array<{ loc: string; priority: string; changefreq: string }> = [
    { loc: 'https://convert.vz.gay/', priority: '1.0', changefreq: 'daily' },
    { loc: 'https://convert.vz.gay/pdf-studio', priority: '0.9', changefreq: 'weekly' },
    { loc: 'https://convert.vz.gay/media-studio', priority: '0.9', changefreq: 'weekly' },
    { loc: 'https://convert.vz.gay/vz-package', priority: '0.9', changefreq: 'weekly' },
    { loc: 'https://convert.vz.gay/api-docs', priority: '0.9', changefreq: 'weekly' },
    { loc: 'https://convert.vz.gay/changelog', priority: '0.9', changefreq: 'daily' },
    { loc: 'https://convert.vz.gay/legal', priority: '0.7', changefreq: 'monthly' },
    { loc: 'https://convert.vz.gay/llms.txt', priority: '0.8', changefreq: 'weekly' },
    { loc: 'https://convert.vz.gay/llms-full.txt', priority: '0.8', changefreq: 'weekly' },
    { loc: 'https://convert.vz.gay/llms-full', priority: '0.8', changefreq: 'weekly' },
    { loc: 'https://convert.vz.gay/llvm.txt', priority: '0.8', changefreq: 'weekly' },
    { loc: 'https://convert.vz.gay/llvm', priority: '0.8', changefreq: 'weekly' },
    { loc: 'https://convert.vz.gay/llvm-full.txt', priority: '0.8', changefreq: 'weekly' },
    { loc: 'https://convert.vz.gay/llvm-full', priority: '0.8', changefreq: 'weekly' },
    { loc: 'https://convert.vz.gay/humans.txt', priority: '0.6', changefreq: 'monthly' },
  ];

  for (const cat of FORMAT_CATEGORIES) {
    for (const pair of cat.commonConversions) {
      coreUrls.push({
        loc: `https://convert.vz.gay/${pair.from}-ke-${pair.to}`,
        priority: '0.8',
        changefreq: 'weekly',
      });
    }
  }

  // Add featured Tier 4 Niche, Adobe/Corel, and Archive pairs
  const extraPairs = [
    'mobi-ke-epub',
    'azw3-ke-pdf',
    'cdr-ke-svg',
    'cdt-ke-svg',
    'cmx-ke-svg',
    'cpt-ke-png',
    'pspimage-ke-png',
    'wpg-ke-svg',
    'indd-ke-pdf',
    'idml-ke-pdf',
    'xd-ke-svg',
    'ase-ke-json',
    'vsd-ke-pdf',
    'dwg-ke-dxf',
    'dwg-ke-svg',
    'dxf-ke-dwg',
    'cr3-ke-jpg',
    'heic-ke-webp',
    'rar-ke-zip',
    'zst-ke-zip',
    'vzdoc-ke-docx',
  ];
  for (const slug of extraPairs) {
    const loc = `https://convert.vz.gay/${slug}`;
    if (!coreUrls.some((u) => u.loc === loc)) {
      coreUrls.push({ loc, priority: '0.8', changefreq: 'weekly' });
    }
  }

  const entriesXml = coreUrls
    .map(
      (u) => `  <url>
    <loc>${escapeXml(u.loc)}</loc>
    <lastmod>${lastMod}</lastmod>
    <changefreq>${u.changefreq}</changefreq>
    <priority>${u.priority}</priority>
  </url>`
    )
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${entriesXml}
</urlset>
`;
}
