/**
 * VZ Convert (convert.vz.gay) — Smart Hybrid Multi-Pool Quota & Egress Guard.
 *
 * Balances Cloudflare Containers (Workers Paid $5/mo included free grant) and
 * Azure Container Apps (Consumption minReplicas: 0 Always-Free grant + Azure Edu $100)
 * WITHOUT starving sibling projects on the same Cloudflare account or Azure subscription
 * (e.g., vzforum containers, rtc.vz.gay Workers/DO, and unul.dev Cloud IDE).
 *
 * Account-wide monthly free grants:
 * - Cloudflare Containers (Workers Paid $5): 22,500 vCPU-s | 90,000 GiB-s | $0 R2 Egress
 * - Azure Container Apps (Consumption minReplicas: 0): 180,000 vCPU-s | 360,000 GiB-s | 100 GiB Egress
 *
 * Shared-account safety defaults for convert.vz.gay:
 * - CF budget share = 45% (10,125 vCPU-s / 40,500 GiB-s) -> leaves 55% for vzforum & rtc.vz.gay
 * - Azure budget share = 50% (90,000 vCPU-s / 180,000 GiB-s / 50 GiB egress) -> leaves 50% for unul.dev & others
 * - Soft-cap shift trigger = 85% of VZ Convert's allocated share
 */

import type {
  ContainerPoolKey,
  FfmpegEngineTarget,
  FfmpegRoutingMode,
  HybridMonthlyUsageSnapshot,
  HybridPoolUsageCounts,
} from '../types/converter';

export const CF_ACCOUNT_FREE_VCPU_SEC = 22_500;
export const CF_ACCOUNT_FREE_GIB_SEC = 90_000;

export const AZURE_ACCOUNT_FREE_VCPU_SEC = 180_000;
export const AZURE_ACCOUNT_FREE_GIB_SEC = 360_000;
export const AZURE_ACCOUNT_FREE_EGRESS_BYTES = 100 * 1024 * 1024 * 1024; // 100 GiB

export const DEFAULT_CF_BUDGET_SHARE = 0.45; // Leaves 55% CF headroom for vzforum, rtc.vz.gay, etc.
export const DEFAULT_AZURE_BUDGET_SHARE = 0.50; // Leaves 50% Azure headroom for unul.dev Cloud IDE, etc.
export const DEFAULT_SOFT_CAP_RATIO = 0.85; // Auto-shift at 85% of VZ Convert's allocated share

export type PoolHybridStrategy = 'smart_hybrid_rotate' | 'cf_primary_azure_overflow';

export interface PoolResourceProfile {
  poolKey: ContainerPoolKey;
  strategy: PoolHybridStrategy;
  cfVcpu: number;
  cfGib: number;
  azureVcpu: number;
  azureGib: number;
}

export const POOL_RESOURCE_PROFILES: Record<ContainerPoolKey, PoolResourceProfile> = {
  office: {
    poolKey: 'office',
    strategy: 'cf_primary_azure_overflow',
    cfVcpu: 0.25, // basic
    cfGib: 1.0,
    azureVcpu: 0.5,
    azureGib: 1.0,
  },
  asset: {
    poolKey: 'asset',
    strategy: 'cf_primary_azure_overflow',
    cfVcpu: 0.0625, // lite
    cfGib: 0.25,
    azureVcpu: 0.25,
    azureGib: 0.5,
  },
  media: {
    poolKey: 'media',
    strategy: 'smart_hybrid_rotate',
    cfVcpu: 1.0, // standard-2
    cfGib: 6.0,
    azureVcpu: 2.0, // Azure Consumption max
    azureGib: 4.0,
  },
  niche: {
    poolKey: 'niche',
    strategy: 'smart_hybrid_rotate',
    cfVcpu: 0.5, // standard-1
    cfGib: 4.0,
    azureVcpu: 1.0,
    azureGib: 2.0,
  },
};

