/**
 * Pure Multi-Slot Container Pool Scheduler & Priority Queue Coordinator.
 *
 * Shared identically by:
 * - Cloudflare Worker Durable Object (`ConvertJobTrackerDO` global pool coordinator)
 * - Express dev server (`server.ts`) for realistic local preview & verification
 *
 * Design guarantees:
 * 1. Exact slot parity with `wrangler.toml`:
 *    - office : 4 slots (`office-basic-pool-1..4`, basic 1 GiB, sleepAfter 60s)
 *    - asset  : 4 slots (`asset-lite-pool-1..4`, lite 256 MiB, sleepAfter 60s)
 *    - media  : 2 slots (`media-ffmpeg-pool-1..2`, standard-2 6 GiB, sleepAfter 45s)
 *    - niche  : 2 slots (`niche-standard1-pool-1..2`, standard-1 4 GiB, sleepAfter 45s)
 * 2. Warm-container reuse first: prefers recently-released slots still inside the
 *    inactivity window (`sleepAfterSec - 5s`) to eliminate cold-start penalties.
 * 3. Safe overflow queueing: never over-subscribes a busy container (preventing OOM
 *    on 256 MiB / 1 GiB / 6 GiB slots); queued jobs wait in priority order and
 *    immediately claim the first warm slot that frees up.
 * 4. Galbay SSO priority lane with anti-starvation aging (90s wait threshold).
 * 5. Hard lease TTL (180s) auto-recovery so crashed containers never wedge a slot.
 * 6. Privacy-safe telemetry: snapshots expose ONLY aggregate occupancy and
 *    caller-authorized job positions (zero cross-user filenames or emails).
 */

import { getFormatSpec } from '../data/formats';
import type {
  ContainerPoolKey,
  ContainerPoolSnapshot,
  ContainerSlotProvider,
  ContainerSlotSnapshot,
  ExecutionTier,
  JobPriorityTier,
  JobQueueTelemetry,
  QueueStatusResponse,
} from '../types/converter';

export interface PoolConfig {
  poolKey: ContainerPoolKey;
  prefix: string;
  azurePrefix: string;
  label: { id: string; en: string };
  instanceType: string;
  azureInstanceType: string;
  maxSlots: number; // Cloudflare Containers max_instances (wrangler.toml)
  azureMaxReplicas: number; // Azure Container Apps maxReplicas (infra/azure/container-apps.bicep)
  sleepAfterSec: number;
  warmWindowMs: number;
  defaultDurationSec: number;
  leaseTtlMs: number;
}

export type HybridAzurePoolMap = Partial<Record<ContainerPoolKey, boolean>>;

export const CONTAINER_POOL_CONFIGS: Record<ContainerPoolKey, PoolConfig> = {
  office: {
    poolKey: 'office',
    prefix: 'office-basic-pool',
    azurePrefix: 'azure-office-pool',
    label: { id: 'Dokumen, Office & OCR', en: 'Documents, Office & OCR' },
    instanceType: 'basic · 1 GiB RAM',
    azureInstanceType: 'ACA · 0.5 vCPU / 1 GiB',
    maxSlots: 4,
    azureMaxReplicas: 4,
    sleepAfterSec: 60,
    warmWindowMs: 55_000,
    defaultDurationSec: 8,
    leaseTtlMs: 180_000,
  },
  asset: {
    poolKey: 'asset',
    prefix: 'asset-lite-pool',
    azurePrefix: 'azure-asset-pool',
    label: { id: 'Gambar RAW, Fon & Arsip', en: 'RAW Images, Fonts & Archives' },
    instanceType: 'lite · 256 MiB RAM',
    azureInstanceType: 'ACA · 0.25 vCPU / 0.5 GiB',
    maxSlots: 4,
    azureMaxReplicas: 4,
    sleepAfterSec: 60,
    warmWindowMs: 55_000,
    defaultDurationSec: 5,
    leaseTtlMs: 180_000,
  },
  media: {
    poolKey: 'media',
    prefix: 'media-ffmpeg-pool',
    azurePrefix: 'azure-media-pool',
    label: { id: 'Video & Audio (FFmpeg)', en: 'Video & Audio (FFmpeg)' },
    instanceType: 'standard-2 · 6 GiB RAM',
    azureInstanceType: 'ACA · 2.0 vCPU / 4 GiB',
    maxSlots: 2,
    azureMaxReplicas: 2,
    sleepAfterSec: 45,
    warmWindowMs: 40_000,
    defaultDurationSec: 18,
    leaseTtlMs: 240_000,
  },
  niche: {
    poolKey: 'niche',
    prefix: 'niche-standard1-pool',
    azurePrefix: 'azure-niche-pool',
    label: { id: 'CAD, Vektor & E-book Niche', en: 'CAD, Vector & Niche E-books' },
    instanceType: 'standard-1 · 4 GiB RAM',
    azureInstanceType: 'ACA · 1.0 vCPU / 2 GiB',
    maxSlots: 2,
    azureMaxReplicas: 2,
    sleepAfterSec: 45,
    warmWindowMs: 40_000,
    defaultDurationSec: 14,
    leaseTtlMs: 240_000,
  },
};

