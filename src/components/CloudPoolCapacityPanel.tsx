import React from 'react';
import { Flame, Server } from 'lucide-react';
import type { Language, QueueStatusResponse } from '../types/converter';
import { CONTAINER_POOL_CONFIGS, POOL_KEYS_ORDERED } from '../utils/containerPoolScheduler';

interface CloudPoolCapacityPanelProps {
  lang: Language;
  queueStatus: QueueStatusResponse | null;
}

export const CloudPoolCapacityPanel: React.FC<CloudPoolCapacityPanelProps> = ({
  lang,
  queueStatus,
}) => {
  const summaryTotals = queueStatus
    ? POOL_KEYS_ORDERED.reduce(
        (acc, key) => {
          const snap = queueStatus.pools[key];
          if (!snap) return acc;
          acc.totalMax += snap.maxSlots;
          acc.totalBusy += snap.busySlots;
          acc.totalCf += snap.cloudflareMaxSlots ?? snap.maxSlots;
          acc.totalAzure += snap.azureMaxSlots ?? 0;
          return acc;
        },
        { totalMax: 0, totalBusy: 0, totalCf: 0, totalAzure: 0 }
      )
    : null;

  const hasHybridPools = Boolean(summaryTotals && summaryTotals.totalAzure > 0);

  return (
    <section
      aria-label={lang === 'id' ? 'Kapasitas Pool Container Cloud' : 'Cloud Container Pool Capacity'}
      data-testid="cloud-pool-capacity-panel"
      className="space-y-3"
    >
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1.5">
        <div className="space-y-0.5">
          <div className="flex items-center gap-2">
            <Server className="w-4 h-4 text-[#2563EB] dark:text-blue-400 shrink-0" />
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              {hasHybridPools
                ? lang === 'id'
                  ? 'Kapasitas Live Pool Hybrid (Cloudflare + Azure 50:50 Round-Robin)'
                  : 'Live Hybrid Pool Capacity (Cloudflare + Azure 50:50 Round-Robin)'
                : lang === 'id'
                  ? 'Kapasitas Live Container Pool (Rotasi Multi-Slot & Warm Reuse)'
                  : 'Live Container Pool Capacity (Multi-Slot Rotation & Warm Reuse)'}
            </h2>
          </div>
          {summaryTotals ? (
            <p
              data-testid="pool-capacity-summary"
              className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 pl-6"
            >
              {hasHybridPools
                ? lang === 'id'
                  ? `${summaryTotals.totalBusy}/${summaryTotals.totalMax} slot aktif · CF ${summaryTotals.totalCf} + Azure ${summaryTotals.totalAzure} (scale-to-zero)`
                  : `${summaryTotals.totalBusy}/${summaryTotals.totalMax} active slots · CF ${summaryTotals.totalCf} + Azure ${summaryTotals.totalAzure} (scale-to-zero)`
                : lang === 'id'
                  ? `${summaryTotals.totalBusy}/${summaryTotals.totalMax} slot aktif · Cloudflare Containers (${summaryTotals.totalCf} slot)`
                  : `${summaryTotals.totalBusy}/${summaryTotals.totalMax} active slots · Cloudflare Containers (${summaryTotals.totalCf} slots)`}
            </p>
          ) : null}
        </div>
        <p className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 self-start sm:self-center">
          {queueStatus
            ? lang === 'id'
              ? `Diperbarui ${new Date(queueStatus.timestamp).toLocaleTimeString('id-ID')}`
              : `Updated ${new Date(queueStatus.timestamp).toLocaleTimeString('en-US')}`
            : lang === 'id'
              ? 'Memuat telemetri pool...'
              : 'Loading pool telemetry...'}
        </p>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        {POOL_KEYS_ORDERED.map((poolKey) => {
          const fallbackCfg = CONTAINER_POOL_CONFIGS[poolKey];
          const snap = queueStatus?.pools[poolKey];

          if (!snap) {
            return (
              <div
                key={poolKey}
                className="rounded-xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#13161C] p-4 space-y-3"
              >
                <div className="space-y-1">
                  <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    {fallbackCfg.label[lang]}
                  </div>
                  <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                    {fallbackCfg.instanceType}
                  </div>
                </div>
                <div className="h-5 w-16 rounded bg-slate-100 dark:bg-[#1C212B] animate-pulse" />
                <div
                  className="grid gap-1.5"
                  style={{ gridTemplateColumns: `repeat(${fallbackCfg.maxSlots}, minmax(0, 1fr))` }}
                >
                  {Array.from({ length: fallbackCfg.maxSlots }).map((_, idx) => (
                    <div key={idx} className="h-1.5 rounded-sm bg-slate-100 dark:bg-[#1C212B]" />
                  ))}
                </div>
              </div>
            );
          }

          const cfMax = snap.cloudflareMaxSlots ?? fallbackCfg.maxSlots;
          const azMax = snap.azureMaxSlots ?? 0;
          const isHybrid = Boolean(snap.hybridEnabled && azMax > 0);
          const cfBusy = snap.cloudflareBusySlots ?? snap.slots.filter((s) => s.provider !== 'azure' && s.state === 'busy').length;
          const azBusy = snap.azureBusySlots ?? snap.slots.filter((s) => s.provider === 'azure' && s.state === 'busy').length;

          const cfSlots = snap.slots.filter((s) => s.provider !== 'azure');
          const azSlots = snap.slots.filter((s) => s.provider === 'azure');

          const statusText = snap.isFull
            ? snap.waitingCount > 0
              ? lang === 'id'
                ? `Penuh · ${snap.waitingCount} antre`
                : `Full · ${snap.waitingCount} queued`
              : lang === 'id'
                ? 'Penuh (Aktif)'
                : 'Full (Active)'
            : snap.warmIdleSlots > 0
              ? lang === 'id'
                ? `${snap.warmIdleSlots} Warm Siap`
                : `${snap.warmIdleSlots} Warm Ready`
              : lang === 'id'
                ? 'Tersedia'
                : 'Available';

          const statusToneClass = snap.isFull
            ? 'text-amber-700 dark:text-amber-400'
            : snap.warmIdleSlots > 0
              ? 'text-emerald-700 dark:text-emerald-400'
              : 'text-slate-600 dark:text-slate-400';

          const renderSlotSegment = (slot: typeof snap.slots[number]) => {
            const isAzure = slot.provider === 'azure';
            const barColor =
              slot.state === 'busy'
                ? isAzure
                  ? 'bg-sky-600 dark:bg-sky-400'
                  : 'bg-[#2563EB] dark:bg-blue-500'
                : slot.state === 'idle_warm'
                  ? 'bg-emerald-500/80 dark:bg-emerald-400/80'
                  : isAzure
                    ? 'bg-sky-200/70 dark:bg-sky-900/50'
                    : 'bg-slate-200 dark:bg-[#232732]';
            const providerPrefix = isAzure ? 'Azure ACA' : 'Cloudflare';
            const slotTooltip =
              slot.state === 'busy'
                ? `${providerPrefix} · ${slot.poolName} · ${lang === 'id' ? 'Aktif' : 'Busy'}`
                : slot.state === 'idle_warm'
                  ? `${providerPrefix} · ${slot.poolName} · Warm Standby (${slot.warmRemainingSec}s)`
                  : isAzure
                    ? `${providerPrefix} · ${slot.poolName} · ${lang === 'id' ? 'Siap Auto-Scale (0 idle)' : 'Ready Auto-Scale (0 idle)'}`
                    : `${providerPrefix} · ${slot.poolName} · ${lang === 'id' ? 'Tidur (Cold)' : 'Cold Idle'}`;
            return (
              <div
                key={slot.slotIndex}
                title={slotTooltip}
                className={`h-1.5 rounded-sm transition-colors ${barColor}`}
              />
            );
          };

          return (
            <div
              key={poolKey}
              data-testid={`pool-card-${poolKey}`}
              className="rounded-xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#13161C] p-4 space-y-3"
            >
              <div className="space-y-0.5">
                <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                  {snap.label[lang]}
                </div>
                <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400 truncate">
                  {isHybrid
                    ? `CF ${cfMax} · Azure ${azMax} · 50:50`
                    : snap.instanceType}
                </div>
              </div>

              <div className="flex items-baseline justify-between gap-2">
                <div
                  data-testid={`pool-count-${poolKey}`}
                  className="font-mono tabular-nums text-lg font-bold text-slate-900 dark:text-slate-100"
                >
                  {snap.busySlots}/{snap.maxSlots}
                  <span className="ml-1 text-[11px] font-normal text-slate-500 dark:text-slate-400">
                    {lang === 'id' ? 'slot' : 'slots'}
                  </span>
                </div>
                <span className={`font-mono tabular-nums text-[11px] font-semibold ${statusToneClass}`}>
                  {statusText}
                </span>
              </div>

              {/* Segmented Hybrid Slot Meter */}
              {isHybrid ? (
                <div className="space-y-1.5">
                  <div className="flex items-center gap-2">
                    <div
                      className="grid gap-1 flex-1"
                      style={{ gridTemplateColumns: `repeat(${Math.max(1, cfSlots.length)}, minmax(0, 1fr))` }}
                    >
                      {cfSlots.map(renderSlotSegment)}
                    </div>
                    <div className="w-px h-2.5 bg-slate-300 dark:bg-slate-700 shrink-0" aria-hidden="true" />
                    <div
                      className="grid gap-1 flex-1"
                      style={{ gridTemplateColumns: `repeat(${Math.max(1, azSlots.length)}, minmax(0, 1fr))` }}
                    >
                      {azSlots.map(renderSlotSegment)}
                    </div>
                  </div>
                  <div className="flex items-center justify-between font-mono tabular-nums text-[10px] text-slate-500 dark:text-slate-400">
                    <span>CF {cfBusy}/{cfMax}</span>
                    <span>Azure {azBusy}/{azMax}</span>
                  </div>
                </div>
              ) : (
                <div
                  className="grid gap-1.5"
                  style={{ gridTemplateColumns: `repeat(${Math.max(1, snap.maxSlots)}, minmax(0, 1fr))` }}
                >
                  {snap.slots.map(renderSlotSegment)}
                </div>
              )}

              {/* Footer Telemetry */}
              <div className="pt-2 border-t border-slate-100 dark:border-[#1E2330] flex items-center justify-between gap-2 font-mono tabular-nums text-[11px] text-slate-500 dark:text-slate-400">
                <span className="inline-flex items-center gap-1">
                  {snap.warmIdleSlots > 0 ? (
                    <Flame className="w-3 h-3 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  ) : null}
                  <span>
                    {lang === 'id' ? `Antre: ${snap.waitingCount}` : `Queue: ${snap.waitingCount}`}
                    {snap.ssoWaitingCount > 0 ? ` (${snap.ssoWaitingCount} SSO)` : ''}
                  </span>
                </span>
                <span>
                  ~{snap.avgDurationSec}s · sleep {snap.sleepAfterSec}s
                </span>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
};
