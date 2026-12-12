# ==============================================================================
# VZ Convert (convert.vz.gay) — Container 1: Office, Slides, OCR & E-book Engine
# Slimmed (<1.2 GB unpacked) to fit Cloudflare Containers `basic` 2000 MB image
# limit and speed up Docker builds:
#   - Documents (23): LibreOffice Writer/Draw (nogui), Pandoc (EPUB/FB2/RST/TeX/MD),
#     DjVuLibre (.djvu), Poppler + Ghostscript (.pdf/.ps), Tesseract OCR
#     (ind/eng/jpn/ara/chi_sim) + OCRmyPDF, libchm-bin (.chm)
#   - Spreadsheets (12): LibreOffice Calc (.xls/.xlsx/.xlsm/.ods/.sdc/.et/.numbers)
#   - Presentations / Slides (11): LibreOffice Impress (.ppt/.pptx/.odp/.key/.dps/.sda)
# ==============================================================================
FROM debian:bookworm-slim

ENV DEBIAN_FRONTEND=noninteractive
# Layer 1: LibreOffice core runtime & fonts (< 95 MB compressed)
RUN apt-get update && apt-get install -y --no-install-recommends \
    libreoffice-core-nogui \
    libreoffice-common \
    fonts-liberation \
    fonts-crosextra-carlito \
    fonts-dejavu-core \
    fonts-wqy-microhei \
    ca-certificates \
  && apt-get clean \
  && rm -rf /var/lib/apt/lists/* /var/cache/apt/archives/* /usr/share/doc/* /usr/share/man/* /usr/share/info/* /usr/share/libreoffice/help/*

# Layer 2: LibreOffice Writer/Calc/Impress/Draw + Pandoc (< 60 MB compressed)
RUN apt-get update && apt-get install -y --no-install-recommends \
    libreoffice-writer-nogui \
    libreoffice-calc-nogui \
    libreoffice-impress-nogui \
    libreoffice-draw-nogui \
    pandoc \
  && apt-get clean \
  && rm -rf /var/lib/apt/lists/* /var/cache/apt/archives/* /usr/share/doc/* /usr/share/man/* /usr/share/info/* /usr/share/libreoffice/help/*

# Layer 3: OCR (Tesseract 5 langs + OCRmyPDF), PDF/Ghostscript/qpdf, DjVu, CHM & Node.js (< 85 MB compressed)
RUN apt-get update && apt-get install -y --no-install-recommends \
    poppler-utils \
    ghostscript \
    qpdf \
    djvulibre-bin \
    tesseract-ocr \
    tesseract-ocr-ind \
    tesseract-ocr-eng \
    tesseract-ocr-jpn \
    tesseract-ocr-ara \
    tesseract-ocr-chi-sim \
    ocrmypdf \
    libchm-bin \
    nodejs \
  && apt-get clean \
  && rm -rf /var/lib/apt/lists/* /var/cache/apt/archives/* /usr/share/doc/* /usr/share/man/* /usr/share/info/*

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

const PORT = Number(process.env.PORT || 8080);
const ALLOW_CF_INTERNAL = process.env.ALLOW_CF_INTERNAL_CONTAINER === '1';
const SHARED_SECRET = process.env.CONTAINER_SHARED_SECRET || process.env.MEDIA_WORKER_SECRET || '';
const MAX_BODY_BYTES = 96 * 1024 * 1024;
const STREAM_CHUNK_BYTES = 20 * 1024 * 1024;

const PANDOC_EXTS = new Set(['rst', 'tex', 'md', 'epub', 'fb2', 'org']);
const PANDOC_OFFICE_TO_EBOOK_INPUTS = new Set(['docx', 'odt', 'html', 'htm', 'rtf', 'txt', 'md', 'rst', 'tex', 'epub', 'fb2', 'org']);
const PANDOC_ONLY_TARGETS = new Set(['epub', 'fb2', 'rst', 'tex', 'md']);
const PANDOC_TARGETS = new Set(['docx', 'odt', 'rtf', 'html', 'rst', 'tex', 'epub', 'fb2', 'md', 'txt']);
const ALLOWED_OCR_LANGS = new Set(['ind+eng', 'ind', 'eng', 'jpn', 'ara', 'chi_sim']);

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
        container: 'office-ocr-ebook',
        binaries: [
          'soffice',
          'pandoc',
          'pdftotext',
          'gs',
          'qpdf',
          'ddjvu',
          'djvutxt',
          'tesseract',
          'ocrmypdf',
        ],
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

    const workDir = await fs.mkdtemp(path.join(os.tmpdir(), 'vz-office-'));
    try {
      const srcExt = String(payload.sourceFormat || '').toLowerCase().replace(/[^a-z0-9]/g, '');
      const dstExt = String(payload.targetFormat || 'pdf').toLowerCase().replace(/[^a-z0-9]/g, '') || 'pdf';
      const ocrEnabled = Boolean(payload.ocrEnabled);
      const ocrLang = ALLOWED_OCR_LANGS.has(payload.ocrLanguage) ? payload.ocrLanguage : 'ind+eng';

      let uploadedToR2 = false;
      let outputBase64 = null;
      let outputBytes = 0;

      const resolvedInputUrl = payload.inputStreamUrl || payload.presignedInputUrl;
      const resolvedOutputUrl = payload.outputStreamUrl || payload.presignedOutputUrl;

      if ((payload.base64Input || resolvedInputUrl) && payload.inputFileName) {
        const safeName = (path.basename(String(payload.inputFileName)).replace(/[^a-zA-Z0-9._-]/g, '_') || 'input.bin').replace(/^\.+/, '');
        const inputPath = assertConfinedPath(workDir, path.join(workDir, safeName));
        const outputBase = assertConfinedPath(workDir, path.join(workDir, 'output'));
        let expectedOutputPath = assertConfinedPath(workDir, `${outputBase}.${dstExt}`);

        if (resolvedInputUrl && !payload.base64Input) {
          await downloadInputStreamToFile(resolvedInputUrl, inputPath);
        } else if (payload.base64Input) {
          await fs.writeFile(inputPath, Buffer.from(String(payload.base64Input), 'base64'));
        } else if (resolvedInputUrl) {
          await downloadInputStreamToFile(resolvedInputUrl, inputPath);
        }

        const opts = payload.options && typeof payload.options === 'object' ? payload.options : {};
        const cleanArgStr = (v, max = 180) =>
          typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max) : '';
        const buildPandocMetaArgs = () => {
          const mArgs = [];
          const pTitle = cleanArgStr(opts.ebookTitle || opts.docTitle || opts.pdfTitle);
          const pAuthor = cleanArgStr(opts.ebookAuthor || opts.docAuthor || opts.pdfAuthor);
          const pSubject = cleanArgStr(opts.docSubject || opts.pdfSubject, 200);
          const pKeywords = cleanArgStr(opts.docKeywords || opts.pdfKeywords, 240);
          const pLang = cleanArgStr(opts.ebookLanguage, 16);
          const pPub = cleanArgStr(opts.ebookPublisher, 160);
          const pDesc = cleanArgStr(opts.ebookDescription || opts.docDescription, 320);
          if (pTitle) mArgs.push('-M', `title=${pTitle}`);
          if (pAuthor) mArgs.push('-M', `author=${pAuthor}`);
          if (pSubject) mArgs.push('-M', `subject=${pSubject}`);
          if (pKeywords) mArgs.push('-M', `keywords=${pKeywords}`);
          if (pLang && /^[a-zA-Z]{2,3}(-[a-zA-Z]{2,4})?$/.test(pLang)) mArgs.push('-M', `lang=${pLang}`);
          if (pPub) mArgs.push('-M', `publisher=${pPub}`);
          if (pDesc) mArgs.push('-M', `description=${pDesc}`);
          return mArgs;
        };

        if (srcExt === 'djvu') {
          if (dstExt === 'txt') {
            expectedOutputPath = assertConfinedPath(workDir, `${outputBase}.txt`);
            await runCmd('djvutxt', [inputPath, expectedOutputPath]);
          } else {
            expectedOutputPath = assertConfinedPath(workDir, `${outputBase}.pdf`);
            await runCmd('ddjvu', ['-format=pdf', inputPath, expectedOutputPath]);
          }
        } else if (
          (PANDOC_EXTS.has(srcExt) && PANDOC_TARGETS.has(dstExt)) ||
          (PANDOC_OFFICE_TO_EBOOK_INPUTS.has(srcExt) && PANDOC_ONLY_TARGETS.has(dstExt))
        ) {
          await runCmd('pandoc', [inputPath, ...buildPandocMetaArgs(), '-o', expectedOutputPath]);
        } else if (PANDOC_EXTS.has(srcExt) && dstExt === 'pdf') {
          const tmpHtml = assertConfinedPath(workDir, `${outputBase}.html`);
          await runCmd('pandoc', [inputPath, ...buildPandocMetaArgs(), '-o', tmpHtml]);
          await runCmd('soffice', ['--headless', '--convert-to', 'pdf', '--outdir', workDir, tmpHtml]);
          expectedOutputPath = assertConfinedPath(workDir, `${outputBase}.pdf`);
        } else if (ocrEnabled && srcExt === 'pdf' && dstExt === 'pdf') {
          expectedOutputPath = assertConfinedPath(workDir, `${outputBase}.pdf`);
          const ocrSubMode = opts.ocrPdfSubMode === 'reflowed_clean' ? 'reflowed_clean' : 'dual_layer';
          if (ocrSubMode === 'reflowed_clean') {
            const tmpOcrPdf = assertConfinedPath(workDir, path.join(workDir, 'ocr-dual-temp.pdf'));
            const tmpTxt = assertConfinedPath(workDir, path.join(workDir, 'ocr-reflow.txt'));
            const tmpHtml = assertConfinedPath(workDir, path.join(workDir, 'ocr-reflow.html'));
            await runCmd('ocrmypdf', ['-l', ocrLang, '--skip-text', '--deskew', inputPath, tmpOcrPdf]);
            await runCmd('pdftotext', ['-layout', tmpOcrPdf, tmpTxt]);
            await runCmd('pandoc', [tmpTxt, '-f', 'plain', '-t', 'html5', '--standalone', ...buildPandocMetaArgs(), '-o', tmpHtml]);
            await runCmd('soffice', ['--headless', '--convert-to', 'pdf', '--outdir', workDir, tmpHtml]);
            expectedOutputPath = assertConfinedPath(workDir, path.join(workDir, 'ocr-reflow.pdf'));
          } else {
            await runCmd('ocrmypdf', ['-l', ocrLang, '--skip-text', '--deskew', '--output-type', 'pdf', inputPath, expectedOutputPath]);
          }
        } else if (ocrEnabled && srcExt === 'pdf' && (dstExt === 'txt' || dstExt === 'md')) {
          const ocrPdf = assertConfinedPath(workDir, path.join(workDir, 'ocr-temp.pdf'));
          expectedOutputPath = assertConfinedPath(workDir, `${outputBase}.${dstExt}`);
          await runCmd('ocrmypdf', ['-l', ocrLang, '--skip-text', inputPath, ocrPdf]);
          await runCmd('pdftotext', [ocrPdf, expectedOutputPath]);
        } else if (srcExt === 'pdf' && dstExt === 'pdf') {
          expectedOutputPath = assertConfinedPath(workDir, `${outputBase}.pdf`);
          await fs.copyFile(inputPath, expectedOutputPath);
        } else {
          await runCmd('soffice', ['--headless', '--convert-to', dstExt, '--outdir', workDir, inputPath]);
          const baseStem = safeName.replace(/\.[^.]+$/, '') || 'output';
          expectedOutputPath = assertConfinedPath(workDir, path.join(workDir, `${baseStem}.${dstExt}`));
        }

        // Apply allowlisted PDF post-processing (Unlock, Ghostscript Compression/Resize/Metadata, qpdf Lock/Permissions)
        if (dstExt === 'pdf') {
          const cleanPdfStr = (v, max = 180) =>
            typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f()\\]/g, ' ').trim().slice(0, max) : '';

          // 0. Repair PDF XRef/Catalog if requested
          if (opts.pdfRepair === true) {
            const repairedPath = assertConfinedPath(workDir, path.join(workDir, 'repaired.pdf'));
            try {
              await runCmd('qpdf', ['--warning-exit-0', expectedOutputPath, repairedPath]);
              expectedOutputPath = repairedPath;
            } catch {
              // Fallback to Ghostscript rewrite if qpdf fails on severely broken PDF
              const gsRepaired = assertConfinedPath(workDir, path.join(workDir, 'gs-repaired.pdf'));
              await runCmd('gs', ['-o', gsRepaired, '-sDEVICE=pdfwrite', '-dPDFSETTINGS=/prepress', expectedOutputPath]);
              expectedOutputPath = gsRepaired;
            }
          }

          // 1. Unlock PDF if unlock password provided
          const unlockPw = typeof opts.pdfUnlockPassword === 'string' ? opts.pdfUnlockPassword.replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 64) : '';
          if (unlockPw) {
            const decryptedPath = assertConfinedPath(workDir, path.join(workDir, 'unlocked.pdf'));
            await runCmd('qpdf', [`--password=${unlockPw}`, '--decrypt', expectedOutputPath, decryptedPath]);
            expectedOutputPath = decryptedPath;
          }

          // 2. Ghostscript compression / standard or custom page size (mm/cm/in/ft) / classic PDF metadata pdfmark / PDF/A-2b
          const ALLOWED_COMP = new Set(['screen', 'ebook', 'printer', 'prepress']);
          const PAGE_PT = {
            A4: [595, 842],
            Letter: [612, 792],
            Legal: [612, 1008],
            A3: [842, 1191],
            A5: [420, 595],
            F4: [612, 936],
          };
          const compPreset = typeof opts.pdfCompression === 'string' && ALLOWED_COMP.has(opts.pdfCompression) ? opts.pdfCompression : null;
          let pageDim = typeof opts.pageSize === 'string' && PAGE_PT[opts.pageSize] ? PAGE_PT[opts.pageSize] : null;
          if (opts.pageSize === 'custom') {
            const cw = Number(opts.pdfCustomWidth);
            const ch = Number(opts.pdfCustomHeight);
            const u = opts.pdfCustomUnit;
            const factor = u === 'cm' ? 72 / 2.54 : u === 'in' ? 72 : u === 'ft' ? 864 : 72 / 25.4;
            if (Number.isFinite(cw) && cw > 0 && Number.isFinite(ch) && ch > 0) {
              const wPt = Math.max(36, Math.min(14400, Math.round(cw * factor)));
              const hPt = Math.max(36, Math.min(14400, Math.round(ch * factor)));
              pageDim = [wPt, hPt];
            }
          }
          const pdfMetaPairs = [
            ['Title', cleanPdfStr(opts.pdfTitle || opts.docTitle)],
            ['Author', cleanPdfStr(opts.pdfAuthor || opts.docAuthor)],
            ['Subject', cleanPdfStr(opts.pdfSubject || opts.docSubject, 200)],
            ['Keywords', cleanPdfStr(opts.pdfKeywords || opts.docKeywords, 240)],
            ['Creator', cleanPdfStr(opts.pdfCreator, 120)],
            ['Producer', cleanPdfStr(opts.pdfProducer, 120)],
          ].filter(([, val]) => Boolean(val));
          const isPdfA2b = opts.pdfConformance === 'pdfa-2b';

          if (compPreset || pageDim || pdfMetaPairs.length > 0 || isPdfA2b) {
            const gsOut = assertConfinedPath(workDir, path.join(workDir, 'gs-processed.pdf'));
            const gsArgs = [
              '-sDEVICE=pdfwrite',
              ...(isPdfA2b
                ? ['-dPDFA=2', '-sColorConversionStrategy=RGB', '-dPDFACompatibilityPolicy=1']
                : ['-dCompatibilityLevel=1.5']),
              '-dNOPAUSE',
              '-dQUIET',
              '-dBATCH',
              `-sOutputFile=${gsOut}`,
            ];
            if (compPreset) gsArgs.push(`-dPDFSETTINGS=/${compPreset}`);
            if (pageDim) {
              const isLandscape = opts.pageOrientation === 'landscape';
              const isPortrait = opts.pageOrientation === 'portrait';
              let w = pageDim[0];
              let h = pageDim[1];
              if (isLandscape && w < h) [w, h] = [h, w];
              else if (isPortrait && w > h) [w, h] = [h, w];
              gsArgs.push('-dFIXEDMEDIA', '-dPDFFitPage', `-dDEVICEWIDTHPOINTS=${w}`, `-dDEVICEHEIGHTPOINTS=${h}`);
            }
            gsArgs.push(expectedOutputPath);
            if (pdfMetaPairs.length > 0) {
              const markPath = assertConfinedPath(workDir, path.join(workDir, 'pdfmeta.ps'));
              const lines = pdfMetaPairs.map(([k, v]) => `/${k} (${v})`).join('\n');
              await fs.writeFile(markPath, `[\n${lines}\n/DOCINFO pdfmark\n`, 'utf8');
              gsArgs.push(markPath);
            }
            await runCmd('gs', gsArgs);
            expectedOutputPath = gsOut;
          }

          // 3. qpdf AES-256 Encryption & Permission Locks (Open/Owner Password, Print/Modify/Copy/Lock All, OCR Copy-Protection PIN)
          const userPw = typeof opts.pdfUserPassword === 'string' ? opts.pdfUserPassword.replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 64) : '';
          const ocrCopyPin = typeof opts.ocrCopyProtectionPin === 'string' ? opts.ocrCopyProtectionPin.replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 64) : '';
          const ownerPw = (typeof opts.pdfOwnerPassword === 'string' ? opts.pdfOwnerPassword.replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 64) : '') || ocrCopyPin;
          const denyCopy = opts.pdfAllowCopy === false || Boolean(ocrCopyPin);
          const hasLockFlags = opts.pdfLockAll === true || opts.pdfAllowPrint === false || opts.pdfAllowModify === false || denyCopy;
          if (userPw || ownerPw || hasLockFlags) {
            const encOut = assertConfinedPath(workDir, path.join(workDir, 'protected.pdf'));
            const effectiveOwner = ownerPw || userPw || crypto.randomBytes(12).toString('hex');
            const lockAll = opts.pdfLockAll === true;
            const allowPrint = lockAll ? 'none' : (opts.pdfAllowPrint === false ? 'none' : 'full');
            const allowModify = lockAll ? 'none' : (opts.pdfAllowModify === false ? 'none' : 'all');
            const allowExtract = lockAll || denyCopy ? 'n' : 'y';
            await runCmd('qpdf', [
              '--encrypt', userPw, effectiveOwner, '256',
              `--print=${allowPrint}`,
              `--modify=${allowModify}`,
              `--extract=${allowExtract}`,
              '--',
              expectedOutputPath,
              encOut,
            ]);
            expectedOutputPath = encOut;
          }
        }

        const stat = await fs.stat(expectedOutputPath);
        outputBytes = stat.size;
        if (isInternalCf && Boolean(payload.directStreamResponse)) {
          res.writeHead(200, {
            'Content-Type': 'application/octet-stream',
            'Content-Length': String(outputBytes),
            'X-VZ-Direct-Stream': '1',
            'X-VZ-Output-Bytes': String(outputBytes),
            'X-VZ-Job-Id': String(payload.jobId || ''),
          });
          await pipeline(createReadStream(expectedOutputPath), res);
          return;
        }
        if (resolvedOutputUrl) {
          await uploadOutputFileToR2Stream(resolvedOutputUrl, expectedOutputPath, outputBytes);
          uploadedToR2 = true;
        } else {
          const outBuf = await fs.readFile(expectedOutputPath);
          outputBase64 = outBuf.toString('base64');
        }
      }

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          ok: true,
          jobId: payload.jobId,
          status: 'completed',
          ocrEnabled,
          ocrLang,
          uploadedToR2,
          outputBytes,
          ...(outputBase64 ? { outputBase64 } : {}),
        })
      );
    } catch (err) {
      if (res.headersSent) {
        res.destroy(err instanceof Error ? err : new Error('Container stream error'));
      } else {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: err instanceof Error ? err.message : 'Container error' }));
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
  console.log(`[VZ Office/OCR/E-book Container] listening on :${PORT}`);
});
EOF

EXPOSE 8080
CMD ["node", "/app/server.mjs"]