export const POOL_KEYS_ORDERED: readonly ContainerPoolKey[] = ['office', 'asset', 'media', 'niche'];
export const GUEST_AGING_BOOST_MS = 90_000; // Guest waiting >90s receives anti-starvation boost

export interface EffectivePoolCapacity {
  poolKey: ContainerPoolKey;
  cloudflareMaxSlots: number;
  azureMaxSlots: number;
  totalMaxSlots: number;
  hybridEnabled: boolean;
}

/**
 * Computes active parallel capacity for a container pool combining Cloudflare Containers
 * (`wrangler.toml`: 4/4/2/2) + active Azure Container Apps `maxReplicas` (`container-apps.bicep`: +4/+4/+2/+2).
 */
export function resolveEffectivePoolCapacity(
  poolKey: ContainerPoolKey,
  azureConfigured?: HybridAzurePoolMap
): EffectivePoolCapacity {
  const cfg = CONTAINER_POOL_CONFIGS[poolKey];
  const hybridEnabled = Boolean(azureConfigured?.[poolKey]);
  const azureMaxSlots = hybridEnabled ? cfg.azureMaxReplicas : 0;
  return {
    poolKey,
    cloudflareMaxSlots: cfg.maxSlots,
    azureMaxSlots,
    totalMaxSlots: cfg.maxSlots + azureMaxSlots,
    hybridEnabled,
  };
}

export interface SlotLeaseRecord {
  slotIndex: number; // 1-based (1..CF then CF+1..CF+Azure)
  poolName: string;
  provider: ContainerSlotProvider;
  activeJobId: string | null;
  leasedAtMs: number | null;
  leaseExpiresAtMs: number | null;
  lastReleasedAtMs: number | null;
  usedWarmOnCurrentJob: boolean;
}

export interface WaitingQueueEntry {
  jobId: string;
  poolKey: ContainerPoolKey;
  priorityTier: JobPriorityTier;
  enqueuedAtMs: number;
  inputBytes: number;
}

export interface PoolRuntimeState {
  azureEnabled: boolean;
  slots: SlotLeaseRecord[];
  waiting: WaitingQueueEntry[];
  recentDurationsMs: number[]; // rolling window up to 20 completed durations
  completedCount: number;
}

export interface AcquireSlotResult {
  acquired: boolean;
  poolKey: ContainerPoolKey;
  slotIndex: number | null;
  poolName: string | null;
  provider: ContainerSlotProvider | null;
  usedWarmSlot: boolean;
  queuePosition: number | null;
  totalWaitingInPool: number;
  etaSeconds: number;
  retryDelaySeconds: number;
}

/**
 * Resolves which of the 4 hybrid Container pools owns a given conversion job.
 */
export function resolvePoolKeyForJob(
  executionTier: ExecutionTier,
  sourceFormat: string
): ContainerPoolKey | null {
  if (executionTier === 'browser_edge' || executionTier === 'cf_worker') {
    return null;
  }
  if (executionTier === 'azure_media_worker') {
    return 'media';
  }
  if (executionTier === 'cf_niche_container') {
    return 'niche';
  }
  const spec = getFormatSpec(sourceFormat);
  const isAssetCategory =
    spec?.category === 'image' ||
    spec?.category === 'vector' ||
    spec?.category === 'cad' ||
    spec?.category === 'font' ||
    spec?.category === 'archive';
  return isAssetCategory ? 'asset' : 'office';
}

