/**
 * Pure CORS Snippet Generator + Studio/Docs SEO & JSON-LD Builder
 *
 * Web-standard TypeScript (no Node-only APIs) so it runs identically in:
 * - Cloudflare Workers edge HTML injection (`workers/shared/studioWorkerRuntime.ts`)
 * - Express dev/prod server (`server.ts`)
 * - React SPA client-side head sync & interactive CORS widget
 */
import {
  BYOS_DOCS_TOPICS,
  findByosDocsTopic,
  type ByosDocsTopic,
} from '../data/byosDocsCatalog';
import type { Language } from '../types/converter';

export type CorsGeneratorMode = 'nextcloud' | 's3';
export type CorsProxyTarget = 'cloudflare' | 'nginx' | 'caddy' | 'apache' | 's3-json';

export interface CorsGeneratorOptions {
  mode: CorsGeneratorMode;
  target: CorsProxyTarget;
  domain: string;
  bucketName?: string;
  webdavPath?: string;
  includeLocalhostDev?: boolean;
}

export interface GeneratedCorsSnippet {
  target: CorsProxyTarget;
  filename: string;
  language: string;
  sanitizedDomain: string;
  sanitizedBucket: string;
  code: string;
}

export const STUDIO_CANONICAL_ORIGIN = 'https://studio.vz.gay';

export function sanitizeDomainInput(raw: string, fallback = 'cloud.domainanda.com'): string {
  const cleaned = (raw || '')
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/\/.*$/, '')
    .replace(/[^a-zA-Z0-9.-]/g, '')
    .replace(/^\.+|\.+$/g, '')
    .toLowerCase()
    .slice(0, 120);
  if (!cleaned || !cleaned.includes('.')) {
    return fallback;
  }
  return cleaned;
}

export function sanitizeBucketInput(raw: string, fallback = 'vz-studio-projects'): string {
  const cleaned = (raw || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9.-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 63);
  return cleaned || fallback;
}

export function sanitizeWebdavPath(raw: string): string {
  const cleaned = (raw || '')
    .trim()
    .replace(/[^a-zA-Z0-9._/-]/g, '')
    .replace(/\.{2,}/g, '.')
    .replace(/\/+/g, '/');
  if (!cleaned) return '/remote.php/dav/';
  const withLead = cleaned.startsWith('/') ? cleaned : `/${cleaned}`;
  return withLead.endsWith('/') ? withLead : `${withLead}/`;
}

