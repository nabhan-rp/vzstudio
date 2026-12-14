/**
 * VZ Media Studio — Core Domain Types
 * Covers all 6 monorepo workers:
 * - vzstudio (studio.vz.gay/*)
 * - vzstudio-multimedia (studio.vz.gay/multimedia/*)
 * - vzstudio-design (studio.vz.gay/design/*)
 * - vzstudio-mixer (studio.vz.gay/mixer/*)
 * - vzmedia (media.vz.gay/* headless)
 * - vzphotos (photo.vz.gay/* & photos.vz.gay/*)
 */

export type StudioUiPreset =
  | 'studio-hub'
  | 'studio-multimedia'
  | 'studio-design'
  | 'studio-mixer'
  | 'studio-voice'
  | 'studio-storage'
  | 'studio-docs'
  | 'photo-explore'
  | 'photo-boards'
  | 'photo-search'
  | 'photo-upload'
  | 'photo-detail'
  | 'media-headless';

export type WorkerIdentity =
  | 'vzstudio'
  | 'vzstudio-multimedia'
  | 'vzstudio-design'
  | 'vzstudio-mixer'
  | 'vzmedia'
  | 'vzphotos';

export interface ResolvedStudioRoute {
  preset: StudioUiPreset;
  worker: WorkerIdentity;
  surface: 'studio' | 'photo' | 'media';
  slug: string | null;
  subPath: string;
  isStandalonePhotoHost: boolean;
  canonicalDomain: 'studio.vz.gay' | 'photo.vz.gay' | 'media.vz.gay';
}

export type ByosProviderId =
  | 'google-drive'
  | 'onedrive'
  | 'dropbox'
  | 'box'
  | 'yandex-disk'
  | 'pcloud'
  | 'mega'
  | 'sync'
  | 'nextcloud'
  | 's3-compatible'
  | 'ipfs'
  | 'torrent'
  | 'custom-byos';

export type ByosAuthProtocol =
  | 'oauth2'
  | 'webdav'
  | 's3-sigv4'
  | 'ipfs-cid'
  | 'magnet-uri'
  | 'local-fs'
  | 'custom-http';

export interface ByosProviderDefinition {
  id: ByosProviderId;
  name: string;
  category: 'cloud' | 'self-hosted' | 'object-storage' | 'decentralized' | 'local';
  protocol: ByosAuthProtocol;
  supportsDirectWrite: boolean;
  supportsDirectRead: boolean;
  placeholderEndpoint: string;
  description: {
    id: string;
    en: string;
  };
}

export interface ConnectedByosProfile {
  id: string;
  providerId: ByosProviderId;
  label: string;
  endpointOrAccount: string;
  bucketOrFolder: string;
  connectedAt: string;
  status: 'connected' | 'ready';
}

export interface ByosRemoteFileItem {
  id: string;
  providerId: ByosProviderId;
  name: string;
  mimeType: string;
  sizeBytes: number;
  previewUrl?: string;
  sourceUrl: string;
  updatedAt: string;
}

// ── Design Studio (Photoshop + Canva 2-in-1) ─────────────────────────────────
export type DesignLayerType = 'image' | 'text' | 'rect' | 'circle' | 'draw';

export type DesignBlendMode =
  | 'source-over'
  | 'multiply'
  | 'screen'
  | 'overlay'
  | 'darken'
  | 'lighten';

export interface DesignLayer {
  id: string;
  type: DesignLayerType;
  name: string;
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
  opacity: number; // 0..1
  visible: boolean;
  locked: boolean;
  blendMode: DesignBlendMode;
  fill?: string;
  stroke?: string;
  strokeWidth?: number;
  borderRadius?: number;
  text?: string;
  fontSize?: number;
  fontFamily?: string;
  fontWeight?: number;
  textAlign?: 'left' | 'center' | 'right';
  imageUrl?: string;
  points?: Array<{ x: number; y: number }>;
}

export interface DesignCanvasAdjustments {
  brightness: number; // 0..200 (100 default)
  contrast: number; // 0..200 (100 default)
  saturation: number; // 0..200 (100 default)
  blur: number; // 0..20 px
  grayscale: number; // 0..100
  sepia: number; // 0..100
  hueRotate: number; // -180..180 deg
}