export function buildSlotPoolName(
  poolKey: ContainerPoolKey,
  slotIndex: number,
  provider: ContainerSlotProvider = 'cloudflare'
): string {
  const cfg = CONTAINER_POOL_CONFIGS[poolKey];
  if (provider === 'azure') {
    const azureIdx =
      slotIndex > cfg.maxSlots
        ? Math.max(1, Math.min(cfg.azureMaxReplicas, Math.floor(slotIndex - cfg.maxSlots)))
        : Math.max(1, Math.min(cfg.azureMaxReplicas, Math.floor(slotIndex)));
    return `${cfg.azurePrefix}-${azureIdx}`;
  }
  const clamped = Math.max(1, Math.min(cfg.maxSlots, Math.floor(slotIndex)));
  return `${cfg.prefix}-${clamped}`;
}

/**
 * Guarantees a valid Cloudflare Container DO name strictly inside `wrangler.toml` `max_instances`
 * even if a job originally held an Azure hybrid slot and later failed over to Cloudflare.
 */
export function resolveSafeCloudflarePoolName(
  poolKey: ContainerPoolKey,
  poolName?: string | null,
  slotIndex?: number | null
): string {
  const cfg = CONTAINER_POOL_CONFIGS[poolKey];
  if (poolName && poolName.startsWith(`${cfg.prefix}-`)) {
    return poolName;
  }
  const numeric = typeof slotIndex === 'number' && Number.isFinite(slotIndex) ? Math.floor(slotIndex) : 1;
  const wrapped = ((Math.max(1, numeric) - 1) % cfg.maxSlots) + 1;
  return `${cfg.prefix}-${wrapped}`;
}

export class ContainerPoolCoordinator {
  private pools: Record<ContainerPoolKey, PoolRuntimeState>;

  constructor(azureConfigured?: HybridAzurePoolMap) {
    this.pools = {
      office: this.createInitialPool('office', Boolean(azureConfigured?.office)),
      asset: this.createInitialPool('asset', Boolean(azureConfigured?.asset)),
      media: this.createInitialPool('media', Boolean(azureConfigured?.media)),
      niche: this.createInitialPool('niche', Boolean(azureConfigured?.niche)),
    };
  }

  private createInitialPool(poolKey: ContainerPoolKey, azureEnabled: boolean): PoolRuntimeState {
    const cfg = CONTAINER_POOL_CONFIGS[poolKey];
    const slots: SlotLeaseRecord[] = [];
    for (let i = 1; i <= cfg.maxSlots; i++) {
      slots.push({
        slotIndex: i,
        poolName: `${cfg.prefix}-${i}`,
        provider: 'cloudflare',
        activeJobId: null,
        leasedAtMs: null,
        leaseExpiresAtMs: null,
        lastReleasedAtMs: null,
        usedWarmOnCurrentJob: false,
      });
    }
    if (azureEnabled) {
      for (let j = 1; j <= cfg.azureMaxReplicas; j++) {
        slots.push({
          slotIndex: cfg.maxSlots + j,
          poolName: `${cfg.azurePrefix}-${j}`,
          provider: 'azure',
          activeJobId: null,
          leasedAtMs: null,
          leaseExpiresAtMs: null,
          lastReleasedAtMs: null,
          usedWarmOnCurrentJob: false,
        });
      }
    }
    return {
      azureEnabled,
      slots,
      waiting: [],
      recentDurationsMs: [],
      completedCount: 0,
    };
  }

