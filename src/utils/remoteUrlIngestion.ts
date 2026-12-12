/**
 * VZ Convert (convert.vz.gay) — Zero-Client-Bandwidth Server-Side URL Ingestion,
 * Multi-Cloud Direct-Download Resolver, VZ Desk 17-App 4-Matrix DLP Enforcement,
 * Input Format Truth Table (`supportsInput: true`), and Red-Team Payload/SSRF Firewall.
 */
import JSZip from 'jszip';
import {
  ALL_FORMATS,
  detectFormatFromFileName,
  getFormatSpec,
  getSupportedTargets,
  normalizeExtension,
  resolveExecutionTier,
} from '../data/formats';
import type { ExecutionTier, FileFormatSpec, FormatCategory } from '../types/converter';
import {
  getMaxBatchFiles,
  getMaxFileBytesForExtension,
  resolveQuotaPolicy,
  validateFileAgainstQuota,
  type VzQuotaPolicy,
} from './quotaConfig';
import { sanitizeShareFileName } from './shareLinkConfig';
import { computeSha256Hex, VZ_PACKAGE_SCHEMA, VZ_PACKAGE_SCHEMA_VERSION } from './vzPackageEngine';

// ── 1. Input Format Truth Table (`supportsInput: true`) & Blocked Payloads ──

/**
 * Explicit list of executable, binary payload, server script, and system config
 * extensions that must NEVER be accepted as conversion inputs via URL or upload.
 * Note: Extensions that exist in ALL_FORMATS with legitimate non-executable semantics
 * (e.g. `.ts` = MPEG-TS video, `.rb` = Rocket eBook, `.jar`/`.deb`/`.rpm` = archive extraction)
 * are further protected by first-chunk Magic-Byte inspection (`inspectMagicBytesForMaliciousPayload`).
 */
export const BLOCKED_MALICIOUS_INPUT_EXTENSIONS = new Set<string>([
  'exe',
  'dll',
  'so',
  'dylib',
  'elf',
  'msi',
  'msp',
  'mst',
  'bat',
  'cmd',
  'ps1',
  'psm1',
  'psd1',
  'sh',
  'bash',
  'zsh',
  'ksh',
  'csh',
  'vbs',
  'vbe',
  'js',
  'mjs',
  'cjs',
  'jse',
  'jsx',
  'tsx',
  'wsf',
  'wsh',
  'scr',
  'com',
  'pif',
  'cpl',
  'hta',
  'apk',
  'ipa',
  'xapk',
  'run',
  'app',
  'bin',
  'out',
  'php',
  'php3',
  'php4',
  'php5',
  'php7',
  'php8',
  'phtml',
  'phar',
  'inc',
  'asp',
  'aspx',
  'ascx',
  'ashx',
  'asmx',
  'jsp',
  'jspx',
  'do',
  'action',
  'cgi',
  'pl',
  'pm',
  'py',
  'pyc',
  'pyo',
  'pyd',
  'pyw',
  'htaccess',
  'htpasswd',
  'env',
  'pem',
  'pfx',
  'p12',
  'crt',
  'cer',
  'der',
  'reg',
  'inf',
  'lnk',
  'scf',
  'url',
  'desktop',
  'applescript',
  'scpt',
]);

const SUPPORTED_INPUT_FORMATS: FileFormatSpec[] = ALL_FORMATS.filter((f) => f.supportsInput === true);
const SUPPORTED_INPUT_EXT_SET = new Set<string>(SUPPORTED_INPUT_FORMATS.map((f) => f.ext));
const SUPPORTED_OUTPUT_FORMATS: FileFormatSpec[] = ALL_FORMATS.filter((f) => f.supportsOutput === true);
const SUPPORTED_OUTPUT_EXT_SET = new Set<string>(SUPPORTED_OUTPUT_FORMATS.map((f) => f.ext));

export interface SupportedInputCatalogSummary {
  totalSupportedInputs: number;
  totalSupportedOutputs: number;
  byCategory: Record<FormatCategory, string[]>;
  extensions: string[];
}

export function getSupportedInputFormatCatalog(): SupportedInputCatalogSummary {
  const byCategory: Record<FormatCategory, string[]> = {
    document: [],
    image: [],
    video: [],
    audio: [],
    spreadsheet: [],
    presentation: [],
    ebook: [],
    archive: [],
    vector: [],
    cad: [],
    font: [],
    vz_native: [],
  };
  for (const spec of SUPPORTED_INPUT_FORMATS) {
    byCategory[spec.category].push(spec.ext);
  }
  return {
    totalSupportedInputs: SUPPORTED_INPUT_FORMATS.length,
    totalSupportedOutputs: SUPPORTED_OUTPUT_FORMATS.length,
    byCategory,
    extensions: SUPPORTED_INPUT_FORMATS.map((f) => f.ext),
  };
}

export interface InputExtensionValidationResult {
  allowed: boolean;
  normalizedExt: string;
  spec: FileFormatSpec | null;
  isBlockedExecutableOrScript: boolean;
  reasonId?: string;
  reasonEn?: string;
}

const COMPOUND_ARCHIVE_EXTENSIONS: readonly string[] = SUPPORTED_INPUT_FORMATS.filter((f) =>
  f.ext.includes('.')
)
  .map((f) => f.ext.toLowerCase())
  .sort((a, b) => b.length - a.length);

/**
 * Checks whether an input extension is in the authoritative 286-format `supportsInput: true` truth table
 * and NOT in the blocked executable/script injection list.
 */
export function validateInputFormatExtension(rawExtOrFileName: string): InputExtensionValidationResult {
  const trimmed = String(rawExtOrFileName || '').trim().toLowerCase();
  if (!trimmed) {
    return {
      allowed: false,
      normalizedExt: '',
      spec: null,
      isBlockedExecutableOrScript: false,
      reasonId: 'Ekstensi berkas tidak terdeteksi dari tautan.',
      reasonEn: 'Could not detect file extension from link.',
    };
  }

  // Extract raw extension without falling back to 'txt' when extension is unknown or blocked
  let candidateExt = trimmed.replace(/^\./, '');
  if (trimmed.includes('/') || trimmed.includes('.')) {
    const baseName = (trimmed.split('/').pop() || trimmed).replace(/^\.+/, '');
    if (baseName.endsWith('.jsonl.txt')) {
      candidateExt = 'json';
    } else {
      const matchedCompound = COMPOUND_ARCHIVE_EXTENSIONS.find((c) =>
        baseName.endsWith(`.${c}`) || baseName === c
      );
      if (matchedCompound) {
        candidateExt = matchedCompound;
      } else if (baseName.includes('.')) {
        const parts = baseName.split('.').filter(Boolean);
        const lastRaw = parts[parts.length - 1] || '';
        candidateExt = BLOCKED_MALICIOUS_INPUT_EXTENSIONS.has(lastRaw)
          ? lastRaw
          : normalizeExtension(lastRaw);
      } else {
        candidateExt = BLOCKED_MALICIOUS_INPUT_EXTENSIONS.has(baseName)
          ? baseName
          : normalizeExtension(baseName);
      }
    }
  } else {
    candidateExt = BLOCKED_MALICIOUS_INPUT_EXTENSIONS.has(candidateExt)
      ? candidateExt
      : normalizeExtension(candidateExt);
  }

  if (BLOCKED_MALICIOUS_INPUT_EXTENSIONS.has(candidateExt)) {
    return {
      allowed: false,
      normalizedExt: candidateExt,
      spec: null,
      isBlockedExecutableOrScript: true,
      reasonId: `Ekstensi .${candidateExt.toUpperCase()} ditolak karena termasuk berkas eksekusi/skrip yang berpotensi menyisipkan kode berbahaya.`,
      reasonEn: `Extension .${candidateExt.toUpperCase()} is rejected because executable/script files are blocked to prevent malicious code injection.`,
    };
  }

  if (!SUPPORTED_INPUT_EXT_SET.has(candidateExt)) {
    return {
      allowed: false,
      normalizedExt: candidateExt,
      spec: null,
      isBlockedExecutableOrScript: false,
      reasonId: `Ekstensi .${candidateExt.toUpperCase()} tidak termasuk dalam 286 format input yang didukung VZ Convert.`,
      reasonEn: `Extension .${candidateExt.toUpperCase()} is not among the 286 supported input formats in VZ Convert.`,
    };
  }

  const spec = getFormatSpec(candidateExt) || null;
  if (!spec || spec.supportsInput !== true) {
    return {
      allowed: false,
      normalizedExt: candidateExt,
      spec: null,
      isBlockedExecutableOrScript: false,
      reasonId: `Format .${candidateExt.toUpperCase()} tidak mengizinkan input konversi.`,
      reasonEn: `Format .${candidateExt.toUpperCase()} does not support input conversion.`,
    };
  }

  return {
    allowed: true,
    normalizedExt: candidateExt,
    spec,
    isBlockedExecutableOrScript: false,
  };
}

export function isSupportedInputFormatExtension(rawExt: string): boolean {
  const norm = normalizeExtension(rawExt);
  if (!norm || BLOCKED_MALICIOUS_INPUT_EXTENSIONS.has(norm)) return false;
  return SUPPORTED_INPUT_EXT_SET.has(norm);
}

export function isSupportedOutputFormatExtension(rawExt: string): boolean {
  const norm = normalizeExtension(rawExt);
  if (!norm || BLOCKED_MALICIOUS_INPUT_EXTENSIONS.has(norm)) return false;
  return SUPPORTED_OUTPUT_EXT_SET.has(norm);
}

export interface BidirectionalPairValidation {
  sourceExt: string;
  targetExt: string;
  forwardAllowed: boolean;
  forwardTier: ExecutionTier | null;
  reverseAllowed: boolean;
  reverseTier: ExecutionTier | null;
  reasonId?: string;
}

/**
 * Validates forward conversion (dari -> ke / sourceExt -> targetExt) and evaluates
 * reverse conversion (ke -> dari / targetExt -> sourceExt) across the N-to-M format catalog.
 */
export function validateConversionPairForUrl(
  sourceExtRaw: string,
  targetExtRaw: string
): BidirectionalPairValidation {
  const srcCheck = validateInputFormatExtension(sourceExtRaw);
  const tgtNorm = normalizeExtension(targetExtRaw);

  if (!srcCheck.allowed) {
    return {
      sourceExt: srcCheck.normalizedExt,
      targetExt: tgtNorm,
      forwardAllowed: false,
      forwardTier: null,
      reverseAllowed: false,
      reverseTier: null,
      reasonId: srcCheck.reasonId,
    };
  }

  const srcExt = srcCheck.normalizedExt;
  const forwardTargets = getSupportedTargets(srcExt);
  const forwardAllowed =
    srcExt !== tgtNorm &&
    isSupportedOutputFormatExtension(tgtNorm) &&
    forwardTargets.includes(tgtNorm);
  const forwardTier = forwardAllowed ? resolveExecutionTier(srcExt, tgtNorm) : null;

  const reverseSourceValid = isSupportedInputFormatExtension(tgtNorm);
  const reverseTargets = reverseSourceValid ? getSupportedTargets(tgtNorm) : [];
  const reverseAllowed =
    reverseSourceValid &&
    srcExt !== tgtNorm &&
    isSupportedOutputFormatExtension(srcExt) &&
    reverseTargets.includes(srcExt);
  const reverseTier = reverseAllowed ? resolveExecutionTier(tgtNorm, srcExt) : null;

  return {
    sourceExt: srcExt,
    targetExt: tgtNorm,
    forwardAllowed,
    forwardTier,
    reverseAllowed,
    reverseTier,
    ...(forwardAllowed
      ? {}
      : {
          reasonId: `Pasangan konversi dari .${srcExt.toUpperCase()} ke .${tgtNorm.toUpperCase()} tidak didukung.`,
        }),
  };
}

// ── 2. First-Chunk Magic-Byte Firewall (Anti-Disguised Malware / Code Injection) ──

export interface MagicByteInspectionResult {
  safe: boolean;
  detectedSignature: string | null;
  reasonId?: string;
  reasonEn?: string;
}

/**
 * Inspects the first chunk of a remote file stream (up to first 512 bytes) to block:
 * - Windows PE/DOS Executables (`MZ` / `0x4D 0x5A`) disguised as `.pdf`, `.png`, `.docx`, etc.
 * - Linux/Unix ELF Executables (`\x7fELF` / `0x7F 0x45 0x4C 0x46`)
 * - macOS Mach-O Binaries (`0xFE 0xED 0xFA CE/CF`, `0xCE/CF 0xFA 0xED 0xFE`)
 * - Server-side code injection payloads (`<?php`, `<%@`, `<jsp:`, `<script runat="server"`)
 * - Shell / interpreter shebang scripts (`#!/bin/sh`, `#!/bin/bash`, `#!/usr/bin/env`, etc.)
 * - HTML error/login pages masquerading as binary formats (e.g., claiming to be `.pdf`, `.zip`, `.mp4`, `.png`)
 */
