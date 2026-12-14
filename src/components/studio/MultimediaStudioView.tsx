import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Captions,
  ChevronLeft,
  ChevronRight,
  Cloud,
  Copy,
  CopyPlus,
  Download,
  Film,
  Layers,
  Lock,
  Music,
  Pause,
  Play,
  Plus,
  Scissors,
  Send,
  SkipBack,
  SplitSquareHorizontal,
  Trash2,
  Type,
  Upload,
} from 'lucide-react';
import { STUDIO_MEDIA_ASSETS } from '../../data/studioCatalog';
import type { Language } from '../../types/converter';
import type {
  ClipTransitionKind,
  ConnectedByosProfile,
  MultimediaProjectState,
  SubtitleCue,
  TimelineClip,
  VoiceStudioHandoffPayload,
  VzVideoHandoffResponse,
} from '../../types/studio';
import { buildPortableVzStudioBundle } from '../../utils/byosStorageEngine';
import { triggerBlobDownload } from '../../utils/browserMediaEngine';
import { consumeVoiceStudioHandoff } from '../../utils/dubbingAudioMixer';
import { inspectImportedMediaFile } from '../../utils/mediaFpsDetector';
import {
  DEFAULT_SUBTITLE_STYLE,
  getActiveSubtitleCueAtTime,
  normalizeSubtitleCues,
  resolveCueDisplayText,
  serializeCuesToSrt,
  serializeCuesToVtt,
} from '../../utils/subtitleEngine';
import {
  computeTimelineDurationSec,
  createStarterMultimediaProject,
  duplicateTimelineClip,
  formatFpsLabel,
  formatFrameTimecode,
  getActiveClipsAtTime,
  moveTimelineClip,
  resizeTimelineClipEdge,
  sliceAllTracksAtPlayhead,
  snapTimeToFrame,
  splitTimelineClipAtPlayhead,
  STANDARD_MEDIA_FPS_RATES,
  stepTimeByFrames,
  trimTimelineClipAtPlayhead,
} from '../../utils/studioEngines';
import { useStudioCloudAutosave } from '../../utils/useStudioCloudAutosave';
import { useStudioCollab } from '../../utils/useStudioCollab';
import {
  CollabAccessGateOverlay,
  CollabCursorsOverlay,
  CollabWorkspaceBar,
} from '../collab/CollabWorkspaceBar';
import { CollabShareAccessModal } from '../collab/CollabShareAccessModal';
import { CollabCommentsDrawer } from '../collab/CollabCommentsDrawer';
import { MultimediaVoiceModal } from './MultimediaVoiceModal';
import { StudioAutosaveStatusControl } from './StudioAutosaveStatusControl';
import { TurnstileManagedWidget } from '../access/TurnstileManagedWidget';
import {
  resolveClientTurnstileMode,
  shouldShowProductionLoginLock,
  type StudioFeatureId,
} from '../../utils/accessPolicy';
import type { CollabCommentAnchor, CollabTransportSync } from '../../utils/collabAccessPolicy';

interface MultimediaStudioViewProps {
  projectSlug: string;
  lang: Language;
  displayName: string;
  byosProfiles: ConnectedByosProfile[];
  onOpenByos: () => void;
  onOpenAuth?: () => void;
  isAuthenticated?: boolean;
  onRequireFeatureLogin?: (featureId: StudioFeatureId) => void;
}

interface TimelineDragSession {
  mode: 'move' | 'resize-left' | 'resize-right';
  clipId: string;
  pointerId: number;
  startClientX: number;
  trackWidthPx: number;
  baseTimelineDuration: number;
  initialClips: TimelineClip[];
  initialStartSec: number;
  initialDurationSec: number;
  hasMoved: boolean;
}