export interface DesignDocumentState {
  projectSlug: string;
  title: string;
  width: number;
  height: number;
  backgroundColor: string;
  layers: DesignLayer[];
  adjustments: DesignCanvasAdjustments;
  updatedAt: string;
}

// ── Multimedia Studio (CapCut-like Video & Audio Timeline) ──────────────────
export type TimelineTrackKind = 'video' | 'overlay' | 'audio';
export type ClipTransitionKind = 'none' | 'fade' | 'dissolve' | 'slide-left' | 'zoom-in';

export interface TimelineClip {
  id: string;
  track: TimelineTrackKind;
  name: string;
  startSec: number;
  durationSec: number;
  trimInSec: number;
  trimOutSec: number;
  sourceFps?: number;
  sourceDurationSec?: number;
  mediaUrl?: string;
  mediaKind?: 'image' | 'video' | 'audio' | 'title';
  text?: string;
  textColor?: string;
  bgColor?: string;
  opacity: number; // 0..1
  volume: number; // 0..1.5
  speed: number; // 0.25..4
  transition: ClipTransitionKind;
  colorGrade: 'none' | 'cinema' | 'warm' | 'mono' | 'vivid';
}

// ── Voice, Transcription (STT), Subtitle / CC & Auto-Dubbing Types ──────────
export type DubMixMode = 'replace-full' | 'duck-bg' | 'vocal-remove';

export interface SubtitleCue {
  id: string;
  startSec: number;
  endSec: number;
  text: string;
  translatedText?: string;
  /** Speaker display label (e.g. 'Pembicara 1', 'Host') */
  speaker?: string;
  /** Stable diarized speaker ID (e.g. 'S1'..'S8') for 4+ speaker voice casting */
  speakerId?: string;
  /** Diarized vocal gender hint for natural auto-casting */
  speakerGender?: 'female' | 'male' | 'neutral';
  /** Per-segment detected BCP-47 language (supports rapid code-switching inside 1 file!) */
  detectedLang?: string;
  /** Detection confidence 0..1 */
  langConfidence?: number;
  /** Optional clip ID when transcribing a multi-clip project */
  sourceClipId?: string;
  sourceLang?: string;
  targetLang?: string;
}

export interface SpeakerVoiceAssignment {
  speakerId: string;
  speakerLabel: string;
  gender: 'female' | 'male' | 'neutral';
  detectedLanguages: string[];
  utteranceCount: number;
  voiceId: string;
  pitchPercent: number;
  ratePercent: number;
  colorHex: string;
}

export interface SubtitleStyleConfig {
  fontSizePx: number; // 16..48
  position: 'bottom' | 'middle' | 'top';
  textColor: string;
  bgColor: string;
  bgOpacity: number; // 0..1
  outlineWidth: number; // 0..4
  bilingualMode: 'single' | 'dual-stack';
  showSpeakerPrefix?: boolean;
}

export interface VoiceStudioHandoffPayload {
  kind: 'multimedia-subtitles' | 'multimedia-voiceover' | 'multimedia-dub' | 'mixer-deck-a' | 'mixer-deck-b';
  createdAt: string;
  audioName?: string;
  cues?: SubtitleCue[];
  subtitleStyle?: SubtitleStyleConfig;
  audioDataUrl?: string;
  audioDurationSec?: number;
  dubMixMode?: DubMixMode;
}

export interface MultimediaProjectState {
  projectSlug: string;
  title: string;
  aspectRatio: '16:9' | '9:16' | '1:1' | '4:5';
  fps: number;
  fpsMode?: 'auto' | 'manual';
  detectedFpsSource?: string;
  clips: TimelineClip[];
  subtitles?: SubtitleCue[];
  subtitleStyle?: SubtitleStyleConfig;
  updatedAt: string;
}

export type StudioAutosaveKind = 'multimedia' | 'design' | 'mixer' | 'voice';

export type CowRevisionStrategy = 'cow_keyframe' | 'cow_delta' | 'cow_symlink';
export type CowStorageTier = 'd1_hot' | 'r2_cold';

