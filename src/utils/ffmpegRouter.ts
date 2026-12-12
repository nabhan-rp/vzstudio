/**
 * VZ Convert (convert.vz.gay) — Hybrid FFmpeg Routing, Auto-Rotation & Circuit Breaker Engine.
 * Supports 5 operational modes across Cloudflare Containers (`MediaFfmpegContainer`) and
 * external Azure Container Apps / Portable VPS FFmpeg workers (`MEDIA_WORKER_URL`):
 *  1. `cf_primary_azure_fallback` (default): CF Containers primary, instant retry to Azure + 5m cooldown on failure
 *  2. `azure_primary_cf_fallback`: Azure primary (drain credits first), instant retry to CF Containers + 5m cooldown
 *  3. `auto_rotate_hybrid`: Both ON, balanced 50:50 Round-Robin rotation + instant auto-failover + 5m cooldown
 *  4. `cf_only`: Cloudflare Containers only
 *  5. `azure_only`: External Azure/VPS FFmpeg worker only
 *
 * Pure Web-standard TypeScript so it executes identically on Cloudflare Workers Paid and Node.js Express.
 */
import type {
  FfmpegEngineCircuitState,
  FfmpegEngineTarget,
  FfmpegFailoverEvent,
  FfmpegRoutingMode,
  FfmpegRoutingStateSnapshot,
} from '../types/converter';

export const DEFAULT_FFMPEG_ROUTING_MODE: FfmpegRoutingMode = 'cf_primary_azure_fallback';
export const DEFAULT_FFMPEG_CIRCUIT_COOLDOWN_SEC = 300; // 5 minutes
export const DEFAULT_FFMPEG_REQUEST_TIMEOUT_MS = 15_000;

export const VALID_FFMPEG_ROUTING_MODES: readonly FfmpegRoutingMode[] = [
  'cf_primary_azure_fallback',
  'azure_primary_cf_fallback',
  'auto_rotate_hybrid',
  'cf_only',
  'azure_only',
] as const;

export const FFMPEG_ROUTING_MODE_META: Record<
  FfmpegRoutingMode,
  {
    code: FfmpegRoutingMode;
    label: { id: string; en: string };
    summary: { id: string; en: string };
  }
> = {
  cf_primary_azure_fallback: {
    code: 'cf_primary_azure_fallback',
    label: {
      id: 'CF Containers Utama + Fallback Azure',
      en: 'CF Containers Primary + Azure Fallback',
    },
    summary: {
      id: 'Prioritaskan MediaFfmpegContainer Cloudflare (standard-2 · 1 vCPU / 6 GiB · sleep 1m); beralih instan ke Azure jika gagal/timeout (cooldown 5m).',
      en: 'Prioritize Cloudflare MediaFfmpegContainer (standard-2 · 1 vCPU / 6 GiB · 1m sleep); instant retry to Azure on failure/timeout (5m cooldown).',
    },
  },
  azure_primary_cf_fallback: {
    code: 'azure_primary_cf_fallback',
    label: {
      id: 'Azure Utama + Fallback CF Containers',
      en: 'Azure Primary + CF Containers Fallback',
    },
    summary: {
      id: 'Gunakan Azure Container Apps terlebih dahulu (habiskan kredit Edu); otomatis beralih instan ke CF Containers jika Azure penuh/habis.',
      en: 'Use Azure Container Apps first (utilize student credits); instant fallback to CF Containers if Azure is unavailable.',
    },
  },
  auto_rotate_hybrid: {
    code: 'auto_rotate_hybrid',
    label: {
      id: 'Hybrid 2-2nya ON (Rotasi 50:50 + Auto-Switch)',
      en: 'Hybrid Both ON (50:50 Rotation + Auto-Switch)',
    },
    summary: {
      id: 'Aktifkan Cloudflare Containers & Azure bersamaan secara bergantian (Round-Robin 50:50) dengan auto-failover instan + cooldown 5m.',
      en: 'Run Cloudflare Containers & Azure simultaneously with 50:50 Round-Robin rotation, instant failover, and 5m circuit cooldown.',
    },
  },
  cf_only: {
    code: 'cf_only',
    label: {
      id: 'Cloudflare Containers Only',
      en: 'Cloudflare Containers Only',
    },
    summary: {
      id: '100% pemrosesan FFmpeg Video/Audio di MediaFfmpegContainer Cloudflare tanpa memanggil endpoint Azure.',
      en: '100% FFmpeg Video/Audio processing inside Cloudflare MediaFfmpegContainer without calling Azure.',
    },
  },
  azure_only: {
    code: 'azure_only',
    label: {
      id: 'Azure / External Worker Only',
      en: 'Azure / External Worker Only',
    },
    summary: {
      id: '100% pemrosesan FFmpeg Video/Audio diteruskan ke MEDIA_WORKER_URL (Azure Container Apps / VPS portabel).',
      en: '100% FFmpeg Video/Audio processing routed strictly to MEDIA_WORKER_URL (Azure Container Apps / portable VPS).',
    },
  },
};

