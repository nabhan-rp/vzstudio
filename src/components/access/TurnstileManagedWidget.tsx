/**
 * Cloudflare Turnstile Managed Widget (Official Explicit Render + Single-Use Reset Contract)
 *
 * - Client Site Key sourced from `nabhan-rp/vzsupport` (`0x4AAAAAAGWaOorjmzmCqhEP`)
 *   with optional `VITE_TURNSTILE_SITE_KEY` override.
 * - Automatically bypassed (renders nothing) in local, sandbox, preview, or offline PWA environments.
 * - In production (`*.vz.gay`):
 *   - Supports `'managed_auto'` (`appearance: 'interaction-only'`) for seamless non-intrusive checks
 *   - Supports `'managed_explicit'` (`appearance: 'always'`) before heavy AI/upload/export actions
 *   - Retains its own `widgetId` and resets the single-use token whenever `resetTrigger` increments.
 */
import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, RefreshCw, ShieldCheck } from 'lucide-react';
import type { Language } from '../../types/converter';
import {
  isProductionAccessEnforced,
  VZ_DEFAULT_TURNSTILE_SITE_KEY,
  type TurnstilePromptMode,
} from '../../utils/accessPolicy';
import { useOnlineStatus } from '../../utils/usePWAInstall';

declare global {
  interface Window {
    turnstile?: {
      render: (
        container: HTMLElement,
        options: {
          sitekey: string;
          action?: string;
          theme?: 'light' | 'dark' | 'auto';
          appearance?: 'always' | 'execute' | 'interaction-only';
          size?: 'normal' | 'flexible' | 'compact';
          callback?: (token: string) => void;
          'expired-callback'?: () => void;
          'error-callback'?: (code?: string) => void;
        }
      ) => string;
      reset: (widgetId?: string) => void;
      remove: (widgetId?: string) => void;
    };
  }
}

const TURNSTILE_SCRIPT_ID = 'vz-cf-turnstile-script';
const TURNSTILE_SCRIPT_SRC = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';

let scriptLoadPromise: Promise<void> | null = null;

function ensureTurnstileScriptLoaded(): Promise<void> {
  if (typeof window === 'undefined') return Promise.resolve();
  if (window.turnstile) return Promise.resolve();
  if (scriptLoadPromise) return scriptLoadPromise;

  scriptLoadPromise = new Promise<void>((resolve, reject) => {
    const existing = document.getElementById(TURNSTILE_SCRIPT_ID) as HTMLScriptElement | null;
    if (existing) {
      if (window.turnstile) {
        resolve();
        return;
      }
      existing.addEventListener('load', () => resolve(), { once: true });
      existing.addEventListener('error', () => reject(new Error('turnstile-load-failed')), { once: true });
      return;
    }

    const script = document.createElement('script');
    script.id = TURNSTILE_SCRIPT_ID;
    script.src = TURNSTILE_SCRIPT_SRC;
    script.async = true;
    script.defer = true;
    script.onload = () => resolve();
    script.onerror = () => {
      scriptLoadPromise = null;
      reject(new Error('turnstile-load-failed'));
    };
    document.head.appendChild(script);
  });

  return scriptLoadPromise;
}

export function resolveClientTurnstileSiteKey(): string {
  const fromEnv =
    typeof import.meta !== 'undefined' &&
    import.meta.env &&
    typeof import.meta.env.VITE_TURNSTILE_SITE_KEY === 'string'
      ? import.meta.env.VITE_TURNSTILE_SITE_KEY.trim()
      : '';
  return fromEnv || VZ_DEFAULT_TURNSTILE_SITE_KEY;
}

interface TurnstileManagedWidgetProps {
  action: string;
  mode: TurnstilePromptMode;
  lang: Language;
  resetTrigger?: number;
  onTokenChange: (token: string | null) => void;
  compact?: boolean;
}