export function generateCorsSnippet(options: CorsGeneratorOptions): GeneratedCorsSnippet {
  const fallbackDomain = options.mode === 's3' ? 's3.domainanda.com' : 'cloud.domainanda.com';
  const sanitizedDomain = sanitizeDomainInput(options.domain, fallbackDomain);
  const sanitizedBucket = sanitizeBucketInput(options.bucketName || 'vz-studio-projects');
  const davPath = sanitizeWebdavPath(options.webdavPath || '/remote.php/dav/');
  const allowedOrigin = STUDIO_CANONICAL_ORIGIN;
  const allowMethods =
    options.mode === 'nextcloud'
      ? 'GET, HEAD, PUT, POST, DELETE, PROPFIND, MKCOL, MOVE, COPY, OPTIONS'
      : 'GET, HEAD, PUT, POST, DELETE, OPTIONS';
  const allowHeaders =
    options.mode === 'nextcloud'
      ? 'Authorization, Content-Type, Depth, Destination, Overwrite, If-Match, Range'
      : 'Authorization, Content-Type, x-amz-date, x-amz-content-sha256, x-amz-security-token, Range';

  const originsList = options.includeLocalhostDev
    ? [allowedOrigin, 'http://localhost:3000']
    : [allowedOrigin];

  if (options.target === 's3-json') {
    const jsonPayload = [
      {
        AllowedOrigins: originsList,
        AllowedMethods: ['GET', 'HEAD', 'PUT', 'POST', 'DELETE'],
        AllowedHeaders: ['*'],
        ExposeHeaders: ['ETag', 'Content-Length', 'Content-Type', 'x-amz-request-id'],
        MaxAgeSeconds: 3600,
      },
    ];
    return {
      target: 's3-json',
      filename: `${sanitizedBucket}-cors.json`,
      language: 'json',
      sanitizedDomain,
      sanitizedBucket,
      code: JSON.stringify(jsonPayload, null, 2),
    };
  }

  if (options.target === 'cloudflare') {
    const pathFilter =
      options.mode === 'nextcloud'
        ? `(http.host eq "${sanitizedDomain}" and starts_with(http.request.uri.path, "${davPath}"))`
        : `(http.host eq "${sanitizedDomain}")`;
    const code = `# Cloudflare Dashboard -> Pilih zona domain (${sanitizedDomain})
# Menu: Rules -> Transform Rules -> Modify Response Header -> Create rule

Rule name:
  VZ Studio BYOS CORS (${sanitizedDomain})

When incoming requests match (Custom filter expression):
  ${pathFilter}

Then (Set static response headers):
  1. Access-Control-Allow-Origin  = ${allowedOrigin}
  2. Access-Control-Allow-Methods = ${allowMethods}
  3. Access-Control-Allow-Headers = ${allowHeaders}
  4. Access-Control-Expose-Headers = ETag, Content-Length, Content-Type
  5. Access-Control-Max-Age       = 3600
  6. Vary                         = Origin

# Catatan penting:
# Pastikan origin server (${sanitizedDomain}) juga membalas preflight HTTP OPTIONS
# dengan status 204 No Content agar browser tidak menolak permintaan WebDAV/S3.`;
    return {
      target: 'cloudflare',
      filename: 'cloudflare-transform-rule.txt',
      language: 'text',
      sanitizedDomain,
      sanitizedBucket,
      code,
    };
  }

  if (options.target === 'nginx') {
    const locationPath = options.mode === 'nextcloud' ? davPath : '/';
    const code = `# Tambahkan di dalam blok server { ... } untuk ${sanitizedDomain}
location ${locationPath} {
    # Izinkan akses browser langsung dari VZ Media Studio
    add_header 'Access-Control-Allow-Origin' '${allowedOrigin}' always;
    add_header 'Access-Control-Allow-Methods' '${allowMethods}' always;
    add_header 'Access-Control-Allow-Headers' '${allowHeaders}' always;
    add_header 'Access-Control-Expose-Headers' 'ETag, Content-Length, Content-Type' always;
    add_header 'Access-Control-Max-Age' '3600' always;
    add_header 'Vary' 'Origin' always;

    # Jawab CORS preflight OPTIONS secara langsung
    if ($request_method = 'OPTIONS') {
        return 204;
    }

    # Teruskan permintaan ke upstream ${options.mode === 'nextcloud' ? 'Nextcloud PHP-FPM / backend' : 'MinIO / S3 backend'}
    # proxy_pass http://127.0.0.1:${options.mode === 'nextcloud' ? '8080' : '9000'};
}`;
    return {
      target: 'nginx',
      filename: `${sanitizedDomain}.nginx.conf`,
      language: 'nginx',
      sanitizedDomain,
      sanitizedBucket,
      code,
    };
  }

  if (options.target === 'caddy') {
    const matcherLine =
      options.mode === 'nextcloud'
        ? `@vz_byos path ${davPath}*`
        : `@vz_byos path /*`;
    const code = `${sanitizedDomain} {
    ${matcherLine}

    @vz_preflight {
        method OPTIONS
        ${options.mode === 'nextcloud' ? `path ${davPath}*` : 'path /*'}
    }

    header @vz_byos {
        Access-Control-Allow-Origin "${allowedOrigin}"
        Access-Control-Allow-Methods "${allowMethods}"
        Access-Control-Allow-Headers "${allowHeaders}"
        Access-Control-Expose-Headers "ETag, Content-Length, Content-Type"
        Access-Control-Max-Age "3600"
        Vary "Origin"
    }

    respond @vz_preflight 204

    # reverse_proxy 127.0.0.1:${options.mode === 'nextcloud' ? '8080' : '9000'}
}`;
    return {
      target: 'caddy',
      filename: 'Caddyfile',
      language: 'caddy',
      sanitizedDomain,
      sanitizedBucket,
      code,
    };
  }

  // Apache (.htaccess / VirtualHost)
  const locationPath = options.mode === 'nextcloud' ? davPath : '/';
  const code = `# Aktifkan mod_headers & mod_rewrite pada VirtualHost ${sanitizedDomain}
<Location "${locationPath}">
    Header always set Access-Control-Allow-Origin "${allowedOrigin}"
    Header always set Access-Control-Allow-Methods "${allowMethods}"
    Header always set Access-Control-Allow-Headers "${allowHeaders}"
    Header always set Access-Control-Expose-Headers "ETag, Content-Length, Content-Type"
    Header always set Access-Control-Max-Age "3600"
    Header always merge Vary "Origin"

    RewriteEngine On
    RewriteCond %{REQUEST_METHOD} OPTIONS
    RewriteRule ^(.*)$ $1 [R=204,L]
</Location>`;

  return {
    target: 'apache',
    filename: `${sanitizedDomain}.apache.conf`,
    language: 'apache',
    sanitizedDomain,
    sanitizedBucket,
    code,
  };
}