export function inspectMagicBytesForMaliciousPayload(
  firstBytes: Uint8Array,
  claimedExtRaw: string
): MagicByteInspectionResult {
  const claimedExt = normalizeExtension(claimedExtRaw);
  if (!firstBytes || firstBytes.byteLength === 0) {
    return { safe: true, detectedSignature: null };
  }

  // 1. Windows PE / DOS Executable: 'MZ' (0x4D 0x5A)
  if (firstBytes.byteLength >= 2 && firstBytes[0] === 0x4d && firstBytes[1] === 0x5a) {
    return {
      safe: false,
      detectedSignature: 'WINDOWS_PE_MZ',
      reasonId: `Berkas ditolak: terdeteksi tanda tangan binary eksekusi Windows (MZ/PE) yang menyamar sebagai .${claimedExt.toUpperCase()}.`,
      reasonEn: `File rejected: detected Windows executable binary signature (MZ/PE) disguised as .${claimedExt.toUpperCase()}.`,
    };
  }

  // 2. Linux / Unix ELF Binary: 0x7F 'E' 'L' 'F'
  if (
    firstBytes.byteLength >= 4 &&
    firstBytes[0] === 0x7f &&
    firstBytes[1] === 0x45 &&
    firstBytes[2] === 0x4c &&
    firstBytes[3] === 0x46
  ) {
    return {
      safe: false,
      detectedSignature: 'LINUX_ELF',
      reasonId: `Berkas ditolak: terdeteksi binary eksekusi Linux/ELF yang menyamar sebagai .${claimedExt.toUpperCase()}.`,
      reasonEn: `File rejected: detected Linux/ELF executable binary disguised as .${claimedExt.toUpperCase()}.`,
    };
  }

  // 3. macOS Mach-O 32/64-bit Binary
  if (firstBytes.byteLength >= 4) {
    const b0 = firstBytes[0];
    const b1 = firstBytes[1];
    const b2 = firstBytes[2];
    const b3 = firstBytes[3];
    const isMachO =
      (b0 === 0xfe && b1 === 0xed && b2 === 0xfa && (b3 === 0xce || b3 === 0xcf)) ||
      ((b0 === 0xce || b0 === 0xcf) && b1 === 0xfa && b2 === 0xed && b3 === 0xfe);
    if (isMachO) {
      return {
        safe: false,
        detectedSignature: 'MACOS_MACHO',
        reasonId: `Berkas ditolak: terdeteksi binary eksekusi macOS (Mach-O) yang menyamar sebagai .${claimedExt.toUpperCase()}.`,
        reasonEn: `File rejected: detected macOS Mach-O executable binary disguised as .${claimedExt.toUpperCase()}.`,
      };
    }
  }

  // Decode head snippet as UTF-8 text (skipping optional UTF-8 BOM)
  const headSlice = firstBytes.subarray(0, Math.min(firstBytes.byteLength, 512));
  const headText = new TextDecoder('utf-8', { fatal: false })
    .decode(headSlice)
    .replace(/^\uFEFF/, '')
    .trimStart();
  const headLower = headText.toLowerCase();

  // 4. Shell / Script Shebang (`#!`)
  if (headText.startsWith('#!')) {
    return {
      safe: false,
      detectedSignature: 'SCRIPT_SHEBANG',
      reasonId: `Berkas ditolak: terdeteksi skrip eksekusi shell/interpreter (#!) yang menyamar sebagai .${claimedExt.toUpperCase()}.`,
      reasonEn: `File rejected: detected executable shell/interpreter script (#!) disguised as .${claimedExt.toUpperCase()}.`,
    };
  }

  // 5. Server-Side Code Injection Payloads (`<?php`, `<%@`, `<jsp:`, `<script runat="server"`)
  if (
    headLower.startsWith('<?php') ||
    headLower.includes('<?php') ||
    headLower.startsWith('<%@') ||
    headLower.includes('<script runat="server"')
  ) {
    return {
      safe: false,
      detectedSignature: 'SERVER_SCRIPT_PAYLOAD',
      reasonId: `Berkas ditolak: terdeteksi kode skrip server (PHP/ASP/JSP) di dalam berkas .${claimedExt.toUpperCase()}.`,
      reasonEn: `File rejected: detected server-side script payload (PHP/ASP/JSP) inside .${claimedExt.toUpperCase()}.`,
    };
  }

  // 6. Special check for `.ts` (must be MPEG-TS video or valid media, NEVER TypeScript/JavaScript source code)
  if (claimedExt === 'ts') {
    const looksLikeTsCode =
      /^(import\s+.+from\s+['"]|export\s+(const|function|interface|type|class)\s+|const\s+\w+\s*[:=]|function\s+\w+\s*\()/m.test(
        headText
      );
    if (looksLikeTsCode) {
      return {
        safe: false,
        detectedSignature: 'TYPESCRIPT_SOURCE_DISGUISED_AS_MPEGTS',
        reasonId:
          'Berkas .TS ditolak: berkas ini adalah kode sumber TypeScript/JavaScript, bukan video MPEG Transport Stream (.ts).',
        reasonEn:
          'File .TS rejected: content is TypeScript/JavaScript source code rather than an MPEG Transport Stream (.ts) video.',
      };
    }
  }

  // 7. HTML Webpage Masquerading as Binary Format (e.g. Cloud storage login/preview HTML returned instead of direct file)
  const htmlAllowedExts = new Set(['html', 'htm', 'md', 'txt', 'xml', 'svg', 'fxg', 'aepx', 'xmp', 'xfdf']);
  if (
    !htmlAllowedExts.has(claimedExt) &&
    (headLower.startsWith('<!doctype html') || headLower.startsWith('<html'))
  ) {
    return {
      safe: false,
      detectedSignature: 'HTML_WEB_PAGE_INSTEAD_OF_FILE',
      reasonId: `Tautan mengembalikan halaman web HTML (bukan berkas .${claimedExt.toUpperCase()} langsung). Pastikan tautan dapat diakses publik tanpa login.`,
      reasonEn: `The link returned an HTML webpage instead of a direct .${claimedExt.toUpperCase()} file. Make sure the link is publicly downloadable.`,
    };
  }

  return {
    safe: true,
    detectedSignature: null,
  };
}

// ── 3. SSRF & Redirect-Hop Firewall ──────────────────────────────────────────

export interface RemoteUrlSafetyValidation {
  valid: boolean;
  normalizedUrl: string | null;
  hostname: string | null;
  reasonId?: string;
  reasonEn?: string;
}

function isPrivateOrReservedIpv4(host: string): boolean {
  // Check standard dotted-quad IPv4
  const ipv4Match = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4Match) {
    const octets = [
      Number(ipv4Match[1]),
      Number(ipv4Match[2]),
      Number(ipv4Match[3]),
      Number(ipv4Match[4]),
    ];
    if (octets.some((o) => !Number.isFinite(o) || o < 0 || o > 255)) return true;
    const [a, b] = octets;
    if (a === 0 || a === 10 || a === 127) return true; // 0.0.0.0/8, 10.0.0.0/8, 127.0.0.0/8
    if (a === 169 && b === 254) return true; // 169.254.0.0/16 (Cloud IMDS 169.254.169.254)
    if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
    if (a === 192 && b === 168) return true; // 192.168.0.0/16
    if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 (CGNAT)
    if (a === 192 && b === 0 && octets[2] === 0) return true;
    if (a >= 224) return true; // Multicast & reserved 224.0.0.0/4
    return false;
  }

  // Block integer, hex, or octal IP literals (e.g. 2130706433, 0x7f000001, 0177.0.0.1)
  if (/^\d+$/.test(host) || /^0x[0-9a-f]+$/i.test(host) || /^0\d+(\.\d+){0,3}$/.test(host)) {
    return true;
  }

  return false;
}

function isPrivateOrReservedIpv6(host: string): boolean {
  const bare = host.replace(/^\[|\]$/g, '').toLowerCase();
  if (!bare.includes(':')) return false;
  if (bare === '::1' || bare === '::' || bare === '0:0:0:0:0:0:0:1' || bare === '0:0:0:0:0:0:0:0') {
    return true;
  }
  if (
    bare.startsWith('fe80:') ||
    bare.startsWith('fc') ||
    bare.startsWith('fd') ||
    bare.startsWith('ff')
  ) {
    return true;
  }
  if (bare.startsWith('::ffff:')) {
    const mappedV4 = bare.slice('::ffff:'.length);
    return isPrivateOrReservedIpv4(mappedV4) || mappedV4.includes(':');
  }
  return false;
}

/**
 * Validates that a remote URL uses HTTPS/HTTP, has no embedded credentials,
 * and does not target localhost, RFC1918 private networks, link-local IMDS (169.254.169.254),
 * or internal hostnames.
 */
export function validatePublicRemoteFetchUrl(
  rawUrl: string,
  options?: { allowLocalDev?: boolean }
): RemoteUrlSafetyValidation {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) {
    return {
      valid: false,
      normalizedUrl: null,
      hostname: null,
      reasonId: 'Tautan URL tidak boleh kosong.',
      reasonEn: 'URL cannot be empty.',
    };
  }

  if (trimmed.length > 4096) {
    return {
      valid: false,
      normalizedUrl: null,
      hostname: null,
      reasonId: 'Tautan URL terlalu panjang (maksimal 4096 karakter).',
      reasonEn: 'URL is too long (maximum 4096 characters).',
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return {
      valid: false,
      normalizedUrl: null,
      hostname: null,
      reasonId: 'Format tautan URL tidak valid. Gunakan awalan https://.',
      reasonEn: 'Invalid URL format. Please start with https://.',
    };
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return {
      valid: false,
      normalizedUrl: null,
      hostname: null,
      reasonId: `Protokol ${parsed.protocol} tidak diizinkan. Hanya tautan HTTPS/HTTP publik yang didukung.`,
      reasonEn: `Protocol ${parsed.protocol} is not allowed. Only public HTTPS/HTTP links are supported.`,
    };
  }

  if (parsed.username || parsed.password) {
    return {
      valid: false,
      normalizedUrl: null,
      hostname: null,
      reasonId: 'Tautan dengan kredensial tertanam (user:pass@host) ditolak demi keamanan.',
      reasonEn: 'URLs containing embedded credentials (user:pass@host) are blocked for security.',
    };
  }

  const host = parsed.hostname.toLowerCase().replace(/\.$/, '');
  if (!host) {
    return {
      valid: false,
      normalizedUrl: null,
      hostname: null,
      reasonId: 'Domain pada tautan URL tidak ditemukan.',
      reasonEn: 'Hostname is missing from the URL.',
    };
  }

  const allowLocalDev = Boolean(options?.allowLocalDev);

  const isLocalHostName =
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.home.arpa') ||
    host.endsWith('.lan') ||
    host === 'metadata.google.internal' ||
    host === 'metadata.azure.com' ||
    host === 'instance-data' ||
    !host.includes('.');

  if (isLocalHostName && !allowLocalDev) {
    return {
      valid: false,
      normalizedUrl: null,
      hostname: host,
      reasonId: `Alamat internal atau lokal (${host}) diblokir untuk mencegah akses jaringan internal.`,
      reasonEn: `Internal or local address (${host}) is blocked to prevent internal network access.`,
    };
  }

  if (!allowLocalDev && (isPrivateOrReservedIpv4(host) || isPrivateOrReservedIpv6(host))) {
    return {
      valid: false,
      normalizedUrl: null,
      hostname: host,
      reasonId: `Alamat IP privat atau cadangan (${host}) diblokir demi keamanan server.`,
      reasonEn: `Private or reserved IP address (${host}) is blocked for server security.`,
    };
  }

  if (parsed.port) {
    const portNum = Number(parsed.port);
    const allowedPorts = allowLocalDev ? [80, 443, 3000, 5173, 8080, 8443] : [80, 443, 8080, 8443];
    if (!allowedPorts.includes(portNum)) {
      return {
        valid: false,
        normalizedUrl: null,
        hostname: host,
        reasonId: `Port non-standar (:${parsed.port}) tidak diizinkan untuk penarikan berkas server.`,
        reasonEn: `Non-standard port (:${parsed.port}) is not permitted for server file ingestion.`,
      };
    }
  }

  return {
    valid: true,
    normalizedUrl: parsed.toString(),
    hostname: host,
  };
}

// ── 4. VZ Desk Ecosystem (17 App Subdomains + Hub) & 4-Matrix DLP Engine ────

export interface VzDeskSubdomainSpec {
  subdomainPrefix: string;
  host: string;
  appType: string;
  nativeExt: string;
  label: string;
}

/**
 * Complete registry of all 17 VZ Desk suite app subdomains (`<app>.vz.gay`)
 * plus hub/companion domains (`desk.vz.gay`, `view.vz.gay`, `cite.vz.gay`, `data.vz.gay`, `anf.vz.gay`)
 * aligned with https://github.com/nabhan-rp/vzdesk.
 */
export const VZ_DESK_17_APP_SUBDOMAINS: readonly VzDeskSubdomainSpec[] = [
  { subdomainPrefix: 'docs', host: 'docs.vz.gay', appType: 'docs', nativeExt: 'vzdoc', label: 'VZ Docs' },
  { subdomainPrefix: 'sheets', host: 'sheets.vz.gay', appType: 'sheets', nativeExt: 'vzsheet', label: 'VZ Sheets' },
  { subdomainPrefix: 'presentations', host: 'presentations.vz.gay', appType: 'presentations', nativeExt: 'vzslide', label: 'VZ Presentations' },
  { subdomainPrefix: 'forms', host: 'forms.vz.gay', appType: 'forms', nativeExt: 'vzform', label: 'VZ Forms' },
  { subdomainPrefix: 'diary', host: 'diary.vz.gay', appType: 'diary', nativeExt: 'vzdiary', label: 'VZ Diary' },
  { subdomainPrefix: 'press', host: 'press.vz.gay', appType: 'press', nativeExt: 'vzpress', label: 'VZ Press' },
  { subdomainPrefix: 'flowcharts', host: 'flowcharts.vz.gay', appType: 'flowcharts', nativeExt: 'vzflow', label: 'VZ Flowcharts' },
  { subdomainPrefix: 'draw', host: 'draw.vz.gay', appType: 'draw', nativeExt: 'vzdraw', label: 'VZ Draw' },
  { subdomainPrefix: 'craft', host: 'craft.vz.gay', appType: 'craft', nativeExt: 'vzcraft', label: 'VZ Craft 3D' },
  { subdomainPrefix: 'design', host: 'design.vz.gay', appType: 'design', nativeExt: 'vzdesign', label: 'VZ Design' },
  { subdomainPrefix: 'motion', host: 'motion.vz.gay', appType: 'motion', nativeExt: 'vzmotion', label: 'VZ Motion' },
  { subdomainPrefix: 'math', host: 'math.vz.gay', appType: 'math', nativeExt: 'vzmath', label: 'VZ Math' },
  { subdomainPrefix: 'ekonometrics', host: 'ekonometrics.vz.gay', appType: 'ekonometrics', nativeExt: 'vzekon', label: 'VZ Ekonometrics' },
  { subdomainPrefix: 'metrics', host: 'metrics.vz.gay', appType: 'metrics', nativeExt: 'vzmetric', label: 'VZ Metrics' },
  { subdomainPrefix: 'chat', host: 'chat.vz.gay', appType: 'chat', nativeExt: 'vzchat', label: 'VZ Chat' },
  { subdomainPrefix: 'groups', host: 'groups.vz.gay', appType: 'groups', nativeExt: 'vzgroup', label: 'VZ Groups' },
  { subdomainPrefix: 'contacts', host: 'contacts.vz.gay', appType: 'contacts', nativeExt: 'vzcontact', label: 'VZ Contacts' },
] as const;

export const VZ_DESK_COMPANION_SUBDOMAINS: readonly VzDeskSubdomainSpec[] = [
  { subdomainPrefix: 'desk', host: 'desk.vz.gay', appType: 'docs', nativeExt: 'vzdoc', label: 'VZ Desk Hub' },
  { subdomainPrefix: 'view', host: 'view.vz.gay', appType: 'docs', nativeExt: 'vzdoc', label: 'VZ View Portal' },
  { subdomainPrefix: 'cite', host: 'cite.vz.gay', appType: 'cite', nativeExt: 'vzcite', label: 'VZ Cite' },
  { subdomainPrefix: 'data', host: 'data.vz.gay', appType: 'sheets', nativeExt: 'vzsheet', label: 'VZ Data' },
  { subdomainPrefix: 'anf', host: 'anf.vz.gay', appType: 'docs', nativeExt: 'vzdoc', label: 'VZ ANF' },
] as const;

const VZ_DESK_HOST_MAP = new Map<string, VzDeskSubdomainSpec>(
  [...VZ_DESK_17_APP_SUBDOMAINS, ...VZ_DESK_COMPANION_SUBDOMAINS].map((s) => [s.host, s])
);

const VZ_DESK_APPTYPE_TO_EXT: Record<string, string> = {
  docs: 'vzdoc',
  sheets: 'vzsheet',
  presentations: 'vzslide',
  forms: 'vzform',
  diary: 'vzdiary',
  press: 'vzpress',
  flowcharts: 'vzflow',
  draw: 'vzdraw',
  craft: 'vzcraft',
  design: 'vzdesign',
  motion: 'vzmotion',
  math: 'vzmath',
  ekonometrics: 'vzekon',
  metrics: 'vzmetric',
  chat: 'vzchat',
  groups: 'vzgroup',
  contacts: 'vzcontact',
  cite: 'vzcite',
};

