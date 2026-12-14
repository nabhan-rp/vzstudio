# ==============================================================================
# VZ Media Studio (studio.vz.gay · media.vz.gay) — Container 1: Video & Audio Render Worker (FFmpeg + SoX + FluidSynth)
# Powers heavy offload for `vzstudio-multimedia` (timeline export, split/merge, HLS prep for video.vz.gay)
# and `vzstudio-mixer` (high-bitrate audio mastering, SoX FX & SoundFont SF2 rendering).
# Deployable on Cloudflare Containers OR Azure Container Apps (scale-to-zero, minReplicas: 0) OR portable VPS.
# ==============================================================================
FROM node:22-bookworm-slim

ENV DEBIAN_FRONTEND=noninteractive
RUN apt-get update && apt-get install -y --no-install-recommends \
    ffmpeg \
    libass9 \
    fonts-dejavu-core \
    python3 \
    python3-pip \
    sox \
    libsox-fmt-all \
    fluidsynth \
    timgm6mb-soundfont \
    zip \
    ca-certificates \
  && pip3 install --no-cache-dir --break-system-packages gTTS faster-whisper \
  && apt-get clean \
  && rm -rf /var/lib/apt/lists/* /var/cache/apt/archives/* /usr/share/doc/* /usr/share/man/* /usr/share/info/*

WORKDIR /app
RUN cat <<'EOF' > /app/server.mjs
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { createReadStream, createWriteStream } from 'node:fs';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

const PORT = Number(process.env.PORT || 8081);
const WORKER_SECRET = process.env.MEDIA_WORKER_SECRET || '';
const CALLBACK_HMAC_SECRET = process.env.CALLBACK_HMAC_SECRET || '';
const ALLOW_CF_INTERNAL = process.env.ALLOW_CF_INTERNAL_CONTAINER === '1';
const MAX_BODY_BYTES = 48 * 1024 * 1024; // 48 MB JSON control/small-inline cap
const STREAM_CHUNK_BYTES = 20 * 1024 * 1024; // 20 MiB multipart output chunk size

function timingSafeEqualStr(a, b) {
  const ha = crypto.createHash('sha256').update(a).digest();
  const hb = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(ha, hb) && a.length === b.length;
}

function isPrivateHost(hostname) {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!h || h === 'localhost' || h.endsWith('.local') || h.endsWith('.internal') || h === '::1' || h === '0.0.0.0') {
    return true;
  }
  if (h.startsWith('fe80:') || h.startsWith('fc') || h.startsWith('fd') || h.startsWith('::ffff:')) return true;
  const m = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (m) {
    const [a, b] = [Number(m[1]), Number(m[2])];
    if (a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)) {
      return true;
    }
  }
  return /^(0x[0-9a-f]+|\d+)$/i.test(h);
}

function isAllowedR2PresignedUrl(raw) {
  if (!raw || typeof raw !== 'string') return false;
  try {
    const u = new URL(raw);
    if (u.protocol !== 'https:' || u.username || u.password || isPrivateHost(u.hostname)) return false;
    const host = u.hostname.toLowerCase();
    if (host.endsWith('.r2.cloudflarestorage.com')) return true;
    if ((host === 'vz.gay' || host.endsWith('.vz.gay')) && u.pathname === '/api/v1/internal/r2-stream') return true;
    return false;
  } catch {
    return false;
  }
}

async function downloadInputStreamToFile(streamUrl, inputPath) {
  if (!isAllowedR2PresignedUrl(streamUrl)) {
    throw new Error('Blocked untrusted inputStreamUrl host');
  }
  const resp = await fetch(streamUrl, { redirect: 'error' });
  if (!resp.ok) throw new Error(`Failed downloading input from R2: HTTP ${resp.status}`);
  if (resp.body) {
    await pipeline(Readable.fromWeb(resp.body), createWriteStream(inputPath));
  } else {
    await fs.writeFile(inputPath, Buffer.from(await resp.arrayBuffer()));
  }
}

async function uploadOutputFileToR2Stream(outputUrl, outputPath, outputBytes) {
  if (!isAllowedR2PresignedUrl(outputUrl)) {
    throw new Error('Blocked untrusted outputStreamUrl host');
  }
  const parsedUrl = new URL(outputUrl);
  const isInternalWorkerStream = parsedUrl.pathname === '/api/v1/internal/r2-stream';

  if (outputBytes <= STREAM_CHUNK_BYTES || !isInternalWorkerStream) {
    const outBuf = await fs.readFile(outputPath);
    const putRes = await fetch(outputUrl, { method: 'PUT', body: outBuf, redirect: 'error' });
    if (!putRes.ok) {
      throw new Error(`Failed uploading converted output to R2: HTTP ${putRes.status}`);
    }
    return;
  }

  // Chunked 20 MiB multipart upload back to Worker R2 stream (supports up to 768 MiB output from Azure & CF)
  const initUrl = new URL(outputUrl);
  initUrl.searchParams.set('action', 'init');
  const initRes = await fetch(initUrl.toString(), { method: 'POST', redirect: 'error' });
  if (!initRes.ok) throw new Error(`Failed initializing R2 output multipart: HTTP ${initRes.status}`);
  const initJson = await initRes.json();
  const uploadId = initJson.uploadId;
  if (!uploadId) throw new Error('Missing uploadId from R2 output multipart init');

  const fh = await fs.open(outputPath, 'r');
  const parts = [];
  try {
    let offset = 0;
    let partNumber = 1;
    while (offset < outputBytes) {
      const len = Math.min(STREAM_CHUNK_BYTES, outputBytes - offset);
      const buf = Buffer.allocUnsafe(len);
      const { bytesRead } = await fh.read(buf, 0, len, offset);
      const slice = bytesRead === len ? buf : buf.subarray(0, bytesRead);

      const partUrl = new URL(outputUrl);
      partUrl.searchParams.set('action', 'part');
      partUrl.searchParams.set('uploadId', uploadId);
      partUrl.searchParams.set('partNumber', String(partNumber));

      const partRes = await fetch(partUrl.toString(), {
        method: 'PUT',
        headers: { 'Content-Type': 'application/octet-stream' },
        body: slice,
        redirect: 'error',
      });
      if (!partRes.ok) throw new Error(`R2 output multipart part #${partNumber} failed: HTTP ${partRes.status}`);
      const partJson = await partRes.json();
      parts.push({ partNumber, etag: partJson.etag || `etag-${partNumber}` });

      offset += bytesRead;
      partNumber++;
    }

    const completeUrl = new URL(outputUrl);
    completeUrl.searchParams.set('action', 'complete');
    const completeRes = await fetch(completeUrl.toString(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ uploadId, parts }),
      redirect: 'error',
    });
    if (!completeRes.ok) throw new Error(`R2 output multipart complete failed: HTTP ${completeRes.status}`);
  } catch (err) {
    try {
      const abortUrl = new URL(outputUrl);
      abortUrl.searchParams.set('action', 'abort');
      abortUrl.searchParams.set('uploadId', uploadId);
      await fetch(abortUrl.toString(), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ uploadId }),
        redirect: 'error',
      });
    } catch {
      // ignore abort cleanup failure
    }
    throw err;
  } finally {
    await fh.close();
  }
}

function isAllowedCallbackUrl(raw) {
  if (!raw || typeof raw !== 'string') return false;
  try {
    const u = new URL(raw);
    if (u.protocol !== 'https:' || u.username || u.password || isPrivateHost(u.hostname)) return false;
    const host = u.hostname.toLowerCase();
    return host === 'vz.gay' || host.endsWith('.vz.gay');
  } catch {
    return false;
  }
}

function assertConfinedPath(workDir, targetPath) {
  const root = path.resolve(workDir) + path.sep;
  const resolved = path.resolve(targetPath);
  if (!resolved.startsWith(root)) {
    throw new Error('Path confinement violation');
  }
  return resolved;
}

async function readBodyWithLimit(req, maxBytes) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > maxBytes) {
      const err = new Error('Payload too large');
      err.statusCode = 413;
      throw err;
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

function runCmd(bin, args, timeoutMs = 300_000) {
  return new Promise((resolve, reject) => {
    execFile(bin, args, { timeout: timeoutMs }, (err, stdout, stderr) => {
      if (err) reject(new Error(stderr || err.message));
      else resolve(stdout);
    });
  });
}

const server = http.createServer(async (req, res) => {
  if (req.url === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(
      JSON.stringify({
        ok: true,
        service: 'vzstudio-media',
        container: 'studio-multimedia-ffmpeg',
        rolloutRev: process.env.ROLLOUT_REV || null,
        binaries: ['ffmpeg', 'ffprobe', 'sox', 'fluidsynth', 'python3', 'gtts', 'faster-whisper'],
        endpoints: ['/transcode', '/split', '/merge', '/tts', '/transcribe', '/burn-subtitles'],
        scaleToZeroReady: true,
      })
    );
    return;
  }

  if (req.method === 'POST' && req.url === '/transcode') {
    const auth = req.headers.authorization || '';
    const isInternalCfContainer = ALLOW_CF_INTERNAL && req.headers['x-vz-internal-container'] === '1';
    const hasValidBearer =
      Boolean(WORKER_SECRET) && auth.startsWith('Bearer ') && timingSafeEqualStr(WORKER_SECRET, auth.slice(7).trim());
    if (!isInternalCfContainer && !hasValidBearer) {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Unauthorized MEDIA_WORKER_SECRET' }));
      return;
    }

    let job;
    try {
      const raw = await readBodyWithLimit(req, MAX_BODY_BYTES);
      job = JSON.parse(raw);
    } catch (err) {
      const status = err && err.statusCode === 413 ? 413 : 400;
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: status === 413 ? 'Payload exceeds 48 MB limit' : 'Invalid JSON body' }));
      return;
    }

    // Keep HTTP request open until FFmpeg finishes AND output is confirmed uploaded to R2 (or returned to Worker)
    const workDir = await fs.mkdtemp(path.join(os.tmpdir(), 'vz-media-'));
    try {
      const srcExt = String(job.sourceFormat || 'bin').toLowerCase().replace(/[^a-z0-9]/g, '') || 'bin';
      const dstExt = String(job.targetFormat || 'mp4').toLowerCase().replace(/[^a-z0-9]/g, '') || 'mp4';
      const inputPath = assertConfinedPath(workDir, path.join(workDir, `in.${srcExt}`));
      const outputPath = assertConfinedPath(workDir, path.join(workDir, `out.${dstExt}`));
      let hasInput = false;

      const resolvedInputUrl = job.inputStreamUrl || job.presignedInputUrl;
      const resolvedOutputUrl = job.outputStreamUrl || job.presignedOutputUrl;

      if (resolvedInputUrl && !job.base64Input) {
        await downloadInputStreamToFile(resolvedInputUrl, inputPath);
        hasInput = true;
      } else if (job.base64Input && typeof job.base64Input === 'string') {
        await fs.writeFile(inputPath, Buffer.from(job.base64Input, 'base64'));
        hasInput = true;
      } else if (resolvedInputUrl) {
        await downloadInputStreamToFile(resolvedInputUrl, inputPath);
        hasInput = true;
      }

      let uploadedToR2 = false;
      let outputBase64 = null;
      let outputBytes = 0;

      if (hasInput) {
        const opts = job.options && typeof job.options === 'object' ? job.options : {};
        const AUDIO_ONLY = new Set(['mp3','wav','aac','m4a','flac','ogg','oga','opus','wma','aiff','aif','ac3','amr','mka','alac','caf','mp2','wv']);
        const LOSSLESS_AUDIO = new Set(['wav','flac','aiff','aif','alac','caf','wv']);
        const VCODEC_MAP = { h264: 'libx264', h265: 'libx265', mpeg4: 'mpeg4', mpeg2: 'mpeg2video', vp9: 'libvpx-vp9', vp8: 'libvpx', av1: 'libaom-av1', copy: 'copy' };
        const ACODEC_MAP = { aac: 'aac', mp3: 'libmp3lame', opus: 'libopus', flac: 'flac', pcm: 'pcm_s16le', ac3: 'ac3', vorbis: 'libvorbis', copy: 'copy' };
        const RES_H = { '2160p': 2160, '1440p': 1440, '1080p': 1080, '720p': 720, '480p': 480, '360p': 360, '240p': 240, '144p': 144, '96p': 96 };
        const SCALE_FLAGS = new Set(['lanczos', 'bicubic', 'bilinear']);
        const AR_MAP = { '16:9': '16/9', '9:16': '9/16', '4:3': '4/3', '3:4': '3/4', '1:1': '1', '21:9': '21/9', '3:2': '3/2', '4:5': '4/5' };
        const ALLOWED_VBR = new Set(['500k','1000k','1500k','2500k','4000k','6000k','8000k','12000k','20000k']);
        const ALLOWED_ABR = new Set(['64k','96k','128k','160k','192k','256k','320k']);
        const ALLOWED_FPS = new Set([12,15,24,25,30,48,50,60,120]);
        const ALLOWED_SLOWMO = new Set(['0.75x','0.5x','0.25x']);
        const ALLOWED_SR = new Set([16000,22050,44100,48000,96000]);
        const cleanMeta = (v, max = 160) => typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, max) : '';

        const ffArgs = ['-y', '-hide_banner', '-loglevel', 'error', '-i', inputPath];

        if (AUDIO_ONLY.has(dstExt)) {
          ffArgs.push('-vn');
          const reqAc = typeof opts.audioCodec === 'string' && ACODEC_MAP[opts.audioCodec] ? ACODEC_MAP[opts.audioCodec] : null;
          if (reqAc) ffArgs.push('-c:a', reqAc);
          else if (dstExt === 'mp3') ffArgs.push('-c:a', 'libmp3lame');
          else if (dstExt === 'aac' || dstExt === 'm4a') ffArgs.push('-c:a', 'aac');
          else if (dstExt === 'flac') ffArgs.push('-c:a', 'flac');
          else if (dstExt === 'opus') ffArgs.push('-c:a', 'libopus');
          else if (dstExt === 'ogg' || dstExt === 'oga') ffArgs.push('-c:a', 'libvorbis');
          else if (dstExt === 'wav') ffArgs.push('-c:a', 'pcm_s16le');
          else if (dstExt === 'ac3') ffArgs.push('-c:a', 'ac3');
          else if (dstExt === 'amr') ffArgs.push('-c:a', 'libopencore_amrnb', '-ar', '8000', '-ac', '1');

          if (typeof opts.audioBitrate === 'string' && ALLOWED_ABR.has(opts.audioBitrate) && !LOSSLESS_AUDIO.has(dstExt) && dstExt !== 'amr') {
            ffArgs.push('-b:a', opts.audioBitrate);
          }
          const compLvl = Number(opts.audioCompressionLevel);
          if (Number.isFinite(compLvl) && compLvl >= 0 && compLvl <= 12) {
            if (dstExt === 'flac') ffArgs.push('-compression_level', String(Math.round(compLvl)));
            else if (dstExt === 'mp3' || dstExt === 'ogg' || dstExt === 'oga') ffArgs.push('-q:a', String(Math.min(9, Math.round(compLvl))));
          }
          const sr = Number(opts.sampleRate);
          if (ALLOWED_SR.has(sr) && dstExt !== 'amr') ffArgs.push('-ar', String(sr));
          if (dstExt !== 'amr') {
            if (opts.audioChannels === 'mono' || opts.mono === true) ffArgs.push('-ac', '1');
            else if (opts.audioChannels === 'stereo') ffArgs.push('-ac', '2');
          }
        } else {
          const filters = [];
          const slowMo = typeof opts.videoSlowMotion === 'string' && ALLOWED_SLOWMO.has(opts.videoSlowMotion) ? opts.videoSlowMotion : null;
          if (slowMo === '0.75x') filters.push('setpts=1.3333*PTS');
          else if (slowMo === '0.5x') filters.push('setpts=2.0*PTS');
          else if (slowMo === '0.25x') filters.push('setpts=4.0*PTS');

          const rot = Number(opts.rotate);
          if (rot === 90) filters.push('transpose=1');
          else if (rot === 180) filters.push('transpose=1,transpose=1');
          else if (rot === 270) filters.push('transpose=2');

          // Visual studio normalized crop rectangle (0..1)
          if (opts.cropRect && typeof opts.cropRect === 'object') {
            const cx = Number(opts.cropRect.x);
            const cy = Number(opts.cropRect.y);
            const cw = Number(opts.cropRect.w);
            const ch = Number(opts.cropRect.h);
            if ([cx, cy, cw, ch].every((n) => Number.isFinite(n)) && cw >= 0.02 && ch >= 0.02) {
              const safeX = Math.max(0, Math.min(0.98, cx)).toFixed(5);
              const safeY = Math.max(0, Math.min(0.98, cy)).toFixed(5);
              const safeW = Math.max(0.02, Math.min(1 - Number(safeX), cw)).toFixed(5);
              const safeH = Math.max(0.02, Math.min(1 - Number(safeY), ch)).toFixed(5);
              filters.push(`crop='max(2,trunc(iw*${safeW}/2)*2)':'max(2,trunc(ih*${safeH}/2)*2)':'trunc(iw*${safeX}/2)*2':'trunc(ih*${safeY}/2)*2'`);
            }
          }

          if (typeof opts.aspectRatio === 'string') {
            let ar = AR_MAP[opts.aspectRatio] || null;
            if (!ar && opts.aspectRatio === 'custom') {
              const arW = Number(opts.customAspectWidth);
              const arH = Number(opts.customAspectHeight);
              if (Number.isFinite(arW) && arW >= 1 && arW <= 999 && Number.isFinite(arH) && arH >= 1 && arH <= 999) {
                ar = Number((arW / arH).toFixed(6));
              }
            }
            if (ar && ar >= 0.05 && ar <= 20) {
              filters.push(`crop='if(gt(iw/ih,${ar}),trunc(ih*(${ar})/2)*2,trunc(iw/2)*2)':'if(gt(iw/ih,${ar}),trunc(ih/2)*2,trunc(iw/(${ar})/2)*2)'`);
            }
          }
          const resolvedFilter = typeof opts.videoScaleFilter === 'string' && (SCALE_FLAGS.has(opts.videoScaleFilter) || opts.videoScaleFilter === 'neighbor')
            ? opts.videoScaleFilter
            : (opts.upscaleMode === 'pixel' ? 'neighbor' : 'lanczos');
          const sFlag = `:flags=${resolvedFilter}`;
          const vResizeMode = ['contain','cover','pad','stretch'].includes(String(opts.resizeMode)) ? String(opts.resizeMode) : 'contain';
          if (opts.resolution === 'custom') {
            const cw = Number(opts.videoCustomWidth);
            const ch = Number(opts.videoCustomHeight);
            const safeW = Number.isFinite(cw) && cw >= 32 && cw <= 7680 ? Math.max(32, Math.floor(cw / 2) * 2) : -2;
            const safeH = Number.isFinite(ch) && ch >= 32 && ch <= 4320 ? Math.max(32, Math.floor(ch / 2) * 2) : -2;
            if (safeW !== -2 && safeH !== -2) {
              if (vResizeMode === 'cover') {
                filters.push(`scale=${safeW}:${safeH}:force_original_aspect_ratio=increase${sFlag},crop=${safeW}:${safeH}`);
              } else if (vResizeMode === 'pad') {
                const padColor = typeof opts.backgroundHex === 'string' && /^#[0-9a-fA-F]{6}$/.test(opts.backgroundHex)
                  ? opts.backgroundHex.replace('#', '0x')
                  : 'black';
                filters.push(`scale=${safeW}:${safeH}:force_original_aspect_ratio=decrease${sFlag},pad=${safeW}:${safeH}:(ow-iw)/2:(oh-ih)/2:color=${padColor}`);
              } else if (vResizeMode === 'contain') {
                filters.push(`scale=${safeW}:${safeH}:force_original_aspect_ratio=decrease${sFlag},scale=trunc(iw/2)*2:trunc(ih/2)*2`);
              } else {
                filters.push(`scale=${safeW}:${safeH}${sFlag}`);
              }
            } else if (safeW !== -2 || safeH !== -2) {
              filters.push(`scale=${safeW}:${safeH}${sFlag}`);
            }
          } else if (typeof opts.resolution === 'string' && RES_H[opts.resolution]) {
            // Allow intentional upscaling & downscaling when user explicitly chooses a resolution preset
            filters.push(`scale=-2:${RES_H[opts.resolution]}${sFlag}`);
          } else if (dstExt !== 'gif' && ['3gp','3g2','mp4','mov','mkv','m4v'].includes(dstExt)) {
            filters.push('scale=trunc(iw/2)*2:trunc(ih/2)*2');
          }
          if (opts.videoSharpen === true) {
            filters.push('unsharp=3:3:0.8:3:3:0.0');
          }

          if (dstExt === 'gif') {
            const fpsNum = Number(opts.videoFps);
            filters.push(`fps=${ALLOWED_FPS.has(fpsNum) ? fpsNum : 12}`);
            if (!opts.resolution || opts.resolution === 'original') {
              filters.push('scale=min(640\\,iw):-2:flags=lanczos');
            }
            ffArgs.push('-vf', filters.join(','), '-loop', '0');
          } else {
            const reqVc = typeof opts.videoCodec === 'string' && VCODEC_MAP[opts.videoCodec] ? opts.videoCodec : 'auto';
            const crfNum = Number(opts.videoCrf);
            const hasCrf = Number.isFinite(crfNum) && crfNum >= 14 && crfNum <= 42;
            const hasVbr = typeof opts.videoBitrate === 'string' && ALLOWED_VBR.has(opts.videoBitrate);
            const fpsNum = Number(opts.videoFps);
            const hasFps = ALLOWED_FPS.has(fpsNum);

            if (reqVc === 'copy' && !slowMo && filters.length === 0 && !hasFps && !hasVbr && !hasCrf) {
              ffArgs.push('-c:v', 'copy');
            } else {
              let vEnc = reqVc !== 'auto' && reqVc !== 'copy' ? VCODEC_MAP[reqVc] : null;
              if (!vEnc) {
                if (dstExt === 'webm') vEnc = 'libvpx-vp9';
                else if (dstExt === 'ogv') vEnc = 'libvpx';
                else if (dstExt === 'avi' || dstExt === 'wmv' || dstExt === 'asf') vEnc = 'mpeg4';
                else if (dstExt === 'mpg' || dstExt === 'mpeg' || dstExt === 'vob') vEnc = 'mpeg2video';
                else vEnc = 'libx264';
              }
              ffArgs.push('-c:v', vEnc);
              if (vEnc === 'libx264' || vEnc === 'libx265') {
                ffArgs.push('-preset', 'veryfast', '-pix_fmt', 'yuv420p');
                if (!hasVbr) ffArgs.push('-crf', String(hasCrf ? Math.round(crfNum) : (vEnc === 'libx265' ? 26 : 23)));
              } else if (vEnc === 'mpeg4') {
                ffArgs.push('-pix_fmt', 'yuv420p');
                if (!hasVbr) ffArgs.push('-q:v', '5');
              } else if (vEnc === 'libvpx-vp9') {
                ffArgs.push('-b:v', hasVbr ? opts.videoBitrate : '0');
                if (!hasVbr) ffArgs.push('-crf', String(hasCrf ? Math.round(crfNum) : 32));
                ffArgs.push('-deadline', 'realtime', '-cpu-used', '4');
              }
              if (hasVbr && vEnc !== 'libvpx-vp9') ffArgs.push('-b:v', opts.videoBitrate);
              if (filters.length > 0) ffArgs.push('-vf', filters.join(','));
              if (hasFps) ffArgs.push('-r', String(fpsNum));
            }

            const reqAc = typeof opts.audioCodec === 'string' && ACODEC_MAP[opts.audioCodec] && !(slowMo && opts.audioCodec === 'copy') ? ACODEC_MAP[opts.audioCodec] : null;
            let aEnc = reqAc;
            if (!aEnc) {
              if (dstExt === 'webm') aEnc = 'libopus';
              else if (dstExt === 'ogv') aEnc = 'libvorbis';
              else if (dstExt === 'avi') aEnc = 'libmp3lame';
              else if (dstExt === 'vob') aEnc = 'ac3';
              else aEnc = 'aac';
            }
            ffArgs.push('-c:a', aEnc);
            if (aEnc !== 'copy') {
              if (slowMo === '0.75x') ffArgs.push('-af', 'atempo=0.75');
              else if (slowMo === '0.5x') ffArgs.push('-af', 'atempo=0.5');
              else if (slowMo === '0.25x') ffArgs.push('-af', 'atempo=0.5,atempo=0.5');
              if (typeof opts.audioBitrate === 'string' && ALLOWED_ABR.has(opts.audioBitrate)) ffArgs.push('-b:a', opts.audioBitrate);
              else if (dstExt === '3gp' || dstExt === '3g2') ffArgs.push('-b:a', '128k');
              const sr = Number(opts.sampleRate);
              if (ALLOWED_SR.has(sr)) ffArgs.push('-ar', String(sr));
              else if (dstExt === '3gp' || dstExt === '3g2') ffArgs.push('-ar', '44100');
              if (opts.audioChannels === 'mono' || opts.mono === true) ffArgs.push('-ac', '1');
              else if (opts.audioChannels === 'stereo') ffArgs.push('-ac', '2');
            }
            if (['mp4','mov','m4v','3gp','3g2'].includes(dstExt)) {
              ffArgs.push('-movflags', '+faststart');
            }
          }
        }

        if (opts.stripMetadata === true) {
          ffArgs.push('-map_metadata', '-1');
        } else {
          const mTitle = cleanMeta(opts.metaTitle);
          const mArtist = cleanMeta(opts.metaArtist);
          const mAlbum = cleanMeta(opts.metaAlbum);
          const mYear = cleanMeta(opts.metaYear, 10);
          const mGenre = cleanMeta(opts.metaGenre, 80);
          const mComment = cleanMeta(opts.metaComment, 240);
          const mTrack = cleanMeta(opts.metaTrack, 16);
          const mCopyright = cleanMeta(opts.metaCopyright, 160);
          const mComposer = cleanMeta(opts.metaComposer, 160);
          const mLang = cleanMeta(opts.metaLanguage, 12).toLowerCase();
          if (mTitle) ffArgs.push('-metadata', `title=${mTitle}`);
          if (mArtist) ffArgs.push('-metadata', `artist=${mArtist}`);
          if (mAlbum) ffArgs.push('-metadata', `album=${mAlbum}`);
          if (mYear && /^\d{4}$/.test(mYear)) ffArgs.push('-metadata', `date=${mYear}`);
          if (mGenre) ffArgs.push('-metadata', `genre=${mGenre}`);
          if (mComment) ffArgs.push('-metadata', `comment=${mComment}`);
          if (mTrack && /^\d{1,4}(?:\/\d{1,4})?$/.test(mTrack)) ffArgs.push('-metadata', `track=${mTrack}`);
          if (mCopyright) ffArgs.push('-metadata', `copyright=${mCopyright}`);
          if (mComposer) ffArgs.push('-metadata', `composer=${mComposer}`);
          if (mLang && /^[a-z]{3}$/.test(mLang)) ffArgs.push('-metadata:s:a:0', `language=${mLang}`);
        }

        ffArgs.push(outputPath);
        await runCmd('ffmpeg', ffArgs);
        const stat = await fs.stat(outputPath);
        outputBytes = stat.size;

        if (isInternalCfContainer && Boolean(job.directStreamResponse)) {
          res.writeHead(200, {
            'Content-Type': 'application/octet-stream',
            'Content-Length': String(outputBytes),
            'X-VZ-Direct-Stream': '1',
            'X-VZ-Output-Bytes': String(outputBytes),
            'X-VZ-Job-Id': String(job.jobId || ''),
          });
          await pipeline(createReadStream(outputPath), res);
          return;
        }

        if (resolvedOutputUrl) {
          await uploadOutputFileToR2Stream(resolvedOutputUrl, outputPath, outputBytes);
          uploadedToR2 = true;
        } else {
          const outBuf = await fs.readFile(outputPath);
          outputBase64 = outBuf.toString('base64');
        }
      }

      if (job.callbackUrl) {
        if (!isAllowedCallbackUrl(job.callbackUrl)) {
          throw new Error('Blocked untrusted callbackUrl host');
        }
        const callbackBody = JSON.stringify({
          jobId: job.jobId,
          status: 'completed',
          outputBytes,
          uploadedToR2,
          notes: 'Transcode selesai melalui Media Engine (FFmpeg/SoX) dan terunggah ke R2.',
        });
        const sig = CALLBACK_HMAC_SECRET
          ? crypto.createHmac('sha256', CALLBACK_HMAC_SECRET).update(callbackBody).digest('hex')
          : '';
        await fetch(job.callbackUrl, {
          method: 'POST',
          redirect: 'error',
          headers: {
            'Content-Type': 'application/json',
            ...(WORKER_SECRET ? { Authorization: `Bearer ${WORKER_SECRET}` } : {}),
            ...(sig ? { 'X-VZ-Signature': sig } : {}),
          },
          body: callbackBody,
        });
      }

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          ok: true,
          jobId: job.jobId,
          status: 'completed',
          uploadedToR2,
          outputBytes,
          ...(outputBase64 ? { outputBase64 } : {}),
        })
      );
    } catch (err) {
      if (res.headersSent) {
        res.destroy(err instanceof Error ? err : new Error('Media transcode stream error'));
      } else {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            ok: false,
            jobId: job.jobId,
            error: err instanceof Error ? err.message : 'Media transcode error',
          })
        );
      }
    } finally {
      await fs.rm(workDir, { recursive: true, force: true });
    }
    return;
  }

  if (req.method === 'POST' && (req.url === '/split' || req.url === '/merge')) {
    const auth = req.headers.authorization || '';
    const isInternalCfContainer = ALLOW_CF_INTERNAL && req.headers['x-vz-internal-container'] === '1';
    const hasValidBearer =
      Boolean(WORKER_SECRET) && auth.startsWith('Bearer ') && timingSafeEqualStr(WORKER_SECRET, auth.slice(7).trim());
    if (!isInternalCfContainer && !hasValidBearer) {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: 'Unauthorized MEDIA_WORKER_SECRET' }));
      return;
    }
    let payload;
    try {
      payload = JSON.parse(await readBodyWithLimit(req, MAX_BODY_BYTES));
    } catch {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: 'Invalid JSON body' }));
      return;
    }
    const workDir = await fs.mkdtemp(path.join(os.tmpdir(), 'vz-media-op-'));
    try {
      const dstExt = String(payload.targetFormat || 'mp4').toLowerCase().replace(/[^a-z0-9]/g, '') || 'mp4';
      let finalOutPath;
      if (req.url === '/split') {
        const srcExt = String(payload.sourceFormat || 'mp4').toLowerCase().replace(/[^a-z0-9]/g, '') || 'mp4';
        const inputPath = assertConfinedPath(workDir, path.join(workDir, `in.${srcExt}`));
        if (payload.inputStreamUrl) await downloadInputStreamToFile(payload.inputStreamUrl, inputPath);
        else if (payload.base64Input) await fs.writeFile(inputPath, Buffer.from(payload.base64Input, 'base64'));
        else throw new Error('Missing input media for /split');

        const clipsDir = assertConfinedPath(workDir, path.join(workDir, 'clips'));
        await fs.mkdir(clipsDir, { recursive: true });
        let segments = Array.isArray(payload.segments) ? payload.segments.slice(0, 60) : [];
        if (segments.length === 0 && payload.options && payload.options.mediaSplitEnabled) {
          const opts = payload.options;
          const mode = String(opts.mediaSplitMode || 'parts');
          const probeOut = await runCmd('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=noprint_wrappers=1:nokey=1', inputPath]).catch(() => '60');
          const totalDur = Math.max(1, Number.parseFloat(String(typeof probeOut === 'string' ? probeOut : '60').trim()) || 60);
          if (mode === 'ranges' && typeof opts.mediaSplitRanges === 'string' && opts.mediaSplitRanges.trim()) {
            const parseTs = (raw) => {
              const s = String(raw || '').trim();
              if (!s) return 0;
              const parts = s.split(':').map((p) => Number.parseFloat(p.replace(',', '.')));
              if (parts.some((n) => !Number.isFinite(n))) return 0;
              if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
              if (parts.length === 2) return parts[0] * 60 + parts[1];
              return parts[0];
            };
            segments = opts.mediaSplitRanges
              .split(/[\n,;]+/)
              .map((line) => line.trim())
              .filter(Boolean)
              .slice(0, 60)
              .map((line) => {
                const [a, b] = line.split('-');
                const startSec = Math.max(0, parseTs(a));
                const endSec = Math.min(totalDur, Math.max(startSec + 0.1, parseTs(b) || totalDur));
                return { startSec, endSec };
              });
          } else if (mode === 'duration') {
            const chunkSec = Math.max(1, Number(opts.mediaSplitDurationSec) || 30);
            for (let t = 0; t < totalDur && segments.length < 60; t += chunkSec) {
              segments.push({ startSec: t, endSec: Math.min(totalDur, t + chunkSec) });
            }
          } else {
            const count = Math.min(30, Math.max(2, Number(opts.mediaSplitParts) || 2));
            const step = totalDur / count;
            for (let i = 0; i < count; i++) {
              segments.push({ startSec: i * step, endSec: Math.min(totalDur, (i + 1) * step) });
            }
          }
        }
        if (segments.length === 0) throw new Error('Minimal satu segmen pemotongan wajib diisi.');
        for (let i = 0; i < segments.length; i++) {
          const seg = segments[i];
          const startSec = Math.max(0, Number(seg.startSec) || 0);
          const endSec = Math.max(startSec + 0.1, Number(seg.endSec) || startSec + 10);
          const clipOut = assertConfinedPath(clipsDir, path.join(clipsDir, `clip-${String(i + 1).padStart(2, '0')}.${dstExt}`));
          await runCmd('ffmpeg', ['-y', '-hide_banner', '-loglevel', 'error', '-ss', String(startSec), '-to', String(endSec), '-i', inputPath, '-c', 'copy', clipOut]);
        }
        finalOutPath = assertConfinedPath(workDir, path.join(workDir, 'split-clips.zip'));
        const files = await fs.readdir(clipsDir);
        await runCmd('zip', ['-j', '-q', finalOutPath, ...files.map((f) => path.join(clipsDir, f))]);
      } else {
        const inputs = Array.isArray(payload.inputs) ? payload.inputs.slice(0, 20) : [];
        if (inputs.length < 2) throw new Error('Minimal 2 berkas media dibutuhkan untuk /merge.');
        const normalizedPaths = [];
        const isAudioOnly = ['mp3', 'wav', 'flac', 'm4a', 'aac', 'opus', 'oga'].includes(dstExt);
        for (let i = 0; i < inputs.length; i++) {
          const item = inputs[i];
          const sExt = String(item.sourceFormat || 'mp4').toLowerCase().replace(/[^a-z0-9]/g, '') || 'mp4';
          const rawIn = assertConfinedPath(workDir, path.join(workDir, `in-${i}.${sExt}`));
          if (item.inputStreamUrl) await downloadInputStreamToFile(item.inputStreamUrl, rawIn);
          else if (item.base64Input) await fs.writeFile(rawIn, Buffer.from(item.base64Input, 'base64'));
          else throw new Error(`Missing input #${i + 1}`);
          const normPath = assertConfinedPath(workDir, path.join(workDir, `norm-${i}.${isAudioOnly ? 'wav' : 'ts'}`));
          if (isAudioOnly) {
            await runCmd('ffmpeg', ['-y', '-hide_banner', '-loglevel', 'error', '-i', rawIn, '-vn', '-ar', '44100', '-ac', '2', '-c:a', 'pcm_s16le', normPath]);
          } else {
            await runCmd('ffmpeg', ['-y', '-hide_banner', '-loglevel', 'error', '-i', rawIn, '-vf', 'scale=1280:720:force_original_aspect_ratio=decrease,pad=1280:720:(ow-iw)/2:(oh-ih)/2,fps=30', '-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-ar', '44100', '-ac', '2', '-f', 'mpegts', normPath]);
          }
          normalizedPaths.push(normPath);
        }
        const concatList = assertConfinedPath(workDir, path.join(workDir, 'concat.txt'));
        await fs.writeFile(concatList, normalizedPaths.map((p) => `file '${p.replace(/'/g, "'\\''")}'`).join('\n'), 'utf8');
        finalOutPath = assertConfinedPath(workDir, path.join(workDir, `merged.${dstExt}`));
        await runCmd('ffmpeg', ['-y', '-hide_banner', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', concatList, ...(isAudioOnly ? ['-vn'] : ['-movflags', '+faststart']), finalOutPath]);
      }

      const stat = await fs.stat(finalOutPath);
      if (isInternalCfContainer && Boolean(payload.directStreamResponse)) {
        res.writeHead(200, {
          'Content-Type': 'application/octet-stream',
          'Content-Length': String(stat.size),
          'X-VZ-Direct-Stream': '1',
          'X-VZ-Output-Bytes': String(stat.size),
        });
        await pipeline(createReadStream(finalOutPath), res);
        return;
      }
      const outputUrl = payload.outputStreamUrl || payload.presignedOutputUrl;
      let uploadedToR2 = false;
      if (outputUrl) {
        await uploadOutputFileToR2Stream(outputUrl, finalOutPath, stat.size);
        uploadedToR2 = true;
      }
      let outputBase64;
      if (!uploadedToR2 || Boolean(payload.syncResponse)) {
        if (!uploadedToR2 && stat.size <= 32 * 1024 * 1024) {
          const outBuf = await fs.readFile(finalOutPath);
          outputBase64 = outBuf.toString('base64');
        }
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          ok: true,
          uploadedToR2,
          outputBytes: stat.size,
          ...(outputBase64 ? { outputBase64 } : {}),
        })
      );
    } catch (err) {
      if (res.headersSent) {
        res.destroy(err instanceof Error ? err : new Error('Media split/merge stream error'));
      } else {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: err instanceof Error ? err.message : 'Media split/merge error' }));
      }
    } finally {
      await fs.rm(workDir, { recursive: true, force: true });
    }
    return;
  }

  // ── Self-Hosted gTTS Text-to-Voice (POST /tts) ────────────────────────────
  if (req.method === 'POST' && req.url === '/tts') {
    const auth = req.headers.authorization || '';
    const isInternalCfContainer = ALLOW_CF_INTERNAL && req.headers['x-vz-internal-container'] === '1';
    const hasValidBearer =
      Boolean(WORKER_SECRET) && auth.startsWith('Bearer ') && timingSafeEqualStr(WORKER_SECRET, auth.slice(7).trim());
    if (!isInternalCfContainer && !hasValidBearer) {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: 'Unauthorized MEDIA_WORKER_SECRET' }));
      return;
    }
    let payload;
    try {
      payload = JSON.parse(await readBodyWithLimit(req, 512 * 1024));
    } catch {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: 'Invalid JSON body' }));
      return;
    }
    const text = String(payload.text || '').trim().slice(0, 5000);
    const lang = String(payload.lang || 'id').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 12) || 'id';
    const slow = payload.slow === true;
    if (!text) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: 'Text is required' }));
      return;
    }
    const workDir = await fs.mkdtemp(path.join(os.tmpdir(), 'vz-tts-'));
    try {
      const txtPath = assertConfinedPath(workDir, path.join(workDir, 'input.txt'));
      const mp3Path = assertConfinedPath(workDir, path.join(workDir, 'speech.mp3'));
      const wavPath = assertConfinedPath(workDir, path.join(workDir, 'speech.wav'));
      await fs.writeFile(txtPath, text, 'utf8');
      const pyScript = [
        'import sys',
        'from gtts import gTTS',
        'txt = open(sys.argv[1], "r", encoding="utf-8").read()',
        'tts = gTTS(text=txt, lang=sys.argv[2], slow=(sys.argv[3] == "1"))',
        'tts.save(sys.argv[4])',
      ].join('\n');
      await runCmd('python3', ['-c', pyScript, txtPath, lang, slow ? '1' : '0', mp3Path], 60_000);
      await runCmd('ffmpeg', ['-y', '-hide_banner', '-loglevel', 'error', '-i', mp3Path, '-ar', '24000', '-ac', '1', '-c:a', 'pcm_s16le', wavPath], 60_000);
      const wavBuf = await fs.readFile(wavPath);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, mimeType: 'audio/wav', audioBase64: wavBuf.toString('base64') }));
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: err instanceof Error ? err.message : 'Container gTTS failed' }));
    } finally {
      await fs.rm(workDir, { recursive: true, force: true });
    }
    return;
  }

  // ── Self-Hosted faster-whisper Transcription (POST /transcribe) ───────────
  if (req.method === 'POST' && req.url === '/transcribe') {
    const auth = req.headers.authorization || '';
    const isInternalCfContainer = ALLOW_CF_INTERNAL && req.headers['x-vz-internal-container'] === '1';
    const hasValidBearer =
      Boolean(WORKER_SECRET) && auth.startsWith('Bearer ') && timingSafeEqualStr(WORKER_SECRET, auth.slice(7).trim());
    if (!isInternalCfContainer && !hasValidBearer) {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: 'Unauthorized MEDIA_WORKER_SECRET' }));
      return;
    }
    let payload;
    try {
      payload = JSON.parse(await readBodyWithLimit(req, MAX_BODY_BYTES));
    } catch {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: 'Invalid JSON body' }));
      return;
    }
    const rawB64 = String(payload.audioBase64 || '').replace(/^data:[^;]+;base64,/, '');
    if (!rawB64) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: 'audioBase64 is required' }));
      return;
    }
    const langHint = payload.language ? String(payload.language).replace(/[^a-zA-Z-]/g, '').slice(0, 12) : '';
    const workDir = await fs.mkdtemp(path.join(os.tmpdir(), 'vz-stt-'));
    try {
      const inPath = assertConfinedPath(workDir, path.join(workDir, 'in.audio'));
      const wavPath = assertConfinedPath(workDir, path.join(workDir, 'norm.wav'));
      await fs.writeFile(inPath, Buffer.from(rawB64, 'base64'));
      await runCmd('ffmpeg', ['-y', '-hide_banner', '-loglevel', 'error', '-i', inPath, '-vn', '-ar', '16000', '-ac', '1', '-c:a', 'pcm_s16le', wavPath], 90_000);
      const pyScript = [
        'import json, sys',
        'from faster_whisper import WhisperModel',
        'model = WhisperModel("tiny", device="cpu", compute_type="int8")',
        'lang = sys.argv[2] if len(sys.argv) > 2 and sys.argv[2] else None',
        'segs, info = model.transcribe(sys.argv[1], language=lang, vad_filter=True)',
        'out = []',
        'full = []',
        'for s in segs:',
        '    t = s.text.strip()',
        '    if t:',
        '        out.append({"start": round(s.start, 2), "end": round(s.end, 2), "text": t})',
        '        full.append(t)',
        'print(json.dumps({"ok": True, "language": info.language, "text": " ".join(full), "segments": out}))',
      ].join('\n');
      const stdout = await runCmd('python3', ['-c', pyScript, wavPath, langHint], 180_000);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(stdout.trim());
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: err instanceof Error ? err.message : 'Container Whisper failed' }));
    } finally {
      await fs.rm(workDir, { recursive: true, force: true });
    }
    return;
  }

  // ── FFmpeg Hardsub Burn-In & Smart Dub Audio Mix (POST /burn-subtitles) ───
  if (req.method === 'POST' && req.url === '/burn-subtitles') {
    const auth = req.headers.authorization || '';
    const isInternalCfContainer = ALLOW_CF_INTERNAL && req.headers['x-vz-internal-container'] === '1';
    const hasValidBearer =
      Boolean(WORKER_SECRET) && auth.startsWith('Bearer ') && timingSafeEqualStr(WORKER_SECRET, auth.slice(7).trim());
    if (!isInternalCfContainer && !hasValidBearer) {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: 'Unauthorized MEDIA_WORKER_SECRET' }));
      return;
    }
    let payload;
    try {
      payload = JSON.parse(await readBodyWithLimit(req, MAX_BODY_BYTES));
    } catch {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: 'Invalid JSON body' }));
      return;
    }
    if (!payload.videoBase64 || !payload.assScript) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: 'videoBase64 and assScript are required' }));
      return;
    }
    const workDir = await fs.mkdtemp(path.join(os.tmpdir(), 'vz-burn-'));
    try {
      const srcExt = String(payload.sourceFormat || 'webm').toLowerCase().replace(/[^a-z0-9]/g, '') || 'webm';
      const inVideo = assertConfinedPath(workDir, path.join(workDir, `in.${srcExt}`));
      const assPath = assertConfinedPath(workDir, path.join(workDir, 'sub.ass'));
      const outVideo = assertConfinedPath(workDir, path.join(workDir, 'burned.mp4'));
      await fs.writeFile(inVideo, Buffer.from(String(payload.videoBase64).replace(/^data:[^;]+;base64,/, ''), 'base64'));
      await fs.writeFile(assPath, String(payload.assScript), 'utf8');

      // Escape path safely for FFmpeg libass filter inside confined temp directory
      const escapedAss = assPath.replace(/\\/g, '/').replace(/:/g, '\\:').replace(/'/g, "\\'");
      const ffArgs = ['-y', '-hide_banner', '-loglevel', 'error', '-i', inVideo];

      if (payload.dubAudioBase64) {
        const dubPath = assertConfinedPath(workDir, path.join(workDir, 'dub.wav'));
        await fs.writeFile(dubPath, Buffer.from(String(payload.dubAudioBase64).replace(/^data:[^;]+;base64,/, ''), 'base64'));
        ffArgs.push('-i', dubPath);
        const mixMode = String(payload.dubMixMode || 'replace-full');
        if (mixMode === 'vocal-remove') {
          // Smart vocal attenuation via mid-side stereotools: removes center voice while preserving stereo backsound
          ffArgs.push(
            '-filter_complex',
            `[0:a]stereotools=mlev=0.08:slev=1.15,volume=0.85[bg];[1:a]volume=1.0[dub];[bg][dub]amix=inputs=2:duration=longest:dropout_transition=2[aout]`,
            '-map', '0:v:0',
            '-map', '[aout]'
          );
        } else if (mixMode === 'duck-bg') {
          ffArgs.push(
            '-filter_complex',
            `[0:a]volume=0.22[bg];[1:a]volume=1.0[dub];[bg][dub]amix=inputs=2:duration=longest:dropout_transition=2[aout]`,
            '-map', '0:v:0',
            '-map', '[aout]'
          );
        } else {
          // Full replace: drop original audio track completely
          ffArgs.push('-map', '0:v:0', '-map', '1:a:0');
        }
      }

      ffArgs.push(
        '-vf', `ass='${escapedAss}'`,
        '-c:v', 'libx264',
        '-preset', 'veryfast',
        '-pix_fmt', 'yuv420p',
        '-c:a', 'aac',
        '-b:a', '160k',
        '-movflags', '+faststart',
        outVideo
      );

      await runCmd('ffmpeg', ffArgs, 240_000);
      const outBuf = await fs.readFile(outVideo);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        ok: true,
        mimeType: 'video/mp4',
        outputBytes: outBuf.byteLength,
        outputBase64: outBuf.toString('base64'),
      }));
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: err instanceof Error ? err.message : 'FFmpeg burn-in failed' }));
    } finally {
      await fs.rm(workDir, { recursive: true, force: true });
    }
    return;
  }

  res.writeHead(404);
  res.end('Not Found');
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`[VZ Studio Media FFmpeg/SoX Worker] listening on :${PORT}`);
});
EOF

EXPOSE 8081
CMD ["node", "/app/server.mjs"]
