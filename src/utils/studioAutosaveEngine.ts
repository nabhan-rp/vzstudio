/**
 * VZ Media Studio — Cursor-Safe `.vzstudio` Cloud Autosave Engine
 *
 * Modeled directly on VZ Desk (`nabhan-rp/vzdesk` `src/utils/autosaveGuard.ts`):
 * - Deterministic content fingerprinting (skips redundant saves on unchanged state)
 * - Sequence-guarded cloud acknowledgements (`sentSeq` vs `latestLocalSeq`) so
 *   in-flight PUT responses NEVER clobber newer local edits or jump text cursors
 * - Remote-sync cooldown protection (`shouldApplyStudioRemoteSnapshot`)
 * - Scoped local crash/refresh draft persistence (`vz_studio_draft_v1:...`)
 * - Strict payload schema & byte-size validation before persisting to D1/cloud
 */
import type {
  CowStorageStats,
  StudioAutosaveEnvelope,
  StudioAutosaveKind,
  StudioAutosaveRevisionSummary,
} from '../types/studio';

export const STUDIO_AUTOSAVE_FORMAT = 'vzstudio/v1' as const;
export const MAX_STUDIO_AUTOSAVE_BYTES = 2 * 1024 * 1024; // 2 MB JSON snapshot cap
export const STUDIO_DRAFT_PREFIX = 'vz_studio_draft_v1:';
export const MAX_AUTOSAVE_REVISIONS_RETAINED = 15;

const VALID_AUTOSAVE_KINDS = new Set<StudioAutosaveKind>(['multimedia', 'design', 'mixer', 'voice']);

export function normalizeAutosaveKind(raw: string): StudioAutosaveKind | null {
  const clean = String(raw || '').trim().toLowerCase();
  if (VALID_AUTOSAVE_KINDS.has(clean as StudioAutosaveKind)) {
    return clean as StudioAutosaveKind;
  }
  return null;
}

export function normalizeAutosaveSlug(raw: string): string {
  const clean = String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  return clean || 'proyek-utama';
}

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((v) => stableStringify(v)).join(',')}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj)
    .filter((k) => k !== 'updatedAt')
    .sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(obj[k])}`).join(',')}}`;
}

/**
 * Deterministic 64-bit FNV-1a-style double-lane fingerprint (ignores `updatedAt` timestamp noise)
 * so autosave only fires when meaningful project data actually changes.
 */
export function computeStudioPayloadFingerprint(payload: unknown): string {
  const canonical = stableStringify(payload);
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < canonical.length; i += 1) {
    const ch = canonical.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch ^ ((i & 0xff) + 17);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}

export function utf8ByteSize(text: string): number {
  return new TextEncoder().encode(text).byteLength;
}

/**
 * Validates `.vzstudio` state before persisting to cloud so empty/corrupt structures
 * never overwrite a healthy cloud project.
 */
export function validateStudioAutosavePayload(
  kind: StudioAutosaveKind,
  payload: unknown
): { valid: boolean; reason?: string; sizeBytes: number } {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return { valid: false, reason: 'Payload proyek tidak valid.', sizeBytes: 0 };
  }
  const record = payload as Record<string, unknown>;
  const serialized = JSON.stringify(record);
  const sizeBytes = utf8ByteSize(serialized);

  if (sizeBytes < 2 || sizeBytes > MAX_STUDIO_AUTOSAVE_BYTES) {
    return {
      valid: false,
      reason: 'Ukuran proyek melebihi batas autosave cloud (2 MB).',
      sizeBytes,
    };
  }

  if (kind === 'multimedia') {
    if (!Array.isArray(record.clips)) {
      return { valid: false, reason: 'Proyek multimedia harus memiliki daftar klip.', sizeBytes };
    }
  } else if (kind === 'design') {
    if (!Array.isArray(record.layers) || typeof record.width !== 'number' || typeof record.height !== 'number') {
      return { valid: false, reason: 'Proyek desain harus memiliki kanvas & daftar layer.', sizeBytes };
    }
  } else if (kind === 'mixer') {
    if (!record.deckA || !record.deckB || typeof record.deckA !== 'object' || typeof record.deckB !== 'object') {
      return { valid: false, reason: 'Proyek mixer harus memiliki state Deck A & Deck B.', sizeBytes };
    }
  } else if (kind === 'voice') {
    if (!Array.isArray(record.cues) && typeof record.ttsText !== 'string') {
      return { valid: false, reason: 'Proyek suara harus memiliki daftar cue subtitle atau naskah TTS.', sizeBytes };
    }
  }

  return { valid: true, sizeBytes };
}