export interface CowStorageStats {
  totalRevisions: number;
  hotRevisions: number;
  coldRevisions: number;
  uniqueBlobs: number;
  logicalFullBytes: number;
  storedBytes: number;
  savedBytes: number;
  savedPercent: number;
}

export interface StudioAutosaveRevisionSummary {
  revision: number;
  payloadHash: string;
  sizeBytes: number;
  summaryNote: string;
  isNamedSnapshot: boolean;
  actorName: string;
  savedAt: string;
  strategy?: CowRevisionStrategy;
  storageTier?: CowStorageTier;
  changedKeys?: string[];
  deltaBytes?: number;
  coalesced?: boolean;
}

export interface StudioAutosaveEnvelope {
  format: 'vzstudio/v1';
  studioKind: StudioAutosaveKind;
  projectSlug: string;
  title: string;
  revision: number;
  payloadHash: string;
  sizeBytes: number;
  savedAt: string;
  actorName: string;
  state: Record<string, unknown>;
}

// ── Audio Mixer Studio (Virtual DJ / Remix) ─────────────────────────────────
export interface DjDeckState {
  deckId: 'A' | 'B';
  trackTitle: string;
  artist: string;
  bpm: number;
  pitchPercent: number; // -16..16
  volume: number; // 0..1
  eqLow: number; // -12..12 dB
  eqMid: number; // -12..12 dB
  eqHigh: number; // -12..12 dB
  filterFreq: number; // -1..1 (LPF <-> Bypass <-> HPF)
  isPlaying: boolean;
  loopEnabled: boolean;
  cuePointSec: number;
  durationSec: number;
  positionSec: number;
  sourceKind: 'synth-groove' | 'file';
  groovePreset: 'house' | 'lofi' | 'breakbeat' | 'ambient';
}

// ── Collaborative Room Presence & Events (DO / WebSocket) ───────────────────
export interface CollabParticipant {
  clientId: string;
  name: string;
  color: string;
  cursorX: number;
  cursorY: number;
  joinedAt: string;
}

export interface CollabRoomSnapshot {
  roomSlug: string;
  studioKind: 'design' | 'multimedia' | 'mixer';
  revision: number;
  participants: CollabParticipant[];
  payload: Record<string, unknown> | null;
  updatedAt: string;
}

// ── VZ Photo (photo.vz.gay — Pinterest + Imgur + Internet Search) ───────────
export type PhotoSearchSource = 'all' | 'pinterest' | 'wikimedia' | 'openverse' | 'community';

export interface PhotoItem {
  id: string;
  slug: string;
  title: string;
  description: string;
  imageUrl: string;
  thumbnailUrl: string;
  width: number;
  height: number;
  format: 'JPG' | 'PNG' | 'WEBP' | 'AVIF';
  sizeBytes: number;
  category: string;
  tags: string[];
  authorName: string;
  authorHandle: string;
  source: Exclude<PhotoSearchSource, 'all'>;
  sourcePageUrl?: string;
  exifSummary?: string;
  dominantColor: string;
  likes: number;
  saves: number;
  createdAt: string;
  isTemporaryHost?: boolean;
  expiresAt?: string;
}

export interface PhotoBoard {
  id: string;
  slug: string;
  title: string;
  description: string;
  pinIds: string[];
  isPublic: boolean;
  updatedAt: string;
}

// ── Upcoming VZ Video (video.vz.gay — PeerTube Serverless) API Contract ─────
export interface VzVideoHandoffRequest {
  title: string;
  description: string;
  sourceProjectSlug: string;
  mediaPreviewUrl?: string;
  storageBackend: 'r2-byos' | 'nostr-blossom' | 'ipfs' | 'odysee-lbry' | 'hls-custom';
  storageTargetUri?: string;
  aspectRatio: string;
  durationSec: number;
  tags: string[];
}

export interface VzVideoHandoffResponse {
  ok: true;
  handoffId: string;
  targetService: 'video.vz.gay';
  serviceStatus: 'coming_soon_api_ready';
  publishUrl: string;
  hlsManifestTemplate: string;
  nip71EventDraft: {
    kind: 34235;
    tags: string[][];
    content: string;
  };
  expiresAt: string;
}