export type VzDeskDlpPermissionKey =
  | 'allowDownload'
  | 'allowCopy'
  | 'allowShortcut'
  | 'allowPrint';

export interface VzDeskPermissionMatrixState {
  allowDownload: boolean;
  allowCopy: boolean;
  allowShortcut: boolean;
  allowPrint: boolean;
}

export interface VzDeskDlpEvaluationResult {
  allowed: boolean;
  matrix: VzDeskPermissionMatrixState;
  blockedPermissions: VzDeskDlpPermissionKey[];
  blockedLabelsId: string[];
  blockedLabelsEn: string[];
  takenDown: boolean;
  reasonId: string | null;
  reasonEn: string | null;
}

const DLP_PERMISSION_LABELS: Record<VzDeskDlpPermissionKey, { id: string; en: string }> = {
  allowDownload: { id: 'Larang Unduh (Download)', en: 'Forbid Download' },
  allowCopy: { id: 'Larang Salin (Copy)', en: 'Forbid Copy' },
  allowShortcut: { id: 'Larang Pintasan (Shortcut)', en: 'Forbid Shortcut' },
  allowPrint: { id: 'Larang Cetak / Kunci Anti-Salin (Print & Export)', en: 'Forbid Print / Anti-Copy Lock' },
};

/**
 * Evaluates the 4-Matrix DLP privacy rules from `nabhan-rp/vzdesk` (`src/utils/securityPolicy.ts`):
 *  - P1: `allowDownload` (unduh)
 *  - P2: `allowCopy` (salin / !preventCopy)
 *  - P3: `allowShortcut` (pintasan)
 *  - P4: `allowPrint` (cetak / ekspor / !antiCopyLock / !personalKeyRequired)
 *
 * Mathematical rule:
 *   Allowed(P1, P2, P3, P4) <=> P1 ∧ P2 ∧ P3 ∧ P4 ∧ ¬takenDown
 * If ANY one, several, or all 4 permissions are disallowed (`false`), conversion MUST be rejected.
 */
export function evaluateVzDeskShareDlpPolicy(rawPayload: unknown): VzDeskDlpEvaluationResult {
  if (!rawPayload || typeof rawPayload !== 'object') {
    return {
      allowed: false,
      matrix: {
        allowDownload: false,
        allowCopy: false,
        allowShortcut: false,
        allowPrint: false,
      },
      blockedPermissions: ['allowDownload', 'allowCopy', 'allowShortcut', 'allowPrint'],
      blockedLabelsId: Object.values(DLP_PERMISSION_LABELS).map((l) => l.id),
      blockedLabelsEn: Object.values(DLP_PERMISSION_LABELS).map((l) => l.en),
      takenDown: false,
      reasonId: 'Metadata izin dokumen VZ Desk tidak ditemukan atau tidak valid.',
      reasonEn: 'VZ Desk document permission metadata is missing or invalid.',
    };
  }

  const envelope = rawPayload as Record<string, unknown>;
  const doc =
    envelope.document && typeof envelope.document === 'object'
      ? (envelope.document as Record<string, unknown>)
      : envelope;
  const sharing =
    doc.sharing && typeof doc.sharing === 'object'
      ? (doc.sharing as Record<string, unknown>)
      : envelope.sharing && typeof envelope.sharing === 'object'
        ? (envelope.sharing as Record<string, unknown>)
        : {};
  const perms =
    sharing.permissions && typeof sharing.permissions === 'object'
      ? (sharing.permissions as Record<string, unknown>)
      : doc.permissions && typeof doc.permissions === 'object'
        ? (doc.permissions as Record<string, unknown>)
        : {};

  const takenDown = Boolean(doc.takenDown === true || envelope.takenDown === true);

  // P1: Download permission
  const allowDownload =
    perms.allowDownload !== false &&
    doc.allowDownload !== false &&
    sharing.allowDownload !== false &&
    doc.forbidDownload !== true &&
    sharing.forbidDownload !== true;

  // P2: Copy permission
  const allowCopy =
    perms.allowCopy !== false &&
    doc.allowCopy !== false &&
    sharing.allowCopy !== false &&
    doc.preventCopy !== true &&
    sharing.preventCopy !== true &&
    doc.forbidCopy !== true;

  // P3: Shortcut permission
  const allowShortcut =
    perms.allowShortcut !== false &&
    doc.allowShortcut !== false &&
    sharing.allowShortcut !== false &&
    doc.forbidShortcut !== true &&
    sharing.forbidShortcut !== true;

  // P4: Print / Export / Anti-Copy Lock permission
  const allowPrint =
    perms.allowPrint !== false &&
    doc.allowPrint !== false &&
    sharing.allowPrint !== false &&
    doc.antiCopyLock !== true &&
    sharing.antiCopyLock !== true &&
    doc.personalKeyRequired !== true &&
    sharing.personalKeyRequired !== true &&
    doc.forbidPrint !== true;

  const matrix: VzDeskPermissionMatrixState = {
    allowDownload,
    allowCopy,
    allowShortcut,
    allowPrint,
  };

  const blockedPermissions: VzDeskDlpPermissionKey[] = [];
  if (!allowDownload) blockedPermissions.push('allowDownload');
  if (!allowCopy) blockedPermissions.push('allowCopy');
  if (!allowShortcut) blockedPermissions.push('allowShortcut');
  if (!allowPrint) blockedPermissions.push('allowPrint');

  const blockedLabelsId = blockedPermissions.map((k) => DLP_PERMISSION_LABELS[k].id);
  const blockedLabelsEn = blockedPermissions.map((k) => DLP_PERMISSION_LABELS[k].en);

  if (takenDown) {
    return {
      allowed: false,
      matrix,
      blockedPermissions,
      blockedLabelsId,
      blockedLabelsEn,
      takenDown: true,
      reasonId: 'Dokumen VZ Desk ini telah diturunkan (takedown) dan tidak dapat dikonversi.',
      reasonEn: 'This VZ Desk document has been taken down and cannot be converted.',
    };
  }

  if (blockedPermissions.length > 0) {
    return {
      allowed: false,
      matrix,
      blockedPermissions,
      blockedLabelsId,
      blockedLabelsEn,
      takenDown: false,
      reasonId: `Konversi ditolak demi privasi dokumen VZ Desk: pemilik dokumen mengaktifkan pembatasan [${blockedLabelsId.join(', ')}] (${blockedPermissions.length}/4 matriks izin dibatasi).`,
      reasonEn: `Conversion blocked to protect VZ Desk document privacy: owner enabled restrictions [${blockedLabelsEn.join(', ')}] (${blockedPermissions.length}/4 permission matrix flags restricted).`,
    };
  }

  return {
    allowed: true,
    matrix,
    blockedPermissions: [],
    blockedLabelsId: [],
    blockedLabelsEn: [],
    takenDown: false,
    reasonId: null,
    reasonEn: null,
  };
}

/**
 * Serializes a VZ Desk document payload (from `/api/public/unlisted/:slug` or `/api/public/ugc/:slug`)
 * into an official VZ Open Package v2.0.0 ZIP container (`.vzdoc`..`.vzcontact`, `.vzcite`) in memory.
 */
export async function serializeVzDeskDocumentToPackage(
  rawPayload: Record<string, unknown>,
  fallbackHostSpec?: VzDeskSubdomainSpec
): Promise<{
  bytes: Uint8Array;
  fileName: string;
  extension: string;
  mimeType: string;
  sha256: string;
  docTitle: string;
}> {
  const doc =
    rawPayload.document && typeof rawPayload.document === 'object'
      ? (rawPayload.document as Record<string, unknown>)
      : rawPayload;

  const rawType = String(
    doc.type || doc.docType || doc.appType || fallbackHostSpec?.appType || 'docs'
  )
    .toLowerCase()
    .trim();
  const extension =
    VZ_DESK_APPTYPE_TO_EXT[rawType] || fallbackHostSpec?.nativeExt || 'vzdoc';
  const spec = getFormatSpec(extension);
  const mimeType = spec?.mimeType || `application/vnd.vzdesk.${rawType}+zip`;
  const subdomain = spec?.vzSubdomain || fallbackHostSpec?.host || 'desk.vz.gay';
  const docTitle = String(doc.title || 'Dokumen VZ Desk').trim() || 'Dokumen VZ Desk';
  const ownerName = String(doc.ownerName || doc.author || 'VZ Desk User');
  const folder = String(doc.folder || 'Shared');
  const nowIso = new Date().toISOString();

  const contentPayload = {
    schema: VZ_PACKAGE_SCHEMA,
    schemaVersion: VZ_PACKAGE_SCHEMA_VERSION,
    ...doc,
    type: rawType,
    docType: rawType,
    title: docTitle,
    folder,
    ownerName,
    updatedAt: String(doc.updatedAt || nowIso),
  };

  const contentJson = JSON.stringify(contentPayload, null, 2);
  const contentBytes = new TextEncoder().encode(contentJson);
  const contentSha256 = await computeSha256Hex(contentBytes);

  const manifest = {
    schema: VZ_PACKAGE_SCHEMA,
    schemaVersion: VZ_PACKAGE_SCHEMA_VERSION,
    appId: `desk-${rawType}`,
    appType: rawType,
    docType: rawType,
    extension: `.${extension}`,
    mimeType,
    subdomain,
    title: docTitle,
    folder,
    version: Number(doc.version) || 1,
    ownerName,
    createdBy: 'VZ Convert Server-Side Link Ingestion (convert.vz.gay)',
    createdAt: String(doc.createdAt || nowIso),
    updatedAt: String(doc.updatedAt || nowIso),
    exportedAt: nowIso,
    contentSha256,
    embeddedAssets: [],
  };

  const zip = new JSZip();
  zip.file('mimetype', mimeType, { compression: 'STORE' });
  zip.file('manifest.json', JSON.stringify(manifest, null, 2), { compression: 'DEFLATE' });
  zip.file('content.json', contentBytes, { compression: 'DEFLATE' });
  zip.file(
    'README.txt',
    `VZ Open Package v2.0.0 (.${extension})\nDiambil langsung dari ekosistem VZ Desk (${subdomain}) melalui VZ Convert (convert.vz.gay).\n`
  );

  const bytes = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
  const sha256 = await computeSha256Hex(bytes);
  const safeFileName = sanitizeShareFileName(`${docTitle}.${extension}`, extension);

  return {
    bytes,
    fileName: safeFileName,
    extension,
    mimeType,
    sha256,
    docTitle,
  };
}

// ── 5. Multi-Cloud & Ecosystem URL Auto-Resolver ─────────────────────────────

export type CloudUrlProviderKey =
  | 'vz_desk'
  | 'vz_files'
  | 'vz_convert'
  | 'google_drive'
  | 'google_workspace'
  | 'dropbox'
  | 'onedrive'
  | 'box'
  | 'github'
  | 'gitlab'
  | 'git_forge'
  | 'nextcloud'
  | 'pcloud'
  | 'yandex_disk'
  | 'mega'
  | 'terabox'
  | 'sync_com'
  | 'direct_http';

export interface ResolvedCloudUrlTarget {
  originalUrl: string;
  resolvedFetchUrl: string;
  fallbackFetchUrls: string[];
  provider: CloudUrlProviderKey;
  providerLabel: string;
  requiresVzDeskDlpCheck: boolean;
  vzDeskInfo?: {
    hostSpec: VzDeskSubdomainSpec;
    slug: string;
    shareKind: 'unlisted' | 'ugc';
    apiUnlistedUrl: string;
    apiUgcUrl: string;
    downloadButtonUrl: string;
  };
  vzFilesInfo?: {
    hashOrKey: string;
    kind: 'viking_hash' | 'r2_asset';
    vikingCheckUrl?: string;
  };
  inferredFileName: string | null;
  inferredExtension: string | null;
  requiresApiPreResolution?: 'yandex_disk' | 'pcloud' | 'vz_desk';
  requiresClientE2eeNotice?: boolean;
  noticeId?: string;
  noticeEn?: string;
}

/**
 * Resolves sharing links from VZ Desk (17 apps + desk.vz.gay + view.vz.gay),
 * VZ Files (files.vz.gay), VZ Convert (convert.vz.gay), Google Drive, Google Workspace,
 * Dropbox, OneDrive/SharePoint, Box, GitHub, GitLab (Cloud & Self-Hosted), Bitbucket/Codeberg/Gitea,
 * Nextcloud/ownCloud (Cloud & Self-Hosted on ANY domain), pCloud, Yandex Disk, Mega, Terabox, and Sync
 * into direct server-pull streams.
 */
