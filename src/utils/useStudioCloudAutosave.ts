/**
 * React hook for VZ Desk-style `.vzstudio` Cloud Autosave across Multimedia, Design & Mixer studios.
 * - Hydrates latest `.vzstudio` cloud snapshot from D1/Express on mount (with local crash-draft recovery)
 * - Debounced automatic cloud save (~1.5s) skipping unchanged fingerprints
 * - Cursor-safe sequence reconciliation (`localSeq` vs `sentSeq`)
 * - `Ctrl+S` / `Cmd+S` immediate manual save + named snapshot creation
 * - `visibilitychange` / `beforeunload` keepalive flush
 * - Snapshot revision history listing + 1-click restore
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  CowStorageStats,
  StudioAutosaveKind,
  StudioAutosaveRevisionSummary,
} from '../types/studio';
import {
  computeStudioPayloadFingerprint,
  isStudioDraftNewerThanCloud,
  reconcileStudioCloudSaveAck,
  serializeStudioDraftKey,
  validateStudioAutosavePayload,
  type LocalStudioDraft,
  type StudioAutosaveGetResponse,
  type StudioAutosavePutResponse,
} from './studioAutosaveEngine';

export type CloudAutosaveStatus =
  | 'hydrating'
  | 'saved'
  | 'dirty'
  | 'saving'
  | 'local-only'
  | 'error';

export interface UseStudioCloudAutosaveOptions<T extends Record<string, unknown>> {
  studioKind: StudioAutosaveKind;
  projectSlug: string;
  title: string;
  state: T;
  canEdit: boolean;
  /** When false (e.g. offline PWA or unauthenticated guest in production), drafts stay strictly local. */
  cloudSyncEnabled?: boolean;
  actorName: string;
  onHydrateState: (restored: T, meta: { source: 'cloud' | 'local-draft' | 'revision'; revision: number }) => void;
  debounceMs?: number;
}

export interface UseStudioCloudAutosaveHandle {
  status: CloudAutosaveStatus;
  revision: number;
  lastSavedAt: string | null;
  lastSizeBytes: number;
  revisions: StudioAutosaveRevisionSummary[];
  storageStats: CowStorageStats | null;
  errorMessage: string | null;
  isDirty: boolean;
  saveNow: (options?: { summaryNote?: string; isNamedSnapshot?: boolean }) => Promise<boolean>;
  restoreRevision: (targetRevision: number) => Promise<boolean>;
}

function readLocalDraft(key: string): LocalStudioDraft | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as LocalStudioDraft;
    if (parsed && typeof parsed === 'object' && parsed.state && typeof parsed.state === 'object') {
      return parsed;
    }
  } catch {
    // ignore storage errors
  }
  return null;
}

function writeLocalDraft(key: string, draft: LocalStudioDraft): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(key, JSON.stringify(draft));
  } catch {
    // quota exceeded or private browsing — non-fatal
  }
}

