import React, { useEffect, useState } from 'react';
import { Clock, Cpu, ShieldCheck, Users } from 'lucide-react';
import type {
  ContainerPoolSnapshot,
  JobQueueTelemetry,
  Language,
} from '../types/converter';
import { formatEtaLabel } from '../utils/containerPoolScheduler';

interface LiveQueueStatusCardProps {
  lang: Language;
  telemetry?: JobQueueTelemetry;
  poolSnapshot?: ContainerPoolSnapshot;
  isAuthenticated: boolean;
  onOpenAuthModal: () => void;
}

export const LiveQueueStatusCard: React.FC<LiveQueueStatusCardProps> = ({
  lang,
  telemetry,
  isAuthenticated,
  onOpenAuthModal,
}) => {
  const [displayEtaSec, setDisplayEtaSec] = useState<number>(telemetry?.etaSeconds ?? 0);

  useEffect(() => {
    setDisplayEtaSec(telemetry?.etaSeconds ?? 0);
  }, [telemetry?.etaSeconds, telemetry?.updatedAt]);

  useEffect(() => {
    if (!telemetry || telemetry.status === 'completed' || telemetry.status === 'failed') return;
    if (displayEtaSec <= 0) return;
    const timer = window.setInterval(() => {
      setDisplayEtaSec((prev) => (prev > 1 ? prev - 1 : 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [telemetry, displayEtaSec]);

  if (!telemetry) {
    return (
      <div
        data-testid="live-queue-status-card"
        className="rounded-lg border border-slate-200 dark:border-[#232732] bg-slate-50/80 dark:bg-[#0F1218] p-3 text-xs text-slate-600 dark:text-slate-300 flex items-center justify-between gap-2"
      >
        <span className="inline-flex items-center gap-2 font-medium">
          <Clock className="w-3.5 h-3.5 text-[#2563EB] dark:text-blue-400 shrink-0" />
          <span>
            {lang === 'id'
              ? 'Menyiapkan antrean pemrosesan berkas Anda...'
              : 'Preparing processing queue for your file...'}
          </span>
        </span>
      </div>
    );
  }

  const isQueued = telemetry.status === 'queued';
  const isProcessing = telemetry.status === 'processing';
  const isSsoPriority = telemetry.priorityTier === 'sso_priority' || isAuthenticated;

  return (
    <div
      data-testid="live-queue-status-card"
      data-queue-state={telemetry.status}
      className="rounded-lg border border-slate-200 dark:border-[#232732] bg-slate-50/80 dark:bg-[#0F1218] p-3 space-y-2"
    >
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 min-w-0">
          {isQueued ? (
            <>
              <Clock className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
              <span className="font-mono tabular-nums text-xs font-semibold text-slate-900 dark:text-slate-100">
                {lang === 'id'
                  ? `Dalam antrean · Posisi #${telemetry.queuePosition ?? 1} dari ${Math.max(1, telemetry.totalWaitingInPool)}`
                  : `In queue · Position #${telemetry.queuePosition ?? 1} of ${Math.max(1, telemetry.totalWaitingInPool)}`}
              </span>
            </>
          ) : isProcessing ? (
            <>
              <Cpu className="w-3.5 h-3.5 text-[#2563EB] dark:text-blue-400 shrink-0" />
              <span className="font-mono tabular-nums text-xs font-semibold text-[#2563EB] dark:text-blue-400">
                {lang === 'id'
                  ? 'Sedang diproses · Mengonversi berkas Anda'
                  : 'Processing · Converting your file'}
              </span>
            </>
          ) : null}
        </div>

        <div className="flex items-center gap-2 shrink-0 font-mono tabular-nums text-xs">
          <span className="text-slate-500 dark:text-slate-400">
            {lang === 'id' ? 'Estimasi selesai:' : 'Estimated time:'}
          </span>
          <span className="font-semibold text-slate-900 dark:text-slate-100">
            {formatEtaLabel(displayEtaSec, lang)}
          </span>
        </div>
      </div>

      <div className="pt-1.5 border-t border-slate-200/80 dark:border-[#1E2330] flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-[11px]">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          {isSsoPriority ? (
            <span className="inline-flex items-center gap-1.5 font-medium text-emerald-700 dark:text-emerald-400">
              <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
              <span>
                {lang === 'id'
                  ? 'Jalur Prioritas Akun VZ aktif'
                  : 'VZ Account Priority Lane active'}
              </span>
            </span>
          ) : (
            <>
              <span className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-300">
                <Users className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                <span>
                  {lang === 'id' ? 'Antrean Reguler' : 'Standard Queue'}
                </span>
              </span>
              <span className="text-slate-300 dark:text-slate-600">·</span>
              <button
                type="button"
                onClick={onOpenAuthModal}
                className="font-medium text-[#2563EB] dark:text-blue-400 hover:underline cursor-pointer"
              >
                {lang === 'id'
                  ? 'Masuk Akun VZ untuk Jalur Prioritas'
                  : 'Sign in with VZ Account for Priority Lane'}
              </button>
            </>
          )}
        </div>

        <span className="text-slate-500 dark:text-slate-400">
          {lang === 'id'
            ? 'Hasil konversi otomatis dihapus dari server maksimal 3 jam.'
            : 'Converted files are automatically deleted after 3 hours.'}
        </span>
      </div>
    </div>
  );
};

