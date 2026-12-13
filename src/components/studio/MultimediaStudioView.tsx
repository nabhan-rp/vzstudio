import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Cloud,
  Copy,
  Download,
  Film,
  Lock,
  Music,
  Pause,
  Play,
  Plus,
  Scissors,
  Send,
  SkipBack,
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
  TimelineClip,
  VzVideoHandoffResponse,
} from '../../types/studio';
import { buildPortableVzStudioBundle } from '../../utils/byosStorageEngine';
import { triggerBlobDownload } from '../../utils/browserMediaEngine';
import {
  computeTimelineDurationSec,
  createStarterMultimediaProject,
  getActiveClipsAtTime,
  splitTimelineClipAtPlayhead,
} from '../../utils/studioEngines';
import { useStudioCollab } from '../../utils/useStudioCollab';
import {
  CollabAccessGateOverlay,
  CollabCursorsOverlay,
  CollabWorkspaceBar,
} from '../collab/CollabWorkspaceBar';
import { CollabShareAccessModal } from '../collab/CollabShareAccessModal';
import { CollabCommentsDrawer } from '../collab/CollabCommentsDrawer';
import type { CollabCommentAnchor, CollabTransportSync } from '../../utils/collabAccessPolicy';

interface MultimediaStudioViewProps {
  projectSlug: string;
  lang: Language;
  displayName: string;
  byosProfiles: ConnectedByosProfile[];
  onOpenByos: () => void;
  onOpenAuth?: () => void;
}