export function useStudioCloudAutosave<T extends Record<string, unknown>>(
  options: UseStudioCloudAutosaveOptions<T>
): UseStudioCloudAutosaveHandle {
  const {
    studioKind,
    projectSlug,
    title,
    state,
    canEdit,
    cloudSyncEnabled = true,
    actorName,
    onHydrateState,
    debounceMs = 1500,
  } = options;

  const [status, setStatus] = useState<CloudAutosaveStatus>('hydrating');
  const [revision, setRevision] = useState<number>(0);
  const [lastSavedAt, setLastSavedAt] = useState<string | null>(null);
  const [lastSizeBytes, setLastSizeBytes] = useState<number>(0);
  const [revisions, setRevisions] = useState<StudioAutosaveRevisionSummary[]>([]);
  const [storageStats, setStorageStats] = useState<CowStorageStats | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const hydratedRef = useRef(false);
  const suppressNextFingerprintRef = useRef<string | null>(null);
  const lastSavedHashRef = useRef<string>('');
  const localSeqRef = useRef<number>(0);
  const inFlightRef = useRef<boolean>(false);
  const debounceTimerRef = useRef<number | null>(null);
  const revisionRef = useRef<number>(0);
  const stateRef = useRef<T>(state);
  const titleRef = useRef<string>(title);
  const actorNameRef = useRef<string>(actorName);
  const canEditRef = useRef<boolean>(canEdit);
  const cloudSyncRef = useRef<boolean>(cloudSyncEnabled);
  const onHydrateRef = useRef(onHydrateState);

  stateRef.current = state;
  titleRef.current = title;
  actorNameRef.current = actorName;
  canEditRef.current = canEdit;
  cloudSyncRef.current = cloudSyncEnabled;
  onHydrateRef.current = onHydrateState;

  const draftKey = serializeStudioDraftKey(studioKind, projectSlug, actorName || 'default');
  const apiUrl = `/api/v1/studio/projects/${encodeURIComponent(studioKind)}/${encodeURIComponent(projectSlug)}/autosave`;

  const performCloudPut = useCallback(
    async (opts?: {
      summaryNote?: string;
      isNamedSnapshot?: boolean;
      keepalive?: boolean;
      force?: boolean;
    }): Promise<boolean> => {
      if (!canEditRef.current) return false;
      const currentState = stateRef.current;
      const check = validateStudioAutosavePayload(studioKind, currentState);
      if (!check.valid) {
        setStatus('error');
        setErrorMessage(check.reason || 'Data proyek tidak valid.');
        return false;
      }

      const payloadHash = computeStudioPayloadFingerprint(currentState);
      if (!cloudSyncRef.current || (typeof navigator !== 'undefined' && navigator.onLine === false)) {
        const nowIso = new Date().toISOString();
        writeLocalDraft(draftKey, {
          kind: studioKind,
          slug: projectSlug,
          title: titleRef.current,
          payloadHash,
          savedAt: nowIso,
          revision: revisionRef.current,
          state: currentState,
        });
        lastSavedHashRef.current = payloadHash;
        setLastSavedAt(nowIso);
        setStatus('local-only');
        return true;
      }

      if (!opts?.force && !opts?.isNamedSnapshot && payloadHash === lastSavedHashRef.current && revisionRef.current > 0) {
        setStatus('saved');
        return true;
      }

      const sentSeq = localSeqRef.current;
      inFlightRef.current = true;
      setStatus('saving');
      setErrorMessage(null);

      try {
        const res = await fetch(apiUrl, {
          method: 'PUT',
          keepalive: Boolean(opts?.keepalive),
          headers: {
            'Content-Type': 'application/json',
            'X-Requested-With': 'XMLHttpRequest',
          },
          body: JSON.stringify({
            title: titleRef.current,
            state: currentState,
            payloadHash,
            baseRevision: revisionRef.current,
            summaryNote: opts?.summaryNote || '',
            isNamedSnapshot: Boolean(opts?.isNamedSnapshot),
            actorName: actorNameRef.current || 'Kreator VZ',
          }),
        });

        const json = (await res.json().catch(() => null)) as
          | (StudioAutosavePutResponse & { error?: string })
          | null;

        if (!res.ok || !json?.ok) {
          throw new Error(json?.error || `HTTP ${res.status}`);
        }

        const ack = reconcileStudioCloudSaveAck({
          currentRevision: revisionRef.current,
          sentSeq,
          latestLocalSeq: localSeqRef.current,
          serverRevision: json.revision,
          serverSavedAt: json.savedAt,
          serverPayloadHash: json.payloadHash,
        });

        revisionRef.current = ack.revision;
        setRevision(ack.revision);
        setLastSavedAt(ack.savedAt);
        setLastSizeBytes(json.sizeBytes);
        if (Array.isArray(json.revisions)) {
          setRevisions(json.revisions);
        }
        if (json.storageStats) {
          setStorageStats(json.storageStats);
        }

        if (!ack.hasPendingLocalEdits) {
          lastSavedHashRef.current = ack.payloadHash;
          setStatus('saved');
        } else {
          setStatus('dirty');
        }

        writeLocalDraft(draftKey, {
          kind: studioKind,
          slug: projectSlug,
          title: titleRef.current,
          payloadHash: ack.payloadHash,
          savedAt: ack.savedAt,
          revision: ack.revision,
          state: currentState,
        });

        inFlightRef.current = false;

        if (ack.shouldScheduleFollowupSave && !opts?.keepalive) {
          if (debounceTimerRef.current) window.clearTimeout(debounceTimerRef.current);
          debounceTimerRef.current = window.setTimeout(() => {
            void performCloudPut();
          }, 900);
        }

        return true;
      } catch (err) {
        inFlightRef.current = false;
        const msg = err instanceof Error ? err.message : 'Gagal menyinkronkan ke cloud.';
        setErrorMessage(msg);
        setStatus('local-only');
        writeLocalDraft(draftKey, {
          kind: studioKind,
          slug: projectSlug,
          title: titleRef.current,
          payloadHash,
          savedAt: new Date().toISOString(),
          revision: revisionRef.current,
          state: currentState,
        });
        return false;
      }
    },
    [apiUrl, draftKey, projectSlug, studioKind]
  );

  // 1. Hydrate from Cloud Autosave (or recover newer local draft) on mount / slug switch
  useEffect(() => {
    let cancelled = false;
    hydratedRef.current = false;
    setStatus('hydrating');
    setErrorMessage(null);

    const hydrate = async () => {
      const localDraft = readLocalDraft(draftKey);
      if (!cloudSyncRef.current || (typeof navigator !== 'undefined' && navigator.onLine === false)) {
        if (localDraft && localDraft.state) {
          const draftHash = computeStudioPayloadFingerprint(localDraft.state);
          suppressNextFingerprintRef.current = draftHash;
          lastSavedHashRef.current = draftHash;
          onHydrateRef.current(localDraft.state as T, {
            source: 'local-draft',
            revision: localDraft.revision || 0,
          });
          setLastSavedAt(localDraft.savedAt);
        } else {
          lastSavedHashRef.current = computeStudioPayloadFingerprint(stateRef.current);
        }
        hydratedRef.current = true;
        setStatus('local-only');
        return;
      }
      try {
        const res = await fetch(apiUrl, { cache: 'no-store' });
        const json = (await res.json().catch(() => null)) as StudioAutosaveGetResponse | null;
        if (cancelled) return;

        if (res.ok && json?.ok) {
          setRevisions(Array.isArray(json.revisions) ? json.revisions : []);
          if (json.storageStats) setStorageStats(json.storageStats);
          const cloudEnv = json.found ? json.envelope : null;

          if (cloudEnv && cloudEnv.state) {
            revisionRef.current = cloudEnv.revision;
            setRevision(cloudEnv.revision);
            setLastSavedAt(cloudEnv.savedAt);
            setLastSizeBytes(cloudEnv.sizeBytes);

            if (isStudioDraftNewerThanCloud(localDraft, cloudEnv.savedAt, cloudEnv.payloadHash) && localDraft) {
              const draftHash = computeStudioPayloadFingerprint(localDraft.state);
              suppressNextFingerprintRef.current = draftHash;
              lastSavedHashRef.current = cloudEnv.payloadHash;
              onHydrateRef.current(localDraft.state as T, {
                source: 'local-draft',
                revision: cloudEnv.revision,
              });
              hydratedRef.current = true;
              setStatus('dirty');
              return;
            }

            const cloudHash = computeStudioPayloadFingerprint(cloudEnv.state);
            suppressNextFingerprintRef.current = cloudHash;
            lastSavedHashRef.current = cloudHash;
            onHydrateRef.current(cloudEnv.state as T, {
              source: 'cloud',
              revision: cloudEnv.revision,
            });
            hydratedRef.current = true;
            setStatus('saved');
            return;
          }
        }

        // No cloud record yet — recover local draft if present, else baseline current starter state
        if (localDraft && localDraft.state) {
          const draftHash = computeStudioPayloadFingerprint(localDraft.state);
          suppressNextFingerprintRef.current = draftHash;
          lastSavedHashRef.current = '';
          onHydrateRef.current(localDraft.state as T, {
            source: 'local-draft',
            revision: localDraft.revision || 0,
          });
          hydratedRef.current = true;
          setStatus('local-only');
        } else {
          const initialHash = computeStudioPayloadFingerprint(stateRef.current);
          lastSavedHashRef.current = initialHash;
          hydratedRef.current = true;
          setStatus('saved');
        }
      } catch {
        if (cancelled) return;
        const initialHash = computeStudioPayloadFingerprint(stateRef.current);
        lastSavedHashRef.current = initialHash;
        hydratedRef.current = true;
        setStatus('local-only');
      }
    };

    void hydrate();

    return () => {
      cancelled = true;
      if (debounceTimerRef.current) {
        window.clearTimeout(debounceTimerRef.current);
      }
    };
  }, [apiUrl, draftKey]);

  // 2. Watch state changes -> instant local crash draft + debounced cloud autosave
  useEffect(() => {
    if (!hydratedRef.current || !canEdit) return;
    const nextHash = computeStudioPayloadFingerprint(state);

    if (suppressNextFingerprintRef.current && suppressNextFingerprintRef.current === nextHash) {
      suppressNextFingerprintRef.current = null;
      return;
    }

    if (nextHash === lastSavedHashRef.current && revisionRef.current > 0) {
      return;
    }

    localSeqRef.current += 1;
    setStatus((prev) => (prev === 'saving' ? 'saving' : 'dirty'));

    // Immediately write local browser recovery draft
    writeLocalDraft(draftKey, {
      kind: studioKind,
      slug: projectSlug,
      title,
      payloadHash: nextHash,
      savedAt: new Date().toISOString(),
      revision: revisionRef.current,
      state,
    });

    if (debounceTimerRef.current) {
      window.clearTimeout(debounceTimerRef.current);
    }

    debounceTimerRef.current = window.setTimeout(() => {
      if (!inFlightRef.current) {
        void performCloudPut();
      }
    }, debounceMs);
  }, [canEdit, debounceMs, draftKey, performCloudPut, projectSlug, state, studioKind, title]);

  // 3. Ctrl+S / Cmd+S immediate manual save & visibilitychange keepalive flush
  useEffect(() => {
    const onKeyDown = (ev: KeyboardEvent) => {
      if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 's') {
        ev.preventDefault();
        if (canEditRef.current) {
          void performCloudPut({ force: true, summaryNote: 'Simpan manual (Ctrl+S)' });
        }
      }
    };

    const flushOnHide = () => {
      if (!hydratedRef.current || !canEditRef.current) return;
      const hash = computeStudioPayloadFingerprint(stateRef.current);
      if (hash !== lastSavedHashRef.current) {
        void performCloudPut({ keepalive: true });
      }
    };

    const onVisibility = () => {
      if (document.visibilityState === 'hidden') flushOnHide();
    };

    window.addEventListener('keydown', onKeyDown);
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', flushOnHide);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', flushOnHide);
    };
  }, [performCloudPut]);

  const saveNow = useCallback(
    async (opts?: { summaryNote?: string; isNamedSnapshot?: boolean }) => {
      if (debounceTimerRef.current) {
        window.clearTimeout(debounceTimerRef.current);
      }
      return performCloudPut({
        force: true,
        summaryNote: opts?.summaryNote,
        isNamedSnapshot: opts?.isNamedSnapshot,
      });
    },
    [performCloudPut]
  );

  const restoreRevision = useCallback(
    async (targetRevision: number): Promise<boolean> => {
      if (!canEditRef.current) return false;
      try {
        const res = await fetch(`${apiUrl}/revisions/${encodeURIComponent(String(targetRevision))}`, {
          cache: 'no-store',
        });
        const json = (await res.json().catch(() => null)) as {
          ok?: boolean;
          envelope?: { state?: T; revision?: number; payloadHash?: string };
        } | null;
        if (!res.ok || !json?.ok || !json.envelope?.state) return false;

        const restoredState = json.envelope.state;
        const restoredHash = computeStudioPayloadFingerprint(restoredState);
        suppressNextFingerprintRef.current = restoredHash;
        onHydrateRef.current(restoredState, {
          source: 'revision',
          revision: targetRevision,
        });
        // Persist restored state as the newest cloud revision
        stateRef.current = restoredState;
        await performCloudPut({
          force: true,
          isNamedSnapshot: true,
          summaryNote: `Pulihkan dari v${targetRevision}`,
        });
        return true;
      } catch {
        return false;
      }
    },
    [apiUrl, performCloudPut]
  );

  const isDirty = status === 'dirty' || status === 'saving';

  return {
    status,
    revision,
    lastSavedAt,
    lastSizeBytes,
    revisions,
    storageStats,
    errorMessage,
    isDirty,
    saveNow,
    restoreRevision,
  };
}