export const TurnstileManagedWidget: React.FC<TurnstileManagedWidgetProps> = ({
  action,
  mode,
  lang,
  resetTrigger = 0,
  onTokenChange,
  compact = false,
}) => {
  const isId = lang === 'id';
  const isOnline = useOnlineStatus();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const widgetIdRef = useRef<string | null>(null);
  const onTokenRef = useRef(onTokenChange);
  onTokenRef.current = onTokenChange;

  const hostname = typeof window !== 'undefined' ? window.location.hostname : '';
  const shouldRender = mode !== 'none' && isOnline && isProductionAccessEnforced(hostname);

  const [status, setStatus] = useState<'loading' | 'ready' | 'verified' | 'expired' | 'error'>('loading');
  const [retryCounter, setRetryCounter] = useState(0);

  useEffect(() => {
    if (!shouldRender) {
      onTokenRef.current(null);
      return;
    }

    let cancelled = false;
    setStatus('loading');

    ensureTurnstileScriptLoaded()
      .then(() => {
        if (cancelled || !containerRef.current || !window.turnstile) return;
        const isDark = document.documentElement.classList.contains('dark');
        const widgetId = window.turnstile.render(containerRef.current, {
          sitekey: resolveClientTurnstileSiteKey(),
          action,
          theme: isDark ? 'dark' : 'light',
          appearance: mode === 'managed_auto' ? 'interaction-only' : 'always',
          size: compact ? 'compact' : 'flexible',
          callback: (token: string) => {
            if (cancelled) return;
            onTokenRef.current(token);
            setStatus('verified');
          },
          'expired-callback': () => {
            if (cancelled) return;
            onTokenRef.current(null);
            setStatus('expired');
          },
          'error-callback': () => {
            if (cancelled) return;
            onTokenRef.current(null);
            setStatus('error');
          },
        });
        widgetIdRef.current = widgetId;
        setStatus('ready');
      })
      .catch(() => {
        if (cancelled) return;
        onTokenRef.current(null);
        setStatus('error');
      });

    return () => {
      cancelled = true;
      onTokenRef.current(null);
      if (widgetIdRef.current && window.turnstile) {
        try {
          window.turnstile.remove(widgetIdRef.current);
        } catch {
          // ignore unmount error
        }
        widgetIdRef.current = null;
      }
    };
  }, [action, compact, mode, retryCounter, shouldRender]);

  // Reset single-use token after submission attempt
  useEffect(() => {
    if (!shouldRender || resetTrigger === 0) return;
    onTokenRef.current(null);
    if (widgetIdRef.current && window.turnstile) {
      try {
        window.turnstile.reset(widgetIdRef.current);
        setStatus('ready');
      } catch {
        setRetryCounter((c) => c + 1);
      }
    }
  }, [resetTrigger, shouldRender]);

  if (!shouldRender) {
    return null;
  }

  const handleRetry = () => {
    onTokenRef.current(null);
    if (widgetIdRef.current && window.turnstile) {
      try {
        window.turnstile.reset(widgetIdRef.current);
        setStatus('ready');
        return;
      } catch {
        // remount fallback
      }
    }
    setRetryCounter((c) => c + 1);
  };

  return (
    <div className="rounded-xl border border-slate-200 dark:border-[#232732] bg-slate-50/80 dark:bg-[#0D1016] p-3 space-y-2 max-w-full overflow-x-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-1.5 font-medium text-slate-700 dark:text-slate-200">
          {status === 'verified' ? (
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
          ) : status === 'error' || status === 'expired' ? (
            <AlertTriangle className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
          ) : (
            <ShieldCheck className="w-3.5 h-3.5 text-[#2563EB] dark:text-blue-400 shrink-0" />
          )}
          <span>
            {status === 'verified'
              ? isId
                ? 'Verifikasi keamanan selesai'
                : 'Security check complete'
              : status === 'expired'
                ? isId
                  ? 'Verifikasi kedaluwarsa — muat ulang untuk melanjutkan'
                  : 'Verification expired — reload to continue'
                : status === 'error'
                  ? isId
                    ? 'Verifikasi keamanan perlu dimuat ulang'
                    : 'Security check needs reload'
                  : isId
                    ? 'Verifikasi keamanan otomatis'
                    : 'Automatic security check'}
          </span>
        </div>

        {(status === 'expired' || status === 'error') && (
          <button
            type="button"
            onClick={handleRetry}
            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-[#2563EB] dark:text-blue-400 bg-blue-50 dark:bg-blue-500/10 hover:bg-blue-100 dark:hover:bg-blue-500/20 rounded-md transition-colors cursor-pointer"
          >
            <RefreshCw className="w-3 h-3" />
            <span>{isId ? 'Muat Ulang' : 'Reload'}</span>
          </button>
        )}
      </div>

      <div ref={containerRef} className="w-full max-w-full min-h-[65px] flex items-center" aria-live="polite" />
    </div>
  );
};
