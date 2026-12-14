import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Circle,
  Cloud,
  Copy,
  Download,
  Eye,
  EyeOff,
  ImagePlus,
  Layers,
  Lock,
  MousePointer2,
  Paintbrush,
  RotateCcw,
  Send,
  Sliders,
  Square,
  Trash2,
  Type,
  Unlock,
} from 'lucide-react';
import { PDFDocument } from 'pdf-lib';
import { createStarterDesignDocument, STUDIO_MEDIA_ASSETS } from '../../data/studioCatalog';
import type { Language } from '../../types/converter';
import type {
  ConnectedByosProfile,
  DesignBlendMode,
  DesignCanvasAdjustments,
  DesignDocumentState,
  DesignLayer,
} from '../../types/studio';
import { buildPortableVzStudioBundle } from '../../utils/byosStorageEngine';
import { triggerBlobDownload } from '../../utils/browserMediaEngine';
import {
  buildCanvasFilterString,
  DEFAULT_DESIGN_ADJUSTMENTS,
  DESIGN_ARTBOARD_PRESETS,
  PHOTO_FILTER_PRESETS,
  reorderDesignLayer,
  serializeDesignDocumentToSvg,
} from '../../utils/studioEngines';
import { useStudioCollab } from '../../utils/useStudioCollab';
import { useStudioCloudAutosave } from '../../utils/useStudioCloudAutosave';
import {
  CollabAccessGateOverlay,
  CollabCursorsOverlay,
  CollabWorkspaceBar,
} from '../collab/CollabWorkspaceBar';
import { CollabShareAccessModal } from '../collab/CollabShareAccessModal';
import { CollabCommentsDrawer } from '../collab/CollabCommentsDrawer';
import { StudioAutosaveStatusControl } from './StudioAutosaveStatusControl';
import { TurnstileManagedWidget } from '../access/TurnstileManagedWidget';
import {
  resolveClientTurnstileMode,
  shouldShowProductionLoginLock,
  type StudioFeatureId,
} from '../../utils/accessPolicy';
import type { CollabCommentAnchor } from '../../utils/collabAccessPolicy';

interface DesignStudioViewProps {
  projectSlug: string;
  lang: Language;
  displayName: string;
  byosProfiles: ConnectedByosProfile[];
  onOpenByos: () => void;
  onNavigate: (path: string) => void;
  onOpenAuth?: () => void;
  isAuthenticated?: boolean;
  onRequireFeatureLogin?: (featureId: StudioFeatureId) => void;
}