export function resolveCloudProviderUrl(rawUrl: string): ResolvedCloudUrlTarget {
  const trimmed = String(rawUrl || '').trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return {
      originalUrl: trimmed,
      resolvedFetchUrl: trimmed,
      fallbackFetchUrls: [],
      provider: 'direct_http',
      providerLabel: 'Tautan tidak valid',
      requiresVzDeskDlpCheck: false,
      inferredFileName: null,
      inferredExtension: null,
    };
  }

  const host = parsed.hostname.toLowerCase().replace(/\.$/, '');
  const pathname = parsed.pathname;

  // 1. VZ Desk Ecosystem (`desk.vz.gay/s/$slug`, `<17-subdomains>.vz.gay/s/$slug`, `view.vz.gay/p/$slug`)
  const vzDeskSpec = VZ_DESK_HOST_MAP.get(host);
  if (vzDeskSpec) {
    const shareMatch = pathname.match(/^\/(s|p)\/([A-Za-z0-9_-]{3,120})\/?$/);
    const querySlug = parsed.searchParams.get('s') || parsed.searchParams.get('share') || parsed.searchParams.get('slug');
    const slug = shareMatch ? shareMatch[2] : querySlug;
    if (slug) {
      const shareKind: 'unlisted' | 'ugc' = shareMatch?.[1] === 'p' ? 'ugc' : 'unlisted';
      const origin = `${parsed.protocol}//${host}`;
      const apiUnlistedUrl = `${origin}/api/public/unlisted/${encodeURIComponent(slug)}`;
      const apiUgcUrl = `${origin}/api/public/ugc/${encodeURIComponent(slug)}`;
      const downloadButtonUrl = `${origin}/api/public/unlisted/${encodeURIComponent(slug)}?download=1`;
      const primaryApi = shareKind === 'ugc' ? apiUgcUrl : apiUnlistedUrl;
      const secondaryApi = shareKind === 'ugc' ? apiUnlistedUrl : apiUgcUrl;
      return {
        originalUrl: trimmed,
        resolvedFetchUrl: primaryApi,
        fallbackFetchUrls: [secondaryApi, `https://desk.vz.gay/api/public/unlisted/${encodeURIComponent(slug)}`],
        provider: 'vz_desk',
        providerLabel: `${vzDeskSpec.label} · ${vzDeskSpec.host}`,
        requiresVzDeskDlpCheck: true,
        requiresApiPreResolution: 'vz_desk',
        vzDeskInfo: {
          hostSpec: vzDeskSpec,
          slug,
          shareKind,
          apiUnlistedUrl,
          apiUgcUrl,
          downloadButtonUrl,
        },
        inferredFileName: `${slug}.${vzDeskSpec.nativeExt}`,
        inferredExtension: vzDeskSpec.nativeExt,
      };
    }
  }

  // 2. VZ Files (`files.vz.gay` / `file.vz.gay`)
  if (host === 'files.vz.gay' || host === 'file.vz.gay') {
    const assetMatch = pathname.match(/^\/api\/assets\/(.+)$/);
    if (assetMatch) {
      const assetKey = decodeURIComponent(assetMatch[1]);
      const baseName = assetKey.split('/').pop() || 'vzfiles-asset.bin';
      return {
        originalUrl: trimmed,
        resolvedFetchUrl: trimmed,
        fallbackFetchUrls: [],
        provider: 'vz_files',
        providerLabel: 'VZ Files Asset · files.vz.gay',
        requiresVzDeskDlpCheck: false,
        vzFilesInfo: {
          hashOrKey: assetKey,
          kind: 'r2_asset',
        },
        inferredFileName: baseName,
        inferredExtension: baseName.includes('.') ? detectFormatFromFileName(baseName) : null,
      };
    }

    const hashFromQuery = parsed.searchParams.get('f') || parsed.searchParams.get('hash');
    const hashFromPath = pathname.match(/^\/(?:f|d|download)\/([A-Za-z0-9_-]{4,64})\/?$/)?.[1];
    const hash = hashFromQuery || hashFromPath;
    if (hash) {
      const directDownloadUrl = `https://vikingfile.com/f/${encodeURIComponent(hash)}`;
      return {
        originalUrl: trimmed,
        resolvedFetchUrl: `https://${host}/api/download/${encodeURIComponent(hash)}`,
        fallbackFetchUrls: [directDownloadUrl, trimmed],
        provider: 'vz_files',
        providerLabel: 'VZ Files · files.vz.gay',
        requiresVzDeskDlpCheck: false,
        vzFilesInfo: {
          hashOrKey: hash,
          kind: 'viking_hash',
          vikingCheckUrl: 'https://vikingfile.com/api/check-file',
        },
        inferredFileName: parsed.searchParams.get('name') || null,
        inferredExtension: parsed.searchParams.get('name')
          ? detectFormatFromFileName(parsed.searchParams.get('name')!)
          : null,
      };
    }
  }

  // 3. VZ Convert Share Links & R2 CDN (`convert.vz.gay/s/$token`, `convert.vz.cdn.jajanserver.biz.id/...`)
  if (host === 'convert.vz.gay' || host === 'convert.vz.cdn.jajanserver.biz.id') {
    const shareMatch = pathname.match(/^\/s\/([A-Za-z0-9_-]{4,64})\/?$/);
    if (shareMatch) {
      const token = shareMatch[1];
      return {
        originalUrl: trimmed,
        resolvedFetchUrl: `${parsed.origin}/api/v1/shares/${encodeURIComponent(token)}/download`,
        fallbackFetchUrls: [],
        provider: 'vz_convert',
        providerLabel: 'VZ Convert Share · convert.vz.gay',
        requiresVzDeskDlpCheck: false,
        inferredFileName: null,
        inferredExtension: null,
      };
    }
    const baseName = decodeURIComponent(pathname.split('/').pop() || '');
    return {
      originalUrl: trimmed,
      resolvedFetchUrl: trimmed,
      fallbackFetchUrls: [],
      provider: 'vz_convert',
      providerLabel: 'VZ Convert R2 CDN',
      requiresVzDeskDlpCheck: false,
      inferredFileName: baseName || null,
      inferredExtension: baseName.includes('.') ? detectFormatFromFileName(baseName) : null,
    };
  }

  // 4. Google Drive (`drive.google.com`, `drive.usercontent.google.com`)
  if (host === 'drive.google.com' || host === 'drive.usercontent.google.com') {
    const fileIdMatch =
      pathname.match(/\/file\/d\/([A-Za-z0-9_-]{10,})/) ||
      pathname.match(/\/d\/([A-Za-z0-9_-]{10,})/);
    const fileId = fileIdMatch?.[1] || parsed.searchParams.get('id');
    if (fileId) {
      const directUrl = `https://drive.usercontent.google.com/download?id=${encodeURIComponent(fileId)}&export=download&confirm=t`;
      const fallbackUc = `https://drive.google.com/uc?export=download&id=${encodeURIComponent(fileId)}&confirm=t`;
      return {
        originalUrl: trimmed,
        resolvedFetchUrl: directUrl,
        fallbackFetchUrls: [fallbackUc],
        provider: 'google_drive',
        providerLabel: 'Google Drive',
        requiresVzDeskDlpCheck: false,
        inferredFileName: null,
        inferredExtension: null,
      };
    }
  }

  // 5. Google Workspace Docs / Sheets / Slides (`docs.google.com`)
  if (host === 'docs.google.com') {
    const docMatch = pathname.match(/^\/(document|spreadsheets|presentation)\/d\/([A-Za-z0-9_-]{10,})/);
    if (docMatch) {
      const kind = docMatch[1];
      const docId = docMatch[2];
      const exportExt =
        kind === 'spreadsheets' ? 'xlsx' : kind === 'presentation' ? 'pptx' : 'docx';
      const exportUrl = `https://docs.google.com/${kind}/d/${encodeURIComponent(docId)}/export?format=${exportExt}`;
      return {
        originalUrl: trimmed,
        resolvedFetchUrl: exportUrl,
        fallbackFetchUrls: [],
        provider: 'google_workspace',
        providerLabel:
          kind === 'spreadsheets'
            ? 'Google Sheets (.xlsx)'
            : kind === 'presentation'
              ? 'Google Slides (.pptx)'
              : 'Google Docs (.docx)',
        requiresVzDeskDlpCheck: false,
        inferredFileName: `google-${kind}-${docId.slice(0, 8)}.${exportExt}`,
        inferredExtension: exportExt,
      };
    }
  }

  // 6. Dropbox (`dropbox.com`, `dl.dropboxusercontent.com`)
  if (host === 'dropbox.com' || host.endsWith('.dropbox.com') || host === 'dl.dropboxusercontent.com') {
    const dlUrl = new URL(trimmed);
    dlUrl.searchParams.set('dl', '1');
    dlUrl.searchParams.delete('raw');
    const cleanPathName = decodeURIComponent(pathname.split('/').pop() || '');
    return {
      originalUrl: trimmed,
      resolvedFetchUrl: dlUrl.toString(),
      fallbackFetchUrls: [],
      provider: 'dropbox',
      providerLabel: 'Dropbox',
      requiresVzDeskDlpCheck: false,
      inferredFileName: cleanPathName || null,
      inferredExtension: cleanPathName.includes('.') ? detectFormatFromFileName(cleanPathName) : null,
    };
  }

  // 7. OneDrive & SharePoint (`1drv.ms`, `onedrive.live.com`, `*.sharepoint.com`)
  if (
    host === '1drv.ms' ||
    host === 'onedrive.live.com' ||
    host.endsWith('.onedrive.live.com') ||
    host.endsWith('.sharepoint.com')
  ) {
    const dlUrl = new URL(trimmed);
    dlUrl.searchParams.set('download', '1');
    const cleanPathName = decodeURIComponent(pathname.split('/').pop() || '');
    return {
      originalUrl: trimmed,
      resolvedFetchUrl: dlUrl.toString(),
      fallbackFetchUrls: [trimmed],
      provider: 'onedrive',
      providerLabel: host.endsWith('.sharepoint.com') ? 'Microsoft SharePoint' : 'Microsoft OneDrive',
      requiresVzDeskDlpCheck: false,
      inferredFileName: cleanPathName.includes('.') ? cleanPathName : null,
      inferredExtension: cleanPathName.includes('.') ? detectFormatFromFileName(cleanPathName) : null,
    };
  }

  // 8. Box (`app.box.com`, `*.box.com`)
  if (host === 'box.com' || host.endsWith('.box.com')) {
    const boxMatch = pathname.match(/^\/s\/([A-Za-z0-9]{12,})/);
    const directBoxUrl = boxMatch
      ? `https://${host}/index.php?rm=box_download_shared_file&shared_name=${encodeURIComponent(boxMatch[1])}`
      : trimmed;
    return {
      originalUrl: trimmed,
      resolvedFetchUrl: directBoxUrl,
      fallbackFetchUrls: [trimmed],
      provider: 'box',
      providerLabel: 'Box Cloud',
      requiresVzDeskDlpCheck: false,
      inferredFileName: null,
      inferredExtension: null,
    };
  }

  // 9. GitHub (`github.com`, `raw.githubusercontent.com`, `gist.github.com`)
  if (host === 'github.com' || host === 'www.github.com' || host === 'raw.githubusercontent.com') {
    const blobMatch = pathname.match(/^\/([^/]+)\/([^/]+)\/(?:blob|raw)\/([^/]+)\/(.+)$/);
    if (blobMatch && host !== 'raw.githubusercontent.com') {
      const [, owner, repo, ref, filePath] = blobMatch;
      const rawUrlResolved = `https://raw.githubusercontent.com/${owner}/${repo}/${ref}/${filePath}`;
      const baseName = decodeURIComponent(filePath.split('/').pop() || '');
      return {
        originalUrl: trimmed,
        resolvedFetchUrl: rawUrlResolved,
        fallbackFetchUrls: [],
        provider: 'github',
        providerLabel: 'GitHub Raw',
        requiresVzDeskDlpCheck: false,
        inferredFileName: baseName || null,
        inferredExtension: baseName.includes('.') ? detectFormatFromFileName(baseName) : null,
      };
    }
    const baseName = decodeURIComponent(pathname.split('/').pop() || '');
    return {
      originalUrl: trimmed,
      resolvedFetchUrl: trimmed,
      fallbackFetchUrls: [],
      provider: 'github',
      providerLabel: 'GitHub',
      requiresVzDeskDlpCheck: false,
      inferredFileName: baseName || null,
      inferredExtension: baseName.includes('.') ? detectFormatFromFileName(baseName) : null,
    };
  }

  // 10. GitLab (Cloud `gitlab.com` OR Self-Hosted on ANY custom domain matching `/.../-/blob/<ref>/<path>`)
  const gitlabBlobMatch = pathname.match(/^(\/.+?)\/-\/(?:blob|raw)\/([^/]+)\/(.+)$/);
  if (gitlabBlobMatch || host === 'gitlab.com' || host.startsWith('gitlab.')) {
    if (gitlabBlobMatch) {
      const [, projectPath, ref, filePath] = gitlabBlobMatch;
      const rawGitlabUrl = `${parsed.origin}${projectPath}/-/raw/${ref}/${filePath}?inline=false`;
      const baseName = decodeURIComponent(filePath.split('/').pop() || '');
      return {
        originalUrl: trimmed,
        resolvedFetchUrl: rawGitlabUrl,
        fallbackFetchUrls: [],
        provider: 'gitlab',
        providerLabel: host === 'gitlab.com' ? 'GitLab Cloud' : `GitLab Self-Hosted (${host})`,
        requiresVzDeskDlpCheck: false,
        inferredFileName: baseName || null,
        inferredExtension: baseName.includes('.') ? detectFormatFromFileName(baseName) : null,
      };
    }
  }

  // 11. Other Git Forges: Bitbucket, Codeberg, Gitea / Forgejo (Cloud or Self-Hosted)
  const giteaBranchMatch = pathname.match(/^\/([^/]+)\/([^/]+)\/src\/(branch|commit|tag)\/([^/]+)\/(.+)$/);
  if (giteaBranchMatch) {
    const [, owner, repo, refKind, ref, filePath] = giteaBranchMatch;
    const rawForgeUrl = `${parsed.origin}/${owner}/${repo}/raw/${refKind}/${ref}/${filePath}`;
    const baseName = decodeURIComponent(filePath.split('/').pop() || '');
    return {
      originalUrl: trimmed,
      resolvedFetchUrl: rawForgeUrl,
      fallbackFetchUrls: [],
      provider: 'git_forge',
      providerLabel: host === 'codeberg.org' ? 'Codeberg' : `Git Forge (${host})`,
      requiresVzDeskDlpCheck: false,
      inferredFileName: baseName || null,
      inferredExtension: baseName.includes('.') ? detectFormatFromFileName(baseName) : null,
    };
  }

  if (host === 'bitbucket.org') {
    const bbMatch = pathname.match(/^\/([^/]+)\/([^/]+)\/src\/([^/]+)\/(.+)$/);
    if (bbMatch) {
      const [, owner, repo, ref, filePath] = bbMatch;
      const rawBbUrl = `https://bitbucket.org/${owner}/${repo}/raw/${ref}/${filePath}`;
      const baseName = decodeURIComponent(filePath.split('/').pop() || '');
      return {
        originalUrl: trimmed,
        resolvedFetchUrl: rawBbUrl,
        fallbackFetchUrls: [],
        provider: 'git_forge',
        providerLabel: 'Bitbucket Raw',
        requiresVzDeskDlpCheck: false,
        inferredFileName: baseName || null,
        inferredExtension: baseName.includes('.') ? detectFormatFromFileName(baseName) : null,
      };
    }
  }

  // 12. Open Nextcloud & ownCloud (Cloud OR Self-Hosted on ANY custom domain)
  // Matches `/s/<token>`, `/index.php/s/<token>`, `/s/<token>/download`, `/remote.php/dav/...`
  const nextcloudShareMatch = pathname.match(
    /^(\/index\.php)?\/s\/([A-Za-z0-9]{8,64})(?:\/download(?:\/([^/]+))?)?\/?$/
  );
  if (nextcloudShareMatch && !host.endsWith('.vz.gay')) {
    const prefix = nextcloudShareMatch[1] || '';
    const token = nextcloudShareMatch[2];
    const optionalFile = nextcloudShareMatch[3] ? decodeURIComponent(nextcloudShareMatch[3]) : null;
    const ncDownloadUrl = `${parsed.origin}${prefix}/s/${token}/download`;
    return {
      originalUrl: trimmed,
      resolvedFetchUrl: ncDownloadUrl,
      fallbackFetchUrls: [`${parsed.origin}/index.php/s/${token}/download`],
      provider: 'nextcloud',
      providerLabel: `Nextcloud / ownCloud (${host})`,
      requiresVzDeskDlpCheck: false,
      inferredFileName: optionalFile,
      inferredExtension: optionalFile && optionalFile.includes('.') ? detectFormatFromFileName(optionalFile) : null,
    };
  }

  // 13. pCloud (`u.pcloud.link`, `my.pcloud.com`, `e.pcloud.link`)
  if (host.endsWith('pcloud.link') || host.endsWith('pcloud.com')) {
    const code =
      parsed.searchParams.get('code') ||
      pathname.match(/\/publink\/show\/([A-Za-z0-9]+)/)?.[1];
    const apiHost = host.startsWith('e.') ? 'eapi.pcloud.com' : 'api.pcloud.com';
    const apiResolveUrl = code
      ? `https://${apiHost}/getpublinkdownload?code=${encodeURIComponent(code)}`
      : trimmed;
    return {
      originalUrl: trimmed,
      resolvedFetchUrl: apiResolveUrl,
      fallbackFetchUrls: [trimmed],
      provider: 'pcloud',
      providerLabel: 'pCloud',
      requiresVzDeskDlpCheck: false,
      requiresApiPreResolution: code ? 'pcloud' : undefined,
      inferredFileName: null,
      inferredExtension: null,
    };
  }

  // 14. Yandex Disk (`disk.yandex.com`, `disk.yandex.ru`, `yadi.sk`)
  if (host.startsWith('disk.yandex.') || host === 'yadi.sk') {
    const yandexApiUrl = `https://cloud-api.yandex.net/v1/disk/public/resources/download?public_key=${encodeURIComponent(trimmed)}`;
    return {
      originalUrl: trimmed,
      resolvedFetchUrl: yandexApiUrl,
      fallbackFetchUrls: [trimmed],
      provider: 'yandex_disk',
      providerLabel: 'Yandex Disk',
      requiresVzDeskDlpCheck: false,
      requiresApiPreResolution: 'yandex_disk',
      inferredFileName: null,
      inferredExtension: null,
    };
  }

  // 15. Mega.nz / Terabox / Sync.com
  if (host === 'mega.nz' || host === 'mega.co.nz') {
    return {
      originalUrl: trimmed,
      resolvedFetchUrl: trimmed,
      fallbackFetchUrls: [],
      provider: 'mega',
      providerLabel: 'MEGA.nz',
      requiresVzDeskDlpCheck: false,
      requiresClientE2eeNotice: true,
      inferredFileName: null,
      inferredExtension: null,
      noticeId: 'Tautan MEGA menggunakan enkripsi kunci fragmen (#key) di sisi klien.',
      noticeEn: 'MEGA links use fragment-key (#key) client-side encryption.',
    };
  }

  if (host.includes('terabox') || host === '1024tera.com' || host === 'mirrobox.com') {
    return {
      originalUrl: trimmed,
      resolvedFetchUrl: trimmed,
      fallbackFetchUrls: [],
      provider: 'terabox',
      providerLabel: 'TeraBox',
      requiresVzDeskDlpCheck: false,
      inferredFileName: null,
      inferredExtension: null,
    };
  }

  if (host.endsWith('sync.com')) {
    return {
      originalUrl: trimmed,
      resolvedFetchUrl: trimmed,
      fallbackFetchUrls: [],
      provider: 'sync_com',
      providerLabel: 'Sync.com',
      requiresVzDeskDlpCheck: false,
      inferredFileName: null,
      inferredExtension: null,
    };
  }

  // 16. Standard Direct HTTP/HTTPS URL
  const rawLastSegment = decodeURIComponent(pathname.split('/').filter(Boolean).pop() || '');
  const hasKnownExt = rawLastSegment.includes('.') && isSupportedInputFormatExtension(detectFormatFromFileName(rawLastSegment));
  const queryFileParam =
    parsed.searchParams.get('filename') ||
    parsed.searchParams.get('file') ||
    parsed.searchParams.get('name') ||
    '';

  const inferredFileName =
    rawLastSegment && rawLastSegment.includes('.')
      ? rawLastSegment
      : queryFileParam && queryFileParam.includes('.')
        ? queryFileParam
        : null;
  const inferredExtension = inferredFileName
    ? detectFormatFromFileName(inferredFileName)
    : hasKnownExt
      ? detectFormatFromFileName(rawLastSegment)
      : null;

  return {
    originalUrl: trimmed,
    resolvedFetchUrl: trimmed,
    fallbackFetchUrls: [],
    provider: 'direct_http',
    providerLabel: `URL Langsung (${host})`,
    requiresVzDeskDlpCheck: false,
    inferredFileName,
    inferredExtension,
  };
}