export function isValidFfmpegRoutingMode(raw: unknown): raw is FfmpegRoutingMode {
  return typeof raw === 'string' && (VALID_FFMPEG_ROUTING_MODES as readonly string[]).includes(raw.trim());
}

export function parseFfmpegRoutingMode(
  raw: string | null | undefined,
  fallback: FfmpegRoutingMode = DEFAULT_FFMPEG_ROUTING_MODE
): FfmpegRoutingMode {
  if (!raw) return fallback;
  const normalized = raw.trim().toLowerCase();
  if (isValidFfmpegRoutingMode(normalized)) return normalized;
  return fallback;
}

export function parsePositiveInt(raw: string | number | undefined, fallback: number, min = 1, max = 3600): number {
  const num = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(num) || num < min) return fallback;
  return Math.min(Math.round(num), max);
}

export interface EngineRuntimeRecord {
  openUntilMs: number;
  consecutiveFailures: number;
  lastError: string | null;
  totalDispatched: number;
  totalFailures: number;
  lastUsedAt: string | null;
}

export interface HybridFfmpegRouterState {
  overrideMode: FfmpegRoutingMode | null;
  rotationCounter: number;
  engines: Record<FfmpegEngineTarget, EngineRuntimeRecord>;
  lastFailoverEvent: FfmpegFailoverEvent | null;
}

export function createInitialRouterState(): HybridFfmpegRouterState {
  return {
    overrideMode: null,
    rotationCounter: 0,
    engines: {
      cf_container: {
        openUntilMs: 0,
        consecutiveFailures: 0,
        lastError: null,
        totalDispatched: 0,
        totalFailures: 0,
        lastUsedAt: null,
      },
      azure_worker: {
        openUntilMs: 0,
        consecutiveFailures: 0,
        lastError: null,
        totalDispatched: 0,
        totalFailures: 0,
        lastUsedAt: null,
      },
    },
    lastFailoverEvent: null,
  };
}

export interface ExecutionPlanInput {
  mode: FfmpegRoutingMode;
  cfConfigured: boolean;
  azureConfigured: boolean;
  engines: Record<FfmpegEngineTarget, { openUntilMs: number }>;
  rotationCounter: number;
  nowMs?: number;
}

export interface ExecutionPlanResult {
  plan: FfmpegEngineTarget[];
  skippedByCooldown: FfmpegEngineTarget[];
  nextRotationCounter: number;
  usedHalfOpenProbe: boolean;
  reason: string;
}

/**
 * Pure decision function that calculates the ordered FFmpeg execution plan
 * based on active routing mode, configured engines, 50:50 rotation counter,
 * and 5-minute circuit breaker cooldown windows.
 */
