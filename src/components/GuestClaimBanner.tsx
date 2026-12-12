import React from 'react';
import { ArrowRightLeft, Loader2, ShieldAlert, Trash2 } from 'lucide-react';
import type { Language, PendingGuestClaimSummary } from '../types/converter';

interface GuestClaimBannerProps {
  lang: Language;
  pending: PendingGuestClaimSummary;
  accountLabel: string;
  busyAction: 'claim' | 'discard' | null;
  error: string | null;
  onClaim: () => Promise<void>;
  onDiscard: () => Promise<void>;
}

export const GuestClaimBanner: React.FC<GuestClaimBannerProps> = ({
  lang,
  pending,
  accountLabel,
  busyAction,
  error,
  onClaim,
  onDiscard,
}) => {
  if (!pending || pending.count <= 0) return null;

  const isBusy = busyAction !== null;
  const samplePreview =
    pending.sampleFileNames.length > 0
      ? pending.sampleFileNames.join(', ') +
        (pending.count > pending.sampleFileNames.length
          ? lang === 'id'
            ? ` (+${pending.count - pending.sampleFileNames.length} lainnya)`
            : ` (+${pending.count - pending.sampleFileNames.length} more)`
          : '')
      : null;

  return (
    <section
      role="region"
      aria-label={lang === 'id' ? 'Konfirmasi pemindahan riwayat tamu' : 'Confirm guest history transfer'}
      data-testid="guest-claim-banner"
      className="mb-6 rounded-xl border border-blue-200 dark:border-blue-500/30 bg-blue-50/70 dark:bg-[#131824] p-4 flex flex-col md:flex-row md:items-center justify-between gap-4"
    >
      <div className="space-y-1 min-w-0">
        <div className="inline-flex items-center gap-1.5 font-mono text-[11px] font-semibold uppercase tracking-wide text-[#2563EB] dark:text-blue-400">
          <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
          <span>
            {lang === 'id' ? 'Riwayat Tamu Sebelum Masuk' : 'Guest History Before Sign-In'}
          </span>
        </div>

        <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
          {lang === 'id' ? (
            <>
              Ditemukan <span className="font-mono tabular-nums font-semibold">{pending.count}</span> riwayat konversi
              dari sesi tamu browser ini. Pindahkan ke <span className="font-semibold">{accountLabel}</span>?
            </>
          ) : (
            <>
              Found <span className="font-mono tabular-nums font-semibold">{pending.count}</span> conversion{' '}
              {pending.count === 1 ? 'record' : 'records'} from this browser&apos;s guest session. Move to{' '}
              <span className="font-semibold">{accountLabel}</span>?
            </>
          )}
        </p>

        {samplePreview ? (
          <p className="text-xs text-slate-600 dark:text-slate-400 truncate" title={samplePreview}>
            {lang === 'id' ? 'Berkas: ' : 'Files: '}
            <span className="font-mono">{samplePreview}</span>
          </p>
        ) : null}

        {error ? (
          <p role="alert" className="text-xs text-red-600 dark:text-red-400 pt-0.5">
            {error}
          </p>
        ) : null}
      </div>

      <div className="flex flex-wrap sm:flex-nowrap items-center gap-2 shrink-0">
        <button
          type="button"
          disabled={isBusy}
          onClick={() => {
            void onClaim();
          }}
          data-testid="guest-claim-accept"
          className="inline-flex items-center justify-center gap-1.5 h-9 px-3.5 rounded-lg bg-[#2563EB] hover:bg-blue-700 text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap disabled:opacity-60"
        >
          {busyAction === 'claim' ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
          ) : (
            <ArrowRightLeft className="w-3.5 h-3.5 shrink-0" />
          )}
          <span>{lang === 'id' ? 'Pindahkan ke Akun Ini' : 'Move to This Account'}</span>
        </button>

        <button
          type="button"
          disabled={isBusy}
          onClick={() => {
            void onDiscard();
          }}
          data-testid="guest-claim-discard"
          className="inline-flex items-center justify-center gap-1.5 h-9 px-3.5 rounded-lg border border-slate-200 dark:border-[#2A303E] bg-white dark:bg-[#13161C] text-slate-700 dark:text-slate-200 hover:bg-red-50 dark:hover:bg-red-500/10 hover:text-red-700 dark:hover:text-red-300 hover:border-red-200 dark:hover:border-red-500/30 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap disabled:opacity-60"
        >
          {busyAction === 'discard' ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
          ) : (
            <Trash2 className="w-3.5 h-3.5 shrink-0" />
          )}
          <span>{lang === 'id' ? 'Hapus Riwayat Tamu' : 'Discard Guest History'}</span>
        </button>
      </div>
    </section>
  );
};
