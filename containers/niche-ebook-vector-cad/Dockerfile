# ==============================================================================
# VZ Convert (convert.vz.gay) — Container 4 (Tier 4): Specialized Niche Engine
# Deployed on Cloudflare Containers `standard-1` (1/2 vCPU, 4 GiB RAM, 8 GB Disk)
# Scale-to-Zero: `sleepAfter = "1m"`, `max_instances = 2` (0 idle cost when unused)
# Covers 3 heavy niche format groups without bloating Office (`basic`) or Asset (`lite`):
#   1. Kindle & Legacy E-books: Calibre (`ebook-convert`) -> .mobi/.azw/.azw3/.lit/.lrf/.pdb/.chm/.cbr/.cbz
#   2. Proprietary Vectors: Inkscape -> .cdr/.vsd/.ai/.cgm/.emf/.wmf/.sk/.sk1
#   3. CAD Engineering: GNU LibreDWG (`dwg2dxf`/`dwg2SVG`/`dxf2dwg`) + Python `ezdxf` + `matplotlib` -> .dwg/.dxf/.dgn
# ==============================================================================

# ── Stage 1: Compile GNU LibreDWG CLI binaries (zero build tools in final image) ──
FROM debian:bookworm-slim AS libredwg-builder

ENV DEBIAN_FRONTEND=noninteractive
ARG LIBREDWG_VERSION=0.13.1

RUN apt-get update && apt-get install -y --no-install-recommends \
    build-essential \
    curl \
    xz-utils \
    pkg-config \
    libpcre2-dev \
    ca-certificates \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /tmp/build