// ── 6. Multi-URL Batch Parser & Quota Parity Validator ───────────────────────

export interface ParsedBatchUrlEntry {
  lineNumber: number;
  rawUrl: string;
  safety: RemoteUrlSafetyValidation;
  resolved: ResolvedCloudUrlTarget | null;
  extensionCheck: InputExtensionValidationResult | null;
}

export interface BatchUrlQuotaValidationResult {
  allowed: boolean;
  isAuthenticated: boolean;
  maxBatchAllowed: number;
  existingQueueCount: number;
  requestedUrlCount: number;
  remainingSlots: number;
  entries: ParsedBatchUrlEntry[];
  reasonId?: string;
  reasonEn?: string;
}

/**
 * Parses a multi-line text block of URLs (1 URL per line, ignoring blank lines and `#` comments)
 * and enforces strict Guest (max 20) vs Galbay SSO (max 50) queue parity so nobody can bypass
 * file count quotas via URL ingestion.
 */
export function parseAndValidateUrlBatch(params: {
  rawMultilineText: string | string[];
  existingQueueCount?: number;
  isAuthenticated: boolean;
  quotaPolicy?: VzQuotaPolicy;
  allowLocalDev?: boolean;
}): BatchUrlQuotaValidationResult {
  const policy = params.quotaPolicy || resolveQuotaPolicy();
  const maxBatchAllowed = getMaxBatchFiles(params.isAuthenticated, policy);
  const existingQueueCount = Math.max(0, Math.floor(params.existingQueueCount || 0));
  const remainingSlots = Math.max(0, maxBatchAllowed - existingQueueCount);

  const lines = Array.isArray(params.rawMultilineText)
    ? params.rawMultilineText
    : String(params.rawMultilineText || '').split(/\r?\n/);

  const entries: ParsedBatchUrlEntry[] = [];
  lines.forEach((line, idx) => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) return;
    const safety = validatePublicRemoteFetchUrl(trimmed, {
      allowLocalDev: params.allowLocalDev,
    });
    const resolved = safety.valid ? resolveCloudProviderUrl(trimmed) : null;
    const extensionCheck =
      resolved?.inferredExtension
        ? validateInputFormatExtension(resolved.inferredExtension)
        : null;
    entries.push({
      lineNumber: idx + 1,
      rawUrl: trimmed,
      safety,
      resolved,
      extensionCheck,
    });
  });

  if (entries.length === 0) {
    return {
      allowed: false,
      isAuthenticated: params.isAuthenticated,
      maxBatchAllowed,
      existingQueueCount,
      requestedUrlCount: 0,
      remainingSlots,
      entries: [],
      reasonId: 'Masukkan minimal 1 tautan URL berkas yang valid.',
      reasonEn: 'Please enter at least 1 valid file URL.',
    };
  }

  if (existingQueueCount + entries.length > maxBatchAllowed) {
    const upgradeHintId = !params.isAuthenticated
      ? ` Masuk dengan Galbay SSO untuk menaikkan batas antrean hingga ${policy.maxBatchFilesSso} berkas/URL.`
      : '';
    const upgradeHintEn = !params.isAuthenticated
      ? ` Sign in with Galbay SSO to increase your queue limit to ${policy.maxBatchFilesSso} files/URLs.`
      : '';
    return {
      allowed: false,
      isAuthenticated: params.isAuthenticated,
      maxBatchAllowed,
      existingQueueCount,
      requestedUrlCount: entries.length,
      remainingSlots,
      entries,
      reasonId: `Jumlah total berkas + tautan (${existingQueueCount + entries.length}) melebihi batas kuota (${maxBatchAllowed} berkas/URL per antrean). Sisa slot tersedia: ${remainingSlots}.${upgradeHintId}`,
      reasonEn: `Total files + links (${existingQueueCount + entries.length}) exceeds the batch limit (${maxBatchAllowed} files/URLs per queue). Available slots remaining: ${remainingSlots}.${upgradeHintEn}`,
    };
  }

  return {
    allowed: true,
    isAuthenticated: params.isAuthenticated,
    maxBatchAllowed,
    existingQueueCount,
    requestedUrlCount: entries.length,
    remainingSlots,
    entries,
  };
}

// ── 7. HTTP Header Filename / Content-Type Resolution & Live Byte-Cutoff Stream ──

const MIME_TO_CANONICAL_EXT: Record<string, string> = {
  'application/pdf': 'pdf',
  'application/msword': 'doc',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/vnd.oasis.opendocument.text': 'odt',
  'application/rtf': 'rtf',
  'text/rtf': 'rtf',
  'text/markdown': 'md',
  'text/plain': 'txt',
  'text/html': 'html',
  'text/csv': 'csv',
  'text/tab-separated-values': 'tsv',
  'application/json': 'json',
  'application/xml': 'xml',
  'text/xml': 'xml',
  'application/x-yaml': 'yaml',
  'text/yaml': 'yaml',
  'application/vnd.ms-excel': 'xls',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
  'application/vnd.oasis.opendocument.spreadsheet': 'ods',
  'application/vnd.ms-powerpoint': 'ppt',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx',
  'application/vnd.oasis.opendocument.presentation': 'odp',
  'application/epub+zip': 'epub',
  'application/x-mobipocket-ebook': 'mobi',
  'application/zip': 'zip',
  'application/x-zip-compressed': 'zip',
  'application/vnd.rar': 'rar',
  'application/x-rar-compressed': 'rar',
  'application/x-7z-compressed': '7z',
  'application/gzip': 'gz',
  'application/x-gzip': 'gz',
  'application/x-tar': 'tar',
  'application/x-bzip2': 'bz2',
  'application/x-xz': 'xz',
  'application/zstd': 'zst',
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/avif': 'avif',
  'image/apng': 'apng',
  'image/gif': 'gif',
  'image/bmp': 'bmp',
  'image/tiff': 'tiff',
  'image/svg+xml': 'svg',
  'image/x-icon': 'ico',
  'image/vnd.adobe.photoshop': 'psd',
  'image/heic': 'heic',
  'image/heif': 'heif',
  'image/jxl': 'jxl',
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'video/x-matroska': 'mkv',
  'video/quicktime': 'mov',
  'video/x-msvideo': 'avi',
  'video/x-flv': 'flv',
  'video/mp2t': 'ts',
  'video/ogg': 'ogv',
  'audio/mpeg': 'mp3',
  'audio/mp3': 'mp3',
  'audio/wav': 'wav',
  'audio/x-wav': 'wav',
  'audio/flac': 'flac',
  'audio/mp4': 'm4a',
  'audio/aac': 'aac',
  'audio/ogg': 'ogg',
  'audio/opus': 'opus',
  'font/ttf': 'ttf',
  'font/otf': 'otf',
  'font/woff': 'woff',
  'font/woff2': 'woff2',
};

export function extractFileNameFromContentDisposition(headerVal: string | null | undefined): string | null {
  if (!headerVal) return null;
  // RFC 5987 filename*=UTF-8''...
  const starMatch = headerVal.match(/filename\*\s*=\s*(?:UTF-8''|utf-8'')([^;\r\n]+)/i);
  if (starMatch && starMatch[1]) {
    try {
      const decoded = decodeURIComponent(starMatch[1].trim().replace(/^["']|["']$/g, ''));
      if (decoded) return decoded;
    } catch {
      // fall through
    }
  }
  const plainMatch = headerVal.match(/filename\s*=\s*(?:"([^"]+)"|'([^']+)'|([^;\s\r\n]+))/i);
  const candidate = plainMatch?.[1] || plainMatch?.[2] || plainMatch?.[3];
  if (!candidate) return null;
  try {
    return decodeURIComponent(candidate.trim());
  } catch {
    return candidate.trim();
  }
}

export function resolveFileNameAndExtensionFromResponse(params: {
  resolvedTarget: ResolvedCloudUrlTarget;
  finalUrl: string;
  contentDisposition?: string | null;
  contentType?: string | null;
  preferredSourceExt?: string | null;
}): { fileName: string; extension: string } {
  const cdName = extractFileNameFromContentDisposition(params.contentDisposition);
  if (cdName && cdName.includes('.')) {
    const ext = detectFormatFromFileName(cdName);
    return {
      fileName: sanitizeShareFileName(cdName, ext),
      extension: ext,
    };
  }

  if (params.resolvedTarget.inferredFileName && params.resolvedTarget.inferredExtension) {
    return {
      fileName: sanitizeShareFileName(
        params.resolvedTarget.inferredFileName,
        params.resolvedTarget.inferredExtension
      ),
      extension: params.resolvedTarget.inferredExtension,
    };
  }

  try {
    const finalParsed = new URL(params.finalUrl);
    const lastSeg = decodeURIComponent(finalParsed.pathname.split('/').filter(Boolean).pop() || '');
    if (lastSeg && lastSeg.includes('.')) {
      const ext = detectFormatFromFileName(lastSeg);
      return {
        fileName: sanitizeShareFileName(lastSeg, ext),
        extension: ext,
      };
    }
  } catch {
    // ignore
  }

  const rawMime = String(params.contentType || '')
    .split(';')[0]
    .trim()
    .toLowerCase();
  const mimeExt = MIME_TO_CANONICAL_EXT[rawMime];
  if (mimeExt) {
    const base = cdName || params.resolvedTarget.inferredFileName || 'remote-file';
    return {
      fileName: sanitizeShareFileName(`${base}.${mimeExt}`, mimeExt),
      extension: mimeExt,
    };
  }

  if (params.preferredSourceExt && isSupportedInputFormatExtension(params.preferredSourceExt)) {
    const pref = normalizeExtension(params.preferredSourceExt);
    return {
      fileName: sanitizeShareFileName(`remote-file.${pref}`, pref),
      extension: pref,
    };
  }

  // If no extension could be inferred at all, return empty extension so validator rejects safely
  return {
    fileName: sanitizeShareFileName(cdName || 'remote-file', 'bin'),
    extension: cdName && cdName.includes('.') ? detectFormatFromFileName(cdName) : '',
  };
}

export interface GuardedRemoteStreamResult {
  stream: ReadableStream<Uint8Array>;
  fileName: string;
  sourceExt: string;
  spec: FileFormatSpec;
  provider: CloudUrlProviderKey;
  providerLabel: string;
  declaredBytes: number | null;
  maxAllowedBytes: number;
  maxAllowedMb: number;
  vzDeskDlpMatrix?: VzDeskPermissionMatrixState;
}

/**
 * Wraps a remote `ReadableStream<Uint8Array>` with:
 * 1. First-chunk Magic-Byte firewall (`inspectMagicBytesForMaliciousPayload`)
 * 2. Live cumulative byte-counter that immediately aborts the stream if actual bytes
 *    exceed the Guest/SSO quota (`maxAllowedBytes`), even when `Content-Length` was omitted or spoofed.
 */
export function createQuotaAndMagicByteGuardedStream(params: {
  sourceStream: ReadableStream<Uint8Array>;
  claimedExt: string;
  fileName: string;
  maxAllowedBytes: number;
  maxAllowedMb: number;
  isAuthenticated: boolean;
}): ReadableStream<Uint8Array> {
  const reader = params.sourceStream.getReader();
  let totalReadBytes = 0;
  let inspectedFirstChunk = false;

  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      const { value, done } = await reader.read();
      if (done) {
        if (totalReadBytes === 0) {
          controller.error(
            new Error(`Tautan berkas (${params.fileName}) kosong (0 byte) dan tidak dapat dikonversi.`)
          );
          return;
        }
        controller.close();
        return;
      }

      if (!value || value.byteLength === 0) return;
      const chunk = value instanceof Uint8Array ? value : new Uint8Array(value);

      if (!inspectedFirstChunk) {
        inspectedFirstChunk = true;
        const magicCheck = inspectMagicBytesForMaliciousPayload(chunk, params.claimedExt);
        if (!magicCheck.safe) {
          try {
            await reader.cancel();
          } catch {
            // ignore
          }
          controller.error(new Error(magicCheck.reasonId || 'Berkas berbahaya terdeteksi.'));
          return;
        }
      }

      totalReadBytes += chunk.byteLength;
      if (totalReadBytes > params.maxAllowedBytes) {
        try {
          await reader.cancel();
        } catch {
          // ignore
        }
        const ssoHint = !params.isAuthenticated
          ? ' Masuk dengan Galbay SSO untuk kuota ukuran 4× lebih besar.'
          : '';
        controller.error(
          new Error(
            `Stream berkas dari tautan (${params.fileName}) diputus otomatis karena melebihi batas kuota ${params.maxAllowedMb} MB.${ssoHint}`
          )
        );
        return;
      }

      controller.enqueue(chunk);
    },
    async cancel() {
      try {
        await reader.cancel();
      } catch {
        // ignore
      }
    },
  });
}