export interface HybridQuotaGuardConfig {
  cfBudgetShare: number;
  azureBudgetShare: number;
  softCapRatio: number;
}

export interface SerializedMonthlyUsageState {
  monthKey: string;
  cfVcpuSeconds: number;
  cfGibSeconds: number;
  cfJobsCount: number;
  azureVcpuSeconds: number;
  azureGibSeconds: number;
  azureEgressBytes: number;
  azureJobsCount: number;
  perPool: Record<ContainerPoolKey, HybridPoolUsageCounts>;
  updatedAt: string;
}

export type HybridDecisionKind =
  | 'smart_rotation'
  | 'cf_primary'
  | 'overflow_to_azure'
  | 'quota_guard_shift'
  | 'circuit_failover'
  | 'manual_override'
  | 'single_provider';

export interface HybridProviderDecision {
  primary: FfmpegEngineTarget;
  fallback: FfmpegEngineTarget | null;
  decisionKind: HybridDecisionKind;
  reason: string;
}

export function clampRatio(raw: unknown, fallback: number, min = 0.05, max = 0.95): number {
  const num = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, Number(num.toFixed(3))));
}

export function resolveHybridQuotaConfig(env?: {
  HYBRID_CF_BUDGET_SHARE?: string;
  HYBRID_AZURE_BUDGET_SHARE?: string;
  HYBRID_SOFT_CAP_RATIO?: string;
}): HybridQuotaGuardConfig {
  return {
    cfBudgetShare: clampRatio(env?.HYBRID_CF_BUDGET_SHARE, DEFAULT_CF_BUDGET_SHARE, 0.1, 0.95),
    azureBudgetShare: clampRatio(env?.HYBRID_AZURE_BUDGET_SHARE, DEFAULT_AZURE_BUDGET_SHARE, 0.1, 0.95),
    softCapRatio: clampRatio(env?.HYBRID_SOFT_CAP_RATIO, DEFAULT_SOFT_CAP_RATIO, 0.5, 0.98),
  };
}

export function getUtcMonthKey(nowMs: number = Date.now()): string {
  const d = new Date(nowMs);
  const year = d.getUTCFullYear();
  const month = String(d.getUTCMonth() + 1).padStart(2, '0');
  return `${year}-${month}`;
}

function createEmptyPoolCounts(): Record<ContainerPoolKey, HybridPoolUsageCounts> {
  return {
    office: { cfJobs: 0, azureJobs: 0, overflowToAzureJobs: 0, quotaShiftJobs: 0 },
    asset: { cfJobs: 0, azureJobs: 0, overflowToAzureJobs: 0, quotaShiftJobs: 0 },
    media: { cfJobs: 0, azureJobs: 0, overflowToAzureJobs: 0, quotaShiftJobs: 0 },
    niche: { cfJobs: 0, azureJobs: 0, overflowToAzureJobs: 0, quotaShiftJobs: 0 },
  };
}

export class SmartQuotaEgressGuard {
  private state: SerializedMonthlyUsageState;
  private config: HybridQuotaGuardConfig;

  constructor(config?: Partial<HybridQuotaGuardConfig>, nowMs: number = Date.now()) {
    this.config = {
      cfBudgetShare: clampRatio(config?.cfBudgetShare, DEFAULT_CF_BUDGET_SHARE, 0.1, 0.95),
      azureBudgetShare: clampRatio(config?.azureBudgetShare, DEFAULT_AZURE_BUDGET_SHARE, 0.1, 0.95),
      softCapRatio: clampRatio(config?.softCapRatio, DEFAULT_SOFT_CAP_RATIO, 0.5, 0.98),
    };
    this.state = this.createFreshState(nowMs);
  }