  /**
   * Dynamically reconciles active Azure Container Apps replicas (`maxReplicas` from Bicep)
   * per pool without disturbing any currently leased slots.
   */
  configureHybridPools(azureConfigured?: HybridAzurePoolMap): void {
    if (!azureConfigured) return;
    for (const poolKey of POOL_KEYS_ORDERED) {
      const wantAzure = Boolean(azureConfigured[poolKey]);
      const state = this.pools[poolKey];
      const cfg = CONTAINER_POOL_CONFIGS[poolKey];
      state.azureEnabled = wantAzure;

      if (wantAzure) {
        for (let j = 1; j <= cfg.azureMaxReplicas; j++) {
          const targetIdx = cfg.maxSlots + j;
          if (!state.slots.some((s) => s.slotIndex === targetIdx)) {
            state.slots.push({
              slotIndex: targetIdx,
              poolName: `${cfg.azurePrefix}-${j}`,
              provider: 'azure',
              activeJobId: null,
              leasedAtMs: null,
              leaseExpiresAtMs: null,
              lastReleasedAtMs: null,
              usedWarmOnCurrentJob: false,
            });
          }
        }
        state.slots.sort((a, b) => a.slotIndex - b.slotIndex);
      } else {
        // Keep all Cloudflare slots + any Azure slot that still holds an active lease until released
        state.slots = state.slots.filter(
          (s) => s.provider === 'cloudflare' || s.activeJobId !== null
        );
      }
    }
  }

  getEffectiveMaxSlots(poolKey: ContainerPoolKey): number {
    return this.pools[poolKey].slots.length;
  }

  /**
   * Automatically releases any slot whose lease exceeded its hard TTL (e.g., container crash).
   */
  reclaimExpiredLeases(nowMs = Date.now()): number {
    let reclaimed = 0;
    for (const key of POOL_KEYS_ORDERED) {
      const state = this.pools[key];
      for (const slot of state.slots) {
        if (slot.activeJobId && slot.leaseExpiresAtMs !== null && nowMs >= slot.leaseExpiresAtMs) {
          slot.activeJobId = null;
          slot.leasedAtMs = null;
          slot.leaseExpiresAtMs = null;
          slot.lastReleasedAtMs = nowMs;
          slot.usedWarmOnCurrentJob = false;
          reclaimed++;
        }
      }
      if (!state.azureEnabled) {
        state.slots = state.slots.filter(
          (s) => s.provider === 'cloudflare' || s.activeJobId !== null
        );
      }
    }
    return reclaimed;
  }

  private isEntryAgingBoosted(entry: WaitingQueueEntry, nowMs: number): boolean {
    return entry.priorityTier === 'standard' && nowMs - entry.enqueuedAtMs >= GUEST_AGING_BOOST_MS;
  }

  private effectivePriorityScore(entry: WaitingQueueEntry, nowMs: number): number {
    if (entry.priorityTier === 'sso_priority') return 1;
    if (this.isEntryAgingBoosted(entry, nowMs)) return 2; // Aged guest beats brand-new SSO to guarantee zero starvation
    return 0;
  }

  private sortWaitingQueue(poolKey: ContainerPoolKey, nowMs: number): void {
    const waiting = this.pools[poolKey].waiting;
    waiting.sort((a, b) => {
      const pa = this.effectivePriorityScore(a, nowMs);
      const pb = this.effectivePriorityScore(b, nowMs);
      if (pa !== pb) return pb - pa;
      return a.enqueuedAtMs - b.enqueuedAtMs;
    });
  }

  getAverageDurationSec(poolKey: ContainerPoolKey): number {
    const cfg = CONTAINER_POOL_CONFIGS[poolKey];
    const recent = this.pools[poolKey].recentDurationsMs;
    if (recent.length === 0) return cfg.defaultDurationSec;
    const sum = recent.reduce((acc, v) => acc + v, 0);
    return Math.max(2, Math.round(sum / recent.length / 1000));
  }

  /**
   * Registers a newly created cloud job into the pool's waiting queue before container execution begins.
   * Idempotent if the same jobId is already queued or running.
   */
  enqueueJob(params: {
    jobId: string;
    poolKey: ContainerPoolKey;
    priorityTier: JobPriorityTier;
    inputBytes?: number;
    nowMs?: number;
  }): JobQueueTelemetry {
    const nowMs = params.nowMs ?? Date.now();
    this.reclaimExpiredLeases(nowMs);
    const state = this.pools[params.poolKey];

    const alreadyActive = state.slots.find((s) => s.activeJobId === params.jobId);
    if (!alreadyActive) {
      const existingIdx = state.waiting.findIndex((w) => w.jobId === params.jobId);
      if (existingIdx === -1) {
        state.waiting.push({
          jobId: params.jobId,
          poolKey: params.poolKey,
          priorityTier: params.priorityTier,
          enqueuedAtMs: nowMs,
          inputBytes: Math.max(0, params.inputBytes ?? 0),
        });
      }
      this.sortWaitingQueue(params.poolKey, nowMs);
    }

    return this.getJobTelemetry(params.jobId, params.poolKey, nowMs)!;
  }