/**
 * Fetches a remote URL on the server with:
 * - Manual redirect-hop validation (up to 5 hops, validating every `Location` against SSRF)
 * - Automatic pre-resolution for VZ Desk (enforcing the 4-Matrix DLP check), Yandex Disk, and pCloud
 * - Authoritative `supportsInput: true` format validation (286 formats)
 * - Strict Guest vs Galbay SSO per-category size quota check (`validateFileAgainstQuota`)
 * - Live streaming byte-cutoff + first-chunk magic-byte firewall
 */
export async function openGuardedRemoteUrlStream(params: {
  rawUrl: string;
  isAuthenticated: boolean;
  preferredSourceExt?: string | null;
  quotaPolicy?: VzQuotaPolicy;
  allowLocalDev?: boolean;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}): Promise<GuardedRemoteStreamResult> {
  const fetchFn = params.fetchImpl || fetch;
  const policy = params.quotaPolicy || resolveQuotaPolicy();
  const safety = validatePublicRemoteFetchUrl(params.rawUrl, {
    allowLocalDev: params.allowLocalDev,
  });
  if (!safety.valid || !safety.normalizedUrl) {
    throw new Error(safety.reasonId || 'Tautan URL tidak valid.');
  }

  const resolved = resolveCloudProviderUrl(safety.normalizedUrl);

  // Path A: VZ Desk Ecosystem Share Link (`desk.vz.gay/s/$slug`, `<17-apps>.vz.gay/s/$slug`, `view.vz.gay/p/$slug`)
  if (resolved.provider === 'vz_desk' && resolved.vzDeskInfo) {
    const candidateApis = [resolved.resolvedFetchUrl, ...resolved.fallbackFetchUrls];
    let deskJson: Record<string, unknown> | null = null;
    let lastStatus = 0;

    for (const apiUrl of candidateApis) {
      const apiSafety = validatePublicRemoteFetchUrl(apiUrl, {
        allowLocalDev: params.allowLocalDev,
      });
      if (!apiSafety.valid) continue;

      const res = await fetchFn(apiUrl, {
        method: 'GET',
        headers: {
          Accept: 'application/json',
          'User-Agent': 'VZConvert-ServerIngestion/0.8 (+https://convert.vz.gay)',
        },
      });
      lastStatus = res.status;
      if (res.ok) {
        const parsed = (await res.json().catch(() => null)) as Record<string, unknown> | null;
        if (parsed && (parsed.document || parsed.id || parsed.title || parsed.sharing)) {
          deskJson = parsed;
          break;
        }
      }
    }

    if (!deskJson) {
      throw new Error(
        `Dokumen berbagi VZ Desk (${resolved.vzDeskInfo.slug}) tidak ditemukan atau tidak lagi publik (HTTP ${lastStatus || 404}).`
      );
    }

    // Strict 4-Matrix DLP Enforcement
    const dlpResult = evaluateVzDeskShareDlpPolicy(deskJson);
    if (!dlpResult.allowed) {
      throw new Error(
        dlpResult.reasonId || 'Konversi ditolak karena kebijakan privasi 4-matriks dokumen VZ Desk.'
      );
    }

    const pkg = await serializeVzDeskDocumentToPackage(deskJson, resolved.vzDeskInfo.hostSpec);
    const extValidation = validateInputFormatExtension(pkg.extension);
    if (!extValidation.allowed || !extValidation.spec) {
      throw new Error(extValidation.reasonId || 'Format paket VZ Desk tidak didukung.');
    }

    const quotaValidation = validateFileAgainstQuota(
      pkg.fileName,
      pkg.bytes.byteLength,
      params.isAuthenticated,
      policy
    );
    if (!quotaValidation.allowed) {
      throw new Error(quotaValidation.reasonId || 'Ukuran dokumen VZ Desk melebihi kuota.');
    }

    const memoryStream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(pkg.bytes);
        controller.close();
      },
    });

    return {
      stream: memoryStream,
      fileName: pkg.fileName,
      sourceExt: pkg.extension,
      spec: extValidation.spec,
      provider: 'vz_desk',
      providerLabel: resolved.providerLabel,
      declaredBytes: pkg.bytes.byteLength,
      maxAllowedBytes: quotaValidation.maxAllowedBytes,
      maxAllowedMb: quotaValidation.maxAllowedMb,
      vzDeskDlpMatrix: dlpResult.matrix,
    };
  }

  // Path B: Pre-resolve JSON API providers (Yandex Disk, pCloud) & VZ Files metadata
  const candidateUrls: string[] = [resolved.resolvedFetchUrl, ...resolved.fallbackFetchUrls];
  let vikingDetectedName: string | null = null;

  if (resolved.provider === 'vz_files' && resolved.vzFilesInfo?.kind === 'viking_hash') {
    const checkUrl = resolved.vzFilesInfo.vikingCheckUrl || 'https://vikingfile.com/api/check-file';
    const checkSafety = validatePublicRemoteFetchUrl(checkUrl, {
      allowLocalDev: params.allowLocalDev,
    });
    if (checkSafety.valid && checkSafety.normalizedUrl) {
      try {
        const res = await fetchFn(checkSafety.normalizedUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            Accept: 'application/json',
            'User-Agent': 'VZConvert-ServerIngestion/0.8 (+https://convert.vz.gay)',
          },
          body: new URLSearchParams({ hash: resolved.vzFilesInfo.hashOrKey }).toString(),
        });
        if (res.ok) {
          const rawJson = await res.json().catch(() => null);
          const data = (Array.isArray(rawJson) ? rawJson[0] : rawJson) as {
            name?: string;
            filename?: string;
          } | null;
          const nm = String(data?.name || data?.filename || '').trim();
          if (nm) vikingDetectedName = nm;
        }
      } catch {
        // ignore metadata fallback errors
      }
    }
  } else if (resolved.requiresApiPreResolution === 'yandex_disk') {
    const apiRes = await fetchFn(resolved.resolvedFetchUrl, {
      method: 'GET',
      headers: { Accept: 'application/json' },
    });
    if (apiRes.ok) {
      const data = (await apiRes.json().catch(() => null)) as { href?: string } | null;
      if (data?.href) {
        candidateUrls.unshift(data.href);
      }
    }
  } else if (resolved.requiresApiPreResolution === 'pcloud') {
    const apiRes = await fetchFn(resolved.resolvedFetchUrl, {
      method: 'GET',
      headers: { Accept: 'application/json' },
    });
    if (apiRes.ok) {
      const data = (await apiRes.json().catch(() => null)) as {
        hosts?: string[];
        path?: string;
      } | null;
      if (Array.isArray(data?.hosts) && data.hosts[0] && data?.path) {
        candidateUrls.unshift(`https://${data.hosts[0]}${data.path}`);
      }
    }
  }

  // Path C: Manual Redirect-Hop Loop (max 5 hops) with SSRF Re-Validation on every hop
  const maxRedirects = 5;
  let currentUrl = candidateUrls[0];
  let response: Response | null = null;
  let lastStatus = 0;

  for (const startUrl of candidateUrls) {
    currentUrl = startUrl;
    let candidateRes: Response | null = null;

    for (let hop = 0; hop <= maxRedirects; hop++) {
      const hopSafety = validatePublicRemoteFetchUrl(currentUrl, {
        allowLocalDev: params.allowLocalDev,
      });
      if (!hopSafety.valid || !hopSafety.normalizedUrl) {
        throw new Error(
          hopSafety.reasonId || `Pengalihan tautan (redirect #${hop}) diblokir karena mengarah ke alamat tidak aman.`
        );
      }

      const res = await fetchFn(hopSafety.normalizedUrl, {
        method: 'GET',
        redirect: 'manual',
        headers: {
          'User-Agent': 'VZConvert-ServerIngestion/0.8 (+https://convert.vz.gay)',
          Accept: '*/*',
        },
      });

      if (res.status >= 300 && res.status < 400) {
        const locationHeader = res.headers.get('location');
        if (!locationHeader) {
          throw new Error(`Tautan mengembalikan pengalihan HTTP ${res.status} tanpa header Location.`);
        }
        if (hop === maxRedirects) {
          throw new Error('Tautan terlalu banyak melakukan pengalihan (maksimal 5 redirect).');
        }
        currentUrl = new URL(locationHeader, hopSafety.normalizedUrl).toString();
        continue;
      }

      candidateRes = res;
      lastStatus = res.status;
      break;
    }

    if (candidateRes && candidateRes.ok) {
      response = candidateRes;
      break;
    }
    try {
      await candidateRes?.body?.cancel();
    } catch {
      // ignore
    }
  }

  if (!response || !response.ok) {
    throw new Error(
      `Gagal mengambil berkas dari tautan (${resolved.providerLabel}, HTTP ${lastStatus || 502}). Pastikan tautan bersifat publik.`
    );
  }

  const enrichedResolved: ResolvedCloudUrlTarget = vikingDetectedName
    ? {
        ...resolved,
        inferredFileName: vikingDetectedName,
        inferredExtension: vikingDetectedName.includes('.')
          ? detectFormatFromFileName(vikingDetectedName)
          : resolved.inferredExtension,
      }
    : resolved;

  const { fileName, extension } = resolveFileNameAndExtensionFromResponse({
    resolvedTarget: enrichedResolved,
    finalUrl: currentUrl,
    contentDisposition: response.headers.get('content-disposition'),
    contentType: response.headers.get('content-type'),
    preferredSourceExt: params.preferredSourceExt,
  });

  const extValidation = validateInputFormatExtension(extension || fileName);
  if (!extValidation.allowed || !extValidation.spec) {
    try {
      await response.body?.cancel();
    } catch {
      // ignore
    }
    throw new Error(
      extValidation.reasonId ||
        'Format berkas dari tautan tidak didukung atau termasuk ekstensi berbahaya yang dikecualikan.'
    );
  }

  const maxAllowedBytes = getMaxFileBytesForExtension(
    extValidation.normalizedExt,
    params.isAuthenticated,
    policy
  );
  const contentLengthRaw = response.headers.get('content-length');
  const declaredBytes =
    contentLengthRaw && /^\d+$/.test(contentLengthRaw.trim())
      ? Number(contentLengthRaw.trim())
      : null;

  const quotaValidation = validateFileAgainstQuota(
    fileName,
    declaredBytes ?? 0,
    params.isAuthenticated,
    policy
  );

  if (!quotaValidation.allowed) {
    try {
      await response.body?.cancel();
    } catch {
      // ignore
    }
    throw new Error(quotaValidation.reasonId || 'Ukuran berkas dari tautan melebihi batas kuota.');
  }

  if (!response.body) {
    throw new Error('Tautan tidak mengembalikan stream isi berkas.');
  }

  const guardedStream = createQuotaAndMagicByteGuardedStream({
    sourceStream: response.body as ReadableStream<Uint8Array>,
    claimedExt: extValidation.normalizedExt,
    fileName,
    maxAllowedBytes,
    maxAllowedMb: quotaValidation.maxAllowedMb,
    isAuthenticated: params.isAuthenticated,
  });

  return {
    stream: guardedStream,
    fileName,
    sourceExt: extValidation.normalizedExt,
    spec: extValidation.spec,
    provider: resolved.provider,
    providerLabel: resolved.providerLabel,
    declaredBytes,
    maxAllowedBytes,
    maxAllowedMb: quotaValidation.maxAllowedMb,
  };
}

// ── 8. Lightweight Server-Side Metadata Probe (0-Byte Client Quota, No Full Download) ──

/**
 * Sniffs a canonical supported input extension from the first 512 bytes of a stream
 * when an extensionless URL (e.g. `files.vz.gay/?f=...` or Google Drive) serves
 * `application/octet-stream` without a `Content-Disposition` filename.
 */