  private createFreshState(nowMs: number): SerializedMonthlyUsageState {
    return {
      monthKey: getUtcMonthKey(nowMs),
      cfVcpuSeconds: 0,
      cfGibSeconds: 0,
      cfJobsCount: 0,
      azureVcpuSeconds: 0,
      azureGibSeconds: 0,
      azureEgressBytes: 0,
      azureJobsCount: 0,
      perPool: createEmptyPoolCounts(),
      updatedAt: new Date(nowMs).toISOString(),
    };
  }

  private ensureCurrentMonth(nowMs: number): void {
    const currentKey = getUtcMonthKey(nowMs);
    if (this.state.monthKey !== currentKey) {
      this.state = this.createFreshState(nowMs);
    }
  }

  updateConfig(config: Partial<HybridQuotaGuardConfig>): void {
    this.config = {
      cfBudgetShare: clampRatio(config.cfBudgetShare, this.config.cfBudgetShare, 0.1, 0.95),
      azureBudgetShare: clampRatio(config.azureBudgetShare, this.config.azureBudgetShare, 0.1, 0.95),
      softCapRatio: clampRatio(config.softCapRatio, this.config.softCapRatio, 0.5, 0.98),
    };
  }

  hydrate(raw: Partial<SerializedMonthlyUsageState> | null | undefined, nowMs: number = Date.now()): void {
    this.ensureCurrentMonth(nowMs);
    if (!raw || raw.monthKey !== this.state.monthKey) return;
    this.state.cfVcpuSeconds = Math.max(this.state.cfVcpuSeconds, Number(raw.cfVcpuSeconds || 0));
    this.state.cfGibSeconds = Math.max(this.state.cfGibSeconds, Number(raw.cfGibSeconds || 0));
    this.state.cfJobsCount = Math.max(this.state.cfJobsCount, Math.floor(Number(raw.cfJobsCount || 0)));
    this.state.azureVcpuSeconds = Math.max(this.state.azureVcpuSeconds, Number(raw.azureVcpuSeconds || 0));
    this.state.azureGibSeconds = Math.max(this.state.azureGibSeconds, Number(raw.azureGibSeconds || 0));
    this.state.azureEgressBytes = Math.max(this.state.azureEgressBytes, Math.floor(Number(raw.azureEgressBytes || 0)));
    this.state.azureJobsCount = Math.max(this.state.azureJobsCount, Math.floor(Number(raw.azureJobsCount || 0)));
    if (raw.perPool) {
      for (const k of ['office', 'asset', 'media', 'niche'] as ContainerPoolKey[]) {
        const src = raw.perPool[k];
        if (!src) continue;
        this.state.perPool[k] = {
          cfJobs: Math.max(this.state.perPool[k].cfJobs, Math.floor(Number(src.cfJobs || 0))),
          azureJobs: Math.max(this.state.perPool[k].azureJobs, Math.floor(Number(src.azureJobs || 0))),
          overflowToAzureJobs: Math.max(
            this.state.perPool[k].overflowToAzureJobs,
            Math.floor(Number(src.overflowToAzureJobs || 0))
          ),
          quotaShiftJobs: Math.max(
            this.state.perPool[k].quotaShiftJobs,
            Math.floor(Number(src.quotaShiftJobs || 0))
          ),
        };
      }
    }
    this.state.updatedAt = new Date(nowMs).toISOString();
  }

  serialize(): SerializedMonthlyUsageState {
    return {
      ...this.state,
      perPool: {
        office: { ...this.state.perPool.office },
        asset: { ...this.state.perPool.asset },
        media: { ...this.state.perPool.media },
        niche: { ...this.state.perPool.niche },
      },
    };
  }