  /**
   * Attempts to lease a container slot for `jobId` using:
   * 1. Priority ordering (SSO priority & aged guest jobs claim free slots before lower-priority queued jobs).
   * 2. Provider preference (`cloudflare` | `azure` | `any`) honoring 50:50 Round-Robin with automatic
   *    cross-provider overflow when the preferred provider is saturated.
   * 3. Warm-slot first selection (reuses containers still warm within `warmWindowMs` before cold-starting).
   * 4. Safe overflow backpressure when all active hybrid slots (up to `8/8/4/4`) are busy.
   */
  acquireSlot(params: {
    jobId: string;
    poolKey: ContainerPoolKey;
    priorityTier: JobPriorityTier;
    preferredProvider?: ContainerSlotProvider | 'any';
    inputBytes?: number;
    nowMs?: number;
  }): AcquireSlotResult {
    const nowMs = params.nowMs ?? Date.now();
    this.reclaimExpiredLeases(nowMs);

    const cfg = CONTAINER_POOL_CONFIGS[params.poolKey];
    const state = this.pools[params.poolKey];

    // Re-entrant check: if this job already holds a slot, return it cleanly.
    const existingSlot = state.slots.find((s) => s.activeJobId === params.jobId);
    if (existingSlot) {
      const avgSec = this.getAverageDurationSec(params.poolKey);
      const elapsedSec = existingSlot.leasedAtMs ? Math.floor((nowMs - existingSlot.leasedAtMs) / 1000) : 0;
      return {
        acquired: true,
        poolKey: params.poolKey,
        slotIndex: existingSlot.slotIndex,
        poolName: existingSlot.poolName,
        provider: existingSlot.provider,
        usedWarmSlot: existingSlot.usedWarmOnCurrentJob,
        queuePosition: null,
        totalWaitingInPool: state.waiting.length,
        etaSeconds: Math.max(1, avgSec - elapsedSec),
        retryDelaySeconds: 0,
      };
    }

    // Ensure the job is tracked in the waiting queue with accurate priority ordering.
    if (!state.waiting.some((w) => w.jobId === params.jobId)) {
      state.waiting.push({
        jobId: params.jobId,
        poolKey: params.poolKey,
        priorityTier: params.priorityTier,
        enqueuedAtMs: nowMs,
        inputBytes: Math.max(0, params.inputBytes ?? 0),
      });
    }
    this.sortWaitingQueue(params.poolKey, nowMs);

    const waitingIndex = state.waiting.findIndex((w) => w.jobId === params.jobId);
    const freeSlots = state.slots.filter((s) => s.activeJobId === null);

    // Check if there is a free slot AND this job sits within the top `freeSlots.length` priority positions
    if (freeSlots.length > 0 && waitingIndex >= 0 && waitingIndex < freeSlots.length) {
      const pref = params.preferredProvider && params.preferredProvider !== 'any' ? params.preferredProvider : null;
      const preferredFree = pref ? freeSlots.filter((s) => s.provider === pref) : [];
      const candidatePool = preferredFree.length > 0 ? preferredFree : freeSlots;

      // Pick warm idle slot first (most recently released within warmWindowMs), otherwise lowest-index cold slot
      const warmCandidates = candidatePool
        .filter((s) => s.lastReleasedAtMs !== null && nowMs - s.lastReleasedAtMs < cfg.warmWindowMs)
        .sort((a, b) => (b.lastReleasedAtMs ?? 0) - (a.lastReleasedAtMs ?? 0));

      const chosen = warmCandidates[0] ?? [...candidatePool].sort((a, b) => a.slotIndex - b.slotIndex)[0];
      const usedWarmSlot = warmCandidates.length > 0;

      chosen.activeJobId = params.jobId;
      chosen.leasedAtMs = nowMs;
      chosen.leaseExpiresAtMs = nowMs + cfg.leaseTtlMs;
      chosen.usedWarmOnCurrentJob = usedWarmSlot;

      state.waiting.splice(waitingIndex, 1);

      return {
        acquired: true,
        poolKey: params.poolKey,
        slotIndex: chosen.slotIndex,
        poolName: chosen.poolName,
        provider: chosen.provider,
        usedWarmSlot,
        queuePosition: null,
        totalWaitingInPool: state.waiting.length,
        etaSeconds: this.getAverageDurationSec(params.poolKey),
        retryDelaySeconds: 0,
      };
    }

    // Pool is full (up to 8/8 or 4/4 when hybrid active, or 4/4 / 2/2 CF-only): keep queued safely!
    const pos = Math.max(1, waitingIndex + 1);
    const etaSeconds = this.estimateWaitSeconds(params.poolKey, pos, nowMs);
    const retryDelaySeconds = Math.max(3, Math.min(12, Math.ceil(etaSeconds / 3)));

    return {
      acquired: false,
      poolKey: params.poolKey,
      slotIndex: null,
      poolName: null,
      provider: null,
      usedWarmSlot: false,
      queuePosition: pos,
      totalWaitingInPool: state.waiting.length,
      etaSeconds,
      retryDelaySeconds,
    };
  }