export const MultimediaStudioView: React.FC<MultimediaStudioViewProps> = ({
  projectSlug,
  lang,
  displayName,
  byosProfiles,
  onOpenByos,
  onOpenAuth,
  isAuthenticated = false,
  onRequireFeatureLogin,
}) => {
  const isId = lang === 'id';
  const currentHostname = typeof window !== 'undefined' ? window.location.hostname : '';
  const isCloudLocked = shouldShowProductionLoginLock({
    featureId: 'cloud_autosave',
    hostname: currentHostname,
    isAuthenticated,
  });
  const isCollabLocked = shouldShowProductionLoginLock({
    featureId: 'collab_realtime',
    hostname: currentHostname,
    isAuthenticated,
  });
  const isByosLocked = shouldShowProductionLoginLock({
    featureId: 'byos_sync',
    hostname: currentHostname,
    isAuthenticated,
  });
  const isVoiceLocked = shouldShowProductionLoginLock({
    featureId: 'voice_stt',
    hostname: currentHostname,
    isAuthenticated,
  });
  const isHandoffLocked = shouldShowProductionLoginLock({
    featureId: 'video_handoff',
    hostname: currentHostname,
    isAuthenticated,
  });
  const handoffTurnstileMode = resolveClientTurnstileMode({
    featureId: 'video_handoff',
    hostname: currentHostname,
    isAuthenticated,
  });
  const [handoffTurnstileToken, setHandoffTurnstileToken] = useState<string | null>(null);
  const [handoffTurnstileReset, setHandoffTurnstileReset] = useState(0);

  const [project, setProject] = useState<MultimediaProjectState>(() =>
    createStarterMultimediaProject(projectSlug, [
      STUDIO_MEDIA_ASSETS.bromoDawn,
      STUDIO_MEDIA_ASSETS.archBrutalist,
      STUDIO_MEDIA_ASSETS.culinaryCoffee,
    ])
  );
  const [playheadSec, setPlayheadSec] = useState(1.2);
  const [isPlaying, setIsPlaying] = useState(false);
  const [selectedClipId, setSelectedClipId] = useState<string | null>('clip-v1');
  const [selectedCueId, setSelectedCueId] = useState<string | null>(null);
  const [voiceModalOpen, setVoiceModalOpen] = useState(false);
  const [burnInSubtitles, setBurnInSubtitles] = useState(true);
  const [exportModalOpen, setExportModalOpen] = useState(false);
  const [recordingWebm, setRecordingWebm] = useState(false);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [shareModalOpen, setShareModalOpen] = useState(false);
  const [commentsDrawerOpen, setCommentsDrawerOpen] = useState(false);
  const [videoHandoff, setVideoHandoff] = useState<VzVideoHandoffResponse | null>(null);
  const [handoffStorage, setHandoffStorage] = useState<'r2-byos' | 'nostr-blossom' | 'ipfs' | 'odysee-lbry'>('r2-byos');
  const [handoffBusy, setHandoffBusy] = useState(false);
  const [activeDragHud, setActiveDragHud] = useState<{
    clipName: string;
    mode: TimelineDragSession['mode'];
    startSec: number;
    durationSec: number;
  } | null>(null);

  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const imageCacheRef = useRef<Map<string, HTMLImageElement>>(new Map());
  const videoCacheRef = useRef<Map<string, HTMLVideoElement>>(new Map());
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const rulerTrackRef = useRef<HTMLDivElement | null>(null);
  const dragSessionRef = useRef<TimelineDragSession | null>(null);
  const scrubbingRulerRef = useRef<boolean>(false);
  const playStartWallRef = useRef<number>(0);
  const playStartOffsetRef = useRef<number>(0);
  const projectRef = useRef<MultimediaProjectState>(project);
  projectRef.current = project;

  const activeFps = Number.isFinite(project.fps) && project.fps >= 1 ? project.fps : 30;
  const totalDuration = useMemo(() => computeTimelineDurationSec(project.clips), [project.clips]);
  // Give a slight breathing margin on the right when dragging/extending clips
  const timelineSpanSec = useMemo(() => Math.max(totalDuration, 12), [totalDuration]);

  const selectedClip = useMemo(
    () => project.clips.find((c) => c.id === selectedClipId) || null,
    [project.clips, selectedClipId]
  );

  const projectSubtitles = useMemo(() => project.subtitles || [], [project.subtitles]);
  const activeSubtitleStyle = useMemo(
    () => ({ ...DEFAULT_SUBTITLE_STYLE, ...(project.subtitleStyle || {}) }),
    [project.subtitleStyle]
  );
  const selectedCue = useMemo(
    () => projectSubtitles.find((c) => c.id === selectedCueId) || null,
    [projectSubtitles, selectedCueId]
  );

  // Hydrate handoffs sent from /voice (Subtitles C1, Voice-Over A1, or Auto-Dubbing A1 + C1)
  useEffect(() => {
    const handoff = consumeVoiceStudioHandoff<VoiceStudioHandoffPayload>('multimedia-');
    if (!handoff) return;

    setProject((prev) => {
      const nextClips = [...prev.clips];
      if ((handoff.kind === 'multimedia-voiceover' || handoff.kind === 'multimedia-dub') && handoff.audioDataUrl) {
        const dur = Math.max(2, Number(handoff.audioDurationSec || 6));
        nextClips.push({
          id: `clip-vo-${Date.now().toString(36)}`,
          track: 'audio',
          name: (handoff.audioName || 'Voice-Over Studio').slice(0, 34),
          startSec: 0,
          durationSec: dur,
          trimInSec: 0,
          trimOutSec: dur,
          mediaUrl: handoff.audioDataUrl,
          mediaKind: 'audio',
          opacity: 1,
          volume: 1,
          speed: 1,
          transition: 'none',
          colorGrade: 'none',
        });
      }
      const nextSubtitles =
        handoff.cues && handoff.cues.length > 0 ? normalizeSubtitleCues(handoff.cues) : prev.subtitles;
      const nextStyle = handoff.subtitleStyle ? { ...DEFAULT_SUBTITLE_STYLE, ...handoff.subtitleStyle } : prev.subtitleStyle;
      return {
        ...prev,
        clips: nextClips,
        subtitles: nextSubtitles,
        subtitleStyle: nextStyle,
        updatedAt: new Date().toISOString(),
      };
    });

    if (handoff.cues && handoff.cues.length > 0) {
      setPlayheadSec(Math.max(0.5, handoff.cues[0].startSec + 0.1));
    }

    setStatusNotice(
      handoff.kind === 'multimedia-dub'
        ? isId
          ? `Sulih suara (Track A1) & ${handoff.cues?.length || 0} subtitle (Track C1) berhasil dimuat dari Studio Suara.`
          : `Auto-dub track (A1) & ${handoff.cues?.length || 0} CC cues (C1) imported from Voice Studio.`
        : handoff.kind === 'multimedia-voiceover'
          ? isId
            ? `Track Voice-Over "${handoff.audioName || 'Audio'}" berhasil ditambahkan ke Track A1.`
            : `Voice-over "${handoff.audioName || 'Audio'}" inserted onto Track A1.`
          : isId
            ? `${handoff.cues?.length || 0} segmen subtitle (CC) berhasil dimuat ke Track C1.`
            : `${handoff.cues?.length || 0} subtitle cues loaded onto Track C1.`
    );
  }, [isId]);

  // Collab sync (state + synchronized playhead transport)
  const handleRemoteState = useCallback((remote: Record<string, unknown>) => {
    if (remote && Array.isArray(remote.clips)) {
      setProject(remote as unknown as MultimediaProjectState);
    }
  }, []);

  const handleRemoteTransport = useCallback((transport: CollabTransportSync) => {
    if (transport.kind !== 'multimedia') return;
    if (typeof transport.playheadSec === 'number') {
      setPlayheadSec(Math.max(0, transport.playheadSec));
    }
    if (typeof transport.isPlaying === 'boolean') {
      setIsPlaying(transport.isPlaying);
    }
  }, []);

  const collab = useStudioCollab<Record<string, unknown>>({
    roomSlug: projectSlug,
    studioKind: 'multimedia',
    displayName,
    onRemoteState: handleRemoteState,
    onRemoteTransport: handleRemoteTransport,
  });

  // VZ Desk-style Cloud `.vzstudio` Autosave & Snapshot History
  const handleHydrateFromCloud = useCallback(
    (
      restored: Record<string, unknown>,
      meta: { source: 'cloud' | 'local-draft' | 'revision'; revision: number }
    ) => {
      if (restored && Array.isArray(restored.clips)) {
        const nextProj = restored as unknown as MultimediaProjectState;
        setProject(nextProj);
        if (nextProj.clips.length > 0) {
          setSelectedClipId((cur) =>
            cur && nextProj.clips.some((c) => c.id === cur) ? cur : nextProj.clips[0].id
          );
        }
        if (meta.source === 'revision') {
          setStatusNotice(
            isId
              ? `Timeline dipulihkan ke versi cloud v${meta.revision}.`
              : `Timeline restored to cloud version v${meta.revision}.`
          );
        } else if (meta.source === 'local-draft') {
          setStatusNotice(
            isId
              ? 'Draf lokal terbaru dipulihkan otomatis dan siap disinkronkan ke cloud.'
              : 'Latest local draft recovered automatically and queued for cloud sync.'
          );
        }
      }
    },
    [isId]
  );

  const autosave = useStudioCloudAutosave<Record<string, unknown>>({
    studioKind: 'multimedia',
    projectSlug,
    title: project.title,
    state: project as unknown as Record<string, unknown>,
    canEdit: collab.canEdit,
    cloudSyncEnabled: !isCloudLocked,
    actorName: displayName || 'Kreator VZ',
    onHydrateState: handleHydrateFromCloud,
  });

  const commitProject = useCallback(
    (updater: (prev: MultimediaProjectState) => MultimediaProjectState, targetClipId?: string | null) => {
      if (!collab.canEdit) {
        setStatusNotice(
          isId
            ? 'Mode lihat/komentar saja — Anda tidak memiliki izin menyunting timeline ini.'
            : 'Read/comment only — you do not have permission to edit this timeline.'
        );
        return;
      }
      if (targetClipId) {
        const peerLock = collab.isLockedByPeer(targetClipId);
        if (peerLock) {
          setStatusNotice(
            isId
              ? `Klip sedang disunting oleh ${peerLock.actorName}.`
              : `Clip is currently locked by ${peerLock.actorName}.`
          );
          return;
        }
      }
      setProject((prev) => {
        const next = { ...updater(prev), updatedAt: new Date().toISOString() };
        collab.broadcastState(next as unknown as Record<string, unknown>, targetClipId || undefined);
        return next;
      });
    },
    [collab, isId]
  );

  const selectClipWithLock = useCallback(
    (clip: TimelineClip | null) => {
      if (selectedClipId && (!clip || clip.id !== selectedClipId)) {
        collab.releaseLock(selectedClipId);
      }
      if (!clip) {
        setSelectedClipId(null);
        return;
      }
      setSelectedClipId(clip.id);
      if (collab.canEdit && !collab.isLockedByPeer(clip.id)) {
        collab.acquireLock(clip.id, clip.name);
      }
    },
    [collab, selectedClipId]
  );

  const seekPlayhead = useCallback(
    (nextRawSec: number, syncCollab = true) => {
      const snapped = snapTimeToFrame(Math.max(0, Math.min(totalDuration, nextRawSec)), activeFps);
      setIsPlaying(false);
      setPlayheadSec(snapped);
      if (syncCollab && collab.canSyncPlayback) {
        collab.broadcastTransport({ kind: 'multimedia', isPlaying: false, playheadSec: snapped });
      }
    },
    [activeFps, collab, totalDuration]
  );

  const stepPlayheadFrame = useCallback(
    (deltaFrames: number) => {
      const next = stepTimeByFrames(playheadSec, deltaFrames, activeFps, totalDuration);
      setIsPlaying(false);
      setPlayheadSec(next);
      if (collab.canSyncPlayback) {
        collab.broadcastTransport({ kind: 'multimedia', isPlaying: false, playheadSec: next });
      }
    },
    [activeFps, collab, playheadSec, totalDuration]
  );

  const canvasDims = useMemo(() => {
    switch (project.aspectRatio) {
      case '9:16':
        return { w: 540, h: 960 };
      case '1:1':
        return { w: 720, h: 720 };
      case '4:5':
        return { w: 640, h: 800 };
      default:
        return { w: 960, h: 540 };
    }
  }, [project.aspectRatio]);

  // Draw active video (real <video> or <img>) & overlay clips at exact playhead time
  const drawFrameAt = useCallback(
    (timeSec: number) => {
      const canvas = previewCanvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      canvas.width = canvasDims.w;
      canvas.height = canvasDims.h;

      ctx.fillStyle = '#090B10';
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      const { video, overlays } = getActiveClipsAtTime(project.clips, timeSec);

      if (video && video.mediaUrl) {
        const elapsed = Math.max(0, timeSec - video.startSec);
        const fadeDur = 0.55;
        let alpha = video.opacity;
        if ((video.transition === 'fade' || video.transition === 'dissolve') && elapsed > 0.02 && elapsed < fadeDur) {
          alpha *= Math.max(0.25, elapsed / fadeDur);
        }
        const zoomScale =
          video.transition === 'zoom-in' ? 1 + Math.min(0.14, (elapsed / Math.max(1, video.durationSec)) * 0.14) : 1;
        const slideOffsetX =
          video.transition === 'slide-left' && elapsed < fadeDur
            ? (1 - elapsed / fadeDur) * canvas.width * 0.25
            : 0;

        let filterCss = 'none';
        if (video.colorGrade === 'cinema') filterCss = 'contrast(114%) saturate(92%) hue-rotate(10deg)';
        else if (video.colorGrade === 'warm') filterCss = 'brightness(104%) saturate(118%) sepia(20%)';
        else if (video.colorGrade === 'mono') filterCss = 'grayscale(100%) contrast(120%)';
        else if (video.colorGrade === 'vivid') filterCss = 'contrast(115%) saturate(135%)';

        const drawVisualSource = (srcEl: HTMLImageElement | HTMLVideoElement, srcW: number, srcH: number) => {
          ctx.save();
          ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
          ctx.filter = filterCss;
          const mediaRatio = srcW / Math.max(1, srcH);
          const stageRatio = canvas.width / canvas.height;
          let drawW = canvas.width * zoomScale;
          let drawH = canvas.height * zoomScale;
          if (mediaRatio > stageRatio) {
            drawW = drawH * mediaRatio;
          } else {
            drawH = drawW / mediaRatio;
          }
          const dx = (canvas.width - drawW) / 2 + slideOffsetX;
          const dy = (canvas.height - drawH) / 2;
          ctx.drawImage(srcEl, dx, dy, drawW, drawH);
          ctx.restore();
        };

        if (video.mediaKind === 'video') {
          let vidEl = videoCacheRef.current.get(video.mediaUrl);
          if (!vidEl) {
            vidEl = document.createElement('video');
            vidEl.muted = true;
            vidEl.playsInline = true;
            vidEl.preload = 'auto';
            vidEl.crossOrigin = 'anonymous';
            vidEl.src = video.mediaUrl;
            vidEl.onloadeddata = () => drawFrameAt(timeSec);
            vidEl.onseeked = () => drawFrameAt(timeSec);
            videoCacheRef.current.set(video.mediaUrl, vidEl);
          }
          const targetMediaSec = Math.max(0, video.trimInSec + elapsed * video.speed);
          if (vidEl.readyState >= 2 && vidEl.videoWidth > 0) {
            if (Math.abs(vidEl.currentTime - targetMediaSec) > 0.08 && !vidEl.seeking) {
              try {
                vidEl.currentTime = Math.min(vidEl.duration || targetMediaSec, targetMediaSec);
              } catch {
                // ignore seek error
              }
            }
            drawVisualSource(vidEl, vidEl.videoWidth, vidEl.videoHeight);
          }
        } else {
          const cached = imageCacheRef.current.get(video.mediaUrl);
          if (cached && cached.complete && cached.naturalWidth > 0) {
            drawVisualSource(cached, cached.naturalWidth, cached.naturalHeight);
          } else {
            const img = new Image();
            img.crossOrigin = 'anonymous';
            img.referrerPolicy = 'no-referrer';
            img.onload = () => {
              imageCacheRef.current.set(video.mediaUrl!, img);
              drawFrameAt(timeSec);
            };
            img.src = video.mediaUrl;
            imageCacheRef.current.set(video.mediaUrl, img);
          }
        }
      }

      // Draw text overlays (lift cleanly above bottom CC when a subtitle cue is also active)
      const activeCcForLayout = burnInSubtitles ? getActiveSubtitleCueAtTime(project.subtitles, timeSec) : null;
      const hasBottomCc = Boolean(activeCcForLayout && activeSubtitleStyle.position === 'bottom');
      for (const ov of overlays) {
        if (ov.text) {
          ctx.save();
          ctx.globalAlpha = ov.opacity;
          const padX = 28;
          const padY = 16;
          ctx.font = `700 ${Math.round(canvas.width * 0.042)}px Plus Jakarta Sans, sans-serif`;
          const metrics = ctx.measureText(ov.text);
          const boxW = Math.min(canvas.width - 48, metrics.width + padX * 2);
          const boxH = Math.round(canvas.width * 0.042) + padY * 2;
          const bx = (canvas.width - boxW) / 2;
          const by = canvas.height - boxH - (hasBottomCc ? 106 : 44);

          ctx.fillStyle = ov.bgColor || 'rgba(15, 23, 42, 0.7)';
          ctx.beginPath();
          if (typeof ctx.roundRect === 'function') {
            ctx.roundRect(bx, by, boxW, boxH, 12);
          } else {
            ctx.rect(bx, by, boxW, boxH);
          }
          ctx.fill();

          ctx.fillStyle = ov.textColor || '#FFFFFF';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(ov.text, canvas.width / 2, by + boxH / 2);
          ctx.restore();
        }
      }

      // Draw active Closed Captions / Subtitle cue from Track C1
      const activeCc = getActiveSubtitleCueAtTime(project.subtitles, timeSec);
      if (activeCc && burnInSubtitles) {
        const displayText = resolveCueDisplayText(
          activeCc,
          activeSubtitleStyle.bilingualMode,
          Boolean(activeSubtitleStyle.showSpeakerPrefix)
        );
        const lines = displayText.split('\n').filter(Boolean);
        if (lines.length > 0) {
          ctx.save();
          const scaledFont = Math.max(
            14,
            Math.round((activeSubtitleStyle.fontSizePx / 540) * canvas.height)
          );
          ctx.font = `700 ${scaledFont}px Plus Jakarta Sans, sans-serif`;
          const maxLineW = lines.reduce((mx, ln) => Math.max(mx, ctx.measureText(ln).width), 0);
          const padX = 22;
          const padY = 12;
          const lineH = Math.round(scaledFont * 1.32);
          const boxW = Math.min(canvas.width - 40, maxLineW + padX * 2);
          const boxH = lines.length * lineH + padY * 2;
          const bx = (canvas.width - boxW) / 2;
          const by =
            activeSubtitleStyle.position === 'top'
              ? 28
              : activeSubtitleStyle.position === 'middle'
                ? (canvas.height - boxH) / 2
                : canvas.height - boxH - 28;

          const hexBg = activeSubtitleStyle.bgColor.replace('#', '');
          const r = Number.parseInt(hexBg.slice(0, 2), 16) || 9;
          const g = Number.parseInt(hexBg.slice(2, 4), 16) || 11;
          const b = Number.parseInt(hexBg.slice(4, 6), 16) || 16;
          ctx.fillStyle = `rgba(${r}, ${g}, ${b}, ${Math.max(0, Math.min(1, activeSubtitleStyle.bgOpacity))})`;
          ctx.beginPath();
          if (typeof ctx.roundRect === 'function') {
            ctx.roundRect(bx, by, boxW, boxH, 10);
          } else {
            ctx.rect(bx, by, boxW, boxH);
          }
          ctx.fill();

          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.lineWidth = Math.max(0, activeSubtitleStyle.outlineWidth * 1.4);
          ctx.strokeStyle = 'rgba(0, 0, 0, 0.85)';
          ctx.fillStyle = activeSubtitleStyle.textColor || '#FFFFFF';

          lines.forEach((line, i) => {
            const cy = by + padY + lineH * i + lineH / 2;
            if (activeSubtitleStyle.outlineWidth > 0) {
              ctx.strokeText(line, canvas.width / 2, cy, canvas.width - 64);
            }
            ctx.fillText(line, canvas.width / 2, cy, canvas.width - 64);
          });
          ctx.restore();
        }
      }
    },
    [activeSubtitleStyle, burnInSubtitles, canvasDims, project.clips, project.subtitles]
  );

  useEffect(() => {
    drawFrameAt(playheadSec);
  }, [drawFrameAt, playheadSec]);

  // Playback timer
  useEffect(() => {
    if (!isPlaying) return;
    playStartWallRef.current = performance.now();
    playStartOffsetRef.current = playheadSec;
    let rafId = 0;

    const tick = (now: number) => {
      const elapsed = (now - playStartWallRef.current) / 1000;
      const nextTime = playStartOffsetRef.current + elapsed;
      if (nextTime >= totalDuration) {
        setPlayheadSec(0);
        setIsPlaying(false);
        return;
      }
      setPlayheadSec(nextTime);
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [isPlaying, totalDuration]);

  // ── NLE Editing Operations ──────────────────────────────────────────────────

  const handleTrimClipAtPlayhead = useCallback(
    (side: 'left' | 'right') => {
      if (!selectedClipId) {
        setStatusNotice(isId ? 'Pilih klip di timeline terlebih dahulu.' : 'Select a clip on the timeline first.');
        return;
      }
      const nextClips = trimTimelineClipAtPlayhead(
        project.clips,
        selectedClipId,
        playheadSec,
        side,
        activeFps
      );
      if (nextClips === project.clips) {
        setStatusNotice(
          isId
            ? 'Pindahkan jarum playhead ke dalam rentang klip yang dipilih untuk memotong sisi tersebut.'
            : 'Move the playhead inside the selected clip to trim that edge.'
        );
        return;
      }
      commitProject((prev) => ({ ...prev, clips: nextClips }), selectedClipId);
      setStatusNotice(
        side === 'left'
          ? isId
            ? `Awal klip dipotong ke ${formatFrameTimecode(playheadSec, activeFps)}.`
            : `Trimmed clip start to ${formatFrameTimecode(playheadSec, activeFps)}.`
          : isId
            ? `Akhir klip dipotong ke ${formatFrameTimecode(playheadSec, activeFps)}.`
            : `Trimmed clip end to ${formatFrameTimecode(playheadSec, activeFps)}.`
      );
    },
    [activeFps, commitProject, isId, playheadSec, project.clips, selectedClipId]
  );

  const handleSplitSelected = useCallback(() => {
    if (!selectedClipId) {
      setStatusNotice(isId ? 'Pilih klip di timeline terlebih dahulu.' : 'Select a clip on the timeline first.');
      return;
    }
    const before = project.clips.length;
    const nextClips = splitTimelineClipAtPlayhead(project.clips, selectedClipId, playheadSec, activeFps);
    if (nextClips.length === before) {
      setStatusNotice(
        isId
          ? 'Pindahkan jarum playhead ke bagian tengah klip yang dipilih untuk melakukan split.'
          : 'Move the playhead inside the selected clip to split it.'
      );
      return;
    }
    commitProject((prev) => ({ ...prev, clips: nextClips }), selectedClipId);
    setStatusNotice(
      isId
        ? `Klip di-split pada ${formatFrameTimecode(playheadSec, activeFps)}.`
        : `Clip split at ${formatFrameTimecode(playheadSec, activeFps)}.`
    );
  }, [activeFps, commitProject, isId, playheadSec, project.clips, selectedClipId]);

  const handleSliceAllTracks = useCallback(() => {
    const lockedIds = new Set<string>();
    for (const c of project.clips) {
      if (collab.isLockedByPeer(c.id)) lockedIds.add(c.id);
    }
    const { clips: nextClips, slicedCount } = sliceAllTracksAtPlayhead(
      project.clips,
      playheadSec,
      activeFps,
      lockedIds
    );
    if (slicedCount === 0) {
      setStatusNotice(
        isId
          ? 'Tidak ada klip yang melintasi posisi playhead untuk di-slice.'
          : 'No unlocked clips intersect the playhead to slice.'
      );
      return;
    }
    commitProject((prev) => ({ ...prev, clips: nextClips }));
    setStatusNotice(
      isId
        ? `${slicedCount} klip di semua track berhasil di-slice pada ${formatFrameTimecode(playheadSec, activeFps)}.`
        : `Sliced ${slicedCount} clips across all tracks at ${formatFrameTimecode(playheadSec, activeFps)}.`
    );
  }, [activeFps, collab, commitProject, isId, playheadSec, project.clips]);

  const handleDuplicateSelected = useCallback(() => {
    if (!selectedClipId) {
      setStatusNotice(isId ? 'Pilih klip yang ingin diduplikasi.' : 'Select a clip to duplicate.');
      return;
    }
    const { clips: nextClips, duplicatedClip } = duplicateTimelineClip(
      project.clips,
      selectedClipId,
      activeFps
    );
    if (!duplicatedClip) return;
    commitProject((prev) => ({ ...prev, clips: nextClips }));
    selectClipWithLock(duplicatedClip);
    setStatusNotice(
      isId
        ? `Klip "${duplicatedClip.name}" berhasil diduplikasi.`
        : `Duplicated clip "${duplicatedClip.name}".`
    );
  }, [activeFps, commitProject, isId, project.clips, selectClipWithLock, selectedClipId]);

  // Keyboard shortcuts for NLE editing (when not typing inside an input/textarea)
  useEffect(() => {
    const onKeyDown = (ev: KeyboardEvent) => {
      const target = ev.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }

      if (ev.code === 'Space') {
        ev.preventDefault();
        setIsPlaying((prev) => {
          const nextPlay = !prev;
          if (collab.canSyncPlayback) {
            collab.broadcastTransport({ kind: 'multimedia', isPlaying: nextPlay, playheadSec });
          }
          return nextPlay;
        });
      } else if (ev.key === ',' || ev.key === 'ArrowLeft') {
        ev.preventDefault();
        stepPlayheadFrame(-1);
      } else if (ev.key === '.' || ev.key === 'ArrowRight') {
        ev.preventDefault();
        stepPlayheadFrame(1);
      } else if (ev.key === '[' && !ev.ctrlKey && !ev.metaKey) {
        ev.preventDefault();
        handleTrimClipAtPlayhead('left');
      } else if (ev.key === ']' && !ev.ctrlKey && !ev.metaKey) {
        ev.preventDefault();
        handleTrimClipAtPlayhead('right');
      } else if (ev.key.toLowerCase() === 's' && ev.shiftKey && !ev.ctrlKey && !ev.metaKey) {
        ev.preventDefault();
        handleSliceAllTracks();
      } else if (ev.key.toLowerCase() === 's' && !ev.ctrlKey && !ev.metaKey) {
        ev.preventDefault();
        handleSplitSelected();
      } else if (ev.key.toLowerCase() === 'd' && (ev.ctrlKey || ev.metaKey)) {
        ev.preventDefault();
        handleDuplicateSelected();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    collab,
    handleDuplicateSelected,
    handleSliceAllTracks,
    handleSplitSelected,
    handleTrimClipAtPlayhead,
    playheadSec,
    stepPlayheadFrame,
  ]);

  // ── Direct Timeline Pointer Drag-to-Resize (Left / Right) & Drag-to-Move ───

  const beginClipPointerInteraction = (
    ev: React.PointerEvent<HTMLElement>,
    clip: TimelineClip,
    mode: TimelineDragSession['mode']
  ) => {
    ev.stopPropagation();
    selectClipWithLock(clip);
    if (!collab.canEdit) return;
    const peerLock = collab.isLockedByPeer(clip.id);
    if (peerLock) {
      setStatusNotice(
        isId
          ? `Klip sedang disunting oleh ${peerLock.actorName}.`
          : `Clip is currently locked by ${peerLock.actorName}.`
      );
      return;
    }

    const laneEl = ev.currentTarget.closest('[data-timeline-lane="true"]') as HTMLElement | null;
    const trackWidthPx = Math.max(120, laneEl?.getBoundingClientRect().width || 600);

    try {
      ev.currentTarget.setPointerCapture(ev.pointerId);
    } catch {
      // fallback to window listeners
    }

    dragSessionRef.current = {
      mode,
      clipId: clip.id,
      pointerId: ev.pointerId,
      startClientX: ev.clientX,
      trackWidthPx,
      baseTimelineDuration: timelineSpanSec,
      initialClips: projectRef.current.clips,
      initialStartSec: clip.startSec,
      initialDurationSec: clip.durationSec,
      hasMoved: false,
    };

    setActiveDragHud({
      clipName: clip.name,
      mode,
      startSec: clip.startSec,
      durationSec: clip.durationSec,
    });
  };

  useEffect(() => {
    const onPointerMove = (ev: PointerEvent) => {
      // Handle interactive ruler scrubbing
      if (scrubbingRulerRef.current && rulerTrackRef.current) {
        const rect = rulerTrackRef.current.getBoundingClientRect();
        const ratio = Math.max(0, Math.min(1, (ev.clientX - rect.left) / Math.max(1, rect.width)));
        const sec = snapTimeToFrame(ratio * timelineSpanSec, activeFps);
        setIsPlaying(false);
        setPlayheadSec(Math.min(totalDuration, sec));
        return;
      }

      const session = dragSessionRef.current;
      if (!session || ev.pointerId !== session.pointerId) return;

      const deltaPx = ev.clientX - session.startClientX;
      if (Math.abs(deltaPx) < 2 && !session.hasMoved) return;
      session.hasMoved = true;

      const deltaSec = (deltaPx / session.trackWidthPx) * session.baseTimelineDuration;
      let nextClips: TimelineClip[];

      if (session.mode === 'move') {
        nextClips = moveTimelineClip(
          session.initialClips,
          session.clipId,
          session.initialStartSec + deltaSec,
          activeFps
        );
      } else if (session.mode === 'resize-left') {
        nextClips = resizeTimelineClipEdge(
          session.initialClips,
          session.clipId,
          'left',
          session.initialStartSec + deltaSec,
          activeFps
        );
      } else {
        nextClips = resizeTimelineClipEdge(
          session.initialClips,
          session.clipId,
          'right',
          session.initialStartSec + session.initialDurationSec + deltaSec,
          activeFps
        );
      }

      const updated = nextClips.find((c) => c.id === session.clipId);
      if (updated) {
        setActiveDragHud({
          clipName: updated.name,
          mode: session.mode,
          startSec: updated.startSec,
          durationSec: updated.durationSec,
        });
      }

      setProject((prev) => ({
        ...prev,
        clips: nextClips,
        updatedAt: new Date().toISOString(),
      }));
    };

    const onPointerUp = (ev: PointerEvent) => {
      if (scrubbingRulerRef.current) {
        scrubbingRulerRef.current = false;
        if (collab.canSyncPlayback) {
          collab.broadcastTransport({ kind: 'multimedia', isPlaying: false, playheadSec });
        }
      }

      const session = dragSessionRef.current;
      if (!session || ev.pointerId !== session.pointerId) return;
      dragSessionRef.current = null;
      setActiveDragHud(null);

      if (session.hasMoved) {
        const finalState = projectRef.current;
        collab.broadcastState(finalState as unknown as Record<string, unknown>, session.clipId);
      }
    };

    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
    };
  }, [activeFps, collab, playheadSec, timelineSpanSec, totalDuration]);

  const handleAddTextOverlay = () => {
    const id = `clip-t-${Date.now().toString(36)}`;
    const snappedStart = snapTimeToFrame(playheadSec, activeFps);
    const newClip: TimelineClip = {
      id,
      track: 'overlay',
      name: isId ? 'Teks Baru' : 'New Title',
      startSec: snappedStart,
      durationSec: 3.0,
      trimInSec: 0,
      trimOutSec: 3.0,
      mediaKind: 'title',
      text: isId ? 'SUBJUDUL BARU' : 'NEW CAPTION',
      textColor: '#FFFFFF',
      bgColor: 'rgba(15, 23, 42, 0.72)',
      opacity: 1,
      volume: 1,
      speed: 1,
      transition: 'fade',
      colorGrade: 'none',
    };
    commitProject((prev) => ({ ...prev, clips: [...prev.clips, newClip] }));
    setSelectedClipId(id);
  };

  const handleImportMediaFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const url = URL.createObjectURL(file);
    e.target.value = '';

    setStatusNotice(
      isId
        ? `Menganalisis durasi & frame rate media "${file.name}"...`
        : `Detecting duration & frame rate for "${file.name}"...`
    );

    const inspected = await inspectImportedMediaFile(file, url);
    const isAudio = inspected.mediaKind === 'audio';
    const id = `clip-${Date.now().toString(36)}`;
    const nextFps =
      inspected.detectedFps && project.fpsMode !== 'manual' ? inspected.detectedFps : activeFps;

    const clip: TimelineClip = {
      id,
      track: isAudio ? 'audio' : 'video',
      name: file.name.slice(0, 34),
      startSec: isAudio ? 0 : snapTimeToFrame(totalDuration, nextFps),
      durationSec: snapTimeToFrame(inspected.durationSec, nextFps),
      trimInSec: 0,
      trimOutSec: inspected.durationSec,
      sourceFps: inspected.detectedFps ?? undefined,
      sourceDurationSec: inspected.durationSec,
      mediaUrl: url,
      mediaKind: inspected.mediaKind,
      opacity: 1,
      volume: 1,
      speed: 1,
      transition: 'fade',
      colorGrade: 'none',
    };

    commitProject((prev) => ({
      ...prev,
      fps: inspected.detectedFps && prev.fpsMode !== 'manual' ? inspected.detectedFps : prev.fps,
      fpsMode: inspected.detectedFps && prev.fpsMode !== 'manual' ? 'auto' : prev.fpsMode,
      detectedFpsSource:
        inspected.detectedFps && prev.fpsMode !== 'manual' ? file.name : prev.detectedFpsSource,
      clips: [...prev.clips, clip],
    }));
    setSelectedClipId(id);

    if (inspected.detectedFps) {
      setStatusNotice(
        isId
          ? `Media diimpor · FPS terdeteksi otomatis: ${formatFpsLabel(inspected.detectedFps)} fps (${formatFrameTimecode(inspected.durationSec, inspected.detectedFps)}).`
          : `Media imported · Auto-detected FPS: ${formatFpsLabel(inspected.detectedFps)} fps (${formatFrameTimecode(inspected.durationSec, inspected.detectedFps)}).`
      );
    } else {
      setStatusNotice(
        isId
          ? `Media "${clip.name}" ditambahkan ke timeline (${formatFrameTimecode(clip.durationSec, nextFps)}).`
          : `Added "${clip.name}" to timeline (${formatFrameTimecode(clip.durationSec, nextFps)}).`
      );
    }
  };

  const updateSelectedClip = (patch: Partial<TimelineClip>) => {
    if (!selectedClipId) return;
    commitProject(
      (prev) => ({
        ...prev,
        clips: prev.clips.map((c) => (c.id === selectedClipId ? { ...c, ...patch } : c)),
      }),
      selectedClipId
    );
  };

  const handleExportWebmClip = async () => {
    const canvas = previewCanvasRef.current;
    if (!canvas) return;
    setRecordingWebm(true);
    setStatusNotice(isId ? 'Merender pratinjau video WebM...' : 'Rendering WebM video preview...');

    try {
      if (typeof MediaRecorder === 'undefined' || typeof canvas.captureStream !== 'function') {
        canvas.toBlob((blob) => {
          if (blob) triggerBlobDownload(blob, `${project.projectSlug}-frame.png`);
        }, 'image/png');
        setStatusNotice(isId ? 'Frame video diekspor sebagai PNG.' : 'Video frame exported as PNG.');
        setRecordingWebm(false);
        return;
      }

      const stream = canvas.captureStream(Math.round(activeFps));
      const chunks: BlobPart[] = [];
      const recorder = new MediaRecorder(stream, {
        mimeType: MediaRecorder.isTypeSupported('video/webm;codecs=vp9') ? 'video/webm;codecs=vp9' : 'video/webm',
      });
      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunks.push(ev.data);
      };
      recorder.onstop = () => {
        const blob = new Blob(chunks, { type: 'video/webm' });
        triggerBlobDownload(blob, `${project.projectSlug}.webm`);
        setStatusNotice(isId ? 'Video WebM berhasil dirender & diunduh.' : 'WebM video rendered and downloaded.');
        setRecordingWebm(false);
      };

      recorder.start();
      const previewSpan = Math.min(totalDuration, 3.5);
      const start = performance.now();
      const step = () => {
        const elapsed = (performance.now() - start) / 1000;
        if (elapsed >= previewSpan) {
          recorder.stop();
          return;
        }
        drawFrameAt(elapsed);
        requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    } catch {
      setStatusNotice(isId ? 'Render WebM tidak didukung browser ini.' : 'WebM rendering unsupported in this browser.');
      setRecordingWebm(false);
    }
  };

  const handleDownloadBundle = async () => {
    const bundle = await buildPortableVzStudioBundle({
      studioKind: 'multimedia',
      projectSlug: project.projectSlug,
      title: project.title,
      statePayload: project as unknown as Record<string, unknown>,
    });
    triggerBlobDownload(bundle, `${project.projectSlug}.vzstudio.zip`);
    setStatusNotice(
      isId
        ? 'Paket proyek timeline (.vzstudio) siap diunggah ke cloud pribadi (BYOS) Anda.'
        : 'Timeline project bundle (.vzstudio) ready for your own cloud storage.'
    );
  };

  const handlePrepareVzVideoHandoff = async () => {
    if (isHandoffLocked && onRequireFeatureLogin) {
      onRequireFeatureLogin('video_handoff');
      return;
    }
    if (handoffTurnstileMode === 'managed_explicit' && !handoffTurnstileToken) {
      setStatusNotice(
        isId
          ? 'Selesaikan verifikasi keamanan singkat terlebih dahulu sebelum menyiapkan handoff VZ Video.'
          : 'Please complete the quick security check before preparing VZ Video handoff.'
      );
      return;
    }
    setHandoffBusy(true);
    try {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        'X-Requested-With': 'XMLHttpRequest',
      };
      if (handoffTurnstileToken) {
        headers['X-Turnstile-Token'] = handoffTurnstileToken;
      }
      const res = await fetch('/api/v1/video/handoff', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          title: project.title,
          description: isId
            ? `Video dari VZ Studio Multimedia (${project.aspectRatio}, ${formatFpsLabel(activeFps)} FPS).`
            : `Video created in VZ Studio Multimedia (${project.aspectRatio}, ${formatFpsLabel(activeFps)} FPS).`,
          sourceProjectSlug: project.projectSlug,
          storageBackend: handoffStorage,
          aspectRatio: project.aspectRatio,
          durationSec: totalDuration,
          tags: ['vzstudio', 'video'],
          ...(handoffTurnstileToken ? { turnstileToken: handoffTurnstileToken } : {}),
        }),
      });
      const json = (await res.json()) as VzVideoHandoffResponse;
      if (res.ok && json.ok) {
        setVideoHandoff(json);
      }
    } finally {
      setHandoffBusy(false);
      setHandoffTurnstileToken(null);
      setHandoffTurnstileReset((n) => n + 1);
    }
  };

  const tracks: Array<{ kind: 'video' | 'overlay' | 'audio'; label: string; icon: typeof Film }> = [
    { kind: 'video', label: 'V1 · Video', icon: Film },
    { kind: 'overlay', label: 'T1 · Judul', icon: Type },
    { kind: 'audio', label: 'A1 · Audio', icon: Music },
  ];

  // Generate ruler tick marks (every 1s or 2s depending on timeline span)
  const rulerTicks = useMemo(() => {
    const stepSec = timelineSpanSec > 30 ? 5 : timelineSpanSec > 16 ? 2 : 1;
    const ticks: number[] = [];
    for (let s = 0; s <= timelineSpanSec; s += stepSec) {
      ticks.push(s);
    }
    return ticks;
  }, [timelineSpanSec]);

  const fpsOptions = useMemo(() => {
    const base = [...STANDARD_MEDIA_FPS_RATES] as number[];
    if (!base.some((rate) => Math.abs(rate - activeFps) < 0.01)) {
      base.push(activeFps);
      base.sort((a, b) => a - b);
    }
    return base;
  }, [activeFps]);

  const handleJumpToAnchor = useCallback((anchor: CollabCommentAnchor) => {
    if (anchor.kind === 'multimedia') {
      setIsPlaying(false);
      setPlayheadSec(Math.max(0, anchor.timeSec || 0));
      if (anchor.clipId) setSelectedClipId(anchor.clipId);
    }
  }, []);

  if (collab.connectionState === 'denied' && !collab.access.allowed) {
    return (
      <div className="min-h-[calc(100vh-3.5rem)] flex items-center justify-center bg-slate-50 dark:bg-[#0B0D11] px-4">
        <CollabAccessGateOverlay collab={collab} lang={lang} onOpenAuth={onOpenAuth} />
      </div>
    );
  }

  return (
    <div className="min-h-[calc(100vh-3.5rem)] flex flex-col bg-slate-50 dark:bg-[#0B0D11]">
      {/* Studio Top Bar */}
      <div className="border-b border-slate-200 dark:border-[#232732] bg-white dark:bg-[#13161C] px-3.5 py-2 flex flex-wrap xl:flex-nowrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <input
            aria-label={isId ? 'Judul proyek video' : 'Video project title'}
            type="text"
            value={project.title}
            readOnly={!collab.canEdit}
            onChange={(e) => commitProject((prev) => ({ ...prev, title: e.target.value }))}
            className="font-display font-semibold text-sm bg-transparent border border-transparent hover:border-slate-200 dark:hover:border-[#2A303E] focus:border-[#2563EB] rounded-md px-2 py-1 text-slate-900 dark:text-white focus:outline-none w-[150px] sm:w-[190px] truncate"
          />
          <select
            aria-label={isId ? 'Rasio layar video' : 'Video aspect ratio'}
            value={project.aspectRatio}
            disabled={!collab.canEdit}
            onChange={(e) =>
              commitProject((prev) => ({
                ...prev,
                aspectRatio: e.target.value as MultimediaProjectState['aspectRatio'],
              }))
            }
            className="h-8 px-1.5 rounded-lg border border-slate-200 dark:border-[#2A303E] bg-white dark:bg-[#0E1117] text-xs font-mono text-slate-700 dark:text-slate-200"
          >
            <option value="16:9">16:9</option>
            <option value="9:16">9:16</option>
            <option value="1:1">1:1</option>
            <option value="4:5">4:5</option>
          </select>

          <select
            aria-label={isId ? 'Frame rate timeline (FPS)' : 'Timeline frame rate (FPS)'}
            data-testid="multimedia-fps-select"
            value={activeFps}
            disabled={!collab.canEdit}
            onChange={(e) => {
              const nextFps = Number(e.target.value);
              if (!Number.isFinite(nextFps) || nextFps < 1) return;
              commitProject((prev) => ({
                ...prev,
                fps: nextFps,
                fpsMode: 'manual',
              }));
              setStatusNotice(
                isId
                  ? `Frame rate timeline diatur ke ${formatFpsLabel(nextFps)} fps.`
                  : `Timeline frame rate set to ${formatFpsLabel(nextFps)} fps.`
              );
            }}
            className="h-8 px-1.5 rounded-lg border border-slate-200 dark:border-[#2A303E] bg-white dark:bg-[#0E1117] text-xs font-mono tabular-nums text-slate-700 dark:text-slate-200"
            title={
              project.detectedFpsSource
                ? `${isId ? 'Terdeteksi otomatis dari' : 'Auto-detected from'}: ${project.detectedFpsSource}`
                : isId
                  ? 'Frame rate media (otomatis terdeteksi saat impor video)'
                  : 'Media frame rate (auto-detected on video import)'
            }
          >
            {fpsOptions.map((rate) => (
              <option key={rate} value={rate}>
                {formatFpsLabel(rate)} fps{project.fpsMode === 'auto' && Math.abs(rate - activeFps) < 0.01 ? ' · Auto' : ''}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <StudioAutosaveStatusControl
            autosave={autosave}
            lang={lang}
            canEdit={collab.canEdit}
            onDownloadVzStudio={handleDownloadBundle}
          />

          <CollabWorkspaceBar
            collab={collab}
            kind="multimedia"
            lang={lang}
            onOpenShareModal={() => {
              if (isCollabLocked && onRequireFeatureLogin) {
                onRequireFeatureLogin('collab_realtime');
                return;
              }
              setShareModalOpen(true);
            }}
            onOpenCommentsDrawer={() => setCommentsDrawerOpen(true)}
          />

          <button
            type="button"
            onClick={() => {
              if (isByosLocked && onRequireFeatureLogin) {
                onRequireFeatureLogin('byos_sync');
                return;
              }
              onOpenByos();
            }}
            className="h-8 px-2.5 rounded-lg border border-slate-200 dark:border-[#2A303E] text-xs font-medium text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
          >
            <Cloud className="w-3.5 h-3.5 text-[#2563EB]" />
            <span>Cloud ({byosProfiles.length})</span>
            {isByosLocked && <Lock className="w-3 h-3 opacity-70" />}
          </button>

          <button
            type="button"
            disabled={!collab.canExport}
            onClick={() => setExportModalOpen(true)}
            className="h-8 px-3 rounded-lg bg-slate-900 dark:bg-slate-100 hover:bg-slate-800 dark:hover:bg-white disabled:opacity-50 text-white dark:text-slate-900 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>{isId ? 'Ekspor' : 'Export'}</span>
          </button>
        </div>
      </div>

      {/* Upper Stage: Video Preview + Clip Inspector */}
      <div className="grid grid-cols-1 lg:grid-cols-12 border-b border-slate-200 dark:border-[#232732]">
        <div
          className="lg:col-span-8 bg-[#090B10] p-4 sm:p-5 flex flex-col items-center justify-center gap-3.5 relative"
          onPointerMove={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            const xPct = ((e.clientX - rect.left) / Math.max(1, rect.width)) * 100;
            const yPct = ((e.clientY - rect.top) / Math.max(1, rect.height)) * 100;
            collab.sendCursorMove(xPct, yPct, true, selectedClipId);
          }}
          onPointerLeave={() => collab.sendCursorMove(0, 0, false, selectedClipId)}
        >
          <CollabCursorsOverlay peers={collab.remotePeers} />
          <canvas
            ref={previewCanvasRef}
            data-testid="multimedia-preview-canvas"
            className="max-w-full max-h-[38vh] w-auto h-auto rounded-lg border border-slate-800 shadow-lg"
          />

          {/* Transport & NLE Editing Toolbar */}
          <div className="w-full max-w-4xl flex flex-col gap-2 bg-[#131722] border border-slate-800 rounded-xl px-3.5 py-2.5 text-xs text-slate-200">
            {/* Row 1: Transport + Frame-Accurate Timecode */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => seekPlayhead(0)}
                  aria-label={isId ? 'Ke awal timeline' : 'Jump to start'}
                  className="p-1.5 rounded-md hover:bg-slate-800 cursor-pointer"
                >
                  <SkipBack className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  data-testid="timeline-step-prev-frame"
                  onClick={() => stepPlayheadFrame(-1)}
                  aria-label={isId ? 'Mundur 1 frame' : 'Step back 1 frame'}
                  title={isId ? 'Mundur 1 frame (,)' : 'Step back 1 frame (,)'}
                  className="h-8 px-2 rounded-md border border-slate-700/80 hover:bg-slate-800 inline-flex items-center gap-0.5 font-mono text-[11px] cursor-pointer"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                  <span>1f</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const nextPlay = !isPlaying;
                    setIsPlaying(nextPlay);
                    if (collab.canSyncPlayback) {
                      collab.broadcastTransport({ kind: 'multimedia', isPlaying: nextPlay, playheadSec });
                    }
                  }}
                  className="h-8 px-3.5 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                  <span>{isPlaying ? (isId ? 'Jeda' : 'Pause') : isId ? 'Putar' : 'Play'}</span>
                </button>
                <button
                  type="button"
                  data-testid="timeline-step-next-frame"
                  onClick={() => stepPlayheadFrame(1)}
                  aria-label={isId ? 'Maju 1 frame' : 'Step forward 1 frame'}
                  title={isId ? 'Maju 1 frame (.)' : 'Step forward 1 frame (.)'}
                  className="h-8 px-2 rounded-md border border-slate-700/80 hover:bg-slate-800 inline-flex items-center gap-0.5 font-mono text-[11px] cursor-pointer"
                >
                  <span>1f</span>
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
                <div className="ml-1.5 flex items-baseline gap-1.5">
                  <span
                    data-testid="multimedia-timecode"
                    className="font-mono tabular-nums text-sm font-semibold text-white"
                  >
                    {formatFrameTimecode(playheadSec, activeFps)}
                  </span>
                  <span className="font-mono tabular-nums text-slate-400">
                    / {formatFrameTimecode(totalDuration, activeFps)}
                  </span>
                  <span className="text-[11px] font-mono tabular-nums text-sky-400">
                    @{formatFpsLabel(activeFps)}fps
                  </span>
                </div>
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  data-testid="multimedia-open-voice-modal"
                  onClick={() => {
                    if (isVoiceLocked && onRequireFeatureLogin) {
                      onRequireFeatureLogin('voice_stt');
                      return;
                    }
                    setVoiceModalOpen(true);
                  }}
                  className="h-8 px-2.5 rounded-lg border border-blue-500/50 bg-blue-500/15 hover:bg-blue-500/25 text-blue-200 inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                >
                  <Captions className="w-3.5 h-3.5 text-sky-400" />
                  <span>{isId ? 'Auto-CC & Suara' : 'Auto-CC & Voice'}</span>
                  {isVoiceLocked && <Lock className="w-3 h-3 opacity-80" />}
                </button>
                <button
                  type="button"
                  onClick={handleAddTextOverlay}
                  className="h-8 px-2.5 rounded-lg border border-slate-700 hover:bg-slate-800 inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>{isId ? 'Judul' : 'Title'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="h-8 px-2.5 rounded-lg border border-slate-700 hover:bg-slate-800 inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>{isId ? 'Impor Media' : 'Import'}</span>
                </button>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*,video/*,audio/*"
                  onChange={handleImportMediaFile}
                  className="hidden"
                />
              </div>
            </div>

            {/* Row 2: NLE Cut / Trim / Split / Slice All / Duplicate Actions */}
            <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-slate-800/90">
              <button
                type="button"
                data-testid="timeline-trim-left"
                disabled={!selectedClip || !collab.canEdit}
                onClick={() => handleTrimClipAtPlayhead('left')}
                title={isId ? 'Potong bagian kiri klip ke playhead ([)' : 'Trim clip start to playhead ([)'}
                className="h-7 px-2.5 rounded-md border border-slate-700/90 hover:bg-slate-800 disabled:opacity-40 inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
              >
                <ChevronRight className="w-3.5 h-3.5 text-amber-400" />
                <span>{isId ? 'Potong Kiri' : 'Trim Start'}</span>
              </button>

              <button
                type="button"
                data-testid="timeline-split-clip"
                disabled={!selectedClip || !collab.canEdit}
                onClick={handleSplitSelected}
                title={isId ? 'Belah klip terpilih di playhead (S)' : 'Split selected clip at playhead (S)'}
                className="h-7 px-2.5 rounded-md border border-slate-700/90 hover:bg-slate-800 disabled:opacity-40 inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
              >
                <Scissors className="w-3.5 h-3.5 text-sky-400" />
                <span>{isId ? 'Split Klip' : 'Split Clip'}</span>
              </button>

              <button
                type="button"
                data-testid="timeline-slice-all"
                disabled={!collab.canEdit}
                onClick={handleSliceAllTracks}
                title={isId ? 'Slice semua track di playhead (Shift+S)' : 'Slice all tracks at playhead (Shift+S)'}
                className="h-7 px-2.5 rounded-md border border-slate-700/90 hover:bg-slate-800 disabled:opacity-40 inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
              >
                <SplitSquareHorizontal className="w-3.5 h-3.5 text-violet-400" />
                <span>{isId ? 'Slice Semua' : 'Slice All'}</span>
              </button>

              <button
                type="button"
                data-testid="timeline-trim-right"
                disabled={!selectedClip || !collab.canEdit}
                onClick={() => handleTrimClipAtPlayhead('right')}
                title={isId ? 'Potong bagian kanan klip ke playhead (])' : 'Trim clip end to playhead (])'}
                className="h-7 px-2.5 rounded-md border border-slate-700/90 hover:bg-slate-800 disabled:opacity-40 inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
              >
                <ChevronLeft className="w-3.5 h-3.5 text-amber-400" />
                <span>{isId ? 'Potong Kanan' : 'Trim End'}</span>
              </button>

              <button
                type="button"
                data-testid="timeline-duplicate-clip"
                disabled={!selectedClip || !collab.canEdit}
                onClick={handleDuplicateSelected}
                title={isId ? 'Duplikat klip terpilih (Ctrl+D)' : 'Duplicate selected clip (Ctrl+D)'}
                className="h-7 px-2.5 rounded-md border border-slate-700/90 hover:bg-slate-800 disabled:opacity-40 inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
              >
                <CopyPlus className="w-3.5 h-3.5 text-emerald-400" />
                <span>{isId ? 'Duplikat' : 'Duplicate'}</span>
              </button>
            </div>
          </div>

          {statusNotice && (
            <p role="status" className="text-xs text-sky-300 font-medium text-center">
              {statusNotice}
            </p>
          )}
        </div>

        {/* Right Clip Inspector */}
        <aside className="lg:col-span-4 bg-white dark:bg-[#13161C] border-t lg:border-t-0 lg:border-l border-slate-200 dark:border-[#232732] p-4 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
              {selectedCue
                ? isId
                  ? 'Inspektor Subtitle (C1)'
                  : 'Subtitle Inspector (C1)'
                : isId
                  ? 'Inspektor Klip'
                  : 'Clip Inspector'}
            </h2>
            {selectedCue ? (
              <button
                type="button"
                onClick={() => {
                  commitProject((prev) => ({
                    ...prev,
                    subtitles: (prev.subtitles || []).filter((c) => c.id !== selectedCue.id),
                  }));
                  setSelectedCueId(null);
                }}
                className="text-xs text-red-600 hover:text-red-700 inline-flex items-center gap-1 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                {isId ? 'Hapus CC' : 'Delete CC'}
              </button>
            ) : selectedClip ? (
              <button
                type="button"
                onClick={() => {
                  commitProject((prev) => ({
                    ...prev,
                    clips: prev.clips.filter((c) => c.id !== selectedClip.id),
                  }));
                  setSelectedClipId(null);
                }}
                className="text-xs text-red-600 hover:text-red-700 inline-flex items-center gap-1 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                {isId ? 'Hapus' : 'Delete'}
              </button>
            ) : null}
          </div>

          {selectedCue ? (
            <div className="space-y-3" data-testid="subtitle-cue-inspector">
              <div className="grid grid-cols-2 gap-2">
                <label className="text-xs text-slate-500">
                  {isId ? 'Mulai (dtk)' : 'Start (s)'}
                  <input
                    type="number"
                    min={0}
                    step={0.1}
                    value={selectedCue.startSec}
                    onChange={(e) => {
                      const startSec = Math.max(0, Number(e.target.value) || 0);
                      commitProject((prev) => ({
                        ...prev,
                        subtitles: (prev.subtitles || []).map((c) =>
                          c.id === selectedCue.id ? { ...c, startSec, endSec: Math.max(startSec + 0.25, c.endSec) } : c
                        ),
                      }));
                    }}
                    className="mt-1 w-full h-8 px-2 rounded-md border border-slate-200 dark:border-[#2A303E] bg-white dark:bg-[#0E1117] font-mono text-xs"
                  />
                </label>
                <label className="text-xs text-slate-500">
                  {isId ? 'Selesai (dtk)' : 'End (s)'}
                  <input
                    type="number"
                    min={0.25}
                    step={0.1}
                    value={selectedCue.endSec}
                    onChange={(e) => {
                      const endSec = Math.max(selectedCue.startSec + 0.25, Number(e.target.value) || 1);
                      commitProject((prev) => ({
                        ...prev,
                        subtitles: (prev.subtitles || []).map((c) =>
                          c.id === selectedCue.id ? { ...c, endSec } : c
                        ),
                      }));
                    }}
                    className="mt-1 w-full h-8 px-2 rounded-md border border-slate-200 dark:border-[#2A303E] bg-white dark:bg-[#0E1117] font-mono text-xs"
                  />
                </label>
              </div>
              <div>
                <label className="block text-xs text-slate-500 mb-1">
                  {isId ? 'Teks Subtitle Asli' : 'Subtitle Text'}
                </label>
                <textarea
                  rows={2}
                  value={selectedCue.text}
                  onChange={(e) =>
                    commitProject((prev) => ({
                      ...prev,
                      subtitles: (prev.subtitles || []).map((c) =>
                        c.id === selectedCue.id ? { ...c, text: e.target.value } : c
                      ),
                    }))
                  }
                  className="w-full p-2 rounded-lg border border-slate-200 dark:border-[#2A303E] bg-white dark:bg-[#0E1117] text-xs"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-500 mb-1">
                  {isId ? 'Teks Terjemahan (Opsional)' : 'Translated Text (Optional)'}
                </label>
                <textarea
                  rows={2}
                  value={selectedCue.translatedText || ''}
                  onChange={(e) =>
                    commitProject((prev) => ({
                      ...prev,
                      subtitles: (prev.subtitles || []).map((c) =>
                        c.id === selectedCue.id ? { ...c, translatedText: e.target.value || undefined } : c
                      ),
                    }))
                  }
                  className="w-full p-2 rounded-lg border border-slate-200 dark:border-[#2A303E] bg-white dark:bg-[#0E1117] text-xs"
                />
              </div>
              <button
                type="button"
                onClick={() => setSelectedCueId(null)}
                className="w-full h-8 rounded-lg border border-slate-200 dark:border-[#2A303E] text-xs font-medium text-slate-600 dark:text-slate-300 cursor-pointer"
              >
                {isId ? 'Kembali ke Inspektor Klip' : 'Back to Clip Inspector'}
              </button>
            </div>
          ) : selectedClip ? (
            <div className="space-y-3">
              <div>
                <label className="block text-xs text-slate-500 mb-1">
                  {isId ? 'Nama Klip' : 'Clip Name'}
                </label>
                <input
                  type="text"
                  value={selectedClip.name}
                  onChange={(e) => updateSelectedClip({ name: e.target.value })}
                  className="w-full h-9 px-2.5 rounded-lg border border-slate-200 dark:border-[#2A303E] bg-white dark:bg-[#0E1117] text-xs text-slate-900 dark:text-white"
                />
              </div>

              {/* Frame-Accurate Readout */}
              <div className="grid grid-cols-3 gap-2 rounded-lg border border-slate-100 dark:border-[#1E232E] bg-slate-50/70 dark:bg-[#0E1117] p-2.5 text-[11px] font-mono tabular-nums">
                <div>
                  <span className="block text-[10px] font-sans text-slate-500">{isId ? 'Mulai' : 'In'}</span>
                  <span className="text-slate-900 dark:text-slate-100 font-semibold">
                    {formatFrameTimecode(selectedClip.startSec, activeFps)}
                  </span>
                </div>
                <div>
                  <span className="block text-[10px] font-sans text-slate-500">{isId ? 'Akhir' : 'Out'}</span>
                  <span className="text-slate-900 dark:text-slate-100 font-semibold">
                    {formatFrameTimecode(selectedClip.startSec + selectedClip.durationSec, activeFps)}
                  </span>
                </div>
                <div>
                  <span className="block text-[10px] font-sans text-slate-500">{isId ? 'Durasi' : 'Dur'}</span>
                  <span data-testid="inspector-clip-duration-tc" className="text-[#2563EB] dark:text-blue-400 font-semibold">
                    {formatFrameTimecode(selectedClip.durationSec, activeFps)}
                  </span>
                </div>
              </div>

              {selectedClip.track === 'overlay' && (
                <div>
                  <label className="block text-xs text-slate-500 mb-1">
                    {isId ? 'Teks Overlay' : 'Overlay Text'}
                  </label>
                  <input
                    type="text"
                    value={selectedClip.text || ''}
                    onChange={(e) => updateSelectedClip({ text: e.target.value })}
                    className="w-full h-9 px-2.5 rounded-lg border border-slate-200 dark:border-[#2A303E] bg-white dark:bg-[#0E1117] text-xs text-slate-900 dark:text-white"
                  />
                </div>
              )}

              <div className="grid grid-cols-2 gap-2.5">
                <label className="text-xs text-slate-500">
                  {isId ? 'Mulai (dtk)' : 'Start (s)'}
                  <input
                    type="number"
                    min={0}
                    step={Number((1 / activeFps).toFixed(3))}
                    value={Number(selectedClip.startSec.toFixed(3))}
                    onChange={(e) =>
                      updateSelectedClip({
                        startSec: snapTimeToFrame(Math.max(0, Number(e.target.value) || 0), activeFps),
                      })
                    }
                    className="mt-1 w-full h-8 px-2 rounded-md border border-slate-200 dark:border-[#2A303E] bg-white dark:bg-[#0E1117] font-mono tabular-nums text-xs text-slate-900 dark:text-white"
                  />
                </label>
                <label className="text-xs text-slate-500">
                  {isId ? 'Durasi (dtk)' : 'Duration (s)'}
                  <input
                    type="number"
                    data-testid="inspector-duration-input"
                    min={0.15}
                    step={Number((1 / activeFps).toFixed(3))}
                    value={Number(selectedClip.durationSec.toFixed(3))}
                    onChange={(e) => {
                      const nextDur = Math.max(0.15, snapTimeToFrame(Number(e.target.value) || 1, activeFps));
                      updateSelectedClip({
                        durationSec: nextDur,
                        trimOutSec: Number((selectedClip.trimInSec + nextDur * selectedClip.speed).toFixed(4)),
                      });
                    }}
                    className="mt-1 w-full h-8 px-2 rounded-md border border-slate-200 dark:border-[#2A303E] bg-white dark:bg-[#0E1117] font-mono tabular-nums text-xs text-slate-900 dark:text-white"
                  />
                </label>
              </div>

              {selectedClip.track === 'video' && (
                <div className="grid grid-cols-2 gap-2.5">
                  <label className="text-xs text-slate-500">
                    {isId ? 'Transisi' : 'Transition'}
                    <select
                      value={selectedClip.transition}
                      onChange={(e) =>
                        updateSelectedClip({ transition: e.target.value as ClipTransitionKind })
                      }
                      className="mt-1 w-full h-8 px-2 rounded-md border border-slate-200 dark:border-[#2A303E] bg-white dark:bg-[#0E1117] text-xs text-slate-900 dark:text-white"
                    >
                      <option value="none">Tanpa Transisi</option>
                      <option value="fade">Fade</option>
                      <option value="dissolve">Dissolve</option>
                      <option value="slide-left">Slide Left</option>
                      <option value="zoom-in">Zoom In</option>
                    </select>
                  </label>
                  <label className="text-xs text-slate-500">
                    Color Grade
                    <select
                      value={selectedClip.colorGrade}
                      onChange={(e) =>
                        updateSelectedClip({
                          colorGrade: e.target.value as TimelineClip['colorGrade'],
                        })
                      }
                      className="mt-1 w-full h-8 px-2 rounded-md border border-slate-200 dark:border-[#2A303E] bg-white dark:bg-[#0E1117] text-xs text-slate-900 dark:text-white"
                    >
                      <option value="none">Normal</option>
                      <option value="cinema">Cinema</option>
                      <option value="warm">Warm</option>
                      <option value="vivid">Vivid</option>
                      <option value="mono">Mono Film</option>
                    </select>
                  </label>
                </div>
              )}

              <label className="block text-xs text-slate-500">
                {isId ? 'Kecepatan:' : 'Speed:'} <span className="font-mono tabular-nums">{selectedClip.speed}×</span>
                <input
                  type="range"
                  min={0.5}
                  max={2}
                  step={0.25}
                  value={selectedClip.speed}
                  onChange={(e) => updateSelectedClip({ speed: Number(e.target.value) })}
                  className="w-full accent-[#2563EB]"
                />
              </label>

              <label className="block text-xs text-slate-500">
                {isId ? 'Opasitas:' : 'Opacity:'}{' '}
                <span className="font-mono tabular-nums">{Math.round(selectedClip.opacity * 100)}%</span>
                <input
                  type="range"
                  min={0.1}
                  max={1}
                  step={0.05}
                  value={selectedClip.opacity}
                  onChange={(e) => updateSelectedClip({ opacity: Number(e.target.value) })}
                  className="w-full accent-[#2563EB]"
                />
              </label>

              {selectedClip.sourceFps && (
                <p className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                  {isId ? 'FPS sumber media:' : 'Source media FPS:'} {formatFpsLabel(selectedClip.sourceFps)} fps
                </p>
              )}
            </div>
          ) : (
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {isId
                ? 'Pilih klip di timeline atau tarik sisi kiri/kanan klip untuk mengubah durasi secara langsung.'
                : 'Select a clip on the timeline or drag its left/right edges to resize directly.'}
            </p>
          )}
        </aside>
      </div>

      {/* Bottom Interactive Multi-Track Timeline */}
      <section className="flex-1 bg-white dark:bg-[#11141B] p-4 space-y-2.5 overflow-x-auto select-none">
        <div className="flex flex-wrap items-center justify-between gap-4 min-w-[680px]">
          <div className="flex items-center gap-3">
            <span className="text-xs font-semibold text-slate-700 dark:text-slate-300 inline-flex items-center gap-1.5">
              <Layers className="w-3.5 h-3.5 text-[#2563EB]" />
              <span>{isId ? 'Timeline Multi-Track' : 'Multi-Track Timeline'}</span>
            </span>
            {activeDragHud ? (
              <span
                data-testid="timeline-drag-hud"
                className="text-[11px] font-mono tabular-nums text-[#2563EB] dark:text-sky-300 font-semibold"
              >
                {activeDragHud.clipName}: {formatFrameTimecode(activeDragHud.startSec, activeFps)} →{' '}
                {formatFrameTimecode(activeDragHud.startSec + activeDragHud.durationSec, activeFps)} (
                {formatFrameTimecode(activeDragHud.durationSec, activeFps)})
              </span>
            ) : (
              <span className="hidden md:inline text-[11px] text-slate-500 dark:text-slate-400">
                {isId
                  ? 'Tarik tepi kiri/kanan klip untuk resize · Geser klip untuk pindah posisi'
                  : 'Drag left/right clip edges to resize · Drag clip body to reposition'}
              </span>
            )}
          </div>

          <div className="flex-1 max-w-md flex items-center gap-3">
            <span className="text-[11px] font-mono text-slate-500 tabular-nums">
              {formatFrameTimecode(0, activeFps)}
            </span>
            <input
              aria-label={isId ? 'Geser playhead timeline' : 'Scrub timeline playhead'}
              type="range"
              min={0}
              max={totalDuration}
              step={Number((1 / activeFps).toFixed(4))}
              value={playheadSec}
              onChange={(e) => seekPlayhead(Number(e.target.value))}
              className="flex-1 accent-[#2563EB]"
            />
            <span className="text-[11px] font-mono text-slate-500 tabular-nums">
              {formatFrameTimecode(totalDuration, activeFps)}
            </span>
          </div>
        </div>

        {/* Interactive Click/Drag Frame Timecode Ruler */}
        <div className="grid grid-cols-12 gap-2 items-center min-w-[680px]">
          <div className="col-span-2 text-[10px] font-mono uppercase tracking-wider text-slate-400">
            {formatFpsLabel(activeFps)} FPS
          </div>
          <div
            ref={rulerTrackRef}
            data-testid="timeline-ruler"
            onPointerDown={(e) => {
              scrubbingRulerRef.current = true;
              const rect = e.currentTarget.getBoundingClientRect();
              const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
              seekPlayhead(ratio * timelineSpanSec, false);
            }}
            className="col-span-10 relative h-6 rounded-md bg-slate-50 dark:bg-[#151923] border border-slate-200 dark:border-[#232732] cursor-ew-resize overflow-hidden"
          >
            {rulerTicks.map((sec) => {
              const leftPct = (sec / Math.max(1, timelineSpanSec)) * 100;
              return (
                <div
                  key={sec}
                  style={{ left: `${leftPct}%` }}
                  className="absolute top-0 bottom-0 border-l border-slate-300 dark:border-slate-700/80 pl-1 flex items-center pointer-events-none"
                >
                  <span className="text-[10px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                    {formatFrameTimecode(sec, activeFps)}
                  </span>
                </div>
              );
            })}
            {/* Playhead diamond indicator on ruler */}
            <div
              style={{ left: `${(playheadSec / Math.max(1, timelineSpanSec)) * 100}%` }}
              className="pointer-events-none absolute top-0 bottom-0 w-0.5 bg-[#2563EB] z-20"
            >
              <div className="w-2.5 h-2.5 -ml-[4px] bg-[#2563EB] rotate-45 -mt-1" />
            </div>
          </div>
        </div>

        {/* Multi-Track Lanes with Direct Drag-to-Resize & Drag-to-Move Clips */}
        <div className="space-y-2 min-w-[680px]">
          {tracks.map((tr) => {
            const Icon = tr.icon;
            const trackClips = project.clips.filter((c) => c.track === tr.kind);
            return (
              <div key={tr.kind} className="grid grid-cols-12 gap-2 items-center">
                <div className="col-span-2 text-xs font-medium text-slate-600 dark:text-slate-300 flex items-center gap-1.5">
                  <Icon className="w-3.5 h-3.5 text-[#2563EB]" />
                  <span className="truncate">{tr.label}</span>
                </div>
                <div
                  data-timeline-lane="true"
                  data-track-kind={tr.kind}
                  className="col-span-10 relative h-12 rounded-lg bg-slate-100 dark:bg-[#181C26] border border-slate-200 dark:border-[#232732] overflow-hidden"
                >
                  {/* Playhead vertical marker */}
                  <div
                    className="pointer-events-none absolute top-0 bottom-0 w-0.5 bg-[#2563EB] z-30"
                    style={{ left: `${(playheadSec / Math.max(1, timelineSpanSec)) * 100}%` }}
                  />

                  {trackClips.map((clip) => {
                    const leftPct = (clip.startSec / Math.max(1, timelineSpanSec)) * 100;
                    const widthPct = Math.max(3.5, (clip.durationSec / Math.max(1, timelineSpanSec)) * 100);
                    const isSel = clip.id === selectedClipId;
                    const peerLock = collab.isLockedByPeer(clip.id);
                    const colorCls =
                      tr.kind === 'video'
                        ? 'bg-blue-600 text-white border border-blue-400/50'
                        : tr.kind === 'overlay'
                        ? 'bg-slate-800 dark:bg-slate-700 text-white border border-slate-500/50'
                        : 'bg-emerald-600 text-white border border-emerald-400/50';

                    return (
                      <div
                        key={clip.id}
                        data-testid={`timeline-clip-${clip.id}`}
                        data-clip-id={clip.id}
                        style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                        className={`group absolute top-1 bottom-1 rounded-md text-[11px] font-medium transition-shadow flex items-center select-none touch-none ${colorCls} ${
                          peerLock
                            ? 'ring-2 ring-amber-400 z-20'
                            : isSel
                              ? 'ring-2 ring-sky-300 z-20 shadow-md'
                              : 'hover:brightness-105 z-10'
                        }`}
                        title={
                          peerLock
                            ? `${clip.name} (${isId ? 'Dikunci oleh' : 'Locked by'} ${peerLock.actorName})`
                            : `${clip.name} · ${formatFrameTimecode(clip.startSec, activeFps)} – ${formatFrameTimecode(clip.startSec + clip.durationSec, activeFps)}`
                        }
                      >
                        {/* Left Edge Resize Handle (Trim In) */}
                        <div
                          role="separator"
                          aria-orientation="vertical"
                          aria-label={isId ? `Resize tepi kiri ${clip.name}` : `Resize left edge of ${clip.name}`}
                          data-testid={`clip-resize-left-${clip.id}`}
                          onPointerDown={(e) => beginClipPointerInteraction(e, clip, 'resize-left')}
                          className={`absolute left-0 top-0 bottom-0 w-2.5 rounded-l-md flex items-center justify-center z-20 transition-colors ${
                            collab.canEdit && !peerLock
                              ? 'cursor-ew-resize hover:bg-white/30'
                              : 'cursor-not-allowed'
                          }`}
                        >
                          <span
                            className={`w-0.5 h-4 rounded-full bg-white/80 transition-opacity ${
                              isSel ? 'opacity-100' : 'opacity-0 group-hover:opacity-90'
                            }`}
                          />
                        </div>

                        {/* Draggable Clip Body (Select + Drag-to-Move) */}
                        <div
                          role="button"
                          tabIndex={0}
                          data-testid={`clip-body-${clip.id}`}
                          onClick={() => selectClipWithLock(clip)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              selectClipWithLock(clip);
                            }
                          }}
                          onPointerDown={(e) => beginClipPointerInteraction(e, clip, 'move')}
                          className={`flex-1 h-full px-3 flex items-center justify-between gap-1.5 min-w-0 overflow-hidden ${
                            collab.canEdit && !peerLock ? 'cursor-grab active:cursor-grabbing' : 'cursor-pointer'
                          }`}
                        >
                          <span className="inline-flex items-center gap-1 min-w-0 truncate">
                            {peerLock && <Lock className="w-3 h-3 shrink-0 text-amber-200" />}
                            <span className="truncate">{clip.name}</span>
                          </span>
                          <span className="hidden sm:inline text-[10px] font-mono tabular-nums text-white/80 shrink-0">
                            {formatFrameTimecode(clip.durationSec, activeFps)}
                          </span>
                        </div>

                        {/* Right Edge Resize Handle (Trim Out) */}
                        <div
                          role="separator"
                          aria-orientation="vertical"
                          aria-label={isId ? `Resize tepi kanan ${clip.name}` : `Resize right edge of ${clip.name}`}
                          data-testid={`clip-resize-right-${clip.id}`}
                          onPointerDown={(e) => beginClipPointerInteraction(e, clip, 'resize-right')}
                          className={`absolute right-0 top-0 bottom-0 w-2.5 rounded-r-md flex items-center justify-center z-20 transition-colors ${
                            collab.canEdit && !peerLock
                              ? 'cursor-ew-resize hover:bg-white/30'
                              : 'cursor-not-allowed'
                          }`}
                        >
                          <span
                            className={`w-0.5 h-4 rounded-full bg-white/80 transition-opacity ${
                              isSel ? 'opacity-100' : 'opacity-0 group-hover:opacity-90'
                            }`}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}

          {/* Track C1: Interactive Subtitle / Closed Captions Lane */}
          <div className="grid grid-cols-12 gap-2 items-center" data-testid="timeline-track-c1">
            <div className="col-span-2 text-xs font-medium text-slate-600 dark:text-slate-300 flex items-center justify-between gap-1">
              <span className="inline-flex items-center gap-1.5 truncate">
                <Captions className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                <span className="truncate">C1 · Subtitle</span>
              </span>
              <button
                type="button"
                onClick={() => setVoiceModalOpen(true)}
                aria-label={isId ? 'Kelola Subtitle C1' : 'Manage C1 Subtitles'}
                className="text-[10px] font-semibold text-[#2563EB] hover:underline shrink-0 cursor-pointer"
              >
                +CC
              </button>
            </div>
            <div className="col-span-10 relative h-11 rounded-lg bg-slate-100 dark:bg-[#181C26] border border-slate-200 dark:border-[#232732] overflow-hidden">
              <div
                className="pointer-events-none absolute top-0 bottom-0 w-0.5 bg-[#2563EB] z-30"
                style={{ left: `${(playheadSec / Math.max(1, timelineSpanSec)) * 100}%` }}
              />
              {projectSubtitles.length === 0 ? (
                <button
                  type="button"
                  onClick={() => setVoiceModalOpen(true)}
                  className="w-full h-full flex items-center justify-center text-[11px] text-slate-400 hover:text-[#2563EB] cursor-pointer"
                >
                  {isId
                    ? 'Klik "+CC" atau "Auto-CC & Suara" untuk membuat subtitle otomatis / impor SRT'
                    : 'Click "+CC" or "Auto-CC & Voice" to generate captions or import SRT'}
                </button>
              ) : (
                projectSubtitles.map((cue) => {
                  const leftPct = (cue.startSec / Math.max(1, timelineSpanSec)) * 100;
                  const widthPct = Math.max(3, ((cue.endSec - cue.startSec) / Math.max(1, timelineSpanSec)) * 100);
                  const isCueSel = cue.id === selectedCueId;
                  return (
                    <button
                      key={cue.id}
                      type="button"
                      data-testid={`timeline-cue-${cue.id}`}
                      onClick={() => {
                        setSelectedCueId(cue.id);
                        setPlayheadSec(Math.min(totalDuration, cue.startSec + 0.1));
                      }}
                      style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                      title={`${cue.speaker ? `${cue.speaker}: ` : ''}${cue.translatedText || cue.text}`}
                      className={`absolute top-1 bottom-1 px-2 rounded-md text-[10px] font-medium truncate text-left transition-shadow cursor-pointer ${
                        isCueSel
                          ? 'bg-amber-500 text-slate-950 ring-2 ring-amber-300 z-20'
                          : 'bg-amber-600/90 hover:bg-amber-500 text-white border border-amber-400/50 z-10'
                      }`}
                    >
                      {cue.speakerId ? `[${cue.speakerId}] ` : ''}
                      {cue.translatedText || cue.text}
                    </button>
                  );
                })
              )}
            </div>
          </div>
        </div>
      </section>

      {/* Export & VZ Video Handoff Modal */}
      {exportModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={isId ? 'Ekspor Video VZ Studio' : 'Export VZ Studio Video'}
          className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div className="w-full max-w-lg rounded-2xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#13161C] p-6 space-y-5 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                {isId ? 'Ekspor & Publikasikan Video' : 'Export & Publish Video'}
              </h3>
              <button
                type="button"
                onClick={() => setExportModalOpen(false)}
                className="text-xs text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
              >
                {isId ? 'Tutup' : 'Close'}
              </button>
            </div>

            <div className="space-y-3">
              {/* Subtitle Burn-In / Hardsub & SRT/VTT Export Controls */}
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-[#0E1117] border border-slate-200 dark:border-[#232732] space-y-2.5">
                <label className="flex items-start gap-2.5 text-xs text-slate-800 dark:text-slate-100 cursor-pointer">
                  <input
                    type="checkbox"
                    data-testid="export-burn-in-toggle"
                    checked={burnInSubtitles}
                    onChange={(e) => setBurnInSubtitles(e.target.checked)}
                    className="mt-0.5 w-4 h-4 rounded text-[#2563EB]"
                  />
                  <span>
                    <span className="font-semibold block">
                      {isId ? 'Tanam Subtitle Permanen ke Video (Burn-In / Hardsub)' : 'Burn-In Permanent Subtitles (Hardsub)'}
                    </span>
                    <span className="text-[11px] text-slate-500 dark:text-slate-400">
                      {projectSubtitles.length > 0
                        ? isId
                          ? `${projectSubtitles.length} segmen CC aktif akan ditanam langsung ke frame video hasil ekspor.`
                          : `${projectSubtitles.length} active CC cues will be burned directly into exported frames.`
                        : isId
                          ? 'Belum ada segmen CC di Track C1 — tambahkan lewat "Auto-CC & Suara".'
                          : 'No cues on Track C1 yet — add via "Auto-CC & Voice".'}
                    </span>
                  </span>
                </label>

                {projectSubtitles.length > 0 && (
                  <div className="grid grid-cols-2 gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => {
                        const srt = serializeCuesToSrt(
                          projectSubtitles,
                          activeSubtitleStyle.bilingualMode,
                          Boolean(activeSubtitleStyle.showSpeakerPrefix)
                        );
                        triggerBlobDownload(new Blob([srt], { type: 'text/plain;charset=utf-8' }), `${project.projectSlug}.srt`);
                      }}
                      className="h-8 px-2.5 rounded-lg border border-slate-200 dark:border-[#2A303E] bg-white dark:bg-[#13161C] text-xs font-semibold text-slate-700 dark:text-slate-200 hover:border-[#2563EB] cursor-pointer"
                    >
                      {isId ? 'Unduh .SRT' : 'Download .SRT'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const vtt = serializeCuesToVtt(
                          projectSubtitles,
                          activeSubtitleStyle.bilingualMode,
                          Boolean(activeSubtitleStyle.showSpeakerPrefix)
                        );
                        triggerBlobDownload(new Blob([vtt], { type: 'text/vtt;charset=utf-8' }), `${project.projectSlug}.vtt`);
                      }}
                      className="h-8 px-2.5 rounded-lg border border-slate-200 dark:border-[#2A303E] bg-white dark:bg-[#13161C] text-xs font-semibold text-slate-700 dark:text-slate-200 hover:border-[#2563EB] cursor-pointer"
                    >
                      {isId ? 'Unduh .VTT' : 'Download .VTT'}
                    </button>
                  </div>
                )}
              </div>

              <button
                type="button"
                disabled={recordingWebm}
                onClick={handleExportWebmClip}
                className="w-full h-10 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] disabled:opacity-60 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
              >
                <Download className="w-4 h-4" />
                <span>
                  {recordingWebm
                    ? isId
                      ? 'Sedang Merender Video...'
                      : 'Rendering Video...'
                    : burnInSubtitles && projectSubtitles.length > 0
                      ? isId
                        ? 'Unduh Video WebM + Hardsub CC'
                        : 'Download WebM + Burn-In CC'
                      : isId
                        ? 'Unduh Video WebM Langsung'
                        : 'Download WebM Video'}
                </span>
              </button>

              <button
                type="button"
                onClick={handleDownloadBundle}
                className="w-full h-10 rounded-lg border border-slate-200 dark:border-[#2A303E] text-sm font-medium text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-[#1C212C] inline-flex items-center justify-center gap-2 cursor-pointer"
              >
                <Copy className="w-4 h-4 text-[#2563EB]" />
                <span>{isId ? 'Simpan Proyek (.vzstudio) ke BYOS' : 'Save Project (.vzstudio) to BYOS'}</span>
              </button>
            </div>

            {/* Upcoming VZ Video (video.vz.gay) API Handoff */}
            <div className="pt-4 border-t border-slate-200 dark:border-[#232732] space-y-3">
              <div className="space-y-1">
                <p className="text-xs font-semibold text-slate-900 dark:text-white">
                  {isId ? 'Publikasi ke VZ Video (video.vz.gay · Segera Hadir)' : 'Publish to VZ Video (video.vz.gay · Coming Soon)'}
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {isId
                    ? 'Siapkan manifest publikasi lintas penyimpanan (BYOS, Blossom/Nostr, IPFS, atau Odysee) untuk peluncuran VZ Video.'
                    : 'Prepare a multi-storage publish manifest (BYOS, Blossom/Nostr, IPFS, or Odysee) ready for VZ Video.'}
                </p>
              </div>

              <TurnstileManagedWidget
                action="video-handoff"
                mode={handoffTurnstileMode}
                resetTrigger={handoffTurnstileReset}
                onTokenChange={setHandoffTurnstileToken}
                lang={lang}
                compact
              />

              <div className="flex gap-2">
                <select
                  aria-label={isId ? 'Pilih penyimpanan tujuan video' : 'Select video storage backend'}
                  value={handoffStorage}
                  onChange={(e) => setHandoffStorage(e.target.value as typeof handoffStorage)}
                  className="flex-1 h-9 px-2.5 rounded-lg border border-slate-200 dark:border-[#2A303E] bg-white dark:bg-[#0E1117] text-xs text-slate-800 dark:text-slate-100"
                >
                  <option value="r2-byos">Bring Your Own Object Storage</option>
                  <option value="nostr-blossom">Nostr NIP-71 / Blossom</option>
                  <option value="ipfs">IPFS / Pinata</option>
                  <option value="odysee-lbry">Odysee / LBRY</option>
                </select>
                <button
                  type="button"
                  disabled={handoffBusy}
                  onClick={handlePrepareVzVideoHandoff}
                  className="h-9 px-3.5 rounded-lg border border-[#2563EB] text-[#2563EB] dark:text-blue-400 text-xs font-semibold hover:bg-blue-50 dark:hover:bg-blue-500/10 inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                >
                  {isHandoffLocked ? <Lock className="w-3.5 h-3.5" /> : <Send className="w-3.5 h-3.5" />}
                  <span>{handoffBusy ? '...' : isId ? 'Siapkan Handoff' : 'Prepare Handoff'}</span>
                </button>
              </div>

              {videoHandoff && (
                <div className="rounded-lg bg-slate-50 dark:bg-[#0E1117] border border-slate-200 dark:border-[#232732] p-3 text-xs space-y-1 font-mono">
                  <p className="text-emerald-700 dark:text-emerald-400 font-sans font-semibold">
                    {isId ? 'Manifest VZ Video siap:' : 'VZ Video manifest prepared:'} {videoHandoff.handoffId}
                  </p>
                  <p className="text-slate-600 dark:text-slate-400 truncate">
                    {videoHandoff.publishUrl}
                  </p>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Real-Time Collaboration Modals & Overlays */}
      <CollabAccessGateOverlay collab={collab} lang={lang} onOpenAuth={onOpenAuth} />
      <CollabShareAccessModal
        isOpen={shareModalOpen}
        onClose={() => setShareModalOpen(false)}
        collab={collab}
        kind="multimedia"
        slug={projectSlug}
        lang={lang}
      />
      <CollabCommentsDrawer
        isOpen={commentsDrawerOpen}
        onClose={() => setCommentsDrawerOpen(false)}
        collab={collab}
        lang={lang}
        defaultAnchor={{
          kind: 'multimedia',
          timeSec: Number(playheadSec.toFixed(3)),
          clipId: selectedClip?.id,
          clipName: selectedClip?.name,
        }}
        anchorLabel={
          selectedClip
            ? `${formatFrameTimecode(playheadSec, activeFps)} · ${selectedClip.name}`
            : `Timeline ${formatFrameTimecode(playheadSec, activeFps)}`
        }
        onJumpToAnchor={handleJumpToAnchor}
      />
      <MultimediaVoiceModal
        isOpen={voiceModalOpen}
        onClose={() => setVoiceModalOpen(false)}
        lang={lang}
        playheadSec={playheadSec}
        existingCues={projectSubtitles}
        onApplySubtitles={(nextCues: SubtitleCue[], notice: string) => {
          commitProject((prev) => ({
            ...prev,
            subtitles: normalizeSubtitleCues(nextCues),
            subtitleStyle: prev.subtitleStyle || DEFAULT_SUBTITLE_STYLE,
          }));
          if (nextCues.length > 0) {
            setPlayheadSec(Math.min(totalDuration, nextCues[0].startSec + 0.1));
          }
          setStatusNotice(notice);
        }}
        onAddVoiceoverClip={(vo) => {
          const id = `clip-vo-${Date.now().toString(36)}`;
          commitProject((prev) => ({
            ...prev,
            clips: [
              ...prev.clips,
              {
                id,
                track: 'audio',
                name: vo.name.slice(0, 34),
                startSec: snapTimeToFrame(vo.startSec, activeFps),
                durationSec: snapTimeToFrame(vo.durationSec, activeFps),
                trimInSec: 0,
                trimOutSec: vo.durationSec,
                mediaUrl: vo.audioUrl,
                mediaKind: 'audio',
                opacity: 1,
                volume: 1,
                speed: 1,
                transition: 'none',
                colorGrade: 'none',
              },
            ],
          }));
          setSelectedClipId(id);
          setStatusNotice(
            isId
              ? `Voice-Over "${vo.name}" berhasil ditambahkan ke Track A1.`
              : `Voice-Over "${vo.name}" added to Track A1.`
          );
        }}
      />
    </div>
  );
};