  recordJobUsage(params: {
    poolKey: ContainerPoolKey;
    provider: FfmpegEngineTarget;
    durationMs: number;
    outputBytes?: number;
    decisionKind?: HybridDecisionKind;
    nowMs?: number;
  }): void {
    const nowMs = params.nowMs ?? Date.now();
    this.ensureCurrentMonth(nowMs);
    const profile = POOL_RESOURCE_PROFILES[params.poolKey];
    const durationSec = Math.max(0.25, params.durationMs / 1000);
    const poolRow = this.state.perPool[params.poolKey];

    if (params.provider === 'cf_container') {
      this.state.cfVcpuSeconds += durationSec * profile.cfVcpu;
      this.state.cfGibSeconds += durationSec * profile.cfGib;
      this.state.cfJobsCount += 1;
      poolRow.cfJobs += 1;
    } else {
      this.state.azureVcpuSeconds += durationSec * profile.azureVcpu;
      this.state.azureGibSeconds += durationSec * profile.azureGib;
      // Input downloaded from R2 is $0 egress; Azure egress counts only outbound output bytes uploaded back
      this.state.azureEgressBytes += Math.max(0, Math.floor(params.outputBytes || 0));
      this.state.azureJobsCount += 1;
      poolRow.azureJobs += 1;
    }

    if (params.decisionKind === 'overflow_to_azure' && params.provider === 'azure_worker') {
      poolRow.overflowToAzureJobs += 1;
    } else if (params.decisionKind === 'quota_guard_shift') {
      poolRow.quotaShiftJobs += 1;
    }

    this.state.updatedAt = new Date(nowMs).toISOString();
  }

  getUsageSnapshot(
    configuredAzurePools: Record<ContainerPoolKey, boolean> = {
      office: false,
      asset: false,
      media: false,
      niche: false,
    },
    nowMs: number = Date.now()
  ): HybridMonthlyUsageSnapshot {
    this.ensureCurrentMonth(nowMs);

    const cfAllocatedVcpu = CF_ACCOUNT_FREE_VCPU_SEC * this.config.cfBudgetShare;
    const cfAllocatedGib = CF_ACCOUNT_FREE_GIB_SEC * this.config.cfBudgetShare;
    const cfVcpuPct = cfAllocatedVcpu > 0 ? (this.state.cfVcpuSeconds / cfAllocatedVcpu) * 100 : 0;
    const cfGibPct = cfAllocatedGib > 0 ? (this.state.cfGibSeconds / cfAllocatedGib) * 100 : 0;
    const cfPeakPct = Math.max(cfVcpuPct, cfGibPct);

    const azAllocatedVcpu = AZURE_ACCOUNT_FREE_VCPU_SEC * this.config.azureBudgetShare;
    const azAllocatedGib = AZURE_ACCOUNT_FREE_GIB_SEC * this.config.azureBudgetShare;
    const azAllocatedEgress = AZURE_ACCOUNT_FREE_EGRESS_BYTES * this.config.azureBudgetShare;
    const azVcpuPct = azAllocatedVcpu > 0 ? (this.state.azureVcpuSeconds / azAllocatedVcpu) * 100 : 0;
    const azGibPct = azAllocatedGib > 0 ? (this.state.azureGibSeconds / azAllocatedGib) * 100 : 0;
    const azEgressPct = azAllocatedEgress > 0 ? (this.state.azureEgressBytes / azAllocatedEgress) * 100 : 0;
    const azPeakPct = Math.max(azVcpuPct, azGibPct, azEgressPct);

    const softCapPct = this.config.softCapRatio * 100;

    return {
      monthKey: this.state.monthKey,
      cfBudgetShare: this.config.cfBudgetShare,
      azureBudgetShare: this.config.azureBudgetShare,
      softCapRatio: this.config.softCapRatio,
      cf: {
        vcpuSeconds: Number(this.state.cfVcpuSeconds.toFixed(1)),
        gibSeconds: Number(this.state.cfGibSeconds.toFixed(1)),
        jobsCount: this.state.cfJobsCount,
        accountFreeVcpuSec: CF_ACCOUNT_FREE_VCPU_SEC,
        accountFreeGibSec: CF_ACCOUNT_FREE_GIB_SEC,
        allocatedVcpuSec: Math.round(cfAllocatedVcpu),
        allocatedGibSec: Math.round(cfAllocatedGib),
        vcpuPct: Number(cfVcpuPct.toFixed(1)),
        gibPct: Number(cfGibPct.toFixed(1)),
        peakPct: Number(cfPeakPct.toFixed(1)),
        isSoftCapped: cfPeakPct >= softCapPct,
      },
      azure: {
        vcpuSeconds: Number(this.state.azureVcpuSeconds.toFixed(1)),
        gibSeconds: Number(this.state.azureGibSeconds.toFixed(1)),
        egressBytes: this.state.azureEgressBytes,
        jobsCount: this.state.azureJobsCount,
        accountFreeVcpuSec: AZURE_ACCOUNT_FREE_VCPU_SEC,
        accountFreeGibSec: AZURE_ACCOUNT_FREE_GIB_SEC,
        accountFreeEgressBytes: AZURE_ACCOUNT_FREE_EGRESS_BYTES,
        allocatedVcpuSec: Math.round(azAllocatedVcpu),
        allocatedGibSec: Math.round(azAllocatedGib),
        allocatedEgressBytes: Math.round(azAllocatedEgress),
        vcpuPct: Number(azVcpuPct.toFixed(1)),
        gibPct: Number(azGibPct.toFixed(1)),
        egressPct: Number(azEgressPct.toFixed(1)),
        peakPct: Number(azPeakPct.toFixed(1)),
        isSoftCapped: azPeakPct >= softCapPct,
      },
      perPool: {
        office: { ...this.state.perPool.office },
        asset: { ...this.state.perPool.asset },
        media: { ...this.state.perPool.media },
        niche: { ...this.state.perPool.niche },
      },
      configuredAzurePools: { ...configuredAzurePools },
      updatedAt: this.state.updatedAt,
    };
  }