  /**
   * Releases the container slot after job completion or terminal failure, marking the slot
   * as `idle_warm` so the very next queued user immediately reuses it with 0s cold-start.
   */
  releaseSlot(params: {
    jobId: string;
    poolKey?: ContainerPoolKey;
    durationMs?: number;
    nowMs?: number;
  }): { released: boolean; poolKey: ContainerPoolKey | null; slotIndex: number | null } {
    const nowMs = params.nowMs ?? Date.now();
    const keysToSearch = params.poolKey ? [params.poolKey] : [...POOL_KEYS_ORDERED];

    for (const key of keysToSearch) {
      const state = this.pools[key];
      // Remove from waiting queue if cancelled/failed while waiting
      const waitIdx = state.waiting.findIndex((w) => w.jobId === params.jobId);
      if (waitIdx !== -1) {
        state.waiting.splice(waitIdx, 1);
      }

      const slot = state.slots.find((s) => s.activeJobId === params.jobId);
      if (slot) {
        const measuredMs =
          typeof params.durationMs === 'number' && params.durationMs > 0
            ? params.durationMs
            : slot.leasedAtMs
              ? Math.max(500, nowMs - slot.leasedAtMs)
              : null;

        if (measuredMs !== null) {
          state.recentDurationsMs.push(measuredMs);
          if (state.recentDurationsMs.length > 20) {
            state.recentDurationsMs.shift();
          }
          state.completedCount += 1;
        }

        slot.activeJobId = null;
        slot.leasedAtMs = null;
        slot.leaseExpiresAtMs = null;
        slot.lastReleasedAtMs = nowMs;
        slot.usedWarmOnCurrentJob = false;
        const releasedIndex = slot.slotIndex;
        if (!state.azureEnabled && slot.provider === 'azure') {
          state.slots = state.slots.filter((s) => s.slotIndex !== releasedIndex);
        }
        return { released: true, poolKey: key, slotIndex: releasedIndex };
      }
    }

    return { released: false, poolKey: null, slotIndex: null };
  }

  /**
   * Computes realistic dynamic ETA (seconds) for a job at 1-based `queuePosition`.
   * Accounts for remaining time on currently running slots + batch waves across effective `maxSlots`.
   */
  estimateWaitSeconds(poolKey: ContainerPoolKey, queuePosition: number, nowMs = Date.now()): number {
    const state = this.pools[poolKey];
    const effectiveMaxSlots = Math.max(1, state.slots.length);
    const avgSec = this.getAverageDurationSec(poolKey);

    const remainingActiveSecs = state.slots
      .filter((s) => s.activeJobId !== null && s.leasedAtMs !== null)
      .map((s) => {
        const elapsedSec = Math.max(0, (nowMs - (s.leasedAtMs ?? nowMs)) / 1000);
        return Math.max(2, avgSec - elapsedSec);
      })
      .sort((a, b) => a - b);

    if (remainingActiveSecs.length < effectiveMaxSlots) {
      // At least one slot is free right now; wait is just queue dispatch latency (~2s) + own conversion time
      return Math.max(2, Math.round(avgSec * 0.5));
    }

    const waveIndex = Math.floor((queuePosition - 1) / effectiveMaxSlots);
    const slotInWave = (queuePosition - 1) % effectiveMaxSlots;
    const baseRemaining = remainingActiveSecs[slotInWave] ?? avgSec;
    return Math.max(2, Math.round(baseRemaining + waveIndex * avgSec));
  }