export function sniffExtensionFromMagicBytes(firstBytes: Uint8Array): string | null {
  if (!firstBytes || firstBytes.byteLength < 4) return null;
  const b = firstBytes;

  // PDF: %PDF-
  if (b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46) return 'pdf';
  // PNG: 89 50 4E 47
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'png';
  // JPEG: FF D8 FF
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpg';
  // GIF: GIF8
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38) return 'gif';
  // RIFF container (WEBP / WAV / AVI)
  if (b.byteLength >= 12 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46) {
    const fourcc = String.fromCharCode(b[8], b[9], b[10], b[11]);
    if (fourcc === 'WEBP') return 'webp';
    if (fourcc === 'WAVE') return 'wav';
    if (fourcc === 'AVI ') return 'avi';
  }
  // BMP: BM
  if (b[0] === 0x42 && b[1] === 0x4d) return 'bmp';
  // TIFF: II*\0 or MM\0*
  if (
    (b[0] === 0x49 && b[1] === 0x49 && b[2] === 0x2a && b[3] === 0x00) ||
    (b[0] === 0x4d && b[1] === 0x4d && b[2] === 0x00 && b[3] === 0x2a)
  ) {
    return 'tiff';
  }
  // PSD: 8BPS
  if (b[0] === 0x38 && b[1] === 0x42 && b[2] === 0x50 && b[3] === 0x53) return 'psd';
  // ICO: 00 00 01 00
  if (b[0] === 0x00 && b[1] === 0x00 && b[2] === 0x01 && b[3] === 0x00) return 'ico';
  // 7z: 37 7A BC AF 27 1C
  if (
    b.byteLength >= 6 &&
    b[0] === 0x37 &&
    b[1] === 0x7a &&
    b[2] === 0xbc &&
    b[3] === 0xaf &&
    b[4] === 0x27 &&
    b[5] === 0x1c
  ) {
    return '7z';
  }
  // RAR: Rar!
  if (b[0] === 0x52 && b[1] === 0x61 && b[2] === 0x72 && b[3] === 0x21) return 'rar';
  // GZIP: 1F 8B
  if (b[0] === 0x1f && b[1] === 0x8b) return 'gz';
  // Zstandard: 28 B5 2F FD
  if (b[0] === 0x28 && b[1] === 0xb5 && b[2] === 0x2f && b[3] === 0xfd) return 'zst';
  // BZip2: BZh
  if (b[0] === 0x42 && b[1] === 0x5a && b[2] === 0x68) return 'bz2';
  // XZ: FD 37 7A 58 5A 00
  if (
    b.byteLength >= 6 &&
    b[0] === 0xfd &&
    b[1] === 0x37 &&
    b[2] === 0x7a &&
    b[3] === 0x58 &&
    b[4] === 0x5a &&
    b[5] === 0x00
  ) {
    return 'xz';
  }
  // FLAC: fLaC
  if (b[0] === 0x66 && b[1] === 0x4c && b[2] === 0x61 && b[3] === 0x43) return 'flac';
  // OGG: OggS
  if (b[0] === 0x4f && b[1] === 0x67 && b[2] === 0x67 && b[3] === 0x53) return 'ogg';
  // MP3: ID3 or frame sync
  if (
    (b[0] === 0x49 && b[1] === 0x44 && b[2] === 0x33) ||
    (b[0] === 0xff && (b[1] & 0xe0) === 0xe0)
  ) {
    return 'mp3';
  }
  // EBML (Matroska / WebM): 1A 45 DF A3
  if (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) {
    const headAscii = new TextDecoder('latin1').decode(b.subarray(0, Math.min(b.byteLength, 64)));
    return headAscii.includes('webm') ? 'webm' : 'mkv';
  }
  // ISO Base Media (MP4 / MOV / M4A / HEIC / AVIF): ....ftyp
  if (b.byteLength >= 12 && b[4] === 0x66 && b[5] === 0x74 && b[6] === 0x79 && b[7] === 0x70) {
    const brand = String.fromCharCode(b[8], b[9], b[10], b[11]).toLowerCase();
    if (brand === 'avif' || brand === 'avis') return 'avif';
    if (brand === 'heic' || brand === 'heix' || brand === 'mif1' || brand === 'msf1') return 'heic';
    if (brand === 'qt  ') return 'mov';
    if (brand === 'm4a ' || brand === 'm4b ') return 'm4a';
    return 'mp4';
  }
  // WOFF / WOFF2 / OTF / TTF
  if (b[0] === 0x77 && b[1] === 0x4f && b[2] === 0x46 && b[3] === 0x32) return 'woff2';
  if (b[0] === 0x77 && b[1] === 0x4f && b[2] === 0x46 && b[3] === 0x46) return 'woff';
  if (b[0] === 0x4f && b[1] === 0x54 && b[2] === 0x54 && b[3] === 0x4f) return 'otf';
  if (b[0] === 0x00 && b[1] === 0x01 && b[2] === 0x00 && b[3] === 0x00) return 'ttf';
  // OLE2 legacy Office (DOC / XLS / PPT): D0 CF 11 E0
  if (b[0] === 0xd0 && b[1] === 0xcf && b[2] === 0x11 && b[3] === 0xe0) return 'doc';
  // ZIP-based container (ZIP / DOCX / XLSX / PPTX / EPUB / ODT / VZPKG): PK\x03\x04
  if (b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04) {
    const snippet = new TextDecoder('latin1').decode(b.subarray(0, Math.min(b.byteLength, 512)));
    if (snippet.includes('application/epub+zip')) return 'epub';
    if (snippet.includes('application/vnd.oasis.opendocument.text')) return 'odt';
    if (snippet.includes('application/vnd.oasis.opendocument.spreadsheet')) return 'ods';
    if (snippet.includes('application/vnd.oasis.opendocument.presentation')) return 'odp';
    if (snippet.includes('application/vnd.vzdesk.docs+zip')) return 'vzdoc';
    if (snippet.includes('application/vnd.vzdesk.sheets+zip')) return 'vzsheet';
    if (snippet.includes('application/vnd.vzdesk.presentations+zip')) return 'vzslide';
    if (snippet.includes('word/')) return 'docx';
    if (snippet.includes('xl/')) return 'xlsx';
    if (snippet.includes('ppt/')) return 'pptx';
    return 'zip';
  }

  // Text-based formats (SVG, XML, JSON, RTF)
  const headText = new TextDecoder('utf-8', { fatal: false })
    .decode(b.subarray(0, Math.min(b.byteLength, 256)))
    .replace(/^\uFEFF/, '')
    .trimStart();
  if (headText.startsWith('{\\rtf')) return 'rtf';
  if (headText.startsWith('<svg') || (headText.startsWith('<?xml') && headText.includes('<svg'))) {
    return 'svg';
  }
  if (headText.startsWith('<?xml')) return 'xml';
  if (headText.startsWith('{') || headText.startsWith('[')) return 'json';

  return null;
}

export interface RemoteUrlProbeResult {
  url: string;
  ok: boolean;
  provider: CloudUrlProviderKey;
  providerLabel: string;
  fileName: string | null;
  sourceExt: string | null;
  category: FormatCategory | null;
  sizeBytes: number | null;
  maxAllowedMb: number | null;
  supportedTargets: string[];
  defaultTargetExt: string | null;
  probedVia: 'viking_api' | 'vz_desk_api' | 'http_range' | 'http_head' | 'url_inferred' | 'error';
  vzDeskDlpMatrix?: VzDeskPermissionMatrixState;
  error?: string;
}

function parseTotalSizeFromHeaders(headers: Headers): number | null {
  const contentRange = headers.get('content-range');
  if (contentRange) {
    const match = contentRange.match(/\/\s*(\d+)\s*$/);
    if (match && match[1]) {
      const total = Number(match[1]);
      if (Number.isFinite(total) && total >= 0) return total;
    }
  }
  const contentLength = headers.get('content-length');
  if (contentLength && /^\d+$/.test(contentLength.trim())) {
    const parsed = Number(contentLength.trim());
    if (Number.isFinite(parsed) && parsed >= 0) return parsed;
  }
  return null;
}

/**
 * Picks a sensible default target format for a given source extension when the user
 * has not chosen one yet (never forcing everything to PDF unless PDF is genuinely ideal).
 */
export function pickSmartDefaultTarget(sourceExt: string, preferredTarget?: string | null): string {
  const targets = getSupportedTargets(sourceExt);
  if (targets.length === 0) return 'pdf';

  if (preferredTarget) {
    const prefNorm = normalizeExtension(preferredTarget);
    if (prefNorm && prefNorm !== sourceExt && targets.includes(prefNorm)) {
      return prefNorm;
    }
  }

  const spec = getFormatSpec(sourceExt);
  const categoryDefaults: Record<FormatCategory, string[]> = {
    image: ['webp', 'png', 'jpg', 'pdf'],
    video: ['mp4', 'webm', 'mp3', 'gif'],
    audio: ['mp3', 'wav', 'flac', 'm4a'],
    document: ['pdf', 'docx', 'txt', 'md'],
    spreadsheet: ['xlsx', 'csv', 'pdf', 'json'],
    presentation: ['pdf', 'pptx', 'png'],
    ebook: ['epub', 'pdf', 'txt'],
    archive: ['zip', '7z', 'tar.gz'],
    vector: ['svg', 'png', 'pdf'],
    cad: ['pdf', 'svg', 'png', 'dxf'],
    font: ['woff2', 'ttf', 'otf'],
    vz_native: ['pdf', 'docx', 'xlsx', 'md', 'json'],
  };

  if (spec) {
    for (const candidate of categoryDefaults[spec.category] || []) {
      if (candidate !== sourceExt && targets.includes(candidate)) {
        return candidate;
      }
    }
  }

  return targets[0];
}

/**
 * Performs a lightweight server-side metadata probe for a remote URL WITHOUT downloading
 * the full file body (0 bytes client bandwidth). Resolves actual filename, extension,
 * byte size, VZ Desk 4-matrix DLP compliance, and valid N-to-M conversion targets.
 */
