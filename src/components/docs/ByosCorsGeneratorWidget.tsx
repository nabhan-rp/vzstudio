import React, { useMemo, useState } from 'react';
import { Check, CheckCircle2, Copy, ShieldAlert, ShieldCheck } from 'lucide-react';
import type { Language } from '../../types/converter';
import {
  generateCorsSnippet,
  type CorsGeneratorMode,
  type CorsProxyTarget,
} from '../../utils/byosDocsSeoAndGenerator';
import { validateByosEndpoint } from '../../utils/byosStorageEngine';

interface ByosCorsGeneratorWidgetProps {
  lang: Language;
  defaultMode?: CorsGeneratorMode;
  defaultTarget?: CorsProxyTarget;
}

const TARGET_OPTIONS: Array<{ id: CorsProxyTarget; label: string; modes: CorsGeneratorMode[] }> = [
  { id: 'cloudflare', label: 'Cloudflare Rule', modes: ['nextcloud', 's3'] },
  { id: 'nginx', label: 'Nginx', modes: ['nextcloud', 's3'] },
  { id: 'caddy', label: 'Caddy', modes: ['nextcloud', 's3'] },
  { id: 'apache', label: 'Apache', modes: ['nextcloud', 's3'] },
  { id: 's3-json', label: 'S3 / R2 / MinIO JSON', modes: ['s3', 'nextcloud'] },
];