  getJobTelemetry(
    jobId: string,
    hintPoolKey?: ContainerPoolKey,
    nowMs = Date.now()
  ): JobQueueTelemetry | null {
    this.reclaimExpiredLeases(nowMs);
    const keys = hintPoolKey ? [hintPoolKey] : [...POOL_KEYS_ORDERED];

    for (const key of keys) {
      const cfg = CONTAINER_POOL_CONFIGS[key];
      const state = this.pools[key];
      const effectiveMaxSlots = state.slots.length;
      this.sortWaitingQueue(key, nowMs);

      const busySlots = state.slots.filter((s) => s.activeJobId !== null).length;
      const warmIdleSlots = state.slots.filter(
        (s) => s.activeJobId === null && s.lastReleasedAtMs !== null && nowMs - s.lastReleasedAtMs < cfg.warmWindowMs
      ).length;

      const activeSlot = state.slots.find((s) => s.activeJobId === jobId);
      if (activeSlot) {
        const avgSec = this.getAverageDurationSec(key);
        const elapsedSec = activeSlot.leasedAtMs ? Math.floor((nowMs - activeSlot.leasedAtMs) / 1000) : 0;
        return {
          jobId,
          poolKey: key,
          status: 'processing',
          priorityTier: 'standard', // caller overrides with stored job priorityTier when known
          agingBoosted: false,
          queuePosition: null,
          totalWaitingInPool: state.waiting.length,
          assignedSlot: activeSlot.slotIndex,
          usedWarmSlot: activeSlot.usedWarmOnCurrentJob,
          etaSeconds: Math.max(1, avgSec - elapsedSec),
          busySlots,
          maxSlots: effectiveMaxSlots,
          warmIdleSlots,
          updatedAt: new Date(nowMs).toISOString(),
        };
      }

      const waitIdx = state.waiting.findIndex((w) => w.jobId === jobId);
      if (waitIdx !== -1) {
        const entry = state.waiting[waitIdx];
        const pos = waitIdx + 1;
        return {
          jobId,
          poolKey: key,
          status: 'queued',
          priorityTier: entry.priorityTier,
          agingBoosted: this.isEntryAgingBoosted(entry, nowMs),
          queuePosition: pos,
          totalWaitingInPool: state.waiting.length,
          assignedSlot: null,
          usedWarmSlot: false,
          etaSeconds: this.estimateWaitSeconds(key, pos, nowMs),
          busySlots,
          maxSlots: effectiveMaxSlots,
          warmIdleSlots,
          updatedAt: new Date(nowMs).toISOString(),
        };
      }
    }

    return null;
  }