RUN (curl -fsSL "https://ftpmirror.gnu.org/gnu/libredwg/libredwg-${LIBREDWG_VERSION}.tar.xz" -o libredwg.tar.xz \
      || curl -fsSL "https://ftp.gnu.org/gnu/libredwg/libredwg-${LIBREDWG_VERSION}.tar.xz" -o libredwg.tar.xz) \
  && tar -xJf libredwg.tar.xz \
  && cd "libredwg-${LIBREDWG_VERSION}" \
  && CFLAGS="-O1 -pipe" ./configure --prefix=/opt/libredwg --disable-bindings --disable-python --disable-werror --enable-static --disable-shared \
  && make -j"$(nproc)" -C src \
  && make -j"$(nproc)" -C programs \
  && make -C programs install \
  && (strip /opt/libredwg/bin/* 2>/dev/null || true) \
  && test -x /opt/libredwg/bin/dwg2dxf \
  && test -x /opt/libredwg/bin/dwg2SVG \
  && test -x /opt/libredwg/bin/dxf2dwg

# ── Stage 2: Runtime Container (Calibre + Inkscape + LibreDWG + ezdxf/matplotlib) ──
# Split into 3 compact layers so each registry blob commits fast on Cloudflare Containers
# without triggering `net/http: timeout awaiting response headers`.
FROM debian:bookworm-slim

ENV DEBIAN_FRONTEND=noninteractive \
    QT_QPA_PLATFORM=offscreen \
    MPLBACKEND=Agg \
    XDG_RUNTIME_DIR=/tmp/runtime-niche

# Layer 1a: Graphics, LLVM, ICU & Fonts base (keeps each registry blob < 85 MB)
RUN apt-get update && apt-get install -y --no-install-recommends \
    libgl1-mesa-dri \
    libllvm15 \
    libicu72 \
    fontconfig \
    fonts-dejavu-core \
    fonts-liberation2 \
    ca-certificates \
  && apt-get clean \
  && rm -rf /var/lib/apt/lists/* /var/cache/apt/archives/* /usr/share/doc/* /usr/share/man/* /usr/share/info/*

# Layer 1b: Qt6 & WebEngine runtime required by Calibre
RUN apt-get update && apt-get install -y --no-install-recommends \
    libqt6webenginecore6 \
    libqt6webengine6-data \
    libqt6widgets6 \
    libqt6printsupport6 \
    libqt6svg6 \
  && apt-get clean \
  && rm -rf /var/lib/apt/lists/* /var/cache/apt/archives/* /usr/share/doc/* /usr/share/man/* /usr/share/info/*

# Layer 1c: Calibre (Kindle & Legacy E-books)
RUN apt-get update && apt-get install -y --no-install-recommends \
    calibre \
  && apt-get clean \
  && rm -rf /var/lib/apt/lists/* /var/cache/apt/archives/* /usr/share/doc/* /usr/share/man/* /usr/share/info/*

# Layer 2: Inkscape (Proprietary Vectors), Runtime libs, Fonts & Node.js
RUN apt-get update && apt-get install -y --no-install-recommends \
    inkscape \
    libpcre2-8-0 \
    libpcre2-16-0 \
    fonts-liberation \
    fonts-dejavu-core \
    fonts-wqy-microhei \
    ca-certificates \
    nodejs \
  && apt-get clean \
  && rm -rf /var/lib/apt/lists/* /var/cache/apt/archives/* /usr/share/doc/* /usr/share/man/* /usr/share/info/* \
  && mkdir -p /tmp/runtime-niche

# Layer 3: Python CAD renderer (ezdxf + matplotlib wheels — avoids ~850 MB apt gcc/g++/Boost/SciPy bloat)
RUN apt-get update && apt-get install -y --no-install-recommends \
    python3 \
    python3-pip \
  && pip3 install --no-cache-dir --break-system-packages --prefer-binary matplotlib ezdxf \
  && apt-get purge -y --auto-remove python3-pip \
  && apt-get clean \
  && rm -rf /var/lib/apt/lists/* /var/cache/apt/archives/* /usr/share/doc/* /usr/share/man/* /usr/share/info/*

COPY --from=libredwg-builder /opt/libredwg/bin/ /usr/local/bin/

WORKDIR /app

# Python helper for crisp DXF -> SVG/PDF/PNG rendering via ezdxf + matplotlib (headless Agg)
RUN cat <<'EOF' > /app/render_dxf.py
import sys
import ezdxf
from ezdxf.addons.drawing import matplotlib as dxf_mpl

def main():
    if len(sys.argv) < 3:
        sys.stderr.write("Usage: render_dxf.py <input.dxf> <output.{svg|pdf|png|jpg}>\n")
        sys.exit(2)
    input_path = sys.argv[1]
    output_path = sys.argv[2]
    doc = ezdxf.readfile(input_path)
    msp = doc.modelspace()
    dxf_mpl.qsave(msp, output_path, dpi=200)

if __name__ == "__main__":
    main()
EOF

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

const PORT = Number(process.env.PORT || 8083);
const ALLOW_CF_INTERNAL = process.env.ALLOW_CF_INTERNAL_CONTAINER === '1';
const SHARED_SECRET = process.env.CONTAINER_SHARED_SECRET || process.env.MEDIA_WORKER_SECRET || '';
const MAX_BODY_BYTES = 48 * 1024 * 1024;
const STREAM_CHUNK_BYTES = 20 * 1024 * 1024;

const CAD_EXTS = new Set(['dwg', 'dxf', 'dgn']);
const NICHE_VECTOR_EXTS = new Set([
  'cdr', 'cdt', 'cmx', 'ccx', 'csl', 'des', 'wpg',
  'vsd', 'ai', 'ait', 'xd', 'fxg', 'cgm', 'emf', 'wmf', 'sk', 'sk1', 'svg', 'svgz',
]);
const NICHE_PUBLISHING_EXTS = new Set(['indd', 'indt', 'idml', 'fm', 'mif']);
const NICHE_EBOOK_EXTS = new Set([
  'azw', 'azw3', 'azw4', 'cbc', 'cbr', 'cbz', 'chm', 'epub', 'fb2',
  'htmlz', 'lit', 'lrf', 'mobi', 'oeb', 'pdb', 'pml', 'prc', 'rb', 'snb', 'tcr', 'txtz',
]);

function timingSafeEqualStr(a, b) {
  const ha = crypto.createHash('sha256').update(a).digest();
  const hb = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(ha, hb) && a.length === b.length;
}

function isAllowedR2PresignedUrl(raw) {
  if (!raw || typeof raw !== 'string') return false;
  try {
    const u = new URL(raw);
    if (u.protocol !== 'https:' || u.username || u.password) return false;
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

function runCmd(bin, args, timeoutMs = 180_000, maxBuffer = 32 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    execFile(bin, args, { timeout: timeoutMs, maxBuffer }, (err, stdout, stderr) => {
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
        container: 'niche-ebook-vector-cad',
        tier: 'tier4_specialized_niche',
        binaries: ['ebook-convert', 'inkscape', 'dwg2dxf', 'dwg2SVG', 'dxf2dwg', 'ezdxf'],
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
      res.end(JSON.stringify({ ok: false, error: status === 413 ? 'Payload exceeds 48 MB limit' : 'Invalid JSON body' }));
      return;
    }

    const workDir = await fs.mkdtemp(path.join(os.tmpdir(), 'vz-niche-'));
    try {
      const srcExt = String(payload.sourceFormat || '').toLowerCase().replace(/[^a-z0-9]/g, '');
      const dstExt = String(payload.targetFormat || 'pdf').toLowerCase().replace(/[^a-z0-9]/g, '') || 'pdf';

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

        if (srcExt === 'dwg') {
          if (dstExt === 'dxf') {
            await runCmd('dwg2dxf', ['-y', '-o', outputPath, inputPath]);
          } else if (dstExt === 'svg') {
            try {
              const svgOut = await runCmd('dwg2SVG', [inputPath]);
              await fs.writeFile(outputPath, svgOut, 'utf8');
            } catch {
              const tmpDxf = assertConfinedPath(workDir, path.join(workDir, 'intermediate.dxf'));
              await runCmd('dwg2dxf', ['-y', '-o', tmpDxf, inputPath]);
              await runCmd('python3', ['/app/render_dxf.py', tmpDxf, outputPath]);
            }
          } else {
            const tmpDxf = assertConfinedPath(workDir, path.join(workDir, 'intermediate.dxf'));
            await runCmd('dwg2dxf', ['-y', '-o', tmpDxf, inputPath]);
            await runCmd('python3', ['/app/render_dxf.py', tmpDxf, outputPath]);
          }
        } else if (CAD_EXTS.has(srcExt)) {
          if (dstExt === 'dwg') {
            await runCmd('dxf2dwg', ['-y', '-o', outputPath, inputPath]);
          } else {
            await runCmd('python3', ['/app/render_dxf.py', inputPath, outputPath]);
          }
        } else if (NICHE_VECTOR_EXTS.has(srcExt)) {
          const opts = payload.options && typeof payload.options === 'object' ? payload.options : {};
          const inkArgs = [inputPath, `--export-filename=${outputPath}`];
          if (['png', 'jpg', 'jpeg', 'webp'].includes(dstExt)) {
            const reqW = Number(opts.maxWidth);
            const reqH = Number(opts.maxHeight);
            if (Number.isFinite(reqW) && reqW >= 16 && reqW <= 12000) inkArgs.push(`--export-width=${Math.round(reqW)}`);
            if (Number.isFinite(reqH) && reqH >= 16 && reqH <= 12000) inkArgs.push(`--export-height=${Math.round(reqH)}`);
          }
          await runCmd('inkscape', inkArgs);
        } else if (NICHE_PUBLISHING_EXTS.has(srcExt)) {
          try {
            const opts = payload.options && typeof payload.options === 'object' ? payload.options : {};
            const inkArgs = [inputPath, `--export-filename=${outputPath}`];
            if (['png', 'jpg', 'jpeg', 'webp'].includes(dstExt)) {
              const reqW = Number(opts.maxWidth);
              const reqH = Number(opts.maxHeight);
              if (Number.isFinite(reqW) && reqW >= 16 && reqW <= 12000) inkArgs.push(`--export-width=${Math.round(reqW)}`);
              if (Number.isFinite(reqH) && reqH >= 16 && reqH <= 12000) inkArgs.push(`--export-height=${Math.round(reqH)}`);
            }
            await runCmd('inkscape', inkArgs);
          } catch {
            await runCmd('ebook-convert', [inputPath, outputPath]);
          }
        } else if (NICHE_EBOOK_EXTS.has(srcExt) || NICHE_EBOOK_EXTS.has(dstExt)) {
          const opts = payload.options && typeof payload.options === 'object' ? payload.options : {};
          const cleanStr = (v, m = 160) => typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, m) : '';
          const ebArgs = [inputPath, outputPath];
          const ebTitle = cleanStr(opts.ebookTitle);
          const ebAuthor = cleanStr(opts.ebookAuthor);
          const ebLang = cleanStr(opts.ebookLanguage, 16);
          const ebPublisher = cleanStr(opts.ebookPublisher, 160);
          const ebIsbn = cleanStr(opts.ebookIsbn, 32);
          const ebDesc = cleanStr(opts.ebookDescription, 400);
          if (ebTitle) ebArgs.push('--title', ebTitle);
          if (ebAuthor) ebArgs.push('--authors', ebAuthor);
          if (ebLang && /^[a-zA-Z]{2,3}(-[a-zA-Z]{2,4})?$/.test(ebLang)) ebArgs.push('--language', ebLang);
          if (ebPublisher) ebArgs.push('--publisher', ebPublisher);
          if (ebIsbn && /^[0-9Xx\- ]{8,24}$/.test(ebIsbn)) ebArgs.push('--isbn', ebIsbn);
          if (ebDesc) ebArgs.push('--comments', ebDesc);
          await runCmd('ebook-convert', ebArgs);
        } else {
          await runCmd('ebook-convert', [inputPath, outputPath]);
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
          tier: 'cf_niche_container',
          uploadedToR2,
          outputBytes,
          ...(outputBase64 ? { outputBase64 } : {}),
        })
      );
    } catch (err) {
      if (res.headersSent) {
        res.destroy(err instanceof Error ? err : new Error('Specialized niche container stream error'));
      } else {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: err instanceof Error ? err.message : 'Specialized niche container error' }));
      }
    } finally {
      await fs.rm(workDir, { recursive: true, force: true });
    }
    return;
  }

  res.writeHead(404);
  res.end('Not Found');
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`[VZ Specialized Niche Container: Calibre/Inkscape/LibreDWG/ezdxf] listening on :${PORT}`);
});
EOF

EXPOSE 8083
CMD ["node", "/app/server.mjs"]