export async function probeRemoteUrlMetadata(params: {
  rawUrl: string;
  isAuthenticated: boolean;
  quotaPolicy?: VzQuotaPolicy;
  allowLocalDev?: boolean;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}): Promise<RemoteUrlProbeResult> {
  const fetchFn = params.fetchImpl || fetch;
  const policy = params.quotaPolicy || resolveQuotaPolicy();
  const timeoutMs = Math.max(1500, Math.min(12000, params.timeoutMs || 7000));

  const safety = validatePublicRemoteFetchUrl(params.rawUrl, {
    allowLocalDev: params.allowLocalDev,
  });
  if (!safety.valid || !safety.normalizedUrl) {
    return {
      url: params.rawUrl,
      ok: false,
      provider: 'direct_http',
      providerLabel: 'URL tidak valid',
      fileName: null,
      sourceExt: null,
      category: null,
      sizeBytes: null,
      maxAllowedMb: null,
      supportedTargets: [],
      defaultTargetExt: null,
      probedVia: 'error',
      error: safety.reasonId || 'Tautan URL tidak valid.',
    };
  }

  const resolved = resolveCloudProviderUrl(safety.normalizedUrl);

  const fetchWithTimeout = async (url: string, init: RequestInit): Promise<Response> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      return await fetchFn(url, { ...init, signal: controller.signal });
    } finally {
      clearTimeout(timer);
    }
  };

  const buildValidatedResult = (args: {
    fileName: string | null;
    extCandidate: string | null;
    sizeBytes: number | null;
    probedVia: RemoteUrlProbeResult['probedVia'];
    vzDeskDlpMatrix?: VzDeskPermissionMatrixState;
  }): RemoteUrlProbeResult => {
    const extCheck = validateInputFormatExtension(args.extCandidate || args.fileName || '');
    if (!extCheck.allowed || !extCheck.spec) {
      return {
        url: params.rawUrl,
        ok: false,
        provider: resolved.provider,
        providerLabel: resolved.providerLabel,
        fileName: args.fileName,
        sourceExt: extCheck.normalizedExt || null,
        category: null,
        sizeBytes: args.sizeBytes,
        maxAllowedMb: null,
        supportedTargets: [],
        defaultTargetExt: null,
        probedVia: args.probedVia,
        error:
          extCheck.reasonId ||
          'Ekstensi berkas dari tautan tidak didukung atau diblokir demi keamanan.',
      };
    }

    const safeName = args.fileName
      ? sanitizeShareFileName(args.fileName, extCheck.normalizedExt)
      : `remote-file.${extCheck.normalizedExt}`;

    const quotaCheck = validateFileAgainstQuota(
      safeName,
      args.sizeBytes ?? 0,
      params.isAuthenticated,
      policy
    );
    if (!quotaCheck.allowed) {
      return {
        url: params.rawUrl,
        ok: false,
        provider: resolved.provider,
        providerLabel: resolved.providerLabel,
        fileName: safeName,
        sourceExt: extCheck.normalizedExt,
        category: extCheck.spec.category,
        sizeBytes: args.sizeBytes,
        maxAllowedMb: quotaCheck.maxAllowedMb,
        supportedTargets: [],
        defaultTargetExt: null,
        probedVia: args.probedVia,
        error: quotaCheck.reasonId || 'Ukuran berkas melebihi batas kuota.',
      };
    }

    const supportedTargets = getSupportedTargets(extCheck.normalizedExt);
    return {
      url: params.rawUrl,
      ok: true,
      provider: resolved.provider,
      providerLabel: resolved.providerLabel,
      fileName: safeName,
      sourceExt: extCheck.normalizedExt,
      category: extCheck.spec.category,
      sizeBytes: args.sizeBytes,
      maxAllowedMb: quotaCheck.maxAllowedMb,
      supportedTargets,
      defaultTargetExt: pickSmartDefaultTarget(extCheck.normalizedExt),
      probedVia: args.probedVia,
      ...(args.vzDeskDlpMatrix ? { vzDeskDlpMatrix: args.vzDeskDlpMatrix } : {}),
    };
  };

  try {
    // Path 1: VZ Desk (`*.vz.gay/s/$slug`) — lightweight JSON metadata + 4-Matrix DLP check
    if (resolved.provider === 'vz_desk' && resolved.vzDeskInfo) {
      const candidateApis = [resolved.resolvedFetchUrl, ...resolved.fallbackFetchUrls];
      let deskJson: Record<string, unknown> | null = null;
      let lastStatus = 0;

      for (const apiUrl of candidateApis) {
        const apiSafety = validatePublicRemoteFetchUrl(apiUrl, {
          allowLocalDev: params.allowLocalDev,
        });
        if (!apiSafety.valid) continue;
        try {
          const res = await fetchWithTimeout(apiUrl, {
            method: 'GET',
            headers: {
              Accept: 'application/json',
              'User-Agent': 'VZConvert-ServerProbe/0.8 (+https://convert.vz.gay)',
            },
          });
          lastStatus = res.status;
          if (res.ok) {
            const parsed = (await res.json().catch(() => null)) as Record<string, unknown> | null;
            if (parsed && (parsed.document || parsed.id || parsed.title || parsed.sharing)) {
              deskJson = parsed;
              break;
            }
          }
        } catch {
          // try next candidate
        }
      }

      if (!deskJson) {
        return {
          url: params.rawUrl,
          ok: false,
          provider: 'vz_desk',
          providerLabel: resolved.providerLabel,
          fileName: resolved.inferredFileName,
          sourceExt: resolved.inferredExtension,
          category: 'vz_native',
          sizeBytes: null,
          maxAllowedMb: null,
          supportedTargets: [],
          defaultTargetExt: null,
          probedVia: 'vz_desk_api',
          error: `Dokumen VZ Desk (${resolved.vzDeskInfo.slug}) tidak ditemukan atau tidak publik (HTTP ${lastStatus || 404}).`,
        };
      }

      const dlp = evaluateVzDeskShareDlpPolicy(deskJson);
      const doc =
        deskJson.document && typeof deskJson.document === 'object'
          ? (deskJson.document as Record<string, unknown>)
          : deskJson;
      const rawType = String(
        doc.type || doc.docType || doc.appType || resolved.vzDeskInfo.hostSpec.appType || 'docs'
      )
        .toLowerCase()
        .trim();
      const nativeExt =
        VZ_DESK_APPTYPE_TO_EXT[rawType] || resolved.vzDeskInfo.hostSpec.nativeExt || 'vzdoc';
      const title = String(doc.title || resolved.vzDeskInfo.slug).trim() || resolved.vzDeskInfo.slug;
      const estSize = new TextEncoder().encode(JSON.stringify(doc)).byteLength;

      if (!dlp.allowed) {
        return {
          url: params.rawUrl,
          ok: false,
          provider: 'vz_desk',
          providerLabel: resolved.providerLabel,
          fileName: sanitizeShareFileName(`${title}.${nativeExt}`, nativeExt),
          sourceExt: nativeExt,
          category: 'vz_native',
          sizeBytes: estSize,
          maxAllowedMb: null,
          supportedTargets: [],
          defaultTargetExt: null,
          probedVia: 'vz_desk_api',
          vzDeskDlpMatrix: dlp.matrix,
          error: dlp.reasonId || 'Konversi diblokir oleh kebijakan 4-matriks izin privasi VZ Desk.',
        };
      }

      return buildValidatedResult({
        fileName: `${title}.${nativeExt}`,
        extCandidate: nativeExt,
        sizeBytes: estSize,
        probedVia: 'vz_desk_api',
        vzDeskDlpMatrix: dlp.matrix,
      });
    }

    // Path 2: VZ Files (`files.vz.gay/?f=<hash>`) — VikingFile `check-file` metadata API (no download!)
    if (resolved.provider === 'vz_files' && resolved.vzFilesInfo?.kind === 'viking_hash') {
      const hash = resolved.vzFilesInfo.hashOrKey;
      const checkUrl = resolved.vzFilesInfo.vikingCheckUrl || 'https://vikingfile.com/api/check-file';
      const checkSafety = validatePublicRemoteFetchUrl(checkUrl, {
        allowLocalDev: params.allowLocalDev,
      });
      if (checkSafety.valid && checkSafety.normalizedUrl) {
        try {
          const formBody = new URLSearchParams({ hash }).toString();
          const res = await fetchWithTimeout(checkSafety.normalizedUrl, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/x-www-form-urlencoded',
              Accept: 'application/json',
              'User-Agent': 'VZConvert-ServerProbe/0.8 (+https://convert.vz.gay)',
            },
            body: formBody,
          });
          if (res.ok) {
            const rawJson = await res.json().catch(() => null);
            const payload = (Array.isArray(rawJson) ? rawJson[0] : rawJson) as {
              exist?: boolean;
              exists?: boolean;
              name?: string;
              filename?: string;
              size?: number | string;
              error?: string;
            } | null;
            if (payload && (payload.exist === false || payload.exists === false)) {
              return {
                url: params.rawUrl,
                ok: false,
                provider: 'vz_files',
                providerLabel: resolved.providerLabel,
                fileName: null,
                sourceExt: null,
                category: null,
                sizeBytes: null,
                maxAllowedMb: null,
                supportedTargets: [],
                defaultTargetExt: null,
                probedVia: 'viking_api',
                error: `Berkas VZ Files (${hash}) tidak ditemukan atau telah kedaluwarsa.`,
              };
            }
            const detectedName = String(payload?.name || payload?.filename || '').trim();
            const detectedSize =
              payload?.size !== undefined && Number.isFinite(Number(payload.size))
                ? Number(payload.size)
                : null;
            if (detectedName) {
              return buildValidatedResult({
                fileName: detectedName,
                extCandidate: detectedName,
                sizeBytes: detectedSize,
                probedVia: 'viking_api',
              });
            }
          }
        } catch {
          // Fall through to HTTP Range/HEAD probe below
        }
      }
    }

    // Path 3: Pre-resolve JSON APIs (Yandex Disk, pCloud)
    const candidateFetchUrls: string[] = [resolved.resolvedFetchUrl, ...resolved.fallbackFetchUrls];
    if (resolved.requiresApiPreResolution === 'yandex_disk') {
      try {
        const apiRes = await fetchWithTimeout(resolved.resolvedFetchUrl, {
          method: 'GET',
          headers: { Accept: 'application/json' },
        });
        if (apiRes.ok) {
          const data = (await apiRes.json().catch(() => null)) as { href?: string } | null;
          if (data?.href) candidateFetchUrls.unshift(data.href);
        }
      } catch {
        // fall through
      }
    } else if (resolved.requiresApiPreResolution === 'pcloud') {
      try {
        const apiRes = await fetchWithTimeout(resolved.resolvedFetchUrl, {
          method: 'GET',
          headers: { Accept: 'application/json' },
        });
        if (apiRes.ok) {
          const data = (await apiRes.json().catch(() => null)) as {
            hosts?: string[];
            path?: string;
          } | null;
          if (Array.isArray(data?.hosts) && data.hosts[0] && data?.path) {
            candidateFetchUrls.unshift(`https://${data.hosts[0]}${data.path}`);
          }
        }
      } catch {
        // fall through
      }
    }

    // Path 4: Guarded HTTP Range (0-511 bytes) / HEAD probe with manual SSRF redirect-hop checks
    const maxRedirects = 5;
    let lastHttpStatus = 0;

    for (const startUrl of candidateFetchUrls) {
      let currentUrl = startUrl;
      let response: Response | null = null;
      let usedRange = true;

      for (let hop = 0; hop <= maxRedirects; hop++) {
        const hopSafety = validatePublicRemoteFetchUrl(currentUrl, {
          allowLocalDev: params.allowLocalDev,
        });
        if (!hopSafety.valid || !hopSafety.normalizedUrl) {
          return {
            url: params.rawUrl,
            ok: false,
            provider: resolved.provider,
            providerLabel: resolved.providerLabel,
            fileName: null,
            sourceExt: null,
            category: null,
            sizeBytes: null,
            maxAllowedMb: null,
            supportedTargets: [],
            defaultTargetExt: null,
            probedVia: 'error',
            error:
              hopSafety.reasonId ||
              `Pengalihan tautan (redirect #${hop}) diblokir karena mengarah ke alamat tidak aman.`,
          };
        }

        let res: Response;
        try {
          res = await fetchWithTimeout(hopSafety.normalizedUrl, {
            method: 'GET',
            redirect: 'manual',
            headers: {
              'User-Agent': 'VZConvert-ServerProbe/0.8 (+https://convert.vz.gay)',
              Accept: '*/*',
              Range: 'bytes=0-511',
            },
          });
        } catch {
          response = null;
          break;
        }

        if (res.status >= 300 && res.status < 400) {
          try {
            await res.body?.cancel();
          } catch {
            // ignore
          }
          const locationHeader = res.headers.get('location');
          if (!locationHeader || hop === maxRedirects) {
            response = null;
            break;
          }
          currentUrl = new URL(locationHeader, hopSafety.normalizedUrl).toString();
          continue;
        }

        if (res.status === 405 || res.status === 416) {
          try {
            await res.body?.cancel();
          } catch {
            // ignore
          }
          usedRange = false;
          try {
            res = await fetchWithTimeout(hopSafety.normalizedUrl, {
              method: 'HEAD',
              redirect: 'manual',
              headers: {
                'User-Agent': 'VZConvert-ServerProbe/0.8 (+https://convert.vz.gay)',
              },
            });
          } catch {
            response = null;
            break;
          }
        }

        response = res;
        lastHttpStatus = res.status;
        break;
      }

      if (!response || (!response.ok && response.status !== 206)) {
        try {
          await response?.body?.cancel();
        } catch {
          // ignore
        }
        continue;
      }

      // Read at most the first 512 bytes for magic-byte sniffing & malware guard, then cancel stream immediately
      let firstBytes = new Uint8Array(0);
      if (usedRange && response.body) {
        const reader = response.body.getReader();
        const chunks: Uint8Array[] = [];
        let collected = 0;
        try {
          while (collected < 512) {
            const { value, done } = await reader.read();
            if (done || !value) break;
            const piece = value instanceof Uint8Array ? value : new Uint8Array(value);
            const needed = Math.min(piece.byteLength, 512 - collected);
            chunks.push(piece.subarray(0, needed));
            collected += needed;
            if (collected >= 512) break;
          }
        } finally {
          try {
            await reader.cancel();
          } catch {
            // ignore
          }
        }
        if (collected > 0) {
          firstBytes = new Uint8Array(collected);
          let offset = 0;
          for (const c of chunks) {
            firstBytes.set(c, offset);
            offset += c.byteLength;
          }
        }
      } else {
        try {
          await response.body?.cancel();
        } catch {
          // ignore
        }
      }

      const contentDisposition = response.headers.get('content-disposition');
      const contentType = response.headers.get('content-type');
      const sizeBytes = parseTotalSizeFromHeaders(response.headers);
      const rawMime = String(contentType || '').split(';')[0].trim().toLowerCase();
      const cdName = extractFileNameFromContentDisposition(contentDisposition);

      // Guard against cloud storage / file-host SPA HTML pages masquerading as `.html` files
      const isCloudFileHost =
        resolved.provider === 'vz_files' ||
        resolved.provider === 'google_drive' ||
        resolved.provider === 'dropbox' ||
        resolved.provider === 'onedrive' ||
        resolved.provider === 'box' ||
        resolved.provider === 'nextcloud' ||
        resolved.provider === 'pcloud' ||
        resolved.provider === 'yandex_disk' ||
        resolved.provider === 'terabox' ||
        resolved.provider === 'sync_com';
      const explicitlyHtmlName = Boolean(
        (cdName && /\.html?$/i.test(cdName)) ||
          (resolved.inferredExtension && (resolved.inferredExtension === 'html' || resolved.inferredExtension === 'htm'))
      );
      if (isCloudFileHost && rawMime === 'text/html' && !explicitlyHtmlName) {
        continue;
      }

      const resolvedMeta = resolveFileNameAndExtensionFromResponse({
        resolvedTarget: resolved,
        finalUrl: currentUrl,
        contentDisposition,
        contentType,
      });

      let detectedExt = resolvedMeta.extension;
      let detectedFileName = resolvedMeta.fileName;

      // Sniff magic bytes when headers didn't yield a supported extension
      if ((!detectedExt || !isSupportedInputFormatExtension(detectedExt)) && firstBytes.byteLength > 0) {
        const sniffed = sniffExtensionFromMagicBytes(firstBytes);
        if (sniffed) {
          detectedExt = sniffed;
          const baseStem = detectedFileName.replace(/\.[^/.]+$/, '') || 'remote-file';
          detectedFileName = `${baseStem}.${sniffed}`;
        }
      }

      // Run magic-byte malware / HTML masquerade firewall on the first 512 bytes
      if (firstBytes.byteLength > 0 && detectedExt) {
        const magicCheck = inspectMagicBytesForMaliciousPayload(firstBytes, detectedExt);
        if (!magicCheck.safe) {
          // If the server returned an HTML preview page on the first URL, try fallback URL before failing
          if (
            magicCheck.detectedSignature === 'HTML_WEB_PAGE_INSTEAD_OF_FILE' &&
            candidateFetchUrls.length > 1 &&
            startUrl !== candidateFetchUrls[candidateFetchUrls.length - 1]
          ) {
            continue;
          }
          return {
            url: params.rawUrl,
            ok: false,
            provider: resolved.provider,
            providerLabel: resolved.providerLabel,
            fileName: detectedFileName,
            sourceExt: detectedExt,
            category: null,
            sizeBytes,
            maxAllowedMb: null,
            supportedTargets: [],
            defaultTargetExt: null,
            probedVia: usedRange ? 'http_range' : 'http_head',
            error: magicCheck.reasonId || 'Berkas berbahaya atau halaman HTML terdeteksi.',
          };
        }
      }

      if (detectedExt) {
        return buildValidatedResult({
          fileName: detectedFileName,
          extCandidate: detectedExt,
          sizeBytes,
          probedVia: usedRange ? 'http_range' : 'http_head',
        });
      }
    }

    // Fallback: if network probe could not determine headers but URL itself had a valid inferred extension
    if (resolved.inferredExtension) {
      return buildValidatedResult({
        fileName: resolved.inferredFileName,
        extCandidate: resolved.inferredExtension,
        sizeBytes: null,
        probedVia: 'url_inferred',
      });
    }

    return {
      url: params.rawUrl,
      ok: false,
      provider: resolved.provider,
      providerLabel: resolved.providerLabel,
      fileName: resolved.inferredFileName,
      sourceExt: null,
      category: null,
      sizeBytes: null,
      maxAllowedMb: null,
      supportedTargets: [],
      defaultTargetExt: null,
      probedVia: 'error',
      error:
        lastHttpStatus > 0
          ? `Server sumber (${resolved.providerLabel}) mengembalikan HTTP ${lastHttpStatus}. Pastikan tautan publik dan tidak memerlukan login.`
          : `Metadata berkas dari ${resolved.providerLabel} belum dapat dideteksi otomatis. Anda dapat memilih format sumber & tujuan secara manual.`,
    };
  } catch (err) {
    if (resolved.inferredExtension) {
      return buildValidatedResult({
        fileName: resolved.inferredFileName,
        extCandidate: resolved.inferredExtension,
        sizeBytes: null,
        probedVia: 'url_inferred',
      });
    }
    return {
      url: params.rawUrl,
      ok: false,
      provider: resolved.provider,
      providerLabel: resolved.providerLabel,
      fileName: resolved.inferredFileName,
      sourceExt: null,
      category: null,
      sizeBytes: null,
      maxAllowedMb: null,
      supportedTargets: [],
      defaultTargetExt: null,
      probedVia: 'error',
      error:
        err instanceof Error
          ? err.message
          : `Gagal memeriksa metadata tautan (${resolved.providerLabel}).`,
    };
  }
}

export interface NormalizedRemoteUrlConvertRequestItem {
  url: string;
  targetFormat: string | null;
  preferredSourceExt: string | null;
  options?: Record<string, unknown>;
}

/**
 * Normalizes both per-item (`items: [{ url, targetFormat, preferredSourceExt, options }]`)
 * and legacy batch (`urls: string[]`, `targetFormat`) request payloads for `POST /api/v1/convert/from-url`.
 */
export function normalizeUrlConversionItems(body: Record<string, unknown>): {
  urls: string[];
  perUrlSpec: Map<string, NormalizedRemoteUrlConvertRequestItem>;
} {
  const defaultTarget = body.targetFormat ? normalizeExtension(String(body.targetFormat)) : null;
  const defaultSource = body.preferredSourceExt
    ? normalizeExtension(String(body.preferredSourceExt))
    : null;
  const perUrlSpec = new Map<string, NormalizedRemoteUrlConvertRequestItem>();
  const urls: string[] = [];

  if (Array.isArray(body.items) && body.items.length > 0) {
    for (const rawItem of body.items) {
      if (!rawItem || typeof rawItem !== 'object') continue;
      const obj = rawItem as Record<string, unknown>;
      const url = String(obj.url || '').trim();
      if (!url) continue;
      urls.push(url);
      perUrlSpec.set(url, {
        url,
        targetFormat: obj.targetFormat
          ? normalizeExtension(String(obj.targetFormat))
          : defaultTarget,
        preferredSourceExt: obj.preferredSourceExt
          ? normalizeExtension(String(obj.preferredSourceExt))
          : defaultSource,
        options:
          obj.options && typeof obj.options === 'object'
            ? (obj.options as Record<string, unknown>)
            : undefined,
      });
    }
    return { urls, perUrlSpec };
  }

  const rawUrlsList = Array.isArray(body.urls)
    ? body.urls.map((u) => String(u || '').trim()).filter(Boolean)
    : typeof body.urls === 'string'
      ? body.urls
          .split(/\r?\n/)
          .map((u) => u.trim())
          .filter((u) => u && !u.startsWith('#'))
      : typeof body.url === 'string' && body.url.trim()
        ? [body.url.trim()]
        : [];

  for (const url of rawUrlsList) {
    urls.push(url);
    perUrlSpec.set(url, {
      url,
      targetFormat: defaultTarget,
      preferredSourceExt: defaultSource,
      options:
        body.options && typeof body.options === 'object'
          ? (body.options as Record<string, unknown>)
          : undefined,
    });
  }

  return { urls, perUrlSpec };
}