export interface StudioRouteSeoPayload {
  isDocsRoute: boolean;
  topic: ByosDocsTopic | null;
  canonicalPath: string;
  canonicalUrl: string;
  title: string;
  description: string;
  ogType: 'website' | 'article';
  jsonLd: Record<string, unknown>;
}

export function resolveStudioRouteSeo(pathname: string, lang: Language = 'id'): StudioRouteSeoPayload {
  const cleanPath = (pathname || '/').split('?')[0].replace(/\/+$/, '') || '/';
  const segments = cleanPath.split('/').filter(Boolean);
  const first = (segments[0] || '').toLowerCase();
  const second = segments[1] || '';

  if (first === 'docs' || first === 'panduan') {
    const matchedTopic = findByosDocsTopic(second || null);
    const topic = matchedTopic || BYOS_DOCS_TOPICS[0];
    const isIndex = !second || second.toLowerCase() === 'pengantar-byos';
    const canonicalPath = isIndex ? '/docs' : `/docs/${topic.slug}`;
    const canonicalUrl = `${STUDIO_CANONICAL_ORIGIN}${canonicalPath}`;

    const howToSteps = topic.sections.flatMap((sec) =>
      (sec.steps || []).map((st, idx) => ({
        '@type': 'HowToStep',
        position: idx + 1,
        name: st.title[lang],
        text: st.description[lang],
      }))
    );

    const faqEntities = topic.sections.flatMap((sec) =>
      (sec.faqs || []).map((fq) => ({
        '@type': 'Question',
        name: fq.question[lang],
        acceptedAnswer: {
          '@type': 'Answer',
          text: fq.answer[lang],
        },
      }))
    );

    const graph: Array<Record<string, unknown>> = [
      {
        '@type': 'TechArticle',
        '@id': `${canonicalUrl}#article`,
        headline: topic.title[lang],
        description: topic.seoDescription[lang],
        url: canonicalUrl,
        inLanguage: lang === 'id' ? 'id-ID' : 'en-US',
        dateModified: topic.updatedAt,
        keywords: topic.keywords.join(', '),
        author: {
          '@type': 'Organization',
          name: 'PT Galeri Langkah Bahagia Yuwana (galbay)',
          url: 'https://vz.gay',
        },
        publisher: {
          '@type': 'Organization',
          name: 'VZ Media Studio',
          url: STUDIO_CANONICAL_ORIGIN,
        },
      },
      {
        '@type': 'BreadcrumbList',
        '@id': `${canonicalUrl}#breadcrumbs`,
        itemListElement: [
          {
            '@type': 'ListItem',
            position: 1,
            name: 'VZ Studio',
            item: `${STUDIO_CANONICAL_ORIGIN}/`,
          },
          {
            '@type': 'ListItem',
            position: 2,
            name: lang === 'id' ? 'Panduan BYOS' : 'BYOS Docs',
            item: `${STUDIO_CANONICAL_ORIGIN}/docs`,
          },
          ...(!isIndex
            ? [
                {
                  '@type': 'ListItem',
                  position: 3,
                  name: topic.shortTitle[lang],
                  item: canonicalUrl,
                },
              ]
            : []),
        ],
      },
    ];

    if (howToSteps.length > 0) {
      graph.push({
        '@type': 'HowTo',
        '@id': `${canonicalUrl}#howto`,
        name: topic.title[lang],
        description: topic.summary[lang],
        step: howToSteps,
      });
    }

    if (faqEntities.length > 0) {
      graph.push({
        '@type': 'FAQPage',
        '@id': `${canonicalUrl}#faq`,
        mainEntity: faqEntities,
      });
    }

    return {
      isDocsRoute: true,
      topic: matchedTopic,
      canonicalPath,
      canonicalUrl,
      title: topic.seoTitle[lang],
      description: topic.seoDescription[lang],
      ogType: 'article',
      jsonLd: {
        '@context': 'https://schema.org',
        '@graph': graph,
      },
    };
  }

  // Non-docs Studio routes
  const defaultTitle =
    first === 'storage'
      ? lang === 'id'
        ? 'Penyimpanan Cloud Pribadi (BYOS) — VZ Studio'
        : 'Personal Cloud Storage (BYOS) — VZ Studio'
      : first === 'design'
      ? lang === 'id'
        ? 'Studio Desain & Foto Online — VZ Studio'
        : 'Online Design & Photo Studio — VZ Studio'
      : first === 'multimedia'
      ? lang === 'id'
        ? 'Studio Multimedia & Editor Video Online — VZ Studio'
        : 'Online Multimedia & Video Studio — VZ Studio'
      : first === 'mixer'
      ? lang === 'id'
        ? 'Studio Audio Mixer & Virtual DJ Online — VZ Studio'
        : 'Online Audio Mixer & Virtual DJ Studio — VZ Studio'
      : lang === 'id'
      ? 'VZ Studio — Studio Video, Desain Grafis & Audio Mixer Online'
      : 'VZ Studio — Online Video, Graphic Design & Audio Mixer Studio';

  const defaultDesc =
    first === 'storage'
      ? lang === 'id'
        ? 'Hubungkan Google Drive, OneDrive, Dropbox, Nextcloud Self-Hosted, S3/R2/MinIO, IPFS, Torrent, atau folder lokal ke VZ Media Studio.'
        : 'Connect Google Drive, OneDrive, Dropbox, Self-Hosted Nextcloud, S3/R2/MinIO, IPFS, Torrent, or local folders to VZ Media Studio.'
      : lang === 'id'
      ? 'Sunting video multi-track, desain grafis berlapis, dan remix audio dual-deck langsung di browser dengan kolaborasi real-time dan penyimpanan cloud pribadi (BYOS).'
      : 'Edit multi-track video, layered graphic designs, and dual-deck audio mixes right in your browser with real-time collaboration and Bring Your Own Storage (BYOS).';

  const canonicalPath = cleanPath === '/' ? '/' : cleanPath;
  const canonicalUrl = `${STUDIO_CANONICAL_ORIGIN}${canonicalPath}`;

  return {
    isDocsRoute: false,
    topic: null,
    canonicalPath,
    canonicalUrl,
    title: defaultTitle,
    description: defaultDesc,
    ogType: 'website',
    jsonLd: {
      '@context': 'https://schema.org',
      '@graph': [
        {
          '@type': 'WebApplication',
          '@id': `${STUDIO_CANONICAL_ORIGIN}/#app`,
          name: 'VZ Media Studio',
          url: `${STUDIO_CANONICAL_ORIGIN}/`,
          applicationCategory: 'MultimediaApplication',
          operatingSystem: 'All',
          inLanguage: ['id-ID', 'en-US'],
          description: defaultDesc,
          offers: {
            '@type': 'Offer',
            price: '0',
            priceCurrency: 'IDR',
          },
        },
      ],
    },
  };
}

