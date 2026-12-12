/**
 * VZ Media Studio — Pure Creative Engines (Unit-Tested, Zero DOM Dependencies where pure)
 *
 * 1. Design Studio Engine: Layer stack ops, CSS filter builder, SVG export, Artboard presets.
 * 2. Multimedia Studio Engine: Multi-track clip split/trim, timeline duration, playhead sampling,
 *    and upcoming VZ Video (`video.vz.gay`) PeerTube-serverless handoff manifest builder.
 * 3. Audio Mixer Engine: Equal-power crossfader math, BPM pitch rate, EQ clamping, PCM WAV encoding.
 */
import type {
  DesignCanvasAdjustments,
  DesignDocumentState,
  DesignLayer,
  MultimediaProjectState,
  TimelineClip,
  VzVideoHandoffRequest,
  VzVideoHandoffResponse,
} from '../types/studio';

// ── 1. Design Studio Pure Helpers ────────────────────────────────────────────

export const DEFAULT_DESIGN_ADJUSTMENTS: DesignCanvasAdjustments = {
  brightness: 100,
  contrast: 100,
  saturation: 100,
  blur: 0,
  grayscale: 0,
  sepia: 0,
  hueRotate: 0,
};

export interface ArtboardPreset {
  id: string;
  label: string;
  width: number;
  height: number;
  ratio: string;
}

export const DESIGN_ARTBOARD_PRESETS: ArtboardPreset[] = [
  { id: 'ig-square', label: 'Feed Persegi', width: 1080, height: 1080, ratio: '1:1' },
  { id: 'story', label: 'Story / Reels', width: 1080, height: 1920, ratio: '9:16' },
  { id: 'yt-thumb', label: 'Thumbnail HD', width: 1280, height: 720, ratio: '16:9' },
  { id: 'poster-a4', label: 'Poster Editorial', width: 1200, height: 1600, ratio: '3:4' },
  { id: 'slide-hd', label: 'Presentasi', width: 1600, height: 900, ratio: '16:9' },
];

export const PHOTO_FILTER_PRESETS: Array<{
  id: string;
  label: string;
  adjustments: DesignCanvasAdjustments;
}> = [
  { id: 'natural', label: 'Alami', adjustments: { ...DEFAULT_DESIGN_ADJUSTMENTS } },
  {
    id: 'vivid',
    label: 'Cerah Tajam',
    adjustments: { ...DEFAULT_DESIGN_ADJUSTMENTS, brightness: 106, contrast: 116, saturation: 128 },
  },
  {
    id: 'editorial-mono',
    label: 'Mono Film',
    adjustments: { ...DEFAULT_DESIGN_ADJUSTMENTS, contrast: 122, grayscale: 100, brightness: 98 },
  },
  {
    id: 'golden-warm',
    label: 'Hangat Senja',
    adjustments: { ...DEFAULT_DESIGN_ADJUSTMENTS, brightness: 104, saturation: 118, sepia: 28, hueRotate: -6 },
  },
  {
    id: 'cool-cinema',
    label: 'Sinema Sejuk',
    adjustments: { ...DEFAULT_DESIGN_ADJUSTMENTS, contrast: 114, saturation: 92, hueRotate: 14 },
  },
];

export function buildCanvasFilterString(adj: DesignCanvasAdjustments): string {
  const parts: string[] = [];
  if (adj.brightness !== 100) parts.push(`brightness(${Math.max(0, Math.min(250, adj.brightness))}%)`);
  if (adj.contrast !== 100) parts.push(`contrast(${Math.max(0, Math.min(250, adj.contrast))}%)`);
  if (adj.saturation !== 100) parts.push(`saturate(${Math.max(0, Math.min(250, adj.saturation))}%)`);
  if (adj.blur > 0) parts.push(`blur(${Math.max(0, Math.min(30, adj.blur))}px)`);
  if (adj.grayscale > 0) parts.push(`grayscale(${Math.max(0, Math.min(100, adj.grayscale))}%)`);
  if (adj.sepia > 0) parts.push(`sepia(${Math.max(0, Math.min(100, adj.sepia))}%)`);
  if (adj.hueRotate !== 0) parts.push(`hue-rotate(${Math.max(-180, Math.min(180, adj.hueRotate))}deg)`);
  return parts.length > 0 ? parts.join(' ') : 'none';
}