export interface StudioCloudAckDecision {
  revision: number;
  savedAt: string;
  payloadHash: string;
  hasPendingLocalEdits: boolean;
  shouldScheduleFollowupSave: boolean;
}

/**
 * VZ Desk cursor-safe ack reconciliation:
 * Never overwrites active local state when the user continued editing while PUT was in flight.
 */
export function reconcileStudioCloudSaveAck(params: {
  currentRevision: number;
  sentSeq: number;
  latestLocalSeq: number;
  serverRevision: number;
  serverSavedAt: string;
  serverPayloadHash: string;
}): StudioCloudAckDecision {
  const nextRevision = Math.max(params.currentRevision || 0, params.serverRevision || 1);
  const editedWhileInFlight = params.latestLocalSeq > params.sentSeq;
  return {
    revision: nextRevision,
    savedAt: params.serverSavedAt,
    payloadHash: params.serverPayloadHash,
    hasPendingLocalEdits: editedWhileInFlight,
    shouldScheduleFollowupSave: editedWhileInFlight,
  };
}

export interface StudioRemoteSyncGuardInput {
  hasPendingLocalEdits: boolean;
  isSaveInFlight: boolean;
  msSinceLastLocalEdit: number;
  incomingRevision: number;
  localRevision: number;
  cooldownMs?: number;
}

/**
 * Mirrors VZ Desk `shouldApplyRemoteSync` so stale cloud hydrations or delayed syncs
 * never jump the user's playhead/inputs during active editing.
 */
export function shouldApplyStudioRemoteSnapshot(input: StudioRemoteSyncGuardInput): boolean {
  const cooldownMs = input.cooldownMs ?? 1800;
  if (input.hasPendingLocalEdits || input.isSaveInFlight) return false;
  if (input.msSinceLastLocalEdit < cooldownMs) return false;
  if (input.incomingRevision < input.localRevision) return false;
  return true;
}

export function serializeStudioDraftKey(
  kind: StudioAutosaveKind,
  slug: string,
  userScope = 'default'
): string {
  const safeScope =
    String(userScope || 'default')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9@._|-]/g, '_') || 'default';
  const safeSlug = normalizeAutosaveSlug(slug);
  return `${STUDIO_DRAFT_PREFIX}${safeScope}:${kind}:${safeSlug}`;
}

export interface LocalStudioDraft {
  kind: StudioAutosaveKind;
  slug: string;
  title: string;
  payloadHash: string;
  savedAt: string;
  revision: number;
  state: Record<string, unknown>;
}

/**
 * Returns true if a local browser crash/offline draft is strictly newer than the cloud snapshot.
 */
export function isStudioDraftNewerThanCloud(
  draft: LocalStudioDraft | null,
  cloudSavedAt: string | null | undefined,
  cloudPayloadHash: string | null | undefined
): boolean {
  if (!draft || !draft.savedAt) return false;
  if (cloudPayloadHash && draft.payloadHash === cloudPayloadHash) return false;
  const draftMs = Date.parse(draft.savedAt);
  if (!Number.isFinite(draftMs)) return false;
  if (!cloudSavedAt) return true;
  const cloudMs = Date.parse(cloudSavedAt);
  if (!Number.isFinite(cloudMs)) return true;
  return draftMs > cloudMs + 500;
}

export function buildVzStudioCloudEnvelope(params: {
  studioKind: StudioAutosaveKind;
  projectSlug: string;
  title: string;
  revision: number;
  payloadHash: string;
  sizeBytes: number;
  savedAt: string;
  actorName: string;
  state: Record<string, unknown>;
}): StudioAutosaveEnvelope {
  return {
    format: STUDIO_AUTOSAVE_FORMAT,
    studioKind: params.studioKind,
    projectSlug: normalizeAutosaveSlug(params.projectSlug),
    title: (params.title || params.projectSlug).trim().slice(0, 120),
    revision: Math.max(1, Math.trunc(params.revision)),
    payloadHash: params.payloadHash,
    sizeBytes: Math.max(0, Math.trunc(params.sizeBytes)),
    savedAt: params.savedAt,
    actorName: (params.actorName || 'Kreator VZ').trim().slice(0, 64),
    state: params.state,
  };
}

export interface StudioAutosaveGetResponse {
  ok: true;
  found: boolean;
  envelope: StudioAutosaveEnvelope | null;
  revisions: StudioAutosaveRevisionSummary[];
  storageStats?: CowStorageStats;
}

export interface StudioAutosavePutResponse {
  ok: true;
  deduped: boolean;
  coalesced?: boolean;
  revision: number;
  payloadHash: string;
  sizeBytes: number;
  savedAt: string;
  revisions: StudioAutosaveRevisionSummary[];
  storageStats?: CowStorageStats;
}