function escapeHtmlAttr(val: string): string {
  return val
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function safeJsonLdStringify(obj: Record<string, unknown>): string {
  return JSON.stringify(obj).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026');
}

/**
 * Injects deterministic per-route `<title>`, `<meta name="description">`, canonical URL,
 * OpenGraph/Twitter tags, and route-specific JSON-LD into initial HTML for search crawlers.
 */
export function injectStudioSeoHtml(html: string, pathname: string, lang: Language = 'id'): string {
  const seo = resolveStudioRouteSeo(pathname, lang);
  const titleSafe = escapeHtmlAttr(seo.title);
  const descSafe = escapeHtmlAttr(seo.description);
  const canonicalSafe = escapeHtmlAttr(seo.canonicalUrl);
  const ogTypeSafe = escapeHtmlAttr(seo.ogType);

  let out = html
    .replace(/<title>[\s\S]*?<\/title>/i, `<title>${titleSafe}</title>`)
    .replace(
      /<meta\s+name="description"\s+content="[^"]*"\s*\/?>/i,
      `<meta name="description" content="${descSafe}" />`
    )
    .replace(
      /<meta\s+property="og:type"\s+content="[^"]*"\s*\/?>/i,
      `<meta property="og:type" content="${ogTypeSafe}" />`
    )
    .replace(
      /<meta\s+property="og:title"\s+content="[^"]*"\s*\/?>/i,
      `<meta property="og:title" content="${titleSafe}" />`
    )
    .replace(
      /<meta\s+property="og:description"\s+content="[^"]*"\s*\/?>/i,
      `<meta property="og:description" content="${descSafe}" />`
    )
    .replace(
      /<meta\s+property="og:url"\s+content="[^"]*"\s*\/?>/i,
      `<meta property="og:url" content="${canonicalSafe}" />`
    )
    .replace(
      /<meta\s+name="twitter:title"\s+content="[^"]*"\s*\/?>/i,
      `<meta name="twitter:title" content="${titleSafe}" />`
    )
    .replace(
      /<meta\s+name="twitter:description"\s+content="[^"]*"\s*\/?>/i,
      `<meta name="twitter:description" content="${descSafe}" />`
    )
    .replace(
      /<meta\s+name="twitter:url"\s+content="[^"]*"\s*\/?>/i,
      `<meta name="twitter:url" content="${canonicalSafe}" />`
    )
    .replace(
      /<link\s+rel="canonical"\s+href="[^"]*"\s*\/?>/i,
      `<link rel="canonical" href="${canonicalSafe}" />`
    );

  // Inject dedicated route JSON-LD script right before </head>
  const routeLdTag = `<script id="vz-route-jsonld" type="application/ld+json">${safeJsonLdStringify(seo.jsonLd)}</script>`;
  if (/<script\s+id="vz-route-jsonld"[^>]*>[\s\S]*?<\/script>/i.test(out)) {
    out = out.replace(/<script\s+id="vz-route-jsonld"[^>]*>[\s\S]*?<\/script>/i, routeLdTag);
  } else {
    out = out.replace('</head>', `${routeLdTag}</head>`);
  }

  return out;
}