  getPoolSnapshot(
    poolKey: ContainerPoolKey,
    authorizedJobIds?: ReadonlySet<string>,
    nowMs = Date.now()
  ): ContainerPoolSnapshot {
    this.reclaimExpiredLeases(nowMs);
    const cfg = CONTAINER_POOL_CONFIGS[poolKey];
    const state = this.pools[poolKey];
    this.sortWaitingQueue(poolKey, nowMs);

    let busySlots = 0;
    let cloudflareBusySlots = 0;
    let azureBusySlots = 0;
    let warmIdleSlots = 0;
    let coldIdleSlots = 0;

    const slots: ContainerSlotSnapshot[] = state.slots.map((slot) => {
      if (slot.activeJobId) {
        busySlots++;
        if (slot.provider === 'azure') azureBusySlots++;
        else cloudflareBusySlots++;
        const leaseRemainingSec = slot.leaseExpiresAtMs
          ? Math.max(0, Math.ceil((slot.leaseExpiresAtMs - nowMs) / 1000))
          : 0;
        return {
          slotIndex: slot.slotIndex,
          poolName: slot.poolName,
          provider: slot.provider,
          state: 'busy',
          warmRemainingSec: 0,
          leaseRemainingSec,
          // Privacy guard: NEVER expose another user's jobId!
          activeJobId: authorizedJobIds?.has(slot.activeJobId) ? slot.activeJobId : null,
        };
      }

      const warmElapsed = slot.lastReleasedAtMs !== null ? nowMs - slot.lastReleasedAtMs : Infinity;
      if (warmElapsed < cfg.warmWindowMs) {
        warmIdleSlots++;
        return {
          slotIndex: slot.slotIndex,
          poolName: slot.poolName,
          provider: slot.provider,
          state: 'idle_warm',
          warmRemainingSec: Math.max(1, Math.ceil((cfg.warmWindowMs - warmElapsed) / 1000)),
          leaseRemainingSec: 0,
          activeJobId: null,
        };
      }

      coldIdleSlots++;
      return {
        slotIndex: slot.slotIndex,
        poolName: slot.poolName,
        provider: slot.provider,
        state: 'idle_cold',
        warmRemainingSec: 0,
        leaseRemainingSec: 0,
        activeJobId: null,
      };
    });

    const ssoWaitingCount = state.waiting.filter((w) => w.priorityTier === 'sso_priority').length;
    const cloudflareMaxSlots = state.slots.filter((s) => s.provider === 'cloudflare').length;
    const azureMaxSlots = state.slots.filter((s) => s.provider === 'azure').length;
    const effectiveMaxSlots = state.slots.length;

    return {
      poolKey,
      label: cfg.label,
      instanceType: cfg.instanceType,
      sleepAfterSec: cfg.sleepAfterSec,
      maxSlots: effectiveMaxSlots,
      cloudflareMaxSlots,
      azureMaxSlots,
      hybridEnabled: azureMaxSlots > 0,
      busySlots,
      cloudflareBusySlots,
      azureBusySlots,
      warmIdleSlots,
      coldIdleSlots,
      waitingCount: state.waiting.length,
      ssoWaitingCount,
      avgDurationSec: this.getAverageDurationSec(poolKey),
      isFull: busySlots >= effectiveMaxSlots,
      slots,
    };
  }

  /**
   * Builds the privacy-safe response for `GET /api/v1/queue/status`.
   * Only returns individual job telemetry for IDs explicitly verified as owned by the caller.
   */
  buildStatusResponse(params: {
    authorizedJobIds?: ReadonlySet<string>;
    priorityByJobId?: ReadonlyMap<string, JobPriorityTier>;
    nowMs?: number;
  }): QueueStatusResponse {
    const nowMs = params.nowMs ?? Date.now();
    this.reclaimExpiredLeases(nowMs);

    const pools: Record<ContainerPoolKey, ContainerPoolSnapshot> = {
      office: this.getPoolSnapshot('office', params.authorizedJobIds, nowMs),
      asset: this.getPoolSnapshot('asset', params.authorizedJobIds, nowMs),
      media: this.getPoolSnapshot('media', params.authorizedJobIds, nowMs),
      niche: this.getPoolSnapshot('niche', params.authorizedJobIds, nowMs),
    };

    const jobs: Record<string, JobQueueTelemetry> = {};
    if (params.authorizedJobIds) {
      for (const jobId of params.authorizedJobIds) {
        const telemetry = this.getJobTelemetry(jobId, undefined, nowMs);
        if (telemetry) {
          const knownPriority = params.priorityByJobId?.get(jobId);
          if (knownPriority) {
            telemetry.priorityTier = knownPriority;
          }
          jobs[jobId] = telemetry;
        }
      }
    }

    return {
      timestamp: new Date(nowMs).toISOString(),
      pools,
      jobs,
    };
  }
}

export function formatEtaLabel(seconds: number, lang: 'id' | 'en'): string {
  const clamped = Math.max(1, Math.round(seconds));
  if (clamped < 60) {
    return lang === 'id' ? `~${clamped} dtk` : `~${clamped}s`;
  }
  const mins = Math.floor(clamped / 60);
  const rem = clamped % 60;
  if (rem === 0) {
    return lang === 'id' ? `~${mins} mnt` : `~${mins}m`;
  }
  return lang === 'id' ? `~${mins} mnt ${rem} dtk` : `~${mins}m ${rem}s`;
}