export function reorderDesignLayer(
  layers: DesignLayer[],
  layerId: string,
  direction: 'up' | 'down'
): DesignLayer[] {
  const idx = layers.findIndex((l) => l.id === layerId);
  if (idx === -1) return layers;
  const targetIdx = direction === 'up' ? idx + 1 : idx - 1;
  if (targetIdx < 0 || targetIdx >= layers.length) return layers;
  const next = [...layers];
  const [moved] = next.splice(idx, 1);
  next.splice(targetIdx, 0, moved);
  return next;
}

function escapeXml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function serializeDesignDocumentToSvg(doc: DesignDocumentState): string {
  const elements: string[] = [
    `<rect x="0" y="0" width="${doc.width}" height="${doc.height}" fill="${escapeXml(doc.backgroundColor)}" />`,
  ];

  for (const layer of doc.layers) {
    if (!layer.visible) continue;
    const cx = layer.x + layer.width / 2;
    const cy = layer.y + layer.height / 2;
    const transform = layer.rotation ? ` transform="rotate(${layer.rotation} ${cx} ${cy})"` : '';
    const opacityAttr = layer.opacity < 1 ? ` opacity="${layer.opacity.toFixed(2)}"` : '';

    if (layer.type === 'rect') {
      const rx = layer.borderRadius || 0;
      elements.push(
        `<rect x="${layer.x}" y="${layer.y}" width="${layer.width}" height="${layer.height}" rx="${rx}" fill="${escapeXml(layer.fill || '#2563EB')}"${opacityAttr}${transform} />`
      );
    } else if (layer.type === 'circle') {
      elements.push(
        `<ellipse cx="${cx}" cy="${cy}" rx="${layer.width / 2}" ry="${layer.height / 2}" fill="${escapeXml(layer.fill || '#0EA5E9')}"${opacityAttr}${transform} />`
      );
    } else if (layer.type === 'text') {
      const fontSize = layer.fontSize || 48;
      const fontWeight = layer.fontWeight || 700;
      elements.push(
        `<text x="${layer.x}" y="${layer.y + fontSize}" fill="${escapeXml(layer.fill || '#FFFFFF')}" font-family="${escapeXml(layer.fontFamily || 'Plus Jakarta Sans, sans-serif')}" font-size="${fontSize}" font-weight="${fontWeight}"${opacityAttr}${transform}>${escapeXml(layer.text || '')}</text>`
      );
    } else if (layer.type === 'draw' && layer.points && layer.points.length > 1) {
      const d = layer.points
        .map((pt, i) => `${i === 0 ? 'M' : 'L'}${(layer.x + pt.x).toFixed(1)} ${(layer.y + pt.y).toFixed(1)}`)
        .join(' ');
      elements.push(
        `<path d="${d}" fill="none" stroke="${escapeXml(layer.stroke || '#2563EB')}" stroke-width="${layer.strokeWidth || 6}" stroke-linecap="round" stroke-linejoin="round"${opacityAttr}${transform} />`
      );
    }
  }

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${doc.width} ${doc.height}" width="${doc.width}" height="${doc.height}">`,
    ...elements,
    `</svg>`,
  ].join('\n');
}

// ── 2. Multimedia Timeline Pure Helpers ──────────────────────────────────────

export function computeTimelineDurationSec(clips: TimelineClip[]): number {
  if (!clips.length) return 10;
  let maxEnd = 0;
  for (const c of clips) {
    const end = Math.max(0, c.startSec) + Math.max(0.2, c.durationSec);
    if (end > maxEnd) maxEnd = end;
  }
  return Math.max(5, Number(maxEnd.toFixed(2)));
}