  /**
   * Selects the optimal provider (`cf_container` vs `azure_worker`) + fallback
   * using Smart Hybrid pool policy, live slot overflow, circuit health, and monthly free-tier budget.
   */
  selectHybridProvider(params: {
    poolKey: ContainerPoolKey;
    cfConfigured: boolean;
    azureConfigured: boolean;
    cfHealthy?: boolean;
    azureHealthy?: boolean;
    cfPoolFull?: boolean;
    cfHasWarmIdle?: boolean;
    estimatedOutputBytes?: number;
    rotationCounter?: number;
    modeOverride?: FfmpegRoutingMode | null;
    nowMs?: number;
  }): HybridProviderDecision {
    const nowMs = params.nowMs ?? Date.now();
    this.ensureCurrentMonth(nowMs);

    const cfHealthy = params.cfHealthy ?? true;
    const azureHealthy = params.azureHealthy ?? true;
    const cfUsable = params.cfConfigured && cfHealthy;
    const azUsable = params.azureConfigured && azureHealthy;

    // 1. Explicit single-cloud override (Admin panel)
    if (params.modeOverride === 'cf_only') {
      return {
        primary: 'cf_container',
        fallback: null,
        decisionKind: 'manual_override',
        reason: 'Mode manual cf_only aktif.',
      };
    }
    if (params.modeOverride === 'azure_only' && params.azureConfigured) {
      return {
        primary: 'azure_worker',
        fallback: null,
        decisionKind: 'manual_override',
        reason: 'Mode manual azure_only aktif.',
      };
    }

    // 2. Single configured or circuit-breaker fallback
    if (cfUsable && !azUsable) {
      return {
        primary: 'cf_container',
        fallback: params.azureConfigured ? 'azure_worker' : null,
        decisionKind: params.azureConfigured ? 'circuit_failover' : 'single_provider',
        reason: params.azureConfigured
          ? 'Azure sedang dalam cooldown circuit breaker; diarahkan ke Cloudflare Containers.'
          : 'Hanya Cloudflare Containers yang terkonfigurasi untuk pool ini.',
      };
    }
    if (azUsable && !cfUsable) {
      return {
        primary: 'azure_worker',
        fallback: params.cfConfigured ? 'cf_container' : null,
        decisionKind: params.cfConfigured ? 'circuit_failover' : 'single_provider',
        reason: params.cfConfigured
          ? 'Cloudflare Containers sedang dalam cooldown; diarahkan ke Azure Container Apps.'
          : 'Hanya Azure Container Apps yang terkonfigurasi untuk pool ini.',
      };
    }
    if (!cfUsable && !azUsable) {
      return {
        primary: params.cfConfigured ? 'cf_container' : 'azure_worker',
        fallback: params.cfConfigured && params.azureConfigured ? 'azure_worker' : null,
        decisionKind: 'circuit_failover',
        reason: 'Kedua engine dalam cooldown; menjalankan half-open probe.',
      };
    }

    const snap = this.getUsageSnapshot(undefined, nowMs);
    const projectedAzEgressPct =
      snap.azure.allocatedEgressBytes > 0
        ? ((snap.azure.egressBytes + Math.max(0, params.estimatedOutputBytes || 0)) /
            snap.azure.allocatedEgressBytes) *
          100
        : 0;
    const softCapPct = this.config.softCapRatio * 100;
    const azureWouldHitSoftCap = snap.azure.isSoftCapped || projectedAzEgressPct >= softCapPct;
    const cfSoftCapped = snap.cf.isSoftCapped;

    // 3. Quota & Egress Guard auto-shift (protects $5 CF & $100 Azure Edu + sibling apps)
    if (cfSoftCapped && !azureWouldHitSoftCap) {
      return {
        primary: 'azure_worker',
        fallback: 'cf_container',
        decisionKind: 'quota_guard_shift',
        reason: `Kuota alokasi CF VZ Convert mencapai ${snap.cf.peakPct}% (>=${Math.round(softCapPct)}%); otomatis geser ke Azure (${snap.azure.peakPct}%).`,
      };
    }
    if (azureWouldHitSoftCap && !cfSoftCapped) {
      return {
        primary: 'cf_container',
        fallback: 'azure_worker',
        decisionKind: 'quota_guard_shift',
        reason: `Kuota/egress alokasi Azure VZ Convert mencapai ${Math.max(snap.azure.peakPct, Number(projectedAzEgressPct.toFixed(1)))}% (>=${Math.round(softCapPct)}%); otomatis geser ke Cloudflare ($0 egress).`,
      };
    }

    // 4. Explicit dual-cloud primary override from Admin Panel / wrangler.toml (when neither is soft-capped)
    if (params.modeOverride === 'azure_primary_cf_fallback') {
      return {
        primary: 'azure_worker',
        fallback: 'cf_container',
        decisionKind: 'manual_override',
        reason: 'Mode azure_primary_cf_fallback aktif (dalam batas kuota aman).',
      };
    }
    if (params.modeOverride === 'auto_rotate_hybrid') {
      const counter = Math.max(0, Math.floor(params.rotationCounter ?? 0));
      const useCfThisTurn = counter % 2 === 0;
      return useCfThisTurn
        ? {
            primary: 'cf_container',
            fallback: 'azure_worker',
            decisionKind: 'smart_rotation',
            reason: `Mode 50:50 Round-Robin (auto_rotate_hybrid) memilih Cloudflare Containers untuk pool ${params.poolKey} (turn #${counter}).`,
          }
        : {
            primary: 'azure_worker',
            fallback: 'cf_container',
            decisionKind: 'smart_rotation',
            reason: `Mode 50:50 Round-Robin (auto_rotate_hybrid) memilih Azure Container Apps untuk pool ${params.poolKey} (turn #${counter}).`,
          };
    }

    const profile = POOL_RESOURCE_PROFILES[params.poolKey];

    // 5. Office & Asset policy: CF Primary (0 egress, fast 1-3s) + Auto-Overflow to Azure when 4/4 CF slots full
    if (profile.strategy === 'cf_primary_azure_overflow') {
      if (params.cfPoolFull) {
        return {
          primary: 'azure_worker',
          fallback: 'cf_container',
          decisionKind: 'overflow_to_azure',
          reason: `Seluruh slot CF ${params.poolKey} penuh (4/4); job langsung overflow ke Azure Container Apps tanpa mengantre.`,
        };
      }
      return {
        primary: 'cf_container',
        fallback: 'azure_worker',
        decisionKind: 'cf_primary',
        reason: `Pool ${params.poolKey} diproses utama di Cloudflare Containers ($0 egress R2 · Azure siap sebagai overflow).`,
      };
    }

    // 6. Media & Niche policy (`smart_hybrid_rotate`):
    //    - If CF 2/2 slots are full, immediately overflow to Azure
    //    - Otherwise balance by remaining free-tier headroom (favoring Azure's 4.4x larger GiB-s allocation
    //      while opportunistically reusing a warm CF container when CF usage is still low)
    if (params.cfPoolFull) {
      return {
        primary: 'azure_worker',
        fallback: 'cf_container',
        decisionKind: 'overflow_to_azure',
        reason: `Seluruh slot CF ${params.poolKey} penuh (2/2); diarahkan langsung ke Azure Container Apps.`,
      };
    }

    // Opportunistic warm reuse on CF if CF usage is comfortably below Azure + 10% and < 50%
    if (params.cfHasWarmIdle && snap.cf.peakPct < 50 && snap.cf.peakPct <= snap.azure.peakPct + 10) {
      return {
        primary: 'cf_container',
        fallback: 'azure_worker',
        decisionKind: 'smart_rotation',
        reason: `Memanfaatkan Warm Reuse slot CF ${params.poolKey} (0s cold-start, $0 egress · CF ${snap.cf.peakPct}% vs Azure ${snap.azure.peakPct}%).`,
      };
    }

    // If one cloud is noticeably ahead in % budget consumption (>5% gap), route to the less-used cloud
    if (snap.cf.peakPct - snap.azure.peakPct > 5) {
      return {
        primary: 'azure_worker',
        fallback: 'cf_container',
        decisionKind: 'smart_rotation',
        reason: `Rotasi seimbang kuota: Azure (${snap.azure.peakPct}%) lebih longgar dibanding CF (${snap.cf.peakPct}%).`,
      };
    }
    if (snap.azure.peakPct - snap.cf.peakPct > 5) {
      return {
        primary: 'cf_container',
        fallback: 'azure_worker',
        decisionKind: 'smart_rotation',
        reason: `Rotasi seimbang kuota: CF (${snap.cf.peakPct}%) lebih longgar dibanding Azure (${snap.azure.peakPct}%).`,
      };
    }

    // Near-equal usage % (e.g., start of month): 3:1 Azure-weighted rotation matching 4.4x GiB-s free ratio
    const counter = Math.max(0, Math.floor(params.rotationCounter ?? 0));
    const useCfThisTurn = counter % 4 === 0;
    return useCfThisTurn
      ? {
          primary: 'cf_container',
          fallback: 'azure_worker',
          decisionKind: 'smart_rotation',
          reason: `Rotasi Smart Hybrid memilih Cloudflare Containers (CF ${snap.cf.peakPct}% · Azure ${snap.azure.peakPct}%).`,
        }
      : {
          primary: 'azure_worker',
          fallback: 'cf_container',
          decisionKind: 'smart_rotation',
          reason: `Rotasi Smart Hybrid memilih Azure Container Apps (kuota gratis 180k vCPU-s · CF ${snap.cf.peakPct}% · Azure ${snap.azure.peakPct}%).`,
        };
  }
}

export function formatGiBFromBytes(bytes: number): string {
  const gib = Math.max(0, bytes) / (1024 * 1024 * 1024);
  if (gib < 0.01 && bytes > 0) return '<0.01 GiB';
  return `${gib.toFixed(2)} GiB`;
}