export function buildStudioSitemapXml(): string {
  const staticEntries: Array<{ loc: string; lastmod: string; changefreq: string; priority: string }> = [
    { loc: `${STUDIO_CANONICAL_ORIGIN}/`, lastmod: '2026-12-13', changefreq: 'daily', priority: '1.0' },
    { loc: `${STUDIO_CANONICAL_ORIGIN}/design`, lastmod: '2026-12-13', changefreq: 'weekly', priority: '0.9' },
    { loc: `${STUDIO_CANONICAL_ORIGIN}/multimedia`, lastmod: '2026-12-13', changefreq: 'weekly', priority: '0.9' },
    { loc: `${STUDIO_CANONICAL_ORIGIN}/mixer`, lastmod: '2026-12-13', changefreq: 'weekly', priority: '0.9' },
    { loc: `${STUDIO_CANONICAL_ORIGIN}/storage`, lastmod: '2026-12-13', changefreq: 'weekly', priority: '0.9' },
    { loc: `${STUDIO_CANONICAL_ORIGIN}/docs`, lastmod: '2026-12-13', changefreq: 'weekly', priority: '0.95' },
  ];

  const docEntries = BYOS_DOCS_TOPICS.filter((t) => t.slug !== 'pengantar-byos').map((topic) => ({
    loc: `${STUDIO_CANONICAL_ORIGIN}/docs/${topic.slug}`,
    lastmod: topic.updatedAt,
    changefreq: 'weekly',
    priority: '0.85',
  }));

  const rows = [...staticEntries, ...docEntries]
    .map(
      (u) => `  <url>
    <loc>${u.loc}</loc>
    <lastmod>${u.lastmod}</lastmod>
    <changefreq>${u.changefreq}</changefreq>
    <priority>${u.priority}</priority>
  </url>`
    )
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${rows}
</urlset>
`;
}

export function buildStudioRobotsTxt(): string {
  return `# VZ Media Studio (studio.vz.gay) — Public Crawler & Search Index Policy
User-agent: *
Allow: /
Allow: /docs
Allow: /docs/
Allow: /storage
Allow: /design
Allow: /multimedia
Allow: /mixer
Disallow: /api/auth/
Disallow: /api/v1/collab/
Disallow: /internal/

Sitemap: ${STUDIO_CANONICAL_ORIGIN}/sitemap.xml
`;
}
