/**
 * Client-side Media Metadata & Frame-Rate (FPS) Auto-Detector for VZ Multimedia Studio.
 * Measures real video FPS via HTMLVideoElement.requestVideoFrameCallback (with
 * getVideoPlaybackQuality fallback) and snaps to standard broadcast/cinema frame rates.
 */
import { normalizeDetectedFps } from './studioEngines';

export interface InspectedMediaMetadata {
  mediaKind: 'image' | 'video' | 'audio';
  durationSec: number;
  detectedFps: number | null;
  width?: number;
  height?: number;
}

interface VideoFrameCallbackMetadata {
  mediaTime: number;
  presentedFrames: number;
}

type VideoWithRvfc = HTMLVideoElement & {
  requestVideoFrameCallback?: (
    cb: (now: DOMHighResTimeStamp, metadata: VideoFrameCallbackMetadata) => void
  ) => number;
  cancelVideoFrameCallback?: (handle: number) => void;
};

async function probeVideoMetadataAndFps(objectUrl: string): Promise<InspectedMediaMetadata> {
  return new Promise((resolve) => {
    const video = document.createElement('video') as VideoWithRvfc;
    video.preload = 'auto';
    video.muted = true;
    video.playsInline = true;
    video.crossOrigin = 'anonymous';
    video.src = objectUrl;

    let settled = false;
    let rvfcHandle: number | null = null;

    const finish = (durationSec: number, detectedFps: number | null) => {
      if (settled) return;
      settled = true;
      if (rvfcHandle !== null && typeof video.cancelVideoFrameCallback === 'function') {
        try {
          video.cancelVideoFrameCallback(rvfcHandle);
        } catch {
          // ignore
        }
      }
      try {
        video.pause();
        video.removeAttribute('src');
        video.load();
      } catch {
        // ignore cleanup error
      }
      resolve({
        mediaKind: 'video',
        durationSec: Math.max(0.5, Number((Number.isFinite(durationSec) && durationSec > 0 ? durationSec : 5).toFixed(3))),
        detectedFps,
        width: video.videoWidth || undefined,
        height: video.videoHeight || undefined,
      });
    };

    const hardTimeout = window.setTimeout(() => {
      finish(video.duration || 5, 30);
    }, 2400);

    video.onerror = () => {
      window.clearTimeout(hardTimeout);
      finish(5, null);
    };

    video.onloadedmetadata = () => {
      const duration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 5;

      // Measure exact frame intervals via requestVideoFrameCallback when available
      if (typeof video.requestVideoFrameCallback === 'function') {
        const mediaTimes: number[] = [];
        const onFrame = (_now: DOMHighResTimeStamp, meta: VideoFrameCallbackMetadata) => {
          if (settled) return;
          if (mediaTimes.length === 0 || meta.mediaTime > mediaTimes[mediaTimes.length - 1] + 0.001) {
            mediaTimes.push(meta.mediaTime);
          }
          if (mediaTimes.length >= 6) {
            const deltas: number[] = [];
            for (let i = 1; i < mediaTimes.length; i += 1) {
              const dt = mediaTimes[i] - mediaTimes[i - 1];
              if (dt > 0.004 && dt < 0.2) deltas.push(dt);
            }
            window.clearTimeout(hardTimeout);
            if (deltas.length > 0) {
              deltas.sort((a, b) => a - b);
              const medianDt = deltas[Math.floor(deltas.length / 2)];
              const normalized = normalizeDetectedFps(1 / medianDt);
              finish(duration, normalized);
            } else {
              finish(duration, 30);
            }
            return;
          }
          rvfcHandle = video.requestVideoFrameCallback!(onFrame);
        };

        rvfcHandle = video.requestVideoFrameCallback(onFrame);
        video.play().catch(() => {
          window.clearTimeout(hardTimeout);
          finish(duration, 30);
        });
      } else {
        // Fallback using getVideoPlaybackQuality over a brief muted playback window
        const startWall = performance.now();
        video
          .play()
          .then(() => {
            window.setTimeout(() => {
              window.clearTimeout(hardTimeout);
              const elapsedSec = Math.max(0.1, (performance.now() - startWall) / 1000);
              const quality = typeof video.getVideoPlaybackQuality === 'function'
                ? video.getVideoPlaybackQuality()
                : null;
              const frames = quality?.totalVideoFrames || 0;
              const measured = frames >= 3 ? normalizeDetectedFps(frames / elapsedSec) : 30;
              finish(duration, measured);
            }, 450);
          })
          .catch(() => {
            window.clearTimeout(hardTimeout);
            finish(duration, 30);
          });
      }
    };
  });
}

async function probeAudioMetadata(objectUrl: string): Promise<InspectedMediaMetadata> {
  return new Promise((resolve) => {
    const audio = document.createElement('audio');
    audio.preload = 'metadata';
    audio.src = objectUrl;
    const timer = window.setTimeout(() => {
      resolve({ mediaKind: 'audio', durationSec: 8.0, detectedFps: null });
    }, 1500);
    audio.onloadedmetadata = () => {
      window.clearTimeout(timer);
      const dur = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : 8.0;
      resolve({ mediaKind: 'audio', durationSec: Number(dur.toFixed(3)), detectedFps: null });
    };
    audio.onerror = () => {
      window.clearTimeout(timer);
      resolve({ mediaKind: 'audio', durationSec: 8.0, detectedFps: null });
    };
  });
}

async function probeImageMetadata(objectUrl: string): Promise<InspectedMediaMetadata> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      resolve({
        mediaKind: 'image',
        durationSec: 4.0,
        detectedFps: null,
        width: img.naturalWidth || undefined,
        height: img.naturalHeight || undefined,
      });
    };
    img.onerror = () => {
      resolve({ mediaKind: 'image', durationSec: 4.0, detectedFps: null });
    };
    img.src = objectUrl;
  });
}

export async function inspectImportedMediaFile(
  file: File,
  objectUrl: string
): Promise<InspectedMediaMetadata> {
  if (file.type.startsWith('video/')) {
    return probeVideoMetadataAndFps(objectUrl);
  }
  if (file.type.startsWith('audio/')) {
    return probeAudioMetadata(objectUrl);
  }
  return probeImageMetadata(objectUrl);
}