export const ByosCorsGeneratorWidget: React.FC<ByosCorsGeneratorWidgetProps> = ({
  lang,
  defaultMode = 'nextcloud',
  defaultTarget = 'cloudflare',
}) => {
  const isId = lang === 'id';
  const [mode, setMode] = useState<CorsGeneratorMode>(defaultMode);
  const [target, setTarget] = useState<CorsProxyTarget>(defaultTarget);
  const [domainInput, setDomainInput] = useState(
    defaultMode === 's3' ? 's3.domainanda.com' : 'cloud.domainanda.com'
  );
  const [bucketInput, setBucketInput] = useState('vz-studio-projects');
  const [webdavPathInput, setWebdavPathInput] = useState('/remote.php/dav/');
  const [copied, setCopied] = useState(false);

  // Instant Anti-SSRF Endpoint Validator state
  const [testEndpoint, setTestEndpoint] = useState('');

  const generated = useMemo(
    () =>
      generateCorsSnippet({
        mode,
        target,
        domain: domainInput,
        bucketName: bucketInput,
        webdavPath: webdavPathInput,
      }),
    [mode, target, domainInput, bucketInput, webdavPathInput]
  );

  const validationResult = useMemo(() => {
    if (!testEndpoint.trim()) return null;
    return validateByosEndpoint(mode === 'nextcloud' ? 'nextcloud' : 's3-compatible', testEndpoint);
  }, [mode, testEndpoint]);

  const handleModeChange = (nextMode: CorsGeneratorMode) => {
    setMode(nextMode);
    if (nextMode === 's3') {
      if (domainInput === 'cloud.domainanda.com') setDomainInput('s3.domainanda.com');
      if (target === 'cloudflare' || target === 'apache') setTarget('s3-json');
    } else {
      if (domainInput === 's3.domainanda.com') setDomainInput('cloud.domainanda.com');
      if (target === 's3-json') setTarget('cloudflare');
    }
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(generated.code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div
      data-testid="byos-cors-generator"
      className="rounded-xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#11141B] overflow-hidden"
    >
      {/* Top configuration controls */}
      <div className="p-4 sm:p-5 border-b border-slate-200 dark:border-[#232732] space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
              {isId ? 'Generator Konfigurasi CORS Interaktif' : 'Interactive CORS Configuration Generator'}
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              {isId
                ? 'Sesuaikan domain atau bucket Anda lalu salin konfigurasi langsung ke proxy/bucket.'
                : 'Customize your domain or bucket and copy the generated rules into your proxy or bucket.'}
            </p>
          </div>

          <div
            role="tablist"
            aria-label={isId ? 'Jenis penyimpanan' : 'Storage type'}
            className="inline-flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-[#181D27] self-start sm:self-auto"
          >
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'nextcloud'}
              onClick={() => handleModeChange('nextcloud')}
              className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                mode === 'nextcloud'
                  ? 'bg-white dark:bg-[#242B3A] text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              Nextcloud / WebDAV
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 's3'}
              onClick={() => handleModeChange('s3')}
              className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                mode === 's3'
                  ? 'bg-white dark:bg-[#242B3A] text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              S3 / R2 / MinIO
            </button>
          </div>
        </div>

        {/* Inputs */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label
              htmlFor="cors-gen-domain"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
            >
              {isId ? 'Domain Server Anda (HTTPS)' : 'Your Server Domain (HTTPS)'}
            </label>
            <input
              id="cors-gen-domain"
              type="text"
              value={domainInput}
              onChange={(e) => setDomainInput(e.target.value)}
              placeholder={mode === 'nextcloud' ? 'cloud.domainanda.com' : 's3.domainanda.com'}
              className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-[#2A303E] bg-slate-50 dark:bg-[#0B0D11] text-xs font-mono text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#2563EB]/40"
            />
          </div>

          {target === 's3-json' ? (
            <div>
              <label
                htmlFor="cors-gen-bucket"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
              >
                {isId ? 'Nama Bucket S3 / R2' : 'S3 / R2 Bucket Name'}
              </label>
              <input
                id="cors-gen-bucket"
                type="text"
                value={bucketInput}
                onChange={(e) => setBucketInput(e.target.value)}
                placeholder="vz-studio-projects"
                className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-[#2A303E] bg-slate-50 dark:bg-[#0B0D11] text-xs font-mono text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#2563EB]/40"
              />
            </div>
          ) : mode === 'nextcloud' ? (
            <div>
              <label
                htmlFor="cors-gen-path"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
              >
                {isId ? 'Path WebDAV' : 'WebDAV Path'}
              </label>
              <input
                id="cors-gen-path"
                type="text"
                value={webdavPathInput}
                onChange={(e) => setWebdavPathInput(e.target.value)}
                placeholder="/remote.php/dav/"
                className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-[#2A303E] bg-slate-50 dark:bg-[#0B0D11] text-xs font-mono text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#2563EB]/40"
              />
            </div>
          ) : (
            <div className="flex flex-col justify-end">
              <p className="text-xs text-slate-500 dark:text-slate-400 pb-2">
                {isId ? 'Origin diizinkan:' : 'Allowed origin:'}{' '}
                <code className="font-mono text-slate-800 dark:text-slate-200">https://studio.vz.gay</code>
              </p>
            </div>
          )}
        </div>

        {/* Target Proxy / Format Tabs */}
        <div
          role="tablist"
          aria-label={isId ? 'Format server atau proxy' : 'Server or proxy format'}
          className="flex flex-wrap items-center gap-1.5"
        >
          {TARGET_OPTIONS.map((opt) => {
            const active = target === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setTarget(opt.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors whitespace-nowrap cursor-pointer ${
                  active
                    ? 'border-[#2563EB] bg-blue-50/70 dark:bg-blue-500/15 text-[#2563EB] dark:text-blue-400'
                    : 'border-slate-200 dark:border-[#262B38] text-slate-600 dark:text-slate-300 hover:border-slate-300 dark:hover:border-[#363E52]'
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Generated Code Block */}
      <div className="bg-[#0F131B] text-slate-100">
        <div className="px-4 py-2.5 border-b border-slate-800/80 flex items-center justify-between gap-3">
          <span className="font-mono text-xs text-slate-400 truncate">{generated.filename}</span>
          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-100 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {copied ? (
              <>
                <Check className="w-3.5 h-3.5 text-emerald-400" />
                <span>{isId ? 'Tersalin' : 'Copied'}</span>
              </>
            ) : (
              <>
                <Copy className="w-3.5 h-3.5 text-slate-300" />
                <span>{isId ? 'Salin Snippet' : 'Copy Snippet'}</span>
              </>
            )}
          </button>
        </div>
        <pre className="p-4 text-xs font-mono leading-relaxed overflow-x-auto text-slate-200">
          <code>{generated.code}</code>
        </pre>
      </div>

      {/* Built-in Anti-SSRF Endpoint Validator */}
      <div className="p-4 sm:p-5 border-t border-slate-200 dark:border-[#232732] bg-slate-50/70 dark:bg-[#0D1017] space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label
            htmlFor="cors-validator-url"
            className="text-xs font-semibold text-slate-800 dark:text-slate-200"
          >
            {isId ? 'Uji Keamanan URL Endpoint (Anti-SSRF)' : 'Test Endpoint URL Security (Anti-SSRF)'}
          </label>
          <div className="flex items-center gap-2 text-[11px]">
            <button
              type="button"
              onClick={() =>
                setTestEndpoint(
                  mode === 'nextcloud'
                    ? `https://${generated.sanitizedDomain}/remote.php/dav/files/username/`
                    : `https://${generated.sanitizedDomain}/${generated.sanitizedBucket}`
                )
              }
              className="text-[#2563EB] dark:text-blue-400 hover:underline cursor-pointer"
            >
              {isId ? 'Coba contoh valid' : 'Try valid sample'}
            </button>
            <span aria-hidden="true" className="text-slate-400">·</span>
            <button
              type="button"
              onClick={() => setTestEndpoint('http://192.168.1.10/remote.php/dav/')}
              className="text-slate-500 dark:text-slate-400 hover:underline cursor-pointer"
            >
              {isId ? 'Coba IP lokal (ditolak)' : 'Try local IP (blocked)'}
            </button>
          </div>
        </div>

        <input
          id="cors-validator-url"
          type="text"
          value={testEndpoint}
          onChange={(e) => setTestEndpoint(e.target.value)}
          placeholder={
            mode === 'nextcloud'
              ? 'https://cloud.domainanda.com/remote.php/dav/files/user/'
              : 'https://s3.domainanda.com/vz-studio-projects'
          }
          className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-[#2A303E] bg-white dark:bg-[#11141B] text-xs font-mono text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#2563EB]/40"
        />

        {validationResult && (
          <div
            role="status"
            className={`flex items-start gap-2 rounded-lg border px-3 py-2 text-xs ${
              validationResult.valid
                ? 'border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/70 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-300'
                : 'border-red-200 dark:border-red-900/60 bg-red-50/70 dark:bg-red-950/30 text-red-800 dark:text-red-300'
            }`}
          >
            {validationResult.valid ? (
              <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600 dark:text-emerald-400" />
            ) : (
              <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5 text-red-600 dark:text-red-400" />
            )}
            <div className="min-w-0">
              {validationResult.valid ? (
                <span>
                  {isId ? 'Lolos validasi keamanan HTTPS:' : 'Passed HTTPS security validation:'}{' '}
                  <code className="font-mono break-all">{validationResult.normalizedEndpoint}</code>
                </span>
              ) : (
                <span>{validationResult.error}</span>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