function formatTimecode(sec: number): string {
  const safe = Math.max(0, sec);
  const m = Math.floor(safe / 60);
  const s = Math.floor(safe % 60);
  const f = Math.floor((safe - Math.floor(safe)) * 30);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(f).padStart(2, '0')}`;
}

export const MultimediaStudioView: React.FC<MultimediaStudioViewProps> = ({
  projectSlug,
  lang,
  displayName,
  byosProfiles,
  onOpenByos,
  onOpenAuth,
}) => {
  const isId = lang === 'id';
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
  const [exportModalOpen, setExportModalOpen] = useState(false);
  const [recordingWebm, setRecordingWebm] = useState(false);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [shareModalOpen, setShareModalOpen] = useState(false);
  const [commentsDrawerOpen, setCommentsDrawerOpen] = useState(false);
  const [videoHandoff, setVideoHandoff] = useState<VzVideoHandoffResponse | null>(null);
  const [handoffStorage, setHandoffStorage] = useState<'r2-byos' | 'nostr-blossom' | 'ipfs' | 'odysee-lbry'>('r2-byos');
  const [handoffBusy, setHandoffBusy] = useState(false);

  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const imageCacheRef = useRef<Map<string, HTMLImageElement>>(new Map());
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const playStartWallRef = useRef<number>(0);
  const playStartOffsetRef = useRef<number>(0);

  const totalDuration = useMemo(() => computeTimelineDurationSec(project.clips), [project.clips]);
  const selectedClip = useMemo(
    () => project.clips.find((c) => c.id === selectedClipId) || null,
    [project.clips, selectedClipId]
  );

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

  // Draw active video & overlay clips at exact playhead time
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

        const cached = imageCacheRef.current.get(video.mediaUrl);
        if (cached && cached.complete && cached.naturalWidth > 0) {
          ctx.save();
          ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
          ctx.filter = filterCss;
          const imgRatio = cached.naturalWidth / cached.naturalHeight;
          const stageRatio = canvas.width / canvas.height;
          let drawW = canvas.width * zoomScale;
          let drawH = canvas.height * zoomScale;
          if (imgRatio > stageRatio) {
            drawW = drawH * imgRatio;
          } else {
            drawH = drawW / imgRatio;
          }
          const dx = (canvas.width - drawW) / 2 + slideOffsetX;
          const dy = (canvas.height - drawH) / 2;
          ctx.drawImage(cached, dx, dy, drawW, drawH);
          ctx.restore();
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

      // Draw text overlays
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
          const by = canvas.height - boxH - 44;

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
    },
    [canvasDims, project.clips]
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

  const handleSplitSelected = () => {
    if (!selectedClipId) return;
    const before = project.clips.length;
    const nextClips = splitTimelineClipAtPlayhead(project.clips, selectedClipId, playheadSec);
    if (nextClips.length === before) {
      setStatusNotice(
        isId
          ? 'Pindahkan jarum playhead ke bagian tengah klip yang dipilih untuk memotongnya.'
          : 'Move the playhead inside the selected clip to split it.'
      );
      return;
    }
    commitProject((prev) => ({ ...prev, clips: nextClips }));
    setStatusNotice(isId ? 'Klip berhasil dipotong di posisi playhead.' : 'Clip split at playhead.');
  };

  const handleAddTextOverlay = () => {
    const id = `clip-t-${Date.now().toString(36)}`;
    const newClip: TimelineClip = {
      id,
      track: 'overlay',
      name: isId ? 'Teks Baru' : 'New Title',
      startSec: Number(playheadSec.toFixed(2)),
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

  const handleImportMediaFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const url = URL.createObjectURL(file);
    const isAudio = file.type.startsWith('audio/');
    const id = `clip-${Date.now().toString(36)}`;
    const clip: TimelineClip = {
      id,
      track: isAudio ? 'audio' : 'video',
      name: file.name.slice(0, 32),
      startSec: isAudio ? 0 : totalDuration,
      durationSec: 4.0,
      trimInSec: 0,
      trimOutSec: 4.0,
      mediaUrl: url,
      mediaKind: isAudio ? 'audio' : 'image',
      opacity: 1,
      volume: 1,
      speed: 1,
      transition: 'fade',
      colorGrade: 'none',
    };
    commitProject((prev) => ({ ...prev, clips: [...prev.clips, clip] }));
    setSelectedClipId(id);
    e.target.value = '';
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

      const stream = canvas.captureStream(project.fps);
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
    setHandoffBusy(true);
    try {
      const res = await fetch('/api/v1/video/handoff', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: project.title,
          description: isId
            ? `Video dari VZ Studio Multimedia (${project.aspectRatio}, ${project.fps} FPS).`
            : `Video created in VZ Studio Multimedia (${project.aspectRatio}, ${project.fps} FPS).`,
          sourceProjectSlug: project.projectSlug,
          storageBackend: handoffStorage,
          aspectRatio: project.aspectRatio,
          durationSec: totalDuration,
          tags: ['vzstudio', 'video'],
        }),
      });
      const json = (await res.json()) as VzVideoHandoffResponse;
      if (res.ok && json.ok) {
        setVideoHandoff(json);
      }
    } finally {
      setHandoffBusy(false);
    }
  };

  const tracks: Array<{ kind: 'video' | 'overlay' | 'audio'; label: string; icon: typeof Film }> = [
    { kind: 'video', label: 'V1 · Video', icon: Film },
    { kind: 'overlay', label: 'T1 · Judul', icon: Type },
    { kind: 'audio', label: 'A1 · Audio', icon: Music },
  ];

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
      <div className="border-b border-slate-200 dark:border-[#232732] bg-white dark:bg-[#13161C] px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <input
            aria-label={isId ? 'Judul proyek video' : 'Video project title'}
            type="text"
            value={project.title}
            readOnly={!collab.canEdit}
            onChange={(e) => commitProject((prev) => ({ ...prev, title: e.target.value }))}
            className="font-display font-semibold text-sm sm:text-base bg-transparent border border-transparent hover:border-slate-200 dark:hover:border-[#2A303E] focus:border-[#2563EB] rounded-md px-2 py-1 text-slate-900 dark:text-white focus:outline-none max-w-[200px] sm:max-w-[260px]"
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
            className="h-8 px-2 rounded-lg border border-slate-200 dark:border-[#2A303E] bg-white dark:bg-[#0E1117] text-xs font-mono text-slate-700 dark:text-slate-200"
          >
            <option value="16:9">16:9</option>
            <option value="9:16">9:16</option>
            <option value="1:1">1:1</option>
            <option value="4:5">4:5</option>
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <CollabWorkspaceBar
            collab={collab}
            kind="multimedia"
            lang={lang}
            onOpenShareModal={() => setShareModalOpen(true)}
            onOpenCommentsDrawer={() => setCommentsDrawerOpen(true)}
          />

          <button
            type="button"
            onClick={onOpenByos}
            className="h-8 px-3 rounded-lg border border-slate-200 dark:border-[#2A303E] text-xs font-medium text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
          >
            <Cloud className="w-3.5 h-3.5 text-[#2563EB]" />
            <span>Cloud ({byosProfiles.length})</span>
          </button>

          <button
            type="button"
            disabled={!collab.canExport}
            onClick={() => setExportModalOpen(true)}
            className="h-8 px-3.5 rounded-lg bg-slate-900 dark:bg-slate-100 hover:bg-slate-800 dark:hover:bg-white disabled:opacity-50 text-white dark:text-slate-900 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>{isId ? 'Ekspor Video' : 'Export Video'}</span>
          </button>
        </div>
      </div>

      {/* Upper Stage: Video Preview + Clip Inspector */}
      <div className="grid grid-cols-1 lg:grid-cols-12 border-b border-slate-200 dark:border-[#232732]">
        <div
          className="lg:col-span-8 bg-[#090B10] p-4 sm:p-6 flex flex-col items-center justify-center gap-4 relative"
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
            className="max-w-full max-h-[42vh] w-auto h-auto rounded-lg border border-slate-800 shadow-lg"
          />

          {/* Transport Bar */}
          <div className="w-full max-w-2xl flex flex-wrap items-center justify-between gap-3 bg-[#131722] border border-slate-800 rounded-xl px-3.5 py-2 text-xs text-slate-200">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setIsPlaying(false);
                  setPlayheadSec(0);
                  if (collab.canSyncPlayback) {
                    collab.broadcastTransport({ kind: 'multimedia', isPlaying: false, playheadSec: 0 });
                  }
                }}
                aria-label={isId ? 'Ke awal timeline' : 'Jump to start'}
                className="p-1.5 rounded-md hover:bg-slate-800 cursor-pointer"
              >
                <SkipBack className="w-4 h-4" />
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
              <span className="font-mono tabular-nums text-slate-300 ml-1">
                {formatTimecode(playheadSec)} / {formatTimecode(totalDuration)}
              </span>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleSplitSelected}
                className="h-8 px-2.5 rounded-lg border border-slate-700 hover:bg-slate-800 inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
              >
                <Scissors className="w-3.5 h-3.5 text-sky-400" />
                <span>{isId ? 'Potong Klip' : 'Split Clip'}</span>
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

          {statusNotice && (
            <p role="status" className="text-xs text-sky-300 font-medium">
              {statusNotice}
            </p>
          )}
        </div>

        {/* Right Clip Inspector */}
        <aside className="lg:col-span-4 bg-white dark:bg-[#13161C] border-t lg:border-t-0 lg:border-l border-slate-200 dark:border-[#232732] p-4 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
              {isId ? 'Inspektor Klip' : 'Clip Inspector'}
            </h2>
            {selectedClip && (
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
            )}
          </div>

          {selectedClip ? (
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
                    step={0.1}
                    value={selectedClip.startSec}
                    onChange={(e) =>
                      updateSelectedClip({ startSec: Math.max(0, Number(e.target.value) || 0) })
                    }
                    className="mt-1 w-full h-8 px-2 rounded-md border border-slate-200 dark:border-[#2A303E] bg-white dark:bg-[#0E1117] font-mono text-xs text-slate-900 dark:text-white"
                  />
                </label>
                <label className="text-xs text-slate-500">
                  {isId ? 'Durasi (dtk)' : 'Duration (s)'}
                  <input
                    type="number"
                    min={0.3}
                    step={0.1}
                    value={selectedClip.durationSec}
                    onChange={(e) =>
                      updateSelectedClip({ durationSec: Math.max(0.3, Number(e.target.value) || 1) })
                    }
                    className="mt-1 w-full h-8 px-2 rounded-md border border-slate-200 dark:border-[#2A303E] bg-white dark:bg-[#0E1117] font-mono text-xs text-slate-900 dark:text-white"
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
                {isId ? 'Kecepatan:' : 'Speed:'} <span className="font-mono">{selectedClip.speed}×</span>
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
                <span className="font-mono">{Math.round(selectedClip.opacity * 100)}%</span>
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
            </div>
          ) : (
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {isId ? 'Pilih salah satu klip di timeline bawah untuk menyunting propertinya.' : 'Select a clip on the timeline below to edit its properties.'}
            </p>
          )}
        </aside>
      </div>

      {/* Bottom Interactive Multi-Track Timeline */}
      <section className="flex-1 bg-white dark:bg-[#11141B] p-4 space-y-3 overflow-x-auto">
        <div className="flex items-center justify-between gap-4 min-w-[640px]">
          <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
            {isId ? 'Timeline Multi-Track' : 'Multi-Track Timeline'}
          </span>
          <div className="flex-1 max-w-2xl flex items-center gap-3">
            <span className="text-[11px] font-mono text-slate-500 tabular-nums">00:00</span>
            <input
              aria-label={isId ? 'Geser playhead timeline' : 'Scrub timeline playhead'}
              type="range"
              min={0}
              max={totalDuration}
              step={0.05}
              value={playheadSec}
              onChange={(e) => {
                const nextSec = Number(e.target.value);
                setIsPlaying(false);
                setPlayheadSec(nextSec);
                if (collab.canSyncPlayback) {
                  collab.broadcastTransport({ kind: 'multimedia', isPlaying: false, playheadSec: nextSec });
                }
              }}
              className="flex-1 accent-[#2563EB]"
            />
            <span className="text-[11px] font-mono text-slate-500 tabular-nums">
              {formatTimecode(totalDuration)}
            </span>
          </div>
        </div>

        <div className="space-y-2 min-w-[640px]">
          {tracks.map((tr) => {
            const Icon = tr.icon;
            const trackClips = project.clips.filter((c) => c.track === tr.kind);
            return (
              <div
                key={tr.kind}
                className="grid grid-cols-12 gap-2 items-center"
              >
                <div className="col-span-2 text-xs font-medium text-slate-600 dark:text-slate-300 flex items-center gap-1.5">
                  <Icon className="w-3.5 h-3.5 text-[#2563EB]" />
                  <span className="truncate">{tr.label}</span>
                </div>
                <div className="col-span-10 relative h-11 rounded-lg bg-slate-100 dark:bg-[#181C26] border border-slate-200 dark:border-[#232732] overflow-hidden">
                  {/* Playhead vertical marker */}
                  <div
                    className="pointer-events-none absolute top-0 bottom-0 w-0.5 bg-[#2563EB] z-20"
                    style={{ left: `${(playheadSec / Math.max(1, totalDuration)) * 100}%` }}
                  />

                  {trackClips.map((clip) => {
                    const leftPct = (clip.startSec / Math.max(1, totalDuration)) * 100;
                    const widthPct = Math.max(5, (clip.durationSec / Math.max(1, totalDuration)) * 100);
                    const isSel = clip.id === selectedClipId;
                    const peerLock = collab.isLockedByPeer(clip.id);
                    const colorCls =
                      tr.kind === 'video'
                        ? 'bg-blue-600/90 text-white'
                        : tr.kind === 'overlay'
                        ? 'bg-slate-800 dark:bg-slate-700 text-white'
                        : 'bg-emerald-600/90 text-white';

                    return (
                      <button
                        key={clip.id}
                        type="button"
                        onClick={() => selectClipWithLock(clip)}
                        style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                        className={`absolute top-1 bottom-1 rounded-md px-2 text-left text-[11px] font-medium truncate transition-shadow cursor-pointer flex items-center gap-1 ${colorCls} ${
                          peerLock
                            ? 'ring-2 ring-amber-400 z-10'
                            : isSel
                              ? 'ring-2 ring-sky-300 z-10'
                              : 'opacity-90 hover:opacity-100'
                        }`}
                        title={
                          peerLock
                            ? `${clip.name} (${isId ? 'Dikunci oleh' : 'Locked by'} ${peerLock.actorName})`
                            : clip.name
                        }
                      >
                        {peerLock && <Lock className="w-3 h-3 shrink-0 text-amber-200" />}
                        <span className="truncate">{clip.name}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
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

            <div className="space-y-2.5">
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
                  <Send className="w-3.5 h-3.5" />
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
          timeSec: Number(playheadSec.toFixed(2)),
          clipId: selectedClip?.id,
          clipName: selectedClip?.name,
        }}
        anchorLabel={
          selectedClip
            ? `${formatTimecode(playheadSec)} · ${selectedClip.name}`
            : `Timeline ${formatTimecode(playheadSec)}`
        }
        onJumpToAnchor={handleJumpToAnchor}
      />
    </div>
  );
};