export function splitTimelineClipAtPlayhead(
  clips: TimelineClip[],
  clipId: string,
  playheadSec: number
): TimelineClip[] {
  const idx = clips.findIndex((c) => c.id === clipId);
  if (idx === -1) return clips;
  const clip = clips[idx];
  const minPiece = 0.25;
  const clipEnd = clip.startSec + clip.durationSec;
  if (playheadSec <= clip.startSec + minPiece || playheadSec >= clipEnd - minPiece) {
    return clips;
  }

  const firstDuration = Number((playheadSec - clip.startSec).toFixed(3));
  const secondDuration = Number((clipEnd - playheadSec).toFixed(3));

  const firstPart: TimelineClip = {
    ...clip,
    durationSec: firstDuration,
    trimOutSec: Number((clip.trimInSec + firstDuration * clip.speed).toFixed(3)),
  };

  const secondPart: TimelineClip = {
    ...clip,
    id: `${clip.id}-b-${Math.random().toString(36).slice(2, 6)}`,
    name: `${clip.name} (2)`,
    startSec: Number(playheadSec.toFixed(3)),
    durationSec: secondDuration,
    trimInSec: Number((clip.trimInSec + firstDuration * clip.speed).toFixed(3)),
  };

  const next = [...clips];
  next.splice(idx, 1, firstPart, secondPart);
  return next;
}

export function getActiveClipsAtTime(
  clips: TimelineClip[],
  timeSec: number
): {
  video: TimelineClip | null;
  overlays: TimelineClip[];
  audio: TimelineClip[];
} {
  let video: TimelineClip | null = null;
  const overlays: TimelineClip[] = [];
  const audio: TimelineClip[] = [];

  for (const clip of clips) {
    if (timeSec >= clip.startSec && timeSec < clip.startSec + clip.durationSec) {
      if (clip.track === 'video') {
        video = clip;
      } else if (clip.track === 'overlay') {
        overlays.push(clip);
      } else if (clip.track === 'audio') {
        audio.push(clip);
      }
    }
  }
  return { video, overlays, audio };
}

export function buildVzVideoHandoffManifest(req: VzVideoHandoffRequest): VzVideoHandoffResponse {
  const handoffId = `vzv-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  const expiresAt = new Date(Date.now() + 3 * 60 * 60 * 1000).toISOString();
  const safeTitle = (req.title || 'Untitled VZ Studio Video').trim().slice(0, 140);
  const safeTags = (req.tags || [])
    .map((t) => t.trim().toLowerCase().replace(/[^a-z0-9-_]/g, ''))
    .filter(Boolean)
    .slice(0, 12);

  return {
    ok: true,
    handoffId,
    targetService: 'video.vz.gay',
    serviceStatus: 'coming_soon_api_ready',
    publishUrl: `https://video.vz.gay/publish?handoff=${encodeURIComponent(handoffId)}`,
    hlsManifestTemplate: `https://media.vz.gay/p/${handoffId}/master.m3u8`,
    nip71EventDraft: {
      kind: 34235,
      tags: [
        ['d', handoffId],
        ['title', safeTitle],
        ['summary', (req.description || '').trim().slice(0, 500)],
        ['duration', String(Math.round(Math.max(1, req.durationSec)))],
        ['storage', req.storageBackend],
        ...(req.storageTargetUri ? [['url', req.storageTargetUri]] : []),
        ...safeTags.map((t) => ['t', t]),
      ],
      content: `${safeTitle} — prepared via VZ Studio (${req.sourceProjectSlug})`,
    },
    expiresAt,
  };
}

// ── 3. Audio Mixer (Virtual DJ) Pure Math ────────────────────────────────────

/**
 * Equal-power crossfader law:
 * x = -1 -> Deck A = 1.0, Deck B = 0.0
 * x =  0 -> Deck A = 0.707, Deck B = 0.707 (no volume dip at center)
 * x = +1 -> Deck A = 0.0, Deck B = 1.0
 */
export function computeEqualPowerCrossfade(crossfader: number): {
  gainA: number;
  gainB: number;
} {
  const clamped = Math.max(-1, Math.min(1, crossfader));
  const norm = (clamped + 1) / 2; // 0..1
  return {
    gainA: Number(Math.cos(norm * Math.PI * 0.5).toFixed(4)),
    gainB: Number(Math.sin(norm * Math.PI * 0.5).toFixed(4)),
  };
}

