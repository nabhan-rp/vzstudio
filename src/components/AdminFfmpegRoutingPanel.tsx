import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Loader2,
  RefreshCw,
  RotateCcw,
  Server,
  ShieldAlert,
  Zap,
} from 'lucide-react';
import type {
  ContainerPoolKey,
  FfmpegEngineTarget,
  FfmpegRoutingMode,
  FfmpegRoutingStateSnapshot,
  Language,
} from '../types/converter';
import {
  FFMPEG_ROUTING_MODE_META,
  VALID_FFMPEG_ROUTING_MODES,
} from '../utils/ffmpegRouter';
import { formatGiBFromBytes } from '../utils/hybridQuotaGuard';

interface AdminFfmpegRoutingPanelProps {
  lang: Language;
  authBearerToken: string | null;
  adminEmail: string | null;
}

export const AdminFfmpegRoutingPanel: React.FC<AdminFfmpegRoutingPanelProps> = ({
  lang,
  authBearerToken,
  adminEmail,
}) => {
  const [snapshot, setSnapshot] = useState<FfmpegRoutingStateSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  const authHeaders = useCallback((): Record<string, string> => {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (authBearerToken) {
      headers.Authorization = `Bearer ${authBearerToken}`;
    }
    return headers;
  }, [authBearerToken]);

  const fetchRouting = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/v1/admin/ffmpeg-routing', {
        headers: authHeaders(),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        routing?: FfmpegRoutingStateSnapshot;
        error?: string;
      };
      if (!res.ok || !json.routing) {
        setFeedback({
          kind: 'error',
          text: json.error || `HTTP ${res.status}`,
        });
        return;
      }
      setSnapshot(json.routing);
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Gagal memuat status routing FFmpeg',
      });
    } finally {
      setLoading(false);
    }
  }, [authHeaders]);

  useEffect(() => {
    fetchRouting();
  }, [fetchRouting]);

  const handleSelectMode = async (mode: FfmpegRoutingMode) => {
    setBusyAction(`mode:${mode}`);
    setFeedback(null);
    try {
      const res = await fetch('/api/v1/admin/ffmpeg-routing', {
        method: 'PUT',
        headers: authHeaders(),
        body: JSON.stringify({ mode }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        routing?: FfmpegRoutingStateSnapshot;
        error?: string;
      };
      if (!res.ok || !json.routing) {
        setFeedback({ kind: 'error', text: json.error || `Gagal memperbarui mode (HTTP ${res.status})` });
        return;
      }
      setSnapshot(json.routing);
      setFeedback({
        kind: 'ok',
        text:
          lang === 'id'
            ? `Mode routing FFmpeg diubah ke ${mode}.`
            : `FFmpeg routing mode switched to ${mode}.`,
      });
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Permintaan gagal',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleResetCircuit = async (target: FfmpegEngineTarget | 'all') => {
    setBusyAction(`reset:${target}`);
    setFeedback(null);
    try {
      const res = await fetch('/api/v1/admin/ffmpeg-routing/reset', {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({ target }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        routing?: FfmpegRoutingStateSnapshot;
        error?: string;
      };
      if (!res.ok || !json.routing) {
        setFeedback({ kind: 'error', text: json.error || `Gagal reset circuit breaker (HTTP ${res.status})` });
        return;
      }
      setSnapshot(json.routing);
      setFeedback({
        kind: 'ok',
        text:
          lang === 'id'
            ? 'Circuit breaker telah di-reset. Semua engine kembali berstatus Healthy.'
            : 'Circuit breaker reset. All engines returned to Healthy status.',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleSimulateFailover = async (failEngine: FfmpegEngineTarget) => {
    setBusyAction(`sim:${failEngine}`);
    setFeedback(null);
    try {
      const res = await fetch('/api/v1/admin/ffmpeg-routing/simulate-failover', {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({ failEngine }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        routing?: FfmpegRoutingStateSnapshot;
        outcome?: { ok?: boolean; engineUsed: FfmpegEngineTarget | null; didFailover: boolean; error?: string };
        error?: string;
      };
      if (json.routing) {
        setSnapshot(json.routing);
      }
      if (json.outcome?.didFailover && json.outcome.engineUsed) {
        setFeedback({
          kind: 'ok',
          text:
            lang === 'id'
              ? `Uji Failover berhasil: ${failEngine} masuk cooldown 5 menit (300 detik) dan job langsung beralih instan ke ${json.outcome.engineUsed}.`
              : `Failover test succeeded: ${failEngine} entered 5m (300s) cooldown and job switched instantly to ${json.outcome.engineUsed}.`,
        });
      } else if (json.outcome?.ok && json.outcome.engineUsed) {
        setFeedback({
          kind: 'ok',
          text:
            lang === 'id'
              ? `Job dry-run langsung dieksekusi oleh ${json.outcome.engineUsed} sesuai mode aktif.`
              : `Dry-run job executed directly on ${json.outcome.engineUsed} per active mode.`,
        });
      } else {
        setFeedback({
          kind: 'error',
          text:
            json.outcome?.error ||
            json.error ||
            (lang === 'id'
              ? 'Mode single-engine tidak memiliki cadangan fallback saat engine tersebut gagal.'
              : 'Single-engine mode has no backup fallback target when that engine fails.'),
        });
      }
    } finally {
      setBusyAction(null);
    }
  };

  return (
    <section
      aria-label={lang === 'id' ? 'Kontrol Admin Routing Hybrid FFmpeg' : 'Admin Hybrid FFmpeg Routing Control'}
      className="rounded-xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#13161C] overflow-hidden"
    >
      <div className="px-5 py-4 border-b border-slate-200 dark:border-[#232732] flex flex-wrap items-center justify-between gap-3 bg-slate-50/80 dark:bg-[#0F1218]">
        <div className="space-y-0.5">
          <div className="flex items-center gap-2 text-xs font-mono text-[#2563EB] dark:text-blue-400">
            <Server className="w-3.5 h-3.5" />
            <span>
              {lang === 'id' ? 'KHUSUS OPERATOR ADMIN' : 'OPERATOR ADMIN ONLY'} · {adminEmail || 'ADMIN_EMAILS'}
            </span>
          </div>
          <h2 className="font-display font-bold text-base text-slate-900 dark:text-slate-100">
            {lang === 'id'
              ? 'Kontrol Routing Hybrid FFmpeg & Circuit Breaker (CF Containers ↔ Azure)'
              : 'Hybrid FFmpeg Routing & Circuit Breaker Control (CF Containers ↔ Azure)'}
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {lang === 'id'
              ? 'Hanya tampil untuk email terdaftar di ADMIN_EMAILS atau header X-VZ-Admin-Secret. Pengguna Galbay SSO publik tidak dapat mengakses panel ini.'
              : 'Visible strictly to emails allowlisted in ADMIN_EMAILS or X-VZ-Admin-Secret. Public Galbay SSO users cannot access this panel.'}
          </p>
        </div>

        <button
          type="button"
          onClick={fetchRouting}
          disabled={loading}
          className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border border-slate-200 dark:border-[#2A303E] bg-white dark:bg-[#181C24] text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-[#1C212B] cursor-pointer disabled:opacity-50"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>{lang === 'id' ? 'Muat Ulang' : 'Refresh'}</span>
        </button>
      </div>

      <div className="p-5 space-y-5">
        {feedback ? (
          <div
            role="status"
            className={`rounded-lg border px-3.5 py-2.5 text-xs flex items-start gap-2 ${
              feedback.kind === 'ok'
                ? 'border-emerald-200 dark:border-emerald-500/30 bg-emerald-50/70 dark:bg-emerald-500/10 text-emerald-800 dark:text-emerald-300'
                : 'border-amber-200 dark:border-amber-500/30 bg-amber-50/80 dark:bg-amber-500/10 text-amber-800 dark:text-amber-300'
            }`}
          >
            {feedback.kind === 'ok' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
            ) : (
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            )}
            <span>{feedback.text}</span>
          </div>
        ) : null}

        {loading && !snapshot ? (
          <div className="py-8 flex items-center justify-center gap-2 text-xs text-slate-500">
            <Loader2 className="w-4 h-4 animate-spin" />
            <span>{lang === 'id' ? 'Memuat status engine FFmpeg...' : 'Loading FFmpeg engine status...'}</span>
          </div>
        ) : snapshot ? (
          <>
            {/* 5 Mode Selector */}
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-slate-800 dark:text-slate-200">
                  {lang === 'id' ? 'Mode Routing Aktif (5 Opsi)' : 'Active Routing Mode (5 Options)'}
                </span>
                <span className="font-mono tabular-nums text-[11px] text-slate-500 dark:text-slate-400">
                  Mode: {snapshot.mode} · Source: {snapshot.source} · Cooldown: {snapshot.cooldownSeconds}s · Rotasi #{snapshot.rotationCounter}
                </span>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
                {VALID_FFMPEG_ROUTING_MODES.map((modeKey) => {
                  const meta = FFMPEG_ROUTING_MODE_META[modeKey];
                  const active = snapshot.mode === modeKey;
                  const busy = busyAction === `mode:${modeKey}`;
                  return (
                    <button
                      key={modeKey}
                      type="button"
                      disabled={busyAction !== null}
                      onClick={() => handleSelectMode(modeKey)}
                      aria-pressed={active}
                      className={`text-left rounded-lg border p-3.5 transition-colors cursor-pointer disabled:opacity-60 ${
                        active
                          ? 'border-[#2563EB] bg-blue-50/60 dark:bg-blue-500/10'
                          : 'border-slate-200 dark:border-[#232732] hover:bg-slate-50 dark:hover:bg-[#171B23]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-xs text-slate-900 dark:text-slate-100">
                          {meta.label[lang]}
                        </span>
                        {busy ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin text-[#2563EB] shrink-0" />
                        ) : active ? (
                          <span className="font-mono text-[10px] font-semibold text-[#2563EB] dark:text-blue-400 shrink-0">
                            AKTIF
                          </span>
                        ) : null}
                      </div>
                      <p className="mt-1 text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed">
                        {meta.summary[lang]}
                      </p>
                      <p className="mt-1.5 font-mono text-[10px] text-slate-500">
                        FFMPEG_ROUTING_MODE=&quot;{modeKey}&quot;
                      </p>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Dual Engine Circuit Breaker Status */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {(['cf_container', 'azure_worker'] as FfmpegEngineTarget[]).map((engKey) => {
                const eng = snapshot.engines[engKey];
                const statusColor =
                  eng.status === 'healthy'
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : eng.status === 'cooldown'
                      ? 'text-amber-700 dark:text-amber-400'
                      : 'text-slate-500 dark:text-slate-400';
                const statusLabel =
                  eng.status === 'healthy'
                    ? 'Healthy (Siap)'
                    : eng.status === 'cooldown'
                      ? `Cooldown (${eng.remainingCooldownSec}s tersisa)`
                      : 'Belum Dikonfigurasi (Set MEDIA_WORKER_URL)';
                return (
                  <div
                    key={engKey}
                    className="rounded-lg border border-slate-200 dark:border-[#232732] bg-slate-50/70 dark:bg-[#0F1218] p-4 space-y-2"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                          {eng.label}
                        </p>
                        <p className={`text-xs font-mono font-medium mt-0.5 tabular-nums ${statusColor}`}>
                          {statusLabel}
                        </p>
                      </div>
                      <span className="font-mono text-[11px] tabular-nums text-slate-500">
                        OK: {eng.totalDispatched} · Fail: {eng.totalFailures}
                      </span>
                    </div>

                    {eng.lastError ? (
                      <p className="text-[11px] font-mono text-amber-700 dark:text-amber-300 truncate" title={eng.lastError}>
                        Last error: {eng.lastError}
                      </p>
                    ) : null}

                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <button
                        type="button"
                        disabled={busyAction !== null}
                        onClick={() => handleSimulateFailover(engKey)}
                        className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-md border border-slate-200 dark:border-[#2A303E] bg-white dark:bg-[#181C24] hover:bg-slate-50 dark:hover:bg-[#1E232E] text-[11px] font-medium text-slate-700 dark:text-slate-300 cursor-pointer disabled:opacity-50"
                      >
                        <Zap className="w-3 h-3 text-amber-600 dark:text-amber-400" />
                        <span>
                          {engKey === 'cf_container'
                            ? lang === 'id'
                              ? 'Uji Failover (CF Gagal → Azure)'
                              : 'Test Failover (CF Fail → Azure)'
                            : lang === 'id'
                              ? 'Uji Failover (Azure Gagal → CF)'
                              : 'Test Failover (Azure Fail → CF)'}
                        </span>
                      </button>

                      {eng.status === 'cooldown' ? (
                        <button
                          type="button"
                          disabled={busyAction !== null}
                          onClick={() => handleResetCircuit(engKey)}
                          className="inline-flex items-center gap-1 h-8 px-2.5 rounded-md border border-emerald-200 dark:border-emerald-500/30 text-[11px] font-medium text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-500/10 cursor-pointer"
                        >
                          <RotateCcw className="w-3 h-3" />
                          <span>Reset Cooldown</span>
                        </button>
                      ) : null}
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Smart Quota & Egress Guard (Shared-Account Multi-App Budget Meter) */}
            {snapshot.hybridQuota ? (
              <div className="pt-4 border-t border-slate-200 dark:border-[#232732] space-y-3.5">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <div>
                    <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                      {lang === 'id'
                        ? 'Smart Quota & Egress Guard (Pagu Multi-Aplikasi Bersama)'
                        : 'Smart Quota & Egress Guard (Shared-Account Multi-App Budget)'}
                    </h3>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                      {lang === 'id'
                        ? `Alokasi khusus convert.vz.gay: ${Math.round(snapshot.hybridQuota.cfBudgetShare * 100)}% kuota CF (sisa ${Math.round((1 - snapshot.hybridQuota.cfBudgetShare) * 100)}% dicadangkan untuk vzforum & rtc.vz.gay) · ${Math.round(snapshot.hybridQuota.azureBudgetShare * 100)}% kuota Azure Always-Free (sisa ${Math.round((1 - snapshot.hybridQuota.azureBudgetShare) * 100)}% untuk unul.dev). Auto-geser di ${Math.round(snapshot.hybridQuota.softCapRatio * 100)}%.`
                        : `Allocated to convert.vz.gay: ${Math.round(snapshot.hybridQuota.cfBudgetShare * 100)}% CF grant (${Math.round((1 - snapshot.hybridQuota.cfBudgetShare) * 100)}% reserved for vzforum & rtc.vz.gay) · ${Math.round(snapshot.hybridQuota.azureBudgetShare * 100)}% Azure Always-Free (${Math.round((1 - snapshot.hybridQuota.azureBudgetShare) * 100)}% reserved for unul.dev). Auto-shift at ${Math.round(snapshot.hybridQuota.softCapRatio * 100)}%.`}
                    </p>
                  </div>
                  <span className="font-mono tabular-nums text-[11px] text-slate-500 dark:text-slate-400 shrink-0">
                    Periode UTC: {snapshot.hybridQuota.monthKey} · Soft-Cap {Math.round(snapshot.hybridQuota.softCapRatio * 100)}%
                  </span>
                </div>

                {/* Two Cloud Budget Gauges */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {/* Cloudflare Containers Gauge */}
                  <div className="rounded-lg border border-slate-200 dark:border-[#232732] bg-slate-50/70 dark:bg-[#0F1218] p-3.5 space-y-2.5">
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                        Cloudflare Containers ($5 Paid)
                      </span>
                      <span
                        className={`font-mono tabular-nums text-[11px] font-medium ${
                          snapshot.hybridQuota.cf.isSoftCapped
                            ? 'text-amber-700 dark:text-amber-400'
                            : 'text-emerald-700 dark:text-emerald-400'
                        }`}
                      >
                        {snapshot.hybridQuota.cf.isSoftCapped
                          ? lang === 'id'
                            ? `Soft-Cap Tercapai (${snapshot.hybridQuota.cf.peakPct}%)`
                            : `Soft-Cap Reached (${snapshot.hybridQuota.cf.peakPct}%)`
                          : `${snapshot.hybridQuota.cf.peakPct}% terpakai · $0 Egress R2`}
                      </span>
                    </div>

                    <div className="relative h-2 w-full rounded-sm bg-slate-200 dark:bg-[#1E232E] overflow-hidden">
                      <div
                        className={`h-full transition-all ${
                          snapshot.hybridQuota.cf.isSoftCapped
                            ? 'bg-amber-500'
                            : 'bg-[#2563EB]'
                        }`}
                        style={{ width: `${Math.min(100, snapshot.hybridQuota.cf.peakPct)}%` }}
                      />
                      <div
                        className="absolute top-0 bottom-0 w-px bg-slate-900/50 dark:bg-white/60"
                        style={{ left: `${Math.round(snapshot.hybridQuota.softCapRatio * 100)}%` }}
                        title={`Soft-cap ${Math.round(snapshot.hybridQuota.softCapRatio * 100)}%`}
                      />
                    </div>

                    <div className="grid grid-cols-3 gap-2 pt-0.5 text-[11px] font-mono tabular-nums">
                      <div>
                        <span className="block text-slate-500 dark:text-slate-400">vCPU-detik</span>
                        <span className="text-slate-900 dark:text-slate-100">
                          {snapshot.hybridQuota.cf.vcpuSeconds.toLocaleString('id-ID')} /{' '}
                          {snapshot.hybridQuota.cf.allocatedVcpuSec.toLocaleString('id-ID')}
                        </span>
                      </div>
                      <div>
                        <span className="block text-slate-500 dark:text-slate-400">GiB-detik</span>
                        <span className="text-slate-900 dark:text-slate-100">
                          {snapshot.hybridQuota.cf.gibSeconds.toLocaleString('id-ID')} /{' '}
                          {snapshot.hybridQuota.cf.allocatedGibSec.toLocaleString('id-ID')}
                        </span>
                      </div>
                      <div>
                        <span className="block text-slate-500 dark:text-slate-400">Total Job CF</span>
                        <span className="text-slate-900 dark:text-slate-100">
                          {snapshot.hybridQuota.cf.jobsCount.toLocaleString('id-ID')} job
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Azure Container Apps Gauge */}
                  <div className="rounded-lg border border-slate-200 dark:border-[#232732] bg-slate-50/70 dark:bg-[#0F1218] p-3.5 space-y-2.5">
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                        Azure Container Apps (minReplicas: 0)
                      </span>
                      <span
                        className={`font-mono tabular-nums text-[11px] font-medium ${
                          snapshot.hybridQuota.azure.isSoftCapped
                            ? 'text-amber-700 dark:text-amber-400'
                            : 'text-emerald-700 dark:text-emerald-400'
                        }`}
                      >
                        {snapshot.hybridQuota.azure.isSoftCapped
                          ? lang === 'id'
                            ? `Soft-Cap Tercapai (${snapshot.hybridQuota.azure.peakPct}%)`
                            : `Soft-Cap Reached (${snapshot.hybridQuota.azure.peakPct}%)`
                          : `${snapshot.hybridQuota.azure.peakPct}% terpakai · Always-Free`}
                      </span>
                    </div>

                    <div className="relative h-2 w-full rounded-sm bg-slate-200 dark:bg-[#1E232E] overflow-hidden">
                      <div
                        className={`h-full transition-all ${
                          snapshot.hybridQuota.azure.isSoftCapped
                            ? 'bg-amber-500'
                            : 'bg-emerald-600 dark:bg-emerald-500'
                        }`}
                        style={{ width: `${Math.min(100, snapshot.hybridQuota.azure.peakPct)}%` }}
                      />
                      <div
                        className="absolute top-0 bottom-0 w-px bg-slate-900/50 dark:bg-white/60"
                        style={{ left: `${Math.round(snapshot.hybridQuota.softCapRatio * 100)}%` }}
                        title={`Soft-cap ${Math.round(snapshot.hybridQuota.softCapRatio * 100)}%`}
                      />
                    </div>

                    <div className="grid grid-cols-3 gap-2 pt-0.5 text-[11px] font-mono tabular-nums">
                      <div>
                        <span className="block text-slate-500 dark:text-slate-400">vCPU-detik</span>
                        <span className="text-slate-900 dark:text-slate-100">
                          {snapshot.hybridQuota.azure.vcpuSeconds.toLocaleString('id-ID')} /{' '}
                          {snapshot.hybridQuota.azure.allocatedVcpuSec.toLocaleString('id-ID')}
                        </span>
                      </div>
                      <div>
                        <span className="block text-slate-500 dark:text-slate-400">GiB-detik</span>
                        <span className="text-slate-900 dark:text-slate-100">
                          {snapshot.hybridQuota.azure.gibSeconds.toLocaleString('id-ID')} /{' '}
                          {snapshot.hybridQuota.azure.allocatedGibSec.toLocaleString('id-ID')}
                        </span>
                      </div>
                      <div>
                        <span className="block text-slate-500 dark:text-slate-400">Egress Keluar</span>
                        <span className="text-slate-900 dark:text-slate-100">
                          {formatGiBFromBytes(snapshot.hybridQuota.azure.egressBytes)} /{' '}
                          {Math.round(snapshot.hybridQuota.azure.allocatedEgressBytes / (1024 ** 3))} GiB
                        </span>
                      </div>
                    </div>
                  </div>
                </div>

                {/* 4-Pool Hybrid Dispatch Breakdown Table */}
                <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-[#232732]">
                  <table className="w-full text-left border-collapse text-[11px]">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-[#232732] bg-slate-50/80 dark:bg-[#0F1218] text-slate-500 dark:text-slate-400">
                        <th className="py-2 px-3 font-medium">Pool Container</th>
                        <th className="py-2 px-3 font-medium">Strategi Hybrid</th>
                        <th className="py-2 px-3 font-medium">Endpoint Azure</th>
                        <th className="py-2 px-3 font-medium text-right">CF Jobs</th>
                        <th className="py-2 px-3 font-medium text-right">Azure Jobs</th>
                        <th className="py-2 px-3 font-medium text-right">Overflow / Shift</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 dark:divide-[#232732] font-mono tabular-nums">
                      {(
                        [
                          {
                            key: 'media' as ContainerPoolKey,
                            label: 'Media & FFmpeg',
                            strategy: 'Smart Hybrid Rotasi CF ↔ Azure',
                            secretName: 'MEDIA_WORKER_URL',
                          },
                          {
                            key: 'niche' as ContainerPoolKey,
                            label: 'Niche (Calibre/CAD)',
                            strategy: 'Smart Hybrid Rotasi CF ↔ Azure',
                            secretName: 'AZURE_NICHE_WORKER_URL',
                          },
                          {
                            key: 'office' as ContainerPoolKey,
                            label: 'Office & OCR',
                            strategy: 'CF Utama (4/4) + Overflow Azure',
                            secretName: 'AZURE_OFFICE_WORKER_URL',
                          },
                          {
                            key: 'asset' as ContainerPoolKey,
                            label: 'Asset, RAW & Arsip',
                            strategy: 'CF Utama (4/4) + Overflow Azure',
                            secretName: 'AZURE_ASSET_WORKER_URL',
                          },
                        ] as const
                      ).map((row) => {
                        const counts = snapshot.hybridQuota!.perPool[row.key];
                        const azReady = snapshot.hybridQuota!.configuredAzurePools[row.key];
                        return (
                          <tr
                            key={row.key}
                            className="text-slate-700 dark:text-slate-300 hover:bg-slate-50/60 dark:hover:bg-[#171B23]"
                          >
                            <td className="py-2 px-3 font-sans font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">
                              {row.label}
                            </td>
                            <td className="py-2 px-3 font-sans text-slate-600 dark:text-slate-400 whitespace-nowrap">
                              {row.strategy}
                            </td>
                            <td className="py-2 px-3 whitespace-nowrap">
                              <span
                                className={
                                  azReady
                                    ? 'text-emerald-700 dark:text-emerald-400'
                                    : 'text-slate-500 dark:text-slate-400'
                                }
                              >
                                {azReady ? 'Tersambung' : `Opsional (${row.secretName})`}
                              </span>
                            </td>
                            <td className="py-2 px-3 text-right">{counts.cfJobs}</td>
                            <td className="py-2 px-3 text-right">{counts.azureJobs}</td>
                            <td className="py-2 px-3 text-right text-slate-500 dark:text-slate-400">
                              {counts.overflowToAzureJobs} ovf · {counts.quotaShiftJobs} shf
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            ) : null}

            {/* Last Failover Event & Reset All */}
            <div className="flex flex-wrap items-center justify-between gap-3 pt-1 border-t border-slate-200 dark:border-[#232732] text-xs">
              <div className="flex items-center gap-2 text-slate-600 dark:text-slate-400 font-mono text-[11px]">
                <ShieldAlert className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                {snapshot.lastFailoverEvent ? (
                  <span>
                    Failover terakhir: {snapshot.lastFailoverEvent.from} → {snapshot.lastFailoverEvent.to} ({snapshot.lastFailoverEvent.reason})
                  </span>
                ) : (
                  <span>
                    {lang === 'id'
                      ? 'Belum ada insiden failover. Circuit breaker aktif dengan jeda pemulihan 5 menit (300 detik).'
                      : 'No failover incidents yet. Circuit breaker active with 5-minute (300s) recovery cooldown.'}
                  </span>
                )}
              </div>

              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() => handleResetCircuit('all')}
                className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border border-slate-200 dark:border-[#2A303E] text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-[#1C212B] cursor-pointer disabled:opacity-50"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>{lang === 'id' ? 'Reset Semua Circuit Breaker' : 'Reset All Circuit Breakers'}</span>
              </button>
            </div>
          </>
        ) : null}
      </div>
    </section>
  );
};