export const DesignStudioView: React.FC<DesignStudioViewProps> = ({
  projectSlug,
  lang,
  displayName,
  byosProfiles,
  onOpenByos,
  onNavigate,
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
  const isPublishLocked = shouldShowProductionLoginLock({
    featureId: 'photo_upload',
    hostname: currentHostname,
    isAuthenticated,
  });
  const publishTurnstileMode = resolveClientTurnstileMode({
    featureId: 'photo_upload',
    hostname: currentHostname,
    isAuthenticated,
  });
  const [publishTurnstileToken, setPublishTurnstileToken] = useState<string | null>(null);
  const [publishTurnstileReset, setPublishTurnstileReset] = useState(0);
  const [doc, setDoc] = useState<DesignDocumentState>(() =>
    createStarterDesignDocument(projectSlug, projectSlug === 'poster-arch' ? 'poster-arch' : undefined)
  );
  const [selectedLayerId, setSelectedLayerId] = useState<string | null>(null);
  const [activeTool, setActiveTool] = useState<'select' | 'brush'>('select');
  const [brushColor, setBrushColor] = useState('#38BDF8');
  const [brushSize, setBrushSize] = useState(8);
  const [rightTab, setRightTab] = useState<'layers' | 'adjust' | 'export'>('layers');
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [publishedPhotoUrl, setPublishedPhotoUrl] = useState<string | null>(null);
  const [publishing, setPublishing] = useState(false);
  const [shareModalOpen, setShareModalOpen] = useState(false);
  const [commentsDrawerOpen, setCommentsDrawerOpen] = useState(false);
  const [lastCanvasAnchorPct, setLastCanvasAnchorPct] = useState<{ xPct: number; yPct: number }>({
    xPct: 50,
    yPct: 50,
  });

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stageWrapperRef = useRef<HTMLDivElement | null>(null);
  const imageCacheRef = useRef<Map<string, HTMLImageElement>>(new Map());
  const dragStateRef = useRef<{
    mode: 'move' | 'draw';
    layerId: string;
    startCanvasX: number;
    startCanvasY: number;
    origX: number;
    origY: number;
  } | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Reset document when switching project slug
  useEffect(() => {
    const fresh = createStarterDesignDocument(
      projectSlug,
      projectSlug === 'poster-arch' ? 'poster-arch' : undefined
    );
    setDoc(fresh);
    setSelectedLayerId(fresh.layers[fresh.layers.length - 1]?.id || null);
  }, [projectSlug]);

  // Real-time collaborative room sync
  const handleRemoteDoc = useCallback((remote: Record<string, unknown>) => {
    if (remote && Array.isArray(remote.layers) && typeof remote.width === 'number') {
      setDoc(remote as unknown as DesignDocumentState);
    }
  }, []);

  const collab = useStudioCollab<Record<string, unknown>>({
    roomSlug: projectSlug,
    studioKind: 'design',
    displayName,
    onRemoteState: handleRemoteDoc,
  });

  const handleHydrateDesignCloud = useCallback(
    (
      restored: Record<string, unknown>,
      meta: { source: 'cloud' | 'local-draft' | 'revision'; revision: number }
    ) => {
      if (restored && Array.isArray(restored.layers) && typeof restored.width === 'number') {
        const nextDoc = restored as unknown as DesignDocumentState;
        setDoc(nextDoc);
        setSelectedLayerId(nextDoc.layers[nextDoc.layers.length - 1]?.id || null);
        if (meta.source === 'revision') {
          setStatusMessage(
            isId
              ? `Kanvas desain dipulihkan ke versi cloud v${meta.revision}.`
              : `Design canvas restored to cloud version v${meta.revision}.`
          );
        }
      }
    },
    [isId]
  );

  const autosave = useStudioCloudAutosave<Record<string, unknown>>({
    studioKind: 'design',
    projectSlug,
    title: doc.title,
    state: doc as unknown as Record<string, unknown>,
    canEdit: collab.canEdit,
    cloudSyncEnabled: !isCloudLocked,
    actorName: displayName || 'Kreator VZ',
    onHydrateState: handleHydrateDesignCloud,
  });

  const commitDoc = useCallback(
    (updater: (prev: DesignDocumentState) => DesignDocumentState, targetLayerId?: string | null) => {
      if (!collab.canEdit) {
        setStatusMessage(
          isId
            ? 'Mode lihat/komentar saja — Anda tidak memiliki izin menyunting kanvas ini.'
            : 'Read/comment only — you do not have permission to edit this canvas.'
        );
        return;
      }
      if (targetLayerId) {
        const peerLock = collab.isLockedByPeer(targetLayerId);
        if (peerLock) {
          setStatusMessage(
            isId
              ? `Lapisan sedang disunting oleh ${peerLock.actorName}.`
              : `Layer is currently being edited by ${peerLock.actorName}.`
          );
          return;
        }
      }
      setDoc((prev) => {
        const next = { ...updater(prev), updatedAt: new Date().toISOString() };
        collab.broadcastState(next as unknown as Record<string, unknown>, targetLayerId || undefined);
        return next;
      });
    },
    [collab, isId]
  );

  const selectedLayer = useMemo(
    () => doc.layers.find((l) => l.id === selectedLayerId) || null,
    [doc.layers, selectedLayerId]
  );

  const selectLayerWithSoftLock = useCallback(
    (layer: DesignLayer | null) => {
      if (selectedLayerId && (!layer || layer.id !== selectedLayerId)) {
        collab.releaseLock(selectedLayerId);
      }
      if (!layer) {
        setSelectedLayerId(null);
        return;
      }
      setSelectedLayerId(layer.id);
      if (collab.canEdit && !collab.isLockedByPeer(layer.id)) {
        collab.acquireLock(layer.id, layer.name);
      }
    },
    [collab, selectedLayerId]
  );

  // Render full layered canvas whenever document or selection changes
  const renderCanvas = useCallback(
    (targetCanvas: HTMLCanvasElement | null, includeSelectionOutline: boolean) => {
      if (!targetCanvas) return;
      const ctx = targetCanvas.getContext('2d');
      if (!ctx) return;

      targetCanvas.width = doc.width;
      targetCanvas.height = doc.height;

      ctx.save();
      ctx.clearRect(0, 0, doc.width, doc.height);
      ctx.fillStyle = doc.backgroundColor;
      ctx.fillRect(0, 0, doc.width, doc.height);

      const filterCss = buildCanvasFilterString(doc.adjustments);

      for (const layer of doc.layers) {
        if (!layer.visible) continue;
        ctx.save();
        ctx.globalAlpha = Math.max(0, Math.min(1, layer.opacity));
        ctx.globalCompositeOperation = layer.blendMode || 'source-over';
        ctx.filter = layer.type === 'image' ? filterCss : 'none';

        const cx = layer.x + layer.width / 2;
        const cy = layer.y + layer.height / 2;
        if (layer.rotation) {
          ctx.translate(cx, cy);
          ctx.rotate((layer.rotation * Math.PI) / 180);
          ctx.translate(-cx, -cy);
        }

        if (layer.type === 'image' && layer.imageUrl) {
          const cached = imageCacheRef.current.get(layer.imageUrl);
          if (cached && cached.complete && cached.naturalWidth > 0) {
            ctx.drawImage(cached, layer.x, layer.y, layer.width, layer.height);
          } else {
            const img = new Image();
            img.crossOrigin = 'anonymous';
            img.referrerPolicy = 'no-referrer';
            img.onload = () => {
              imageCacheRef.current.set(layer.imageUrl!, img);
              renderCanvas(canvasRef.current, true);
            };
            img.src = layer.imageUrl;
            imageCacheRef.current.set(layer.imageUrl, img);
          }
        } else if (layer.type === 'rect') {
          const r = Math.min(layer.borderRadius || 0, layer.width / 2, layer.height / 2);
          ctx.fillStyle = layer.fill || '#2563EB';
          ctx.beginPath();
          if (typeof ctx.roundRect === 'function') {
            ctx.roundRect(layer.x, layer.y, layer.width, layer.height, r);
          } else {
            ctx.rect(layer.x, layer.y, layer.width, layer.height);
          }
          ctx.fill();
        } else if (layer.type === 'circle') {
          ctx.fillStyle = layer.fill || '#0EA5E9';
          ctx.beginPath();
          ctx.ellipse(cx, cy, layer.width / 2, layer.height / 2, 0, 0, Math.PI * 2);
          ctx.fill();
        } else if (layer.type === 'text') {
          const size = layer.fontSize || 48;
          ctx.fillStyle = layer.fill || '#FFFFFF';
          ctx.font = `${layer.fontWeight || 700} ${size}px ${layer.fontFamily || 'Plus Jakarta Sans, sans-serif'}`;
          ctx.textBaseline = 'top';
          ctx.textAlign = layer.textAlign || 'left';
          const textX =
            layer.textAlign === 'center'
              ? layer.x + layer.width / 2
              : layer.textAlign === 'right'
              ? layer.x + layer.width
              : layer.x;
          const lines = (layer.text || '').split('\n');
          lines.forEach((line, idx) => {
            ctx.fillText(line, textX, layer.y + idx * size * 1.2);
          });
        } else if (layer.type === 'draw' && layer.points && layer.points.length > 1) {
          ctx.strokeStyle = layer.stroke || '#38BDF8';
          ctx.lineWidth = layer.strokeWidth || 8;
          ctx.lineCap = 'round';
          ctx.lineJoin = 'round';
          ctx.beginPath();
          layer.points.forEach((pt, idx) => {
            if (idx === 0) ctx.moveTo(layer.x + pt.x, layer.y + pt.y);
            else ctx.lineTo(layer.x + pt.x, layer.y + pt.y);
          });
          ctx.stroke();
        }

        ctx.restore();
      }

      // Draw selection frame for interactive editing
      if (includeSelectionOutline && selectedLayerId) {
        const sel = doc.layers.find((l) => l.id === selectedLayerId);
        if (sel && sel.visible) {
          ctx.save();
          ctx.strokeStyle = '#38BDF8';
          ctx.lineWidth = Math.max(2, doc.width / 420);
          ctx.setLineDash([8, 6]);
          ctx.strokeRect(sel.x, sel.y, sel.width, sel.height);
          ctx.restore();
        }
      }

      ctx.restore();
    },
    [doc, selectedLayerId]
  );

  useEffect(() => {
    renderCanvas(canvasRef.current, true);
  }, [renderCanvas]);

  const toCanvasCoords = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    const scaleX = doc.width / Math.max(1, rect.width);
    const scaleY = doc.height / Math.max(1, rect.height);
    return {
      x: (e.clientX - rect.left) * scaleX,
      y: (e.clientY - rect.top) * scaleY,
    };
  };

  const handleCanvasPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const pt = toCanvasCoords(e);
    const xPct = Math.max(0, Math.min(100, (pt.x / Math.max(1, doc.width)) * 100));
    const yPct = Math.max(0, Math.min(100, (pt.y / Math.max(1, doc.height)) * 100));
    setLastCanvasAnchorPct({ xPct, yPct });

    if (activeTool === 'brush') {
      if (!collab.canEdit) {
        setStatusMessage(
          isId ? 'Peran Anda tidak memiliki izin menggambar di kanvas.' : 'Your role cannot draw on this canvas.'
        );
        return;
      }
      const newLayerId = `draw-${Date.now().toString(36)}`;
      const drawLayer: DesignLayer = {
        id: newLayerId,
        type: 'draw',
        name: isId ? 'Goresan Kuas' : 'Brush Stroke',
        x: 0,
        y: 0,
        width: doc.width,
        height: doc.height,
        rotation: 0,
        opacity: 1,
        visible: true,
        locked: false,
        blendMode: 'source-over',
        stroke: brushColor,
        strokeWidth: brushSize,
        points: [{ x: pt.x, y: pt.y }],
      };
      commitDoc((prev) => ({ ...prev, layers: [...prev.layers, drawLayer] }), newLayerId);
      setSelectedLayerId(newLayerId);
      collab.acquireLock(newLayerId, drawLayer.name);
      dragStateRef.current = {
        mode: 'draw',
        layerId: newLayerId,
        startCanvasX: pt.x,
        startCanvasY: pt.y,
        origX: 0,
        origY: 0,
      };
      return;
    }

    // Hit-test layers from top to bottom
    for (let i = doc.layers.length - 1; i >= 0; i -= 1) {
      const l = doc.layers[i];
      if (!l.visible) continue;
      if (pt.x >= l.x && pt.x <= l.x + l.width && pt.y >= l.y && pt.y <= l.y + l.height) {
        selectLayerWithSoftLock(l);
        const peerLock = collab.isLockedByPeer(l.id);
        if (peerLock) {
          setStatusMessage(
            isId
              ? `${l.name} sedang dikunci oleh ${peerLock.actorName}.`
              : `${l.name} is currently locked by ${peerLock.actorName}.`
          );
          return;
        }
        if (!l.locked && collab.canEdit) {
          dragStateRef.current = {
            mode: 'move',
            layerId: l.id,
            startCanvasX: pt.x,
            startCanvasY: pt.y,
            origX: l.x,
            origY: l.y,
          };
        }
        return;
      }
    }
    selectLayerWithSoftLock(null);
  };

  const handleCanvasPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (canvas) {
      const rect = canvas.getBoundingClientRect();
      const xPct = ((e.clientX - rect.left) / Math.max(1, rect.width)) * 100;
      const yPct = ((e.clientY - rect.top) / Math.max(1, rect.height)) * 100;
      collab.sendCursorMove(xPct, yPct, true, selectedLayerId);
    }

    const drag = dragStateRef.current;
    if (!drag) return;
    const pt = toCanvasCoords(e);

    if (drag.mode === 'move') {
      const dx = pt.x - drag.startCanvasX;
      const dy = pt.y - drag.startCanvasY;
      commitDoc(
        (prev) => ({
          ...prev,
          layers: prev.layers.map((l) =>
            l.id === drag.layerId
              ? { ...l, x: Math.round(drag.origX + dx), y: Math.round(drag.origY + dy) }
              : l
          ),
        }),
        drag.layerId
      );
    } else if (drag.mode === 'draw') {
      commitDoc(
        (prev) => ({
          ...prev,
          layers: prev.layers.map((l) =>
            l.id === drag.layerId
              ? { ...l, points: [...(l.points || []), { x: pt.x, y: pt.y }] }
              : l
          ),
        }),
        drag.layerId
      );
    }
  };

  const handleCanvasPointerUp = () => {
    dragStateRef.current = null;
  };

  const handleCanvasPointerLeave = () => {
    dragStateRef.current = null;
    collab.sendCursorMove(0, 0, false, selectedLayerId);
  };

  const addLayer = (kind: 'text' | 'rect' | 'circle' | 'starter-photo', imageUrl?: string) => {
    const id = `layer-${Date.now().toString(36)}`;
    let newLayer: DesignLayer;
    if (kind === 'text') {
      newLayer = {
        id,
        type: 'text',
        name: isId ? 'Teks Baru' : 'New Text',
        x: Math.round(doc.width * 0.12),
        y: Math.round(doc.height * 0.2),
        width: Math.round(doc.width * 0.7),
        height: 84,
        rotation: 0,
        opacity: 1,
        visible: true,
        locked: false,
        blendMode: 'source-over',
        text: isId ? 'Tulis Judul Anda' : 'Your Headline Here',
        fill: '#FFFFFF',
        fontSize: 54,
        fontFamily: 'Plus Jakarta Sans, sans-serif',
        fontWeight: 700,
        textAlign: 'left',
      };
    } else if (kind === 'rect') {
      newLayer = {
        id,
        type: 'rect',
        name: isId ? 'Kotak Aksen' : 'Accent Box',
        x: Math.round(doc.width * 0.25),
        y: Math.round(doc.height * 0.25),
        width: 320,
        height: 180,
        rotation: 0,
        opacity: 0.9,
        visible: true,
        locked: false,
        blendMode: 'source-over',
        fill: '#2563EB',
        borderRadius: 16,
      };
    } else if (kind === 'circle') {
      newLayer = {
        id,
        type: 'circle',
        name: isId ? 'Lingkaran' : 'Circle',
        x: Math.round(doc.width * 0.35),
        y: Math.round(doc.height * 0.3),
        width: 220,
        height: 220,
        rotation: 0,
        opacity: 0.85,
        visible: true,
        locked: false,
        blendMode: 'source-over',
        fill: '#0EA5E9',
      };
    } else {
      newLayer = {
        id,
        type: 'image',
        name: isId ? 'Foto Tambahan' : 'Photo Layer',
        x: Math.round(doc.width * 0.15),
        y: Math.round(doc.height * 0.15),
        width: Math.round(doc.width * 0.65),
        height: Math.round(doc.height * 0.65),
        rotation: 0,
        opacity: 1,
        visible: true,
        locked: false,
        blendMode: 'source-over',
        imageUrl: imageUrl || STUDIO_MEDIA_ASSETS.ceramicStilllife,
      };
    }

    commitDoc((prev) => ({ ...prev, layers: [...prev.layers, newLayer] }));
    setSelectedLayerId(id);
    setActiveTool('select');
  };

  const handleUploadPhotoFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        addLayer('starter-photo', reader.result);
      }
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const updateSelectedLayer = (patch: Partial<DesignLayer>) => {
    if (!selectedLayerId) return;
    commitDoc(
      (prev) => ({
        ...prev,
        layers: prev.layers.map((l) => (l.id === selectedLayerId ? { ...l, ...patch } : l)),
      }),
      selectedLayerId
    );
  };

  const updateAdjustments = (patch: Partial<DesignCanvasAdjustments>) => {
    commitDoc((prev) => ({
      ...prev,
      adjustments: { ...prev.adjustments, ...patch },
    }));
  };

  const renderCleanExportCanvas = (): HTMLCanvasElement => {
    const offscreen = document.createElement('canvas');
    renderCanvas(offscreen, false);
    return offscreen;
  };

  const handleExport = async (format: 'png' | 'webp' | 'jpeg' | 'svg' | 'pdf' | 'vzstudio') => {
    setStatusMessage(null);
    const safeName = doc.projectSlug || 'vz-design';

    if (format === 'svg') {
      const svg = serializeDesignDocumentToSvg(doc);
      triggerBlobDownload(new Blob([svg], { type: 'image/svg+xml' }), `${safeName}.svg`);
      setStatusMessage(isId ? 'Berhasil mengunduh berkas vektor SVG.' : 'Downloaded SVG vector file.');
      return;
    }

    if (format === 'vzstudio') {
      const bundle = await buildPortableVzStudioBundle({
        studioKind: 'design',
        projectSlug: doc.projectSlug,
        title: doc.title,
        statePayload: doc as unknown as Record<string, unknown>,
      });
      triggerBlobDownload(bundle, `${safeName}.vzstudio.zip`);
      setStatusMessage(
        isId
          ? 'Paket proyek .vzstudio siap disimpan ke cloud storage pribadi (BYOS) Anda.'
          : 'Portable .vzstudio project bundle ready for your own cloud storage (BYOS).'
      );
      return;
    }

    const offscreen = renderCleanExportCanvas();

    if (format === 'pdf') {
      const pngDataUrl = offscreen.toDataURL('image/png');
      const pngBytes = await fetch(pngDataUrl).then((r) => r.arrayBuffer());
      const pdfDoc = await PDFDocument.create();
      const embedded = await pdfDoc.embedPng(pngBytes);
      const page = pdfDoc.addPage([doc.width, doc.height]);
      page.drawImage(embedded, { x: 0, y: 0, width: doc.width, height: doc.height });
      const pdfBytes = await pdfDoc.save();
      const copy = new Uint8Array(pdfBytes.byteLength);
      copy.set(pdfBytes);
      triggerBlobDownload(new Blob([copy.buffer], { type: 'application/pdf' }), `${safeName}.pdf`);
      setStatusMessage(isId ? 'Berhasil mengekspor dokumen PDF siap cetak.' : 'Exported print-ready PDF.');
      return;
    }

    const mime = format === 'png' ? 'image/png' : format === 'webp' ? 'image/webp' : 'image/jpeg';
    offscreen.toBlob(
      (blob) => {
        if (!blob) return;
        triggerBlobDownload(blob, `${safeName}.${format === 'jpeg' ? 'jpg' : format}`);
        setStatusMessage(
          isId ? `Berhasil mengekspor gambar .${format.toUpperCase()}.` : `Exported .${format.toUpperCase()} image.`
        );
      },
      mime,
      0.92
    );
  };

  const handlePublishToVzPhoto = async () => {
    if (isPublishLocked && onRequireFeatureLogin) {
      onRequireFeatureLogin('photo_upload');
      return;
    }
    if (publishTurnstileMode === 'managed_explicit' && !publishTurnstileToken) {
      setStatusMessage(
        isId
          ? 'Selesaikan verifikasi keamanan singkat terlebih dahulu sebelum mempublikasikan ke VZ Photo.'
          : 'Please complete the quick security check before publishing to VZ Photo.'
      );
      return;
    }
    setPublishing(true);
    setStatusMessage(null);
    try {
      const offscreen = renderCleanExportCanvas();
      const dataUrl = offscreen.toDataURL('image/webp', 0.9);
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        'X-Requested-With': 'XMLHttpRequest',
      };
      if (publishTurnstileToken) {
        headers['X-Turnstile-Token'] = publishTurnstileToken;
      }
      const res = await fetch('/api/v1/photos', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          title: doc.title,
          description: isId
            ? `Dipublikasikan langsung dari VZ Studio Desain (${doc.width}×${doc.height} px).`
            : `Published directly from VZ Studio Design (${doc.width}×${doc.height} px).`,
          category: 'Desain',
          tags: ['vzstudio', 'desain', 'grafis'],
          dataUrl,
          width: doc.width,
          height: doc.height,
          format: 'WEBP',
          authorName: displayName || 'Kreator VZ',
          ...(publishTurnstileToken ? { turnstileToken: publishTurnstileToken } : {}),
        }),
      });
      const json = (await res.json()) as { ok?: boolean; item?: { slug: string }; error?: string };
      if (!res.ok || !json.ok || !json.item) {
        throw new Error(json.error || 'Gagal mempublikasikan gambar.');
      }
      const nextUrl = `/photo/p/${json.item.slug}`;
      setPublishedPhotoUrl(nextUrl);
      setStatusMessage(
        isId ? 'Karya berhasil dipublikasikan ke VZ Photo!' : 'Artwork published to VZ Photo!'
      );
    } catch (err) {
      setStatusMessage(err instanceof Error ? err.message : 'Gagal mempublikasikan gambar.');
    } finally {
      setPublishing(false);
      setPublishTurnstileToken(null);
      setPublishTurnstileReset((n) => n + 1);
    }
  };

  const handleJumpToAnchor = useCallback((anchor: CollabCommentAnchor) => {
    if (anchor.kind === 'design' && anchor.layerId) {
      setSelectedLayerId(anchor.layerId);
      setRightTab('layers');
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
      {/* Studio Sub-Toolbar */}
      <div className="border-b border-slate-200 dark:border-[#232732] bg-white dark:bg-[#13161C] px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <input
            aria-label={isId ? 'Judul proyek desain' : 'Design project title'}
            type="text"
            value={doc.title}
            readOnly={!collab.canEdit}
            onChange={(e) => commitDoc((prev) => ({ ...prev, title: e.target.value }))}
            className="font-display font-semibold text-sm sm:text-base bg-transparent border border-transparent hover:border-slate-200 dark:hover:border-[#2A303E] focus:border-[#2563EB] rounded-md px-2 py-1 text-slate-900 dark:text-white focus:outline-none w-[200px] sm:w-[260px]"
          />
          <span className="hidden sm:inline text-xs font-mono text-slate-500 dark:text-slate-400 tabular-nums">
            {doc.width} × {doc.height} px
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <StudioAutosaveStatusControl
            autosave={autosave}
            lang={lang}
            canEdit={collab.canEdit}
            onDownloadVzStudio={() => {
              void buildPortableVzStudioBundle({
                studioKind: 'design',
                projectSlug: doc.projectSlug,
                title: doc.title,
                statePayload: doc as unknown as Record<string, unknown>,
              }).then((bundle) => {
                triggerBlobDownload(bundle, `${doc.projectSlug}.vzstudio.zip`);
              });
            }}
          />

          <CollabWorkspaceBar
            collab={collab}
            kind="design"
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
            className="h-8 px-3 rounded-lg border border-slate-200 dark:border-[#2A303E] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#1C212C] inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
          >
            <Cloud className="w-3.5 h-3.5 text-[#2563EB]" />
            <span>{isId ? `Cloud (${byosProfiles.length})` : `Cloud (${byosProfiles.length})`}</span>
            {isByosLocked && <Lock className="w-3 h-3 opacity-70" />}
          </button>

          <button
            type="button"
            disabled={!collab.canExport}
            onClick={() => handleExport('png')}
            className="h-8 px-3.5 rounded-lg border border-slate-200 dark:border-[#2A303E] bg-slate-900 dark:bg-slate-100 hover:bg-slate-800 dark:hover:bg-white disabled:opacity-50 text-white dark:text-slate-900 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>{isId ? 'Ekspor PNG' : 'Export PNG'}</span>
          </button>
        </div>
      </div>

      {/* Main 3-Pane Studio Workspace */}
      <div className="flex-1 grid grid-cols-1 lg:grid-cols-12 min-h-0">
        {/* Left Tool Rail */}
        <aside className="lg:col-span-2 border-b lg:border-b-0 lg:border-r border-slate-200 dark:border-[#232732] bg-white dark:bg-[#13161C] p-3 space-y-4">
          <div className="space-y-1.5">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400 px-1">
              {isId ? 'Alat Kanvas' : 'Canvas Tools'}
            </p>
            <div className="grid grid-cols-3 lg:grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => setActiveTool('select')}
                className={`p-2.5 rounded-lg border text-xs font-medium flex flex-col items-center gap-1 cursor-pointer ${
                  activeTool === 'select'
                    ? 'border-[#2563EB] bg-blue-50 dark:bg-blue-500/15 text-[#2563EB] dark:text-blue-400'
                    : 'border-slate-200 dark:border-[#2A303E] text-slate-700 dark:text-slate-300'
                }`}
              >
                <MousePointer2 className="w-4 h-4" />
                <span>{isId ? 'Pilih' : 'Select'}</span>
              </button>
              <button
                type="button"
                onClick={() => setActiveTool('brush')}
                className={`p-2.5 rounded-lg border text-xs font-medium flex flex-col items-center gap-1 cursor-pointer ${
                  activeTool === 'brush'
                    ? 'border-[#2563EB] bg-blue-50 dark:bg-blue-500/15 text-[#2563EB] dark:text-blue-400'
                    : 'border-slate-200 dark:border-[#2A303E] text-slate-700 dark:text-slate-300'
                }`}
              >
                <Paintbrush className="w-4 h-4" />
                <span>{isId ? 'Kuas' : 'Brush'}</span>
              </button>
              <button
                type="button"
                onClick={() => addLayer('text')}
                className="p-2.5 rounded-lg border border-slate-200 dark:border-[#2A303E] text-xs font-medium text-slate-700 dark:text-slate-300 hover:border-[#2563EB] flex flex-col items-center gap-1 cursor-pointer"
              >
                <Type className="w-4 h-4" />
                <span>{isId ? 'Teks' : 'Text'}</span>
              </button>
              <button
                type="button"
                onClick={() => addLayer('rect')}
                className="p-2.5 rounded-lg border border-slate-200 dark:border-[#2A303E] text-xs font-medium text-slate-700 dark:text-slate-300 hover:border-[#2563EB] flex flex-col items-center gap-1 cursor-pointer"
              >
                <Square className="w-4 h-4" />
                <span>{isId ? 'Kotak' : 'Box'}</span>
              </button>
              <button
                type="button"
                onClick={() => addLayer('circle')}
                className="p-2.5 rounded-lg border border-slate-200 dark:border-[#2A303E] text-xs font-medium text-slate-700 dark:text-slate-300 hover:border-[#2563EB] flex flex-col items-center gap-1 cursor-pointer"
              >
                <Circle className="w-4 h-4" />
                <span>{isId ? 'Bulat' : 'Circle'}</span>
              </button>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="p-2.5 rounded-lg border border-slate-200 dark:border-[#2A303E] text-xs font-medium text-slate-700 dark:text-slate-300 hover:border-[#2563EB] flex flex-col items-center gap-1 cursor-pointer"
              >
                <ImagePlus className="w-4 h-4" />
                <span>{isId ? 'Foto' : 'Photo'}</span>
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                onChange={handleUploadPhotoFile}
                className="hidden"
              />
            </div>
          </div>

          {activeTool === 'brush' && (
            <div className="p-3 rounded-lg border border-slate-200 dark:border-[#2A303E] space-y-2">
              <p className="text-xs font-medium text-slate-700 dark:text-slate-300">
                {isId ? 'Pengaturan Kuas' : 'Brush Settings'}
              </p>
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="brush-color" className="text-xs text-slate-500">
                  {isId ? 'Warna' : 'Color'}
                </label>
                <input
                  id="brush-color"
                  type="color"
                  value={brushColor}
                  onChange={(e) => setBrushColor(e.target.value)}
                  className="h-7 w-12 rounded cursor-pointer"
                />
              </div>
              <label className="block text-xs text-slate-500 space-y-1">
                <span>
                  {isId ? 'Ukuran:' : 'Size:'} {brushSize}px
                </span>
                <input
                  type="range"
                  min={2}
                  max={48}
                  value={brushSize}
                  onChange={(e) => setBrushSize(Number(e.target.value))}
                  className="w-full accent-[#2563EB]"
                />
              </label>
            </div>
          )}

          {/* Artboard Presets */}
          <div className="space-y-1.5">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400 px-1">
              {isId ? 'Ukuran Kanvas' : 'Artboard Size'}
            </p>
            <div className="space-y-1">
              {DESIGN_ARTBOARD_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() =>
                    commitDoc((prev) => ({ ...prev, width: preset.width, height: preset.height }))
                  }
                  className={`w-full px-2.5 py-1.5 rounded-lg text-left text-xs flex items-center justify-between transition-colors cursor-pointer ${
                    doc.width === preset.width && doc.height === preset.height
                      ? 'bg-blue-50 dark:bg-blue-500/15 text-[#2563EB] dark:text-blue-400 font-semibold'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#1C212C]'
                  }`}
                >
                  <span className="truncate">{preset.label}</span>
                  <span className="font-mono text-[11px] opacity-75">{preset.ratio}</span>
                </button>
              ))}
            </div>
          </div>

          {/* Starter Photo Library */}
          <div className="space-y-1.5">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400 px-1">
              {isId ? 'Aset Foto Cepat' : 'Quick Photos'}
            </p>
            <div className="grid grid-cols-3 lg:grid-cols-2 gap-1.5">
              {[
                STUDIO_MEDIA_ASSETS.bromoDawn,
                STUDIO_MEDIA_ASSETS.archBrutalist,
                STUDIO_MEDIA_ASSETS.culinaryCoffee,
                STUDIO_MEDIA_ASSETS.ceramicStilllife,
              ].map((src, idx) => (
                <button
                  key={src}
                  type="button"
                  onClick={() => addLayer('starter-photo', src)}
                  aria-label={`Tambah foto aset ${idx + 1}`}
                  className="aspect-square rounded-lg overflow-hidden border border-slate-200 dark:border-[#2A303E] hover:border-[#2563EB] cursor-pointer"
                >
                  <img
                    src={src}
                    alt={`Aset foto ${idx + 1}`}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />
                </button>
              ))}
            </div>
          </div>
        </aside>

        {/* Center Interactive Canvas Stage */}
        <section className="lg:col-span-7 p-4 sm:p-6 flex flex-col items-center justify-center bg-slate-100/80 dark:bg-[#0B0D11] relative overflow-auto">
          <div ref={stageWrapperRef} className="w-full max-w-[820px] flex flex-col items-center gap-3">
            <div className="relative inline-block max-w-full">
              <canvas
                ref={canvasRef}
                data-testid="design-studio-canvas"
                onPointerDown={handleCanvasPointerDown}
                onPointerMove={handleCanvasPointerMove}
                onPointerUp={handleCanvasPointerUp}
                onPointerLeave={handleCanvasPointerLeave}
                className={`max-w-full max-h-[68vh] w-auto h-auto rounded-lg shadow-xl border border-slate-300 dark:border-[#2A303E] touch-none ${
                  activeTool === 'brush' ? 'cursor-crosshair' : 'cursor-grab'
                }`}
              />
              <CollabCursorsOverlay
                peers={collab.remotePeers}
                designComments={collab.comments}
                onSelectComment={() => setCommentsDrawerOpen(true)}
              />
            </div>

            {statusMessage && (
              <div
                role="status"
                className="w-full max-w-lg rounded-lg border border-blue-200 dark:border-blue-500/30 bg-white dark:bg-[#141821] px-3.5 py-2.5 text-xs text-slate-700 dark:text-slate-200 flex items-center justify-between gap-3"
              >
                <span>{statusMessage}</span>
                {publishedPhotoUrl && (
                  <button
                    type="button"
                    onClick={() => onNavigate(publishedPhotoUrl)}
                    className="font-semibold text-[#2563EB] dark:text-blue-400 hover:underline whitespace-nowrap cursor-pointer"
                  >
                    {isId ? 'Lihat di VZ Photo' : 'View on VZ Photo'}
                  </button>
                )}
              </div>
            )}
          </div>
        </section>

        {/* Right Inspector: Layers / Photo Adjustments / Export & Publish */}
        <aside className="lg:col-span-3 border-t lg:border-t-0 lg:border-l border-slate-200 dark:border-[#232732] bg-white dark:bg-[#13161C] flex flex-col">
          <div className="p-2 border-b border-slate-200 dark:border-[#232732] grid grid-cols-3 gap-1">
            {(
              [
                ['layers', Layers, isId ? 'Lapisan' : 'Layers'],
                ['adjust', Sliders, isId ? 'Warna' : 'Adjust'],
                ['export', Send, isId ? 'Ekspor' : 'Export'],
              ] as const
            ).map(([tabId, Icon, label]) => (
              <button
                key={tabId}
                type="button"
                onClick={() => setRightTab(tabId)}
                className={`h-9 rounded-lg text-xs font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer ${
                  rightTab === tabId
                    ? 'bg-slate-900 dark:bg-[#2563EB] text-white'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#1C212C]'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{label}</span>
              </button>
            ))}
          </div>

          <div className="p-4 space-y-4 overflow-y-auto flex-1">
            {rightTab === 'layers' && (
              <>
                {selectedLayer && (
                  <div className="p-3 rounded-xl border border-slate-200 dark:border-[#232732] bg-slate-50 dark:bg-[#0E1117] space-y-3">
                    <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                      {selectedLayer.name}
                    </p>

                    {selectedLayer.type === 'text' && (
                      <div className="space-y-2">
                        <input
                          aria-label={isId ? 'Isi teks lapisan' : 'Layer text content'}
                          type="text"
                          value={selectedLayer.text || ''}
                          onChange={(e) => updateSelectedLayer({ text: e.target.value })}
                          className="w-full h-9 px-2.5 rounded-md border border-slate-200 dark:border-[#2A303E] bg-white dark:bg-[#141821] text-xs text-slate-900 dark:text-white"
                        />
                        <div className="grid grid-cols-2 gap-2">
                          <label className="text-[11px] text-slate-500">
                            {isId ? 'Ukuran Font' : 'Font Size'}
                            <input
                              type="number"
                              min={12}
                              max={220}
                              value={selectedLayer.fontSize || 48}
                              onChange={(e) =>
                                updateSelectedLayer({ fontSize: Number(e.target.value) || 48 })
                              }
                              className="mt-1 w-full h-8 px-2 rounded border border-slate-200 dark:border-[#2A303E] bg-white dark:bg-[#141821] font-mono text-xs text-slate-900 dark:text-white"
                            />
                          </label>
                          <label className="text-[11px] text-slate-500">
                            {isId ? 'Warna Teks' : 'Text Color'}
                            <input
                              type="color"
                              value={selectedLayer.fill || '#FFFFFF'}
                              onChange={(e) => updateSelectedLayer({ fill: e.target.value })}
                              className="mt-1 w-full h-8 rounded cursor-pointer"
                            />
                          </label>
                        </div>
                      </div>
                    )}

                    {(selectedLayer.type === 'rect' || selectedLayer.type === 'circle') && (
                      <div className="flex items-center justify-between">
                        <label htmlFor="shape-fill" className="text-xs text-slate-500">
                          {isId ? 'Warna Isi' : 'Fill Color'}
                        </label>
                        <input
                          id="shape-fill"
                          type="color"
                          value={selectedLayer.fill || '#2563EB'}
                          onChange={(e) => updateSelectedLayer({ fill: e.target.value })}
                          className="h-8 w-14 rounded cursor-pointer"
                        />
                      </div>
                    )}

                    <div className="grid grid-cols-2 gap-2">
                      <label className="text-[11px] text-slate-500">
                        {isId ? 'Opasitas' : 'Opacity'}: {Math.round(selectedLayer.opacity * 100)}%
                        <input
                          type="range"
                          min={0.05}
                          max={1}
                          step={0.05}
                          value={selectedLayer.opacity}
                          onChange={(e) => updateSelectedLayer({ opacity: Number(e.target.value) })}
                          className="w-full accent-[#2563EB]"
                        />
                      </label>
                      <label className="text-[11px] text-slate-500">
                        {isId ? 'Rotasi' : 'Rotate'}: {selectedLayer.rotation}°
                        <input
                          type="range"
                          min={-180}
                          max={180}
                          value={selectedLayer.rotation}
                          onChange={(e) => updateSelectedLayer({ rotation: Number(e.target.value) })}
                          className="w-full accent-[#2563EB]"
                        />
                      </label>
                    </div>

                    <label className="block text-[11px] text-slate-500">
                      {isId ? 'Mode Campuran' : 'Blend Mode'}
                      <select
                        value={selectedLayer.blendMode}
                        onChange={(e) =>
                          updateSelectedLayer({ blendMode: e.target.value as DesignBlendMode })
                        }
                        className="mt-1 w-full h-8 px-2 rounded border border-slate-200 dark:border-[#2A303E] bg-white dark:bg-[#141821] text-xs text-slate-900 dark:text-white"
                      >
                        <option value="source-over">Normal</option>
                        <option value="multiply">Multiply</option>
                        <option value="screen">Screen</option>
                        <option value="overlay">Overlay</option>
                        <option value="darken">Darken</option>
                        <option value="lighten">Lighten</option>
                      </select>
                    </label>
                  </div>
                )}

                <div className="space-y-1.5">
                  <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                    {isId ? `Susunan Lapisan (${doc.layers.length})` : `Layer Stack (${doc.layers.length})`}
                  </p>
                  <div className="space-y-1.5">
                    {[...doc.layers].reverse().map((layer) => {
                      const active = layer.id === selectedLayerId;
                      const peerLock = collab.isLockedByPeer(layer.id);
                      return (
                        <div
                          key={layer.id}
                          className={`rounded-lg border px-2.5 py-2 flex items-center justify-between gap-2 ${
                            peerLock
                              ? 'border-amber-400 dark:border-amber-500/60 bg-amber-50/70 dark:bg-amber-950/20'
                              : active
                                ? 'border-[#2563EB] bg-blue-50/70 dark:bg-blue-500/10'
                                : 'border-slate-200 dark:border-[#232732] bg-white dark:bg-[#141821]'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => selectLayerWithSoftLock(layer)}
                            className="flex-1 text-left min-w-0 cursor-pointer"
                          >
                            <span className="block text-xs font-medium text-slate-800 dark:text-slate-100 truncate">
                              {layer.name}
                            </span>
                            {peerLock && (
                              <span
                                style={{ color: peerLock.color }}
                                className="block text-[10px] font-medium truncate"
                              >
                                {isId ? `Disunting: ${peerLock.actorName}` : `Editing: ${peerLock.actorName}`}
                              </span>
                            )}
                          </button>
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              aria-label={`Naikkan ${layer.name}`}
                              onClick={() =>
                                commitDoc((prev) => ({
                                  ...prev,
                                  layers: reorderDesignLayer(prev.layers, layer.id, 'up'),
                                }))
                              }
                              className="p-1 text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                            >
                              <ArrowUp className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              aria-label={`Turunkan ${layer.name}`}
                              onClick={() =>
                                commitDoc((prev) => ({
                                  ...prev,
                                  layers: reorderDesignLayer(prev.layers, layer.id, 'down'),
                                }))
                              }
                              className="p-1 text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                            >
                              <ArrowDown className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              aria-label={`Sembunyikan ${layer.name}`}
                              onClick={() =>
                                commitDoc((prev) => ({
                                  ...prev,
                                  layers: prev.layers.map((l) =>
                                    l.id === layer.id ? { ...l, visible: !l.visible } : l
                                  ),
                                }))
                              }
                              className="p-1 text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                            >
                              {layer.visible ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                            </button>
                            <button
                              type="button"
                              aria-label={`Kunci ${layer.name}`}
                              onClick={() =>
                                commitDoc((prev) => ({
                                  ...prev,
                                  layers: prev.layers.map((l) =>
                                    l.id === layer.id ? { ...l, locked: !l.locked } : l
                                  ),
                                }))
                              }
                              className="p-1 text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                            >
                              {layer.locked ? <Lock className="w-3.5 h-3.5" /> : <Unlock className="w-3.5 h-3.5" />}
                            </button>
                            <button
                              type="button"
                              aria-label={`Hapus ${layer.name}`}
                              onClick={() => {
                                commitDoc((prev) => ({
                                  ...prev,
                                  layers: prev.layers.filter((l) => l.id !== layer.id),
                                }));
                                if (selectedLayerId === layer.id) setSelectedLayerId(null);
                              }}
                              className="p-1 text-red-500 hover:text-red-600 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </>
            )}

            {rightTab === 'adjust' && (
              <div className="space-y-4">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <p className="text-xs font-medium text-slate-600 dark:text-slate-400">
                      {isId ? 'Preset Warna Foto' : 'Photo Filter Presets'}
                    </p>
                    <button
                      type="button"
                      onClick={() => updateAdjustments({ ...DEFAULT_DESIGN_ADJUSTMENTS })}
                      className="text-xs text-[#2563EB] hover:underline inline-flex items-center gap-1 cursor-pointer"
                    >
                      <RotateCcw className="w-3 h-3" />
                      Reset
                    </button>
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    {PHOTO_FILTER_PRESETS.map((preset) => (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() => updateAdjustments({ ...preset.adjustments })}
                        className="px-2.5 py-2 rounded-lg border border-slate-200 dark:border-[#2A303E] text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-[#2563EB] cursor-pointer"
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>
                </div>

                {(
                  [
                    ['brightness', isId ? 'Kecerahan' : 'Brightness', 20, 200, '%'],
                    ['contrast', isId ? 'Kontras' : 'Contrast', 20, 200, '%'],
                    ['saturation', isId ? 'Saturasi' : 'Saturation', 0, 200, '%'],
                    ['grayscale', isId ? 'Hitam Putih' : 'Grayscale', 0, 100, '%'],
                    ['sepia', 'Sepia', 0, 100, '%'],
                    ['blur', 'Blur', 0, 20, 'px'],
                    ['hueRotate', 'Hue', -180, 180, '°'],
                  ] as const
                ).map(([key, label, min, max, unit]) => (
                  <label key={key} className="block space-y-1">
                    <div className="flex justify-between text-xs text-slate-600 dark:text-slate-300">
                      <span>{label}</span>
                      <span className="font-mono tabular-nums">
                        {doc.adjustments[key]}
                        {unit}
                      </span>
                    </div>
                    <input
                      type="range"
                      min={min}
                      max={max}
                      value={doc.adjustments[key]}
                      onChange={(e) => updateAdjustments({ [key]: Number(e.target.value) })}
                      className="w-full accent-[#2563EB]"
                    />
                  </label>
                ))}
              </div>
            )}

            {rightTab === 'export' && (
              <div className="space-y-3">
                <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                  {isId
                    ? 'Ekspor gambar berkualitas tinggi langsung dari kanvas, simpan paket proyek ke cloud pribadi Anda, atau publikasikan ke papan VZ Photo.'
                    : 'Export high-resolution artwork directly from the canvas, save a project bundle to your own cloud, or publish to VZ Photo.'}
                </p>

                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => handleExport('png')}
                    className="h-9 rounded-lg border border-slate-200 dark:border-[#2A303E] text-xs font-semibold text-slate-800 dark:text-slate-100 hover:border-[#2563EB] cursor-pointer"
                  >
                    PNG (Lossless)
                  </button>
                  <button
                    type="button"
                    onClick={() => handleExport('webp')}
                    className="h-9 rounded-lg border border-slate-200 dark:border-[#2A303E] text-xs font-semibold text-slate-800 dark:text-slate-100 hover:border-[#2563EB] cursor-pointer"
                  >
                    WebP (Ringan)
                  </button>
                  <button
                    type="button"
                    onClick={() => handleExport('jpeg')}
                    className="h-9 rounded-lg border border-slate-200 dark:border-[#2A303E] text-xs font-semibold text-slate-800 dark:text-slate-100 hover:border-[#2563EB] cursor-pointer"
                  >
                    JPG (Foto)
                  </button>
                  <button
                    type="button"
                    onClick={() => handleExport('svg')}
                    className="h-9 rounded-lg border border-slate-200 dark:border-[#2A303E] text-xs font-semibold text-slate-800 dark:text-slate-100 hover:border-[#2563EB] cursor-pointer"
                  >
                    SVG (Vektor)
                  </button>
                  <button
                    type="button"
                    onClick={() => handleExport('pdf')}
                    className="col-span-2 h-9 rounded-lg border border-slate-200 dark:border-[#2A303E] text-xs font-semibold text-slate-800 dark:text-slate-100 hover:border-[#2563EB] cursor-pointer"
                  >
                    {isId ? 'Dokumen PDF Siap Cetak' : 'Print-Ready PDF'}
                  </button>
                </div>

                <div className="pt-2 border-t border-slate-200 dark:border-[#232732] space-y-2">
                  <button
                    type="button"
                    onClick={() => handleExport('vzstudio')}
                    className="w-full h-10 rounded-lg border border-slate-200 dark:border-[#2A303E] text-xs font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-[#1C212C] inline-flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <Copy className="w-3.5 h-3.5 text-[#2563EB]" />
                    <span>{isId ? 'Unduh Paket Proyek (.vzstudio)' : 'Download Project (.vzstudio)'}</span>
                  </button>

                  <TurnstileManagedWidget
                    action="photo-upload"
                    mode={publishTurnstileMode}
                    resetTrigger={publishTurnstileReset}
                    onTokenChange={setPublishTurnstileToken}
                    lang={lang}
                    compact
                  />

                  <button
                    type="button"
                    disabled={publishing}
                    onClick={handlePublishToVzPhoto}
                    className="w-full h-10 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] disabled:opacity-60 text-white text-xs font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
                  >
                    {isPublishLocked ? <Lock className="w-3.5 h-3.5" /> : <Send className="w-3.5 h-3.5" />}
                    <span>
                      {publishing
                        ? isId
                          ? 'Mempublikasikan...'
                          : 'Publishing...'
                        : isId
                        ? 'Publikasikan ke VZ Photo'
                        : 'Publish to VZ Photo'}
                    </span>
                  </button>
                </div>
              </div>
            )}
          </div>
        </aside>
      </div>

      {/* Real-Time Collaboration Modals & Overlays */}
      <CollabAccessGateOverlay collab={collab} lang={lang} onOpenAuth={onOpenAuth} />
      <CollabShareAccessModal
        isOpen={shareModalOpen}
        onClose={() => setShareModalOpen(false)}
        collab={collab}
        kind="design"
        slug={projectSlug}
        lang={lang}
      />
      <CollabCommentsDrawer
        isOpen={commentsDrawerOpen}
        onClose={() => setCommentsDrawerOpen(false)}
        collab={collab}
        lang={lang}
        defaultAnchor={{
          kind: 'design',
          xPct: lastCanvasAnchorPct.xPct,
          yPct: lastCanvasAnchorPct.yPct,
          layerId: selectedLayer?.id,
          layerName: selectedLayer?.name,
        }}
        anchorLabel={
          selectedLayer
            ? `${selectedLayer.name} (${Math.round(lastCanvasAnchorPct.xPct)}%, ${Math.round(lastCanvasAnchorPct.yPct)}%)`
            : `${isId ? 'Kanvas' : 'Canvas'} (${Math.round(lastCanvasAnchorPct.xPct)}%, ${Math.round(lastCanvasAnchorPct.yPct)}%)`
        }
        onJumpToAnchor={handleJumpToAnchor}
      />
    </div>
  );
};