export function computeDeckPlaybackRate(pitchPercent: number): number {
  const clamped = Math.max(-24, Math.min(24, pitchPercent));
  return Number((1 + clamped / 100).toFixed(4));
}

export function clampEqDb(value: number): number {
  return Math.max(-15, Math.min(15, Number.isFinite(value) ? value : 0));
}

/**
 * Encodes stereo Float32 PCM buffers into a standard 16-bit PCM WAV file Uint8Array
 * so the DJ Mixer can export live remixes cleanly with zero external server dependency.
 */
export function encodeStereoFloatToWav(
  left: Float32Array,
  right: Float32Array,
  sampleRate = 44100
): Uint8Array {
  const numFrames = Math.min(left.length, right.length);
  const numChannels = 2;
  const bytesPerSample = 2;
  const dataSize = numFrames * numChannels * bytesPerSample;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i += 1) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM
  view.setUint16(20, 1, true); // Linear PCM
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * numChannels * bytesPerSample, true);
  view.setUint16(32, numChannels * bytesPerSample, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);

  let offset = 44;
  for (let i = 0; i < numFrames; i += 1) {
    const l = Math.max(-1, Math.min(1, left[i]));
    const r = Math.max(-1, Math.min(1, right[i]));
    view.setInt16(offset, l < 0 ? l * 0x8000 : l * 0x7fff, true);
    offset += 2;
    view.setInt16(offset, r < 0 ? r * 0x8000 : r * 0x7fff, true);
    offset += 2;
  }

  return new Uint8Array(buffer);
}

export function createStarterMultimediaProject(slug: string, mediaAssets: string[]): MultimediaProjectState {
  return {
    projectSlug: slug,
    title: 'Sorotan Visual Nusantara',
    aspectRatio: '16:9',
    fps: 30,
    clips: [
      {
        id: 'clip-v1',
        track: 'video',
        name: 'Fajar Kaldera Bromo',
        startSec: 0,
        durationSec: 4.5,
        trimInSec: 0,
        trimOutSec: 4.5,
        mediaUrl: mediaAssets[0],
        mediaKind: 'image',
        opacity: 1,
        volume: 1,
        speed: 1,
        transition: 'fade',
        colorGrade: 'warm',
      },
      {
        id: 'clip-v2',
        track: 'video',
        name: 'Arsitektur Beton Tropis',
        startSec: 4.5,
        durationSec: 4.0,
        trimInSec: 0,
        trimOutSec: 4.0,
        mediaUrl: mediaAssets[1],
        mediaKind: 'image',
        opacity: 1,
        volume: 1,
        speed: 1,
        transition: 'dissolve',
        colorGrade: 'cinema',
      },
      {
        id: 'clip-v3',
        track: 'video',
        name: 'Ritual Seduh Kopi',
        startSec: 8.5,
        durationSec: 3.5,
        trimInSec: 0,
        trimOutSec: 3.5,
        mediaUrl: mediaAssets[2],
        mediaKind: 'image',
        opacity: 1,
        volume: 1,
        speed: 1,
        transition: 'zoom-in',
        colorGrade: 'vivid',
      },
      {
        id: 'clip-t1',
        track: 'overlay',
        name: 'Judul Pembuka',
        startSec: 0.4,
        durationSec: 3.6,
        trimInSec: 0,
        trimOutSec: 3.6,
        mediaKind: 'title',
        text: 'VZ STUDIO · CERITA VISUAL',
        textColor: '#FFFFFF',
        bgColor: 'rgba(15, 23, 42, 0.58)',
        opacity: 1,
        volume: 1,
        speed: 1,
        transition: 'fade',
        colorGrade: 'none',
      },
      {
        id: 'clip-a1',
        track: 'audio',
        name: 'Latar Atmosfer Lo-Fi 110 BPM',
        startSec: 0,
        durationSec: 12.0,
        trimInSec: 0,
        trimOutSec: 12.0,
        mediaKind: 'audio',
        opacity: 1,
        volume: 0.85,
        speed: 1,
        transition: 'fade',
        colorGrade: 'none',
      },
    ],
    updatedAt: new Date().toISOString(),
  };
}