export function buildFfmpegExecutionPlan(input: ExecutionPlanInput): ExecutionPlanResult {
  const nowMs = input.nowMs ?? Date.now();
  let desiredOrder: FfmpegEngineTarget[];
  let nextRotationCounter = input.rotationCounter;

  switch (input.mode) {
    case 'cf_only':
      desiredOrder = ['cf_container'];
      break;
    case 'azure_only':
      desiredOrder = ['azure_worker'];
      break;
    case 'azure_primary_cf_fallback':
      desiredOrder = ['azure_worker', 'cf_container'];
      break;
    case 'auto_rotate_hybrid': {
      const cfFirst = input.rotationCounter % 2 === 0;
      desiredOrder = cfFirst ? ['cf_container', 'azure_worker'] : ['azure_worker', 'cf_container'];
      nextRotationCounter = input.rotationCounter + 1;
      break;
    }
    case 'cf_primary_azure_fallback':
    default:
      desiredOrder = ['cf_container', 'azure_worker'];
      break;
  }

  const available = desiredOrder.filter((eng) =>
    eng === 'cf_container' ? input.cfConfigured : input.azureConfigured
  );

  if (available.length === 0) {
    return {
      plan: [],
      skippedByCooldown: [],
      nextRotationCounter,
      usedHalfOpenProbe: false,
      reason: `Tidak ada engine FFmpeg aktif yang sesuai mode ${input.mode}.`,
    };
  }

  const healthy: FfmpegEngineTarget[] = [];
  const cooling: FfmpegEngineTarget[] = [];

  for (const eng of available) {
    if (input.engines[eng].openUntilMs > nowMs) {
      cooling.push(eng);
    } else {
      healthy.push(eng);
    }
  }

  if (healthy.length > 0) {
    const skippedMsg =
      cooling.length > 0 ? ` (bypass cooldown 5m: ${cooling.join(', ')})` : '';
    return {
      plan: healthy,
      skippedByCooldown: cooling,
      nextRotationCounter,
      usedHalfOpenProbe: false,
      reason: `Urutan eksekusi [${healthy.join(' -> ')}] untuk mode ${input.mode}${skippedMsg}`,
    };
  }

  // All configured engines are currently in cooldown — pick the earliest-recovering engine as half-open probe
  const earliestRecovering = [...cooling].sort(
    (a, b) => input.engines[a].openUntilMs - input.engines[b].openUntilMs
  );
  return {
    plan: earliestRecovering,
    skippedByCooldown: [],
    nextRotationCounter,
    usedHalfOpenProbe: true,
    reason: `Semua engine dalam cooldown; mencoba half-open probe [${earliestRecovering.join(' -> ')}].`,
  };
}

export interface HybridDispatchAttempt {
  engine: FfmpegEngineTarget;
  ok: boolean;
  error?: string;
}

export interface HybridDispatchOutcome<T> {
  ok: boolean;
  engineUsed: FfmpegEngineTarget | null;
  didFailover: boolean;
  attempts: HybridDispatchAttempt[];
  result?: T;
  error?: string;
}

/**
 * Executes a media conversion dispatch against the computed execution plan with
 * instant zero-drop failover to the backup engine and 5-minute circuit breaker cooldown.
 */
export async function executeWithHybridFfmpegFailover<T>(params: {
  state: HybridFfmpegRouterState;
  mode: FfmpegRoutingMode;
  cfConfigured: boolean;
  azureConfigured: boolean;
  cooldownSeconds?: number;
  nowMs?: number;
  simulated?: boolean;
  executor: (engine: FfmpegEngineTarget) => Promise<T>;
}): Promise<HybridDispatchOutcome<T>> {
  const nowMs = params.nowMs ?? Date.now();
  const cooldownSec = params.cooldownSeconds ?? DEFAULT_FFMPEG_CIRCUIT_COOLDOWN_SEC;

  const planResult = buildFfmpegExecutionPlan({
    mode: params.mode,
    cfConfigured: params.cfConfigured,
    azureConfigured: params.azureConfigured,
    engines: params.state.engines,
    rotationCounter: params.state.rotationCounter,
    nowMs,
  });

  params.state.rotationCounter = planResult.nextRotationCounter;

  if (planResult.plan.length === 0) {
    return {
      ok: false,
      engineUsed: null,
      didFailover: false,
      attempts: [],
      error: planResult.reason,
    };
  }

  const attempts: HybridDispatchAttempt[] = [];
  let firstFailedEngine: FfmpegEngineTarget | null = null;
  let firstFailureReason = '';

  for (const engine of planResult.plan) {
    const rec = params.state.engines[engine];
    try {
      const result = await params.executor(engine);
      rec.totalDispatched += 1;
      rec.consecutiveFailures = 0;
      rec.openUntilMs = 0;
      rec.lastError = null;
      rec.lastUsedAt = new Date(nowMs).toISOString();
      attempts.push({ engine, ok: true });

      const didFailover = firstFailedEngine !== null && firstFailedEngine !== engine;
      if (didFailover && firstFailedEngine) {
        params.state.lastFailoverEvent = {
          at: new Date(nowMs).toISOString(),
          from: firstFailedEngine,
          to: engine,
          reason: firstFailureReason || 'Engine utama gagal / timeout',
          simulated: Boolean(params.simulated),
        };
      }

      return {
        ok: true,
        engineUsed: engine,
        didFailover,
        attempts,
        result,
      };
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err || 'Unknown FFmpeg worker error');
      rec.consecutiveFailures += 1;
      rec.totalFailures += 1;
      rec.lastError = errMsg.slice(0, 240);
      rec.openUntilMs = nowMs + cooldownSec * 1000;
      attempts.push({ engine, ok: false, error: rec.lastError });

      if (!firstFailedEngine) {
        firstFailedEngine = engine;
        firstFailureReason = rec.lastError;
      }
    }
  }

  return {
    ok: false,
    engineUsed: null,
    didFailover: attempts.length > 1,
    attempts,
    error: attempts.map((a) => `${a.engine}: ${a.error || 'failed'}`).join(' | '),
  };
}

