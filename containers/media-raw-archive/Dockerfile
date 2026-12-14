# ==============================================================================
# VZ Media Studio (studio.vz.gay · photo.vz.gay) — Container 2: Photo RAW, Design Raster, Vector & Bundle Worker
# Powers heavy offload for `vzstudio-design` & `vzphotos` (~500 MB unpacked, fits Cloudflare `lite` & Azure 0.25 vCPU):
#   - Images & Camera RAW: ImageMagick + libheif (HEIC/HEIF/AVIF) + libjxl (JXL)
#     + LibRaw/dcraw (CR2/CR3/NEF/ARW/DNG/RAF/ORF/RW2) + WebP + ExifTool GPS privacy strip
#   - Vector & Fonts: librsvg2 (rsvg-convert for SVG -> PNG/PDF/EPS) + FontForge/woff2
#   - Project Bundles: .vzstudio / zip / 7z / tar / zstd packaging & extraction
# ==============================================================================
FROM debian:bookworm-slim

ENV DEBIAN_FRONTEND=noninteractive
# Layer 1: Images, Camera RAW, Vector, Fonts, EXIF & Node.js (~110 MB compressed)
RUN apt-get update && apt-get install -y --no-install-recommends \
    imagemagick \
    libheif-examples \
    libjxl-tools \
    libraw-bin \
    dcraw \
    webp \
    icnsutils \
    ghostscript \
    librsvg2-bin \
    fontforge-nox \
    woff2 \
    libimage-exiftool-perl \
    ca-certificates \
    nodejs \
  && apt-get clean \
  && rm -rf /var/lib/apt/lists/* /var/cache/apt/archives/* /usr/share/doc/* /usr/share/man/* /usr/share/info/*

# Layer 2: MuPDF & Archive compression/extraction tools (~90 MB compressed)
RUN apt-get update && apt-get install -y --no-install-recommends \
    mupdf-tools \
    p7zip-full \
    unar \
    tar \
    gzip \
    bzip2 \
    xz-utils \
    lzop \
    lzip \
    ncompress \
    cpio \
    cabextract \
    rpm2cpio \
    binutils \
    arj \
    zip \
    unzip \
    zstd \
    lz4 \
    brotli \
  && apt-get clean \
  && rm -rf /var/lib/apt/lists/* /var/cache/apt/archives/* /usr/share/doc/* /usr/share/man/* /usr/share/info/*

# Harden ImageMagick policy against untrusted delegates and cap memory to 180MiB so it runs safely inside a 256 MiB `lite` Cloudflare Container
RUN sed -i 's/name="memory" value="[^"]*"/name="memory" value="180MiB"/g' /etc/ImageMagick-6/policy.xml || true \
  && sed -i 's/name="map" value="[^"]*"/name="map" value="180MiB"/g' /etc/ImageMagick-6/policy.xml || true \
  && sed -i 's/name="disk" value="[^"]*"/name="disk" value="1GiB"/g' /etc/ImageMagick-6/policy.xml || true

WORKDIR /app
RUN cat <<'EOF' > /app/server.mjs
import crypto from 'node:crypto';
import http from 'node:http';
import { execFile } from 'node:child_process';
import { createReadStream, createWriteStream } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

const PORT = Number(process.env.PORT || 8082);
const ALLOW_CF_INTERNAL = process.env.ALLOW_CF_INTERNAL_CONTAINER === '1';
const SHARED_SECRET = process.env.CONTAINER_SHARED_SECRET || process.env.MEDIA_WORKER_SECRET || '';
const MAX_BODY_BYTES = 96 * 1024 * 1024;
const STREAM_CHUNK_BYTES = 20 * 1024 * 1024;

const RAW_EXTS = new Set([
  '3fr', 'arw', 'cr2', 'cr3', 'crw', 'dcr', 'dng', 'erf', 'iiq',
  'kdc', 'mos', 'mrw', 'nef', 'orf', 'pef', 'raf', 'raw', 'rw2', 'x3f',
]);
const VECTOR_EXTS = new Set(['ai', 'cdr', 'cgm', 'emf', 'sk', 'sk1', 'svg', 'svgz', 'vsd', 'wmf']);
const FONT_EXTS = new Set(['eot', 'otf', 'ttf', 'woff', 'woff2']);
const ARCHIVE_EXTS = new Set([
  '7z', 'ace', 'alz', 'arc', 'arj', 'br', 'bz', 'bz2', 'cab', 'cbr', 'cpio', 'deb', 'dmg',
  'gz', 'img', 'iso', 'jar', 'lha', 'lz', 'lz4', 'lzma', 'lzo', 'rar', 'rpm', 'rz',
  'tar', 'tar.7z', 'tar.bz', 'tar.bz2', 'tar.gz', 'tar.lz4', 'tar.lzo', 'tar.xz', 'tar.z', 'tar.zst',
  'tbz', 'tbz2', 'tgz', 'tz', 'tzo', 'tzst', 'xz', 'z', 'zip', 'zst',
]);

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
    if (!putRes.ok) throw new Error(`R2 output upload failed: HTTP ${putRes.status}`);
    return;
  }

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

function runCmd(bin, args, timeoutMs = 180_000) {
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
        service: 'vzstudio-asset',
        container: 'studio-design-photo-raw',
        rolloutRev: process.env.ROLLOUT_REV || null,
        binaries: [
          'convert',
          'heif-convert',
          'djxl',
          'cjxl',
          'dcraw_emu',
          'mutool',
          'rsvg-convert',
          'fontforge',
          'woff2_compress',
          'woff2_decompress',
          'exiftool',
          '7z',
          'unar',
          'tar',
          'zstd',
        ],
        scaleToZeroReady: true,
      })
    );
    return;
  }

  if (req.method === 'POST' && req.url === '/convert') {
    const auth = req.headers.authorization || '';
    const isInternalCf = ALLOW_CF_INTERNAL && req.headers['x-vz-internal-container'] === '1';
    const hasValidBearer =
      Boolean(SHARED_SECRET) && auth.startsWith('Bearer ') && timingSafeEqualStr(SHARED_SECRET, auth.slice(7).trim());
    if (!isInternalCf && !hasValidBearer) {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: 'Unauthorized container call' }));
      return;
    }

    let payload;
    try {
      const raw = await readBodyWithLimit(req, MAX_BODY_BYTES);
      payload = JSON.parse(raw);
    } catch (err) {
      const status = err && err.statusCode === 413 ? 413 : 400;
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: status === 413 ? 'Payload exceeds 96 MB limit' : 'Invalid JSON body' }));
      return;
    }

    const workDir = await fs.mkdtemp(path.join(os.tmpdir(), 'vz-asset-'));
    try {
      const srcExt = String(payload.sourceFormat || '').toLowerCase().replace(/[^a-z0-9.]/g, '').replace(/^\.+/, '');
      const dstExt = String(payload.targetFormat || 'png').toLowerCase().replace(/[^a-z0-9.]/g, '').replace(/^\.+/, '') || 'png';
      if (dstExt === 'rar' || dstExt === 'cbr') {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'Format .rar hanya didukung untuk ekstrak (input), bukan format keluaran (lisensi WinRAR).' }));
        return;
      }

      let uploadedToR2 = false;
      let outputBase64 = null;
      let outputBytes = 0;

      const resolvedInputUrl = payload.inputStreamUrl || payload.presignedInputUrl;
      const resolvedOutputUrl = payload.outputStreamUrl || payload.presignedOutputUrl;

      if ((payload.base64Input || resolvedInputUrl) && payload.inputFileName) {
        const safeName = (path.basename(String(payload.inputFileName)).replace(/[^a-zA-Z0-9._-]/g, '_') || 'input.bin').replace(/^\.+/, '');
        const inputPath = assertConfinedPath(workDir, path.join(workDir, safeName));
        let outputPath = assertConfinedPath(workDir, path.join(workDir, `output.${dstExt}`));

        if (resolvedInputUrl && !payload.base64Input) {
          await downloadInputStreamToFile(resolvedInputUrl, inputPath);
        } else if (payload.base64Input) {
          await fs.writeFile(inputPath, Buffer.from(String(payload.base64Input), 'base64'));
        } else if (resolvedInputUrl) {
          await downloadInputStreamToFile(resolvedInputUrl, inputPath);
        }

        const opts = payload.options && typeof payload.options === 'object' ? payload.options : {};
        const buildConvertArgs = (srcFile, dstFile, skipCropAndRotate = false) => {
          const cArgs = [srcFile];
          // 1. Visual studio normalized crop box (0..1) applied via ImageMagick percentage crop
          if (!skipCropAndRotate && opts.cropRect && typeof opts.cropRect === 'object') {
            const cx = Number(opts.cropRect.x);
            const cy = Number(opts.cropRect.y);
            const cw = Number(opts.cropRect.w);
            const ch = Number(opts.cropRect.h);
            if ([cx, cy, cw, ch].every((n) => Number.isFinite(n)) && cw >= 0.02 && ch >= 0.02) {
              const wPct = Math.min(100, Math.max(2, cw * 100)).toFixed(3);
              const hPct = Math.min(100, Math.max(2, ch * 100)).toFixed(3);
              const xPct = Math.min(98, Math.max(0, cx * 100)).toFixed(3);
              const yPct = Math.min(98, Math.max(0, cy * 100)).toFixed(3);
              cArgs.push('-crop', `${wPct}%x${hPct}%+${xPct}%+${yPct}%`, '+repage');
            }
          }
          // 2. Aspect ratio center-crop (built-in presets + custom W:H)
          const ALLOWED_AR = new Set(['16:9','9:16','4:3','3:4','1:1','21:9','3:2','4:5']);
          if (!skipCropAndRotate && typeof opts.aspectRatio === 'string') {
            if (ALLOWED_AR.has(opts.aspectRatio)) {
              cArgs.push('-gravity', 'center', '-crop', `${opts.aspectRatio}`, '+repage');
            } else if (opts.aspectRatio === 'custom') {
              const arW = Number(opts.customAspectWidth);
              const arH = Number(opts.customAspectHeight);
              if (Number.isFinite(arW) && arW >= 1 && arW <= 999 && Number.isFinite(arH) && arH >= 1 && arH <= 999) {
                cArgs.push('-gravity', 'center', '-crop', `${Math.round(arW)}:${Math.round(arH)}`, '+repage');
              }
            }
          }
          // 3. Rotation
          const rot = Number(opts.rotate);
          if (!skipCropAndRotate && (rot === 90 || rot === 180 || rot === 270)) {
            cArgs.push('-rotate', String(rot));
          }
          // 4. Resize (supports BOTH upscale and downscale — shrink-only '>' removed!)
          const maxW = Number(opts.maxWidth);
          const maxH = Number(opts.maxHeight);
          const hasW = Number.isFinite(maxW) && maxW >= 16 && maxW <= 12000;
          const hasH = Number.isFinite(maxH) && maxH >= 16 && maxH <= 12000;
          const resizeMode = ['contain','cover','pad','stretch'].includes(String(opts.resizeMode)) ? String(opts.resizeMode) : 'contain';
          const upscaleMode = ['sharp','smooth','pixel'].includes(String(opts.upscaleMode)) ? String(opts.upscaleMode) : 'sharp';
          if (hasW || hasH) {
            const wStr = hasW ? String(Math.round(maxW)) : '';
            const hStr = hasH ? String(Math.round(maxH)) : '';
            cArgs.push('-filter', upscaleMode === 'pixel' ? 'Point' : 'Lanczos');
            if (hasW && hasH) {
              if (resizeMode === 'cover') {
                cArgs.push('-resize', `${wStr}x${hStr}^`, '-gravity', 'center', '-extent', `${wStr}x${hStr}`);
              } else if (resizeMode === 'pad') {
                const padBg = typeof opts.backgroundHex === 'string' && /^#[0-9a-fA-F]{6}$/.test(opts.backgroundHex)
                  ? opts.backgroundHex
                  : (['jpg','jpeg','bmp'].includes(dstExt) ? '#ffffff' : 'none');
                cArgs.push('-resize', `${wStr}x${hStr}`, '-background', padBg, '-gravity', 'center', '-extent', `${wStr}x${hStr}`);
              } else if (resizeMode === 'stretch') {
                cArgs.push('-resize', `${wStr}x${hStr}!`);
              } else {
                // 'contain' proportional fit (upscales AND downscales without distortion)
                cArgs.push('-resize', `${wStr}x${hStr}`);
              }
            } else {
              cArgs.push('-resize', `${wStr}x${hStr}`);
            }
            if (upscaleMode === 'sharp') {
              cArgs.push('-unsharp', '0x0.75+0.75+0.008');
            }
          }
          if (typeof opts.backgroundHex === 'string' && /^#[0-9a-fA-F]{6}$/.test(opts.backgroundHex) && ['jpg','jpeg','bmp'].includes(dstExt)) {
            cArgs.push('-background', opts.backgroundHex, '-flatten');
          }
          const q = Number(opts.quality);
          if (Number.isFinite(q) && q >= 1 && q <= 100) cArgs.push('-quality', String(Math.round(q)));
          if (opts.stripMetadata === true) {
            cArgs.push('-strip');
          } else {
            const cleanTxt = (v, m = 180) => typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, m) : '';
            const toDmsStr = (degVal) => {
              const abs = Math.abs(degVal);
              const d = Math.floor(abs);
              const mf = (abs - d) * 60;
              const m = Math.floor(mf);
              const s = Math.round((mf - m) * 60 * 10000);
              return `${d}/1, ${m}/1, ${s}/10000`;
            };
            const desc = cleanTxt(opts.exifDescription, 240);
            const artist = cleanTxt(opts.exifArtist, 120);
            const copy = cleanTxt(opts.exifCopyright, 160);
            const software = cleanTxt(opts.exifSoftware, 120);
            const dateTime = cleanTxt(opts.exifDateTime, 32);
            const locName = cleanTxt(opts.exifLocationName, 160);
            const gpsLat = Number(opts.exifGpsLat);
            const gpsLng = Number(opts.exifGpsLng);
            const combinedComment = [desc, locName ? `Location: ${locName}` : ''].filter(Boolean).join(' | ');
            if (combinedComment) cArgs.push('-set', 'comment', combinedComment);
            if (desc) cArgs.push('-set', 'exif:ImageDescription', desc);
            if (artist) cArgs.push('-set', 'exif:Artist', artist);
            if (copy) cArgs.push('-set', 'exif:Copyright', copy);
            if (software) cArgs.push('-set', 'exif:Software', software);
            if (dateTime && /^\d{4}[-:]\d{2}[-:]\d{2}/.test(dateTime)) {
              cArgs.push('-set', 'exif:DateTimeOriginal', dateTime.replace(/-/g, ':'));
            }
            if (Number.isFinite(gpsLat) && gpsLat >= -90 && gpsLat <= 90 && Number.isFinite(gpsLng) && gpsLng >= -180 && gpsLng <= 180) {
              cArgs.push('-set', 'exif:GPSLatitudeRef', gpsLat >= 0 ? 'N' : 'S');
              cArgs.push('-set', 'exif:GPSLatitude', toDmsStr(gpsLat));
              cArgs.push('-set', 'exif:GPSLongitudeRef', gpsLng >= 0 ? 'E' : 'W');
              cArgs.push('-set', 'exif:GPSLongitude', toDmsStr(gpsLng));
            }
          }
          cArgs.push(dstFile);
          return cArgs;
        };

        if (RAW_EXTS.has(srcExt)) {
          const ppmPath = assertConfinedPath(workDir, `${inputPath}.tiff`);
          await runCmd('dcraw_emu', ['-T', '-w', '-o', '1', inputPath]);
          await runCmd('convert', buildConvertArgs(ppmPath, outputPath));
        } else if (srcExt === 'heic' || srcExt === 'heif') {
          const tmpPng = assertConfinedPath(workDir, path.join(workDir, 'decoded.png'));
          await runCmd('heif-convert', [inputPath, tmpPng]);
          await runCmd('convert', buildConvertArgs(tmpPng, outputPath));
        } else if (srcExt === 'jxl') {
          const tmpPng = assertConfinedPath(workDir, path.join(workDir, 'decoded.png'));
          await runCmd('djxl', [inputPath, tmpPng]);
          await runCmd('convert', buildConvertArgs(tmpPng, outputPath));
        } else if (srcExt === 'xps') {
          await runCmd('mutool', ['convert', '-o', outputPath, inputPath]);
        } else if (VECTOR_EXTS.has(srcExt)) {
          const maxW = Number(opts.maxWidth);
          const maxH = Number(opts.maxHeight);
          const hasW = Number.isFinite(maxW) && maxW >= 16 && maxW <= 12000;
          const hasH = Number.isFinite(maxH) && maxH >= 16 && maxH <= 12000;
          const needsPostProcess = Boolean(
            opts.cropRect ||
            (opts.aspectRatio && opts.aspectRatio !== 'original') ||
            Number(opts.rotate) ||
            (opts.resizeMode && opts.resizeMode !== 'contain') ||
            opts.backgroundHex
          );
          if ((srcExt === 'svg' || srcExt === 'svgz') && ['png', 'pdf', 'ps', 'eps'].includes(dstExt)) {
            const rsvgArgs = ['-f', dstExt];
            if (dstExt === 'png' && (hasW || hasH)) {
              if (hasW) rsvgArgs.push('-w', String(Math.round(maxW)));
              if (hasH) rsvgArgs.push('-h', String(Math.round(maxH)));
              rsvgArgs.push('--keep-aspect-ratio');
            }
            if (dstExt === 'png' && needsPostProcess) {
              const tmpSvgPng = assertConfinedPath(workDir, path.join(workDir, 'svg_hires.png'));
              const hiW = Math.max(1024, hasW ? Math.round(maxW) : 0, hasH ? Math.round(maxH) : 0);
              await runCmd('rsvg-convert', ['-f', 'png', '-w', String(Math.min(8192, hiW)), '--keep-aspect-ratio', '-o', tmpSvgPng, inputPath]);
              await runCmd('convert', buildConvertArgs(tmpSvgPng, outputPath));
            } else {
              rsvgArgs.push('-o', outputPath, inputPath);
              await runCmd('rsvg-convert', rsvgArgs);
            }
          } else if (srcExt === 'svg' || srcExt === 'svgz') {
            // Render SVG via rsvg-convert at sharp target resolution first, then convert to JPG/WebP/ICO/BMP
            const tmpSvgPng = assertConfinedPath(workDir, path.join(workDir, 'svg_hires.png'));
            const hiW = Math.max(1024, hasW ? Math.round(maxW) : 0, hasH ? Math.round(maxH) : 0);
            await runCmd('rsvg-convert', ['-f', 'png', '-w', String(Math.min(8192, hiW)), '--keep-aspect-ratio', '-o', tmpSvgPng, inputPath]);
            await runCmd('convert', buildConvertArgs(tmpSvgPng, outputPath));
          } else {
            await runCmd('convert', buildConvertArgs(inputPath, outputPath));
          }
        } else if (FONT_EXTS.has(srcExt) && FONT_EXTS.has(dstExt)) {
          if (srcExt === 'ttf' && dstExt === 'woff2') {
            await runCmd('woff2_compress', [inputPath]);
            outputPath = assertConfinedPath(workDir, inputPath.replace(/\.ttf$/i, '.woff2'));
          } else if (srcExt === 'woff2' && dstExt === 'ttf') {
            await runCmd('woff2_decompress', [inputPath]);
            outputPath = assertConfinedPath(workDir, inputPath.replace(/\.woff2$/i, '.ttf'));
          } else {
            await runCmd('fontforge', ['-lang=ff', '-c', `Open($1); Generate($2);`, inputPath, outputPath]);
          }
        } else if (ARCHIVE_EXTS.has(srcExt) && ARCHIVE_EXTS.has(dstExt)) {
          const extractDir = assertConfinedPath(workDir, path.join(workDir, 'extracted'));
          await fs.mkdir(extractDir, { recursive: true });
          try {
            if (srcExt === 'zip' || srcExt === 'jar') {
              await runCmd('unzip', ['-o', '-q', inputPath, '-d', extractDir]);
            } else if (srcExt === 'tar.zst' || srcExt === 'tzst') {
              await runCmd('tar', ['--zstd', '-xf', inputPath, '-C', extractDir]);
            } else if (srcExt === 'zst') {
              await runCmd('zstd', ['-d', '-f', inputPath, '-o', path.join(extractDir, safeName.replace(/\.zst$/i, '') || 'extracted.bin')]);
            } else if (srcExt === 'tar.lz4') {
              await runCmd('tar', ['--use-compress-program=lz4', '-xf', inputPath, '-C', extractDir]);
            } else if (srcExt === 'lz4') {
              await runCmd('lz4', ['-d', '-f', inputPath, path.join(extractDir, safeName.replace(/\.lz4$/i, '') || 'extracted.bin')]);
            } else if (srcExt === 'br') {
              await runCmd('brotli', ['-d', '-f', inputPath, '-o', path.join(extractDir, safeName.replace(/\.br$/i, '') || 'extracted.bin')]);
            } else {
              await runCmd('unar', ['-no-directory', '-o', extractDir, inputPath]);
            }
          } catch {
            try {
              await runCmd('7z', ['x', '-y', `-o${extractDir}`, inputPath]);
            } catch {
              await runCmd('unar', ['-no-directory', '-o', extractDir, inputPath]);
            }
          }
          const compLevelRaw = Number(opts.archiveCompressionLevel);
          const compLevel = Number.isFinite(compLevelRaw) ? Math.max(0, Math.min(9, Math.round(compLevelRaw))) : 5;
          if (dstExt === 'zip' || dstExt === 'jar') {
            await runCmd('7z', ['a', '-tzip', `-mx=${compLevel}`, outputPath, `${extractDir}/.`]);
          } else if (dstExt === '7z') {
            await runCmd('7z', ['a', '-t7z', `-mx=${compLevel}`, outputPath, `${extractDir}/.`]);
          } else if (dstExt === 'tar.gz' || dstExt === 'tgz' || dstExt === 'gz') {
            await runCmd('tar', ['-czf', outputPath, '-C', extractDir, '.']);
          } else if (dstExt === 'tar.xz' || dstExt === 'xz') {
            await runCmd('tar', ['-cJf', outputPath, '-C', extractDir, '.']);
          } else if (dstExt === 'tar.bz2' || dstExt === 'tbz2' || dstExt === 'tbz' || dstExt === 'tar.bz' || dstExt === 'bz2' || dstExt === 'bz') {
            await runCmd('tar', ['-cjf', outputPath, '-C', extractDir, '.']);
          } else if (dstExt === 'tar.zst' || dstExt === 'tzst' || dstExt === 'zst') {
            await runCmd('tar', ['--zstd', '-cf', outputPath, '-C', extractDir, '.']);
          } else if (dstExt === 'tar.lz4' || dstExt === 'lz4') {
            await runCmd('tar', ['--use-compress-program=lz4', '-cf', outputPath, '-C', extractDir, '.']);
          } else if (dstExt === 'br') {
            const tmpTar = assertConfinedPath(workDir, path.join(workDir, 'bundle.tar'));
            await runCmd('tar', ['-cf', tmpTar, '-C', extractDir, '.']);
            await runCmd('brotli', ['-q', String(Math.min(11, Math.max(1, compLevel))), '-o', outputPath, tmpTar]);
          } else {
            await runCmd('tar', ['-cf', outputPath, '-C', extractDir, '.']);
          }
        } else {
          await runCmd('convert', buildConvertArgs(inputPath, outputPath));
        }

        // GPS-Only Privacy Strip (preserves Camera/Artist/Copyright/Description EXIF)
        if (opts.stripGpsOnly === true && opts.stripMetadata !== true && ['jpg', 'jpeg', 'png', 'webp', 'tiff', 'tif', 'avif'].includes(dstExt)) {
          try {
            await runCmd('exiftool', ['-gps:all=', '-overwrite_original', outputPath]);
          } catch {
            // Non-fatal if target format has no GPS IFD
          }
        }

        const stat = await fs.stat(outputPath);
        outputBytes = stat.size;
        if (isInternalCf && Boolean(payload.directStreamResponse)) {
          res.writeHead(200, {
            'Content-Type': 'application/octet-stream',
            'Content-Length': String(outputBytes),
            'X-VZ-Direct-Stream': '1',
            'X-VZ-Output-Bytes': String(outputBytes),
            'X-VZ-Job-Id': String(payload.jobId || ''),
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

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          ok: true,
          jobId: payload.jobId,
          status: 'completed',
          uploadedToR2,
          outputBytes,
          ...(outputBase64 ? { outputBase64 } : {}),
        })
      );
    } catch (err) {
      if (res.headersSent) {
        res.destroy(err instanceof Error ? err : new Error('Asset container stream error'));
      } else {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: err instanceof Error ? err.message : 'Asset container error' }));
      }
    } finally {
      await fs.rm(workDir, { recursive: true, force: true });
    }
    return;
  }

  if (req.method === 'POST' && req.url === '/merge-archive') {
    const auth = req.headers.authorization || '';
    const isInternalCf = ALLOW_CF_INTERNAL && req.headers['x-vz-internal-container'] === '1';
    const hasValidBearer =
      Boolean(SHARED_SECRET) && auth.startsWith('Bearer ') && timingSafeEqualStr(SHARED_SECRET, auth.slice(7).trim());
    if (!isInternalCf && !hasValidBearer) {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: 'Unauthorized container call' }));
      return;
    }
    const workDir = await fs.mkdtemp(path.join(os.tmpdir(), 'vz-merge-arc-'));
    try {
      const payload = JSON.parse(await readBodyWithLimit(req, MAX_BODY_BYTES));
      const dstExt = String(payload.targetFormat || 'zip').toLowerCase().replace(/[^a-z0-9.]/g, '').replace(/^\.+/, '') || 'zip';
      if (dstExt === 'rar' || dstExt === 'cbr') {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'Target .rar tidak diperbolehkan (ekstrak/input saja).' }));
        return;
      }
      const mode = payload.archiveMergeMode === 'extract_repack' ? 'extract_repack' : 'nested_zip';
      const inputs = Array.isArray(payload.inputs) ? payload.inputs.slice(0, 30) : [];
      if (inputs.length < 2) throw new Error('Minimal 2 berkas arsip dibutuhkan untuk penggabungan.');
      const stagingDir = assertConfinedPath(workDir, path.join(workDir, 'staging'));
      await fs.mkdir(stagingDir, { recursive: true });
      for (let i = 0; i < inputs.length; i++) {
        const item = inputs[i];
        const safeName = (path.basename(String(item.inputFileName || `arc-${i + 1}.zip`)).replace(/[^a-zA-Z0-9._-]/g, '_') || `arc-${i + 1}.zip`).replace(/^\.+/, '');
        const rawPath = assertConfinedPath(workDir, path.join(workDir, `raw-${i}-${safeName}`));
        if (item.inputStreamUrl) await downloadInputStreamToFile(item.inputStreamUrl, rawPath);
        else if (item.base64Input) await fs.writeFile(rawPath, Buffer.from(item.base64Input, 'base64'));
        else throw new Error(`Missing input #${i + 1}`);
        if (mode === 'nested_zip') {
          await fs.copyFile(rawPath, assertConfinedPath(stagingDir, path.join(stagingDir, safeName)));
        } else {
          const subDir = assertConfinedPath(stagingDir, path.join(stagingDir, safeName.replace(/\.[^.]+$/, '') || `part-${i + 1}`));
          await fs.mkdir(subDir, { recursive: true });
          try {
            await runCmd('unar', ['-no-directory', '-o', subDir, rawPath]);
          } catch {
            await runCmd('7z', ['x', '-y', `-o${subDir}`, rawPath]);
          }
        }
      }
      const outPath = assertConfinedPath(workDir, path.join(workDir, `merged.${dstExt}`));
      if (dstExt === 'tar.zst' || dstExt === 'tzst' || dstExt === 'zst') {
        await runCmd('tar', ['--zstd', '-cf', outPath, '-C', stagingDir, '.']);
      } else if (dstExt === '7z') {
        await runCmd('7z', ['a', '-t7z', '-mx=5', outPath, `${stagingDir}/.`]);
      } else if (dstExt === 'tar.gz' || dstExt === 'tgz') {
        await runCmd('tar', ['-czf', outPath, '-C', stagingDir, '.']);
      } else {
        await runCmd('7z', ['a', '-tzip', '-mx=5', outPath, `${stagingDir}/.`]);
      }
      const stat = await fs.stat(outPath);
      const outputBytes = stat.size;
      const resolvedOutputUrl = payload.outputStreamUrl || payload.presignedOutputUrl;
      if (isInternalCf && Boolean(payload.directStreamResponse)) {
        res.writeHead(200, {
          'Content-Type': 'application/octet-stream',
          'Content-Length': String(outputBytes),
          'X-VZ-Direct-Stream': '1',
          'X-VZ-Output-Bytes': String(outputBytes),
        });
        await pipeline(createReadStream(outPath), res);
        return;
      }
      let uploadedToR2 = false;
      let outputBase64 = null;
      if (resolvedOutputUrl) {
        await uploadOutputFileToR2Stream(resolvedOutputUrl, outPath, outputBytes);
        uploadedToR2 = true;
      } else {
        const outBuf = await fs.readFile(outPath);
        outputBase64 = outBuf.toString('base64');
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          ok: true,
          uploadedToR2,
          outputBytes,
          ...(outputBase64 ? { outputBase64 } : {}),
        })
      );
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: err instanceof Error ? err.message : 'Archive merge failed' }));
    } finally {
      await fs.rm(workDir, { recursive: true, force: true });
    }
    return;
  }

  res.writeHead(404);
  res.end('Not Found');
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`[VZ Studio Design/Photo/RAW Asset Container] listening on :${PORT}`);
});
EOF

EXPOSE 8082
CMD ["node", "/app/server.mjs"]