export function resetFfmpegCircuitBreaker(
  state: HybridFfmpegRouterState,
  target: FfmpegEngineTarget | 'all' = 'all'
): void {
  const targets: FfmpegEngineTarget[] =
    target === 'all' ? ['cf_container', 'azure_worker'] : [target];
  for (const eng of targets) {
    state.engines[eng].openUntilMs = 0;
    state.engines[eng].consecutiveFailures = 0;
    state.engines[eng].lastError = null;
  }
}

export function buildFfmpegRoutingSnapshot(params: {
  state: HybridFfmpegRouterState;
  defaultMode: FfmpegRoutingMode;
  source: FfmpegRoutingStateSnapshot['source'];
  cooldownSeconds: number;
  requestTimeoutMs: number;
  cfConfigured: boolean;
  azureConfigured: boolean;
  azureHost: string | null;
  nowMs?: number;
}): FfmpegRoutingStateSnapshot {
  const nowMs = params.nowMs ?? Date.now();
  const effectiveMode = params.state.overrideMode ?? params.defaultMode;

  const toEngineView = (
    engine: FfmpegEngineTarget,
    label: string,
    configured: boolean
  ): FfmpegEngineCircuitState => {
    const rec = params.state.engines[engine];
    const remainingMs = Math.max(0, rec.openUntilMs - nowMs);
    const remainingCooldownSec = Math.ceil(remainingMs / 1000);
    const status: FfmpegEngineCircuitState['status'] = !configured
      ? 'unconfigured'
      : remainingCooldownSec > 0
        ? 'cooldown'
        : 'healthy';
    return {
      engine,
      label,
      configured,
      status,
      openUntilIso: remainingCooldownSec > 0 ? new Date(rec.openUntilMs).toISOString() : null,
      remainingCooldownSec,
      consecutiveFailures: rec.consecutiveFailures,
      lastError: rec.lastError,
      totalDispatched: rec.totalDispatched,
      totalFailures: rec.totalFailures,
      lastUsedAt: rec.lastUsedAt,
    };
  };

  return {
    mode: effectiveMode,
    defaultMode: params.defaultMode,
    source: params.source,
    cooldownSeconds: params.cooldownSeconds,
    requestTimeoutMs: params.requestTimeoutMs,
    rotationCounter: params.state.rotationCounter,
    cfConfigured: params.cfConfigured,
    azureConfigured: params.azureConfigured,
    azureHost: params.azureHost,
    engines: {
      cf_container: toEngineView(
        'cf_container',
        'Cloudflare MediaFfmpegContainer (standard-2 · 1 vCPU / 6 GiB · sleep 1m)',
        params.cfConfigured
      ),
      azure_worker: toEngineView(
        'azure_worker',
        params.azureHost
          ? `Azure / External FFmpeg Worker (${params.azureHost})`
          : 'Azure Container Apps / External FFmpeg Worker (MEDIA_WORKER_URL)',
        params.azureConfigured
      ),
    },
    lastFailoverEvent: params.state.lastFailoverEvent,
  };
}
