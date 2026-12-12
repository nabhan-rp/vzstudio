import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ALL_FORMATS,
  FORMAT_CATEGORIES,
  getSupportedTargets,
} from '../data/formats';
import {
  BLOCKED_MALICIOUS_INPUT_EXTENSIONS,
  VZ_DESK_17_APP_SUBDOMAINS,
  createQuotaAndMagicByteGuardedStream,
  evaluateVzDeskShareDlpPolicy,
  getSupportedInputFormatCatalog,
  inspectMagicBytesForMaliciousPayload,
  isSupportedInputFormatExtension,
  isSupportedOutputFormatExtension,
  normalizeUrlConversionItems,
  openGuardedRemoteUrlStream,
  parseAndValidateUrlBatch,
  pickSmartDefaultTarget,
  probeRemoteUrlMetadata,
  resolveCloudProviderUrl,
  serializeVzDeskDocumentToPackage,
  sniffExtensionFromMagicBytes,
  validateConversionPairForUrl,
  validateInputFormatExtension,
  validatePublicRemoteFetchUrl,
} from './remoteUrlIngestion';

test('1. Authoritative 286-Format Input Truth Table (supportsInput: true) across all 12 categories', () => {
  const catalog = getSupportedInputFormatCatalog();
  assert.equal(ALL_FORMATS.length, 286, 'Total catalog must contain exactly 286 official formats');
  assert.equal(catalog.totalSupportedInputs, 286, 'All 286 registered formats support input ingestion');
  assert.equal(
    catalog.totalSupportedOutputs,
    ALL_FORMATS.filter((f) => f.supportsOutput === true).length,
    '267 formats support output (input-only formats like .rar, .cbr, and camera RAW are excluded from output)'
  );
  assert.equal(FORMAT_CATEGORIES.length, 12, 'Must cover all 12 format categories');

  for (const cat of FORMAT_CATEGORIES) {
    const inCategory = catalog.byCategory[cat.id];
    assert.ok(Array.isArray(inCategory) && inCategory.length > 0, `Category ${cat.id} must have formats`);
    for (const ext of inCategory) {
      assert.equal(isSupportedInputFormatExtension(ext), true, `Extension .${ext} must be valid input`);
      const fileCheck = validateInputFormatExtension(`sample-berkas.${ext}`);
      assert.equal(fileCheck.allowed, true, `sample-berkas.${ext} must pass input validation`);
      assert.equal(fileCheck.normalizedExt, ext);
    }
  }

  // Compound archive extensions (.tar.gz, .tar.zst, .tar.bz2, .tar.xz, .tar.lz4)
  for (const compound of ['tar.gz', 'tar.zst', 'tar.bz2', 'tar.xz', 'tar.lz4']) {
    const check = validateInputFormatExtension(`backup-paket.${compound}`);
    assert.equal(check.allowed, true, `Compound extension .${compound} must be recognized`);
    assert.equal(check.normalizedExt, compound);
  }

  // .rar and .cbr are input-only (extraction supported, creation disallowed)
  assert.equal(isSupportedInputFormatExtension('rar'), true);
  assert.equal(isSupportedOutputFormatExtension('rar'), false);
  assert.equal(isSupportedInputFormatExtension('cbr'), true);
  assert.equal(isSupportedOutputFormatExtension('cbr'), false);
});

test('2. Exhaustive Bidirectional Format Conversion Matrix N <-> M (Dari -> Ke & Ke -> Dari across all 286 formats)', () => {
  let totalForwardPairsChecked = 0;
  let totalBidirectionalSymmetricPairs = 0;

  for (const sourceSpec of ALL_FORMATS) {
    const srcExt = sourceSpec.ext;
    const targets = getSupportedTargets(srcExt);
    assert.ok(
      targets.length > 0,
      `Every input format (.${srcExt} in ${sourceSpec.category}) must have >= 1 supported target`
    );

    for (const tgtExt of targets) {
      // Target must never be an input-only format like .rar or .cbr
      assert.equal(
        isSupportedOutputFormatExtension(tgtExt),
        true,
        `Target .${tgtExt} for source .${srcExt} must have supportsOutput === true`
      );

      const pairCheck = validateConversionPairForUrl(srcExt, tgtExt);
      assert.equal(
        pairCheck.forwardAllowed,
        true,
        `Forward conversion (${srcExt} -> ${tgtExt}) must be allowed`
      );
      assert.ok(
        pairCheck.forwardTier === 'browser_edge' ||
          pairCheck.forwardTier === 'cf_worker' ||
          pairCheck.forwardTier === 'cf_container' ||
          pairCheck.forwardTier === 'cf_niche_container' ||
          pairCheck.forwardTier === 'azure_media_worker',
        `Forward tier for (${srcExt} -> ${tgtExt}) must be valid (got ${pairCheck.forwardTier})`
      );
      totalForwardPairsChecked += 1;

      // Check reverse direction (Ke -> Dari: tgtExt -> srcExt)
      const reverseTargets = getSupportedTargets(tgtExt);
      const expectedReverseAllowed =
        isSupportedInputFormatExtension(tgtExt) &&
        isSupportedOutputFormatExtension(srcExt) &&
        reverseTargets.includes(srcExt);

      assert.equal(
        pairCheck.reverseAllowed,
        expectedReverseAllowed,
        `Reverse conversion check (${tgtExt} -> ${srcExt}) must match truth table`
      );
      if (pairCheck.reverseAllowed) {
        totalBidirectionalSymmetricPairs += 1;
      }
    }

    // Verify input-only formats (.rar, .cbr) are rejected as target (Ke) from any source (Dari)
    const toRar = validateConversionPairForUrl(srcExt, 'rar');
    assert.equal(toRar.forwardAllowed, false, `Conversion ${srcExt} -> rar must be rejected (input-only)`);
  }

  assert.ok(
    totalForwardPairsChecked > 4000,
    `Expected > 4,000 valid forward N->M pairs across 286 formats, checked ${totalForwardPairsChecked}`
  );
  assert.ok(
    totalBidirectionalSymmetricPairs >= 1346,
    `Expected >= 1,346 symmetric bidirectional N<->M pairs, verified ${totalBidirectionalSymmetricPairs}`
  );
});

test('3. Blocked Malicious Input Extensions Firewall against all 286 formats', () => {
  assert.ok(BLOCKED_MALICIOUS_INPUT_EXTENSIONS.size >= 30);

  for (const blockedExt of BLOCKED_MALICIOUS_INPUT_EXTENSIONS) {
    assert.equal(
      isSupportedInputFormatExtension(blockedExt),
      false,
      `Blocked extension .${blockedExt} must never appear in supported input truth table`
    );
    const inputCheck = validateInputFormatExtension(`payload-jahat.${blockedExt}`);
    assert.equal(inputCheck.allowed, false, `payload-jahat.${blockedExt} must be blocked`);
    assert.equal(inputCheck.isBlockedExecutableOrScript, true);

    // Also test double-extension disguise (e.g. dokumen.pdf.exe, invoice.docx.php)
    const doubleExtCheck = validateInputFormatExtension(`dokumen-resmi.pdf.${blockedExt}`);
    assert.equal(
      doubleExtCheck.allowed,
      false,
      `Double-extension disguise dokumen-resmi.pdf.${blockedExt} must be blocked`
    );
    assert.equal(doubleExtCheck.isBlockedExecutableOrScript, true);

    // Must fail both forward (blocked -> pdf) and reverse (pdf -> blocked)
    const pairCheck = validateConversionPairForUrl(blockedExt, 'pdf');
    assert.equal(pairCheck.forwardAllowed, false);
    assert.equal(pairCheck.reverseAllowed, false);
  }
});

test('4. Exhaustive Boolean Logic Truth Table 2^4 = 16 Combinations for VZ Desk 4-Matrix DLP across all 17 Subdomains', () => {
  assert.equal(VZ_DESK_17_APP_SUBDOMAINS.length, 17, 'Must have all 17 VZ Desk app subdomains');

  // Generate all 2^4 = 16 truth table rows for (allowDownload, allowCopy, allowShortcut, allowPrint)
  const truthTableStates: Array<{
    p1Download: boolean;
    p2Copy: boolean;
    p3Shortcut: boolean;
    p4Print: boolean;
  }> = [];

  for (let mask = 0; mask < 16; mask += 1) {
    truthTableStates.push({
      p1Download: Boolean(mask & 0b1000),
      p2Copy: Boolean(mask & 0b0100),
      p3Shortcut: Boolean(mask & 0b0010),
      p4Print: Boolean(mask & 0b0001),
    });
  }
  assert.equal(truthTableStates.length, 16);

  let allowedCount = 0;
  let blockedCount = 0;

  for (const state of truthTableStates) {
    const result = evaluateVzDeskShareDlpPolicy({
      title: 'Dokumen Rahasia VZ Desk',
      permissions: {
        allowDownload: state.p1Download,
        allowCopy: state.p2Copy,
        allowShortcut: state.p3Shortcut,
        allowPrint: state.p4Print,
      },
    });

    const expectedAllowed =
      state.p1Download && state.p2Copy && state.p3Shortcut && state.p4Print;

    assert.equal(
      result.allowed,
      expectedAllowed,
      `DLP state (${state.p1Download}, ${state.p2Copy}, ${state.p3Shortcut}, ${state.p4Print}) must yield allowed=${expectedAllowed}`
    );
    assert.deepEqual(result.matrix, {
      allowDownload: state.p1Download,
      allowCopy: state.p2Copy,
      allowShortcut: state.p3Shortcut,
      allowPrint: state.p4Print,
    });

    const expectedFalseCount =
      (state.p1Download ? 0 : 1) +
      (state.p2Copy ? 0 : 1) +
      (state.p3Shortcut ? 0 : 1) +
      (state.p4Print ? 0 : 1);

    assert.equal(
      result.blockedPermissions.length,
      expectedFalseCount,
      `blockedPermissions count must match number of false dimensions (${expectedFalseCount})`
    );

    if (expectedAllowed) {
      allowedCount += 1;
    } else {
      blockedCount += 1;
      assert.ok(result.reasonId && result.reasonId.includes('VZ Desk'));
      assert.ok(result.reasonEn && result.reasonEn.includes('VZ Desk'));
    }
  }

  // Exact combinatorial counts: 1 allowed (1,1,1,1) and 15 rejected (4 single-false + 6 double-false + 4 triple-false + 1 all-false)
  assert.equal(allowedCount, 1);
  assert.equal(blockedCount, 15);

  // Verify across all 17 VZ Desk subdomains + desk.vz.gay + view.vz.gay (19 hosts x 16 states = 304 combinations)
  let totalSubdomainDlpChecks = 0;
  const hosts = [
    'desk.vz.gay',
    'view.vz.gay',
    ...VZ_DESK_17_APP_SUBDOMAINS.map((sub) => sub.host),
  ];
  for (const host of hosts) {
    const sharePath = host === 'view.vz.gay' ? '/p/dokumen-uji-123' : '/s/dokumen-uji-123';
    const resolved = resolveCloudProviderUrl(`https://${host}${sharePath}`);
    assert.equal(resolved.provider, 'vz_desk', `Host ${host} must resolve to vz_desk provider`);
    assert.equal(resolved.vzDeskInfo?.slug, 'dokumen-uji-123');
    assert.ok(
      resolved.inferredExtension && isSupportedInputFormatExtension(resolved.inferredExtension)
    );

    for (const state of truthTableStates) {
      const dlp = evaluateVzDeskShareDlpPolicy({
        appSubdomain: resolved.vzDeskInfo?.hostSpec.subdomainPrefix || 'docs',
        allowDownload: state.p1Download,
        allowCopy: state.p2Copy,
        allowShortcut: state.p3Shortcut,
        allowPrint: state.p4Print,
      });
      const expected = state.p1Download && state.p2Copy && state.p3Shortcut && state.p4Print;
      assert.equal(dlp.allowed, expected);
      totalSubdomainDlpChecks += 1;
    }
  }
  assert.equal(totalSubdomainDlpChecks, 19 * 16);

  // Additional VZ Desk anti-copy / takedown / personal key flags
  assert.equal(
    evaluateVzDeskShareDlpPolicy({
      allowDownload: true,
      allowCopy: true,
      allowShortcut: true,
      allowPrint: true,
      antiCopyLock: true,
    }).allowed,
    false,
    'antiCopyLock: true must block conversion'
  );
  assert.equal(
    evaluateVzDeskShareDlpPolicy({
      allowDownload: true,
      allowCopy: true,
      allowShortcut: true,
      allowPrint: true,
      personalKeyRequired: true,
    }).allowed,
    false,
    'personalKeyRequired: true must block conversion'
  );
  assert.equal(
    evaluateVzDeskShareDlpPolicy({
      allowDownload: true,
      allowCopy: true,
      allowShortcut: true,
      allowPrint: true,
      takenDown: true,
    }).allowed,
    false,
    'takenDown: true must block conversion'
  );
});

test('5. Magic-Byte Disguised Payload Firewall across representative format extensions', () => {
  const representativeExtensions = [
    'pdf',
    'docx',
    'xlsx',
    'pptx',
    'png',
    'jpg',
    'webp',
    'mp4',
    'mp3',
    'zip',
    '7z',
    'vzdoc',
    'vzsheet',
  ];

  const maliciousPayloads: Array<{ name: string; bytes: Uint8Array }> = [
    {
      name: 'Windows PE/EXE (MZ)',
      bytes: new Uint8Array([0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00, 0x00, 0x00]),
    },
    {
      name: 'Linux ELF Binary (\\x7fELF)',
      bytes: new Uint8Array([0x7f, 0x45, 0x4c, 0x46, 0x02, 0x01, 0x01, 0x00]),
    },
    {
      name: 'macOS Mach-O 64-bit Binary',
      bytes: new Uint8Array([0xcf, 0xfa, 0xed, 0xfe, 0x07, 0x00, 0x00, 0x01]),
    },
    {
      name: 'Unix Shell Script Shebang (#!/bin/sh)',
      bytes: new TextEncoder().encode('#!/bin/sh\nrm -rf /\n'),
    },
    {
      name: 'Server-Side PHP Script (<?php)',
      bytes: new TextEncoder().encode('<?php system($_GET["cmd"]); ?>'),
    },
    {
      name: 'HTML Login Page Masquerading as Binary File',
      bytes: new TextEncoder().encode('<!DOCTYPE html><html><head><title>Login Required</title></head></html>'),
    },
  ];

  for (const ext of representativeExtensions) {
    for (const payload of maliciousPayloads) {
      const check = inspectMagicBytesForMaliciousPayload(payload.bytes, ext);
      assert.equal(
        check.safe,
        false,
        `${payload.name} disguised as .${ext} must be rejected by magic-byte inspection`
      );
    }
  }

  // TypeScript source code disguised as .ts (MPEG-TS video) must be rejected, while real MPEG-TS (0x47 sync byte) is allowed
  const fakeTsCode = new TextEncoder().encode("import { exec } from 'node:child_process';\nexport const run = () => {};");
  assert.equal(inspectMagicBytesForMaliciousPayload(fakeTsCode, 'ts').safe, false);

  const realMpegTs = new Uint8Array(200);
  realMpegTs[0] = 0x47;
  realMpegTs[188] = 0x47;
  assert.equal(inspectMagicBytesForMaliciousPayload(realMpegTs, 'ts').safe, true);

  // Legitimate PDF, PNG, and HTML (when expectedExt === 'html') must pass
  const validPdf = new TextEncoder().encode('%PDF-1.7\n1 0 obj\n<< /Type /Catalog >>\nendobj');
  assert.equal(inspectMagicBytesForMaliciousPayload(validPdf, 'pdf').safe, true);

  const validHtmlForHtmlExt = new TextEncoder().encode('<!DOCTYPE html><html><body><h1>Laporan Resmi</h1></body></html>');
  assert.equal(inspectMagicBytesForMaliciousPayload(validHtmlForHtmlExt, 'html').safe, true);
});

test('6. Multi-Cloud Provider Auto-Resolver Matrix (16+ Ecosystem & Cloud Providers)', () => {
  // 1. VZ Files (files.vz.gay/?f=$hash, /f/$hash, /api/assets/$key)
  const vzFileQuery = resolveCloudProviderUrl('https://files.vz.gay/?f=a9b8c7d6e5f4');
  assert.equal(vzFileQuery.provider, 'vz_files');
  assert.equal(vzFileQuery.resolvedFetchUrl, 'https://files.vz.gay/api/download/a9b8c7d6e5f4');

  const vzFileAsset = resolveCloudProviderUrl('https://files.vz.gay/api/assets/2026/proposal-klien.pdf');
  assert.equal(vzFileAsset.provider, 'vz_files');
  assert.equal(vzFileAsset.inferredExtension, 'pdf');

  // 2. VZ Convert Share Link
  const vzConvertShare = resolveCloudProviderUrl('https://convert.vz.gay/s/sh_9988776655aabbcc');
  assert.equal(vzConvertShare.provider, 'vz_convert');
  assert.equal(
    vzConvertShare.resolvedFetchUrl,
    'https://convert.vz.gay/api/v1/shares/sh_9988776655aabbcc/download'
  );

  // 3. Google Drive & Google Workspace Docs/Sheets/Slides
  const gdrive = resolveCloudProviderUrl(
    'https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz012345/view?usp=sharing'
  );
  assert.equal(gdrive.provider, 'google_drive');
  assert.ok(gdrive.resolvedFetchUrl.includes('id=1AbCdEfGhIjKlMnOpQrStUvWxYz012345'));

  const gdoc = resolveCloudProviderUrl(
    'https://docs.google.com/document/d/1AbCdEfGhIjKlMnOpQrStUvWxYz012345/edit'
  );
  assert.equal(gdoc.provider, 'google_workspace');
  assert.equal(gdoc.inferredExtension, 'docx');

  const gsheet = resolveCloudProviderUrl(
    'https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz012345/edit'
  );
  assert.equal(gsheet.provider, 'google_workspace');
  assert.equal(gsheet.inferredExtension, 'xlsx');

  const gslide = resolveCloudProviderUrl(
    'https://docs.google.com/presentation/d/1AbCdEfGhIjKlMnOpQrStUvWxYz012345/edit'
  );
  assert.equal(gslide.provider, 'google_workspace');
  assert.equal(gslide.inferredExtension, 'pptx');

  // 4. Dropbox
  const dropbox = resolveCloudProviderUrl('https://www.dropbox.com/s/xyz987/arsitektur-sistem.pdf?dl=0');
  assert.equal(dropbox.provider, 'dropbox');
  assert.ok(dropbox.resolvedFetchUrl.includes('dl=1'));
  assert.equal(dropbox.inferredExtension, 'pdf');

  // 5. OneDrive & SharePoint
  const onedrive = resolveCloudProviderUrl('https://1drv.ms/b/s!Amxyz123456');
  assert.equal(onedrive.provider, 'onedrive');
  assert.ok(onedrive.resolvedFetchUrl.includes('download=1'));

  // 6. Box
  const box = resolveCloudProviderUrl('https://app.box.com/s/987654321abcdef');
  assert.equal(box.provider, 'box');

  // 7. GitHub Blob -> Raw
  const github = resolveCloudProviderUrl(
    'https://github.com/nabhan-rp/vzdesk/blob/main/README.md'
  );
  assert.equal(github.provider, 'github');
  assert.equal(
    github.resolvedFetchUrl,
    'https://raw.githubusercontent.com/nabhan-rp/vzdesk/main/README.md'
  );
  assert.equal(github.inferredExtension, 'md');

  // 8. GitLab Cloud & Self-Hosted Custom Domain (/-/blob/ -> /-/raw/)
  const gitlabSelfHosted = resolveCloudProviderUrl(
    'https://git.kampus-riset.ac.id/tim-data/riset/-/blob/main/dataset.csv'
  );
  assert.equal(gitlabSelfHosted.provider, 'gitlab');
  assert.equal(
    gitlabSelfHosted.resolvedFetchUrl,
    'https://git.kampus-riset.ac.id/tim-data/riset/-/raw/main/dataset.csv?inline=false'
  );
  assert.equal(gitlabSelfHosted.inferredExtension, 'csv');

  // 9. Bitbucket & Codeberg / Gitea
  const bitbucket = resolveCloudProviderUrl(
    'https://bitbucket.org/org/repo/src/main/config.yaml'
  );
  assert.equal(bitbucket.provider, 'git_forge');
  assert.equal(bitbucket.resolvedFetchUrl, 'https://bitbucket.org/org/repo/raw/main/config.yaml');

  const codeberg = resolveCloudProviderUrl(
    'https://codeberg.org/org/repo/src/branch/main/catatan.txt'
  );
  assert.equal(codeberg.provider, 'git_forge');
  assert.equal(
    codeberg.resolvedFetchUrl,
    'https://codeberg.org/org/repo/raw/branch/main/catatan.txt'
  );

  // 10. Open Nextcloud / ownCloud on any custom domain (/s/$token -> /s/$token/download)
  const nextcloudCustom = resolveCloudProviderUrl(
    'https://cloud.instansi-mandiri.id/index.php/s/Tk987654321AbCd'
  );
  assert.equal(nextcloudCustom.provider, 'nextcloud');
  assert.equal(
    nextcloudCustom.resolvedFetchUrl,
    'https://cloud.instansi-mandiri.id/index.php/s/Tk987654321AbCd/download'
  );
});

test('7. Red-Team SSRF Guard, Redirect-Hop Re-Validation & Guest vs SSO Quota Boundaries', async () => {
  // SSRF vectors must all be blocked before any network call
  const ssrfVectors = [
    'http://127.0.0.1/admin',
    'http://localhost:8080/internal.pdf',
    'http://169.254.169.254/latest/meta-data/',
    'http://10.0.0.15/rahasia.pdf',
    'http://192.168.1.1/router.cfg',
    'http://172.16.5.4/internal.xlsx',
    'http://[::1]/secret.json',
    'http://0x7f000001/payload.pdf',
    'http://2130706433/payload.pdf',
    'https://admin:password123@convert.vz.gay/file.pdf',
    'file:///etc/passwd',
    'ftp://files.vz.gay/data.zip',
  ];

  for (const vector of ssrfVectors) {
    const check = validatePublicRemoteFetchUrl(vector);
    assert.equal(check.valid, false, `SSRF vector ${vector} must be rejected`);
  }

  // Redirect hop SSRF test: public URL redirects (302) to 169.254.169.254 metadata service
  const mockMaliciousRedirectFetch: typeof fetch = async () =>
    new Response(null, {
      status: 302,
      headers: { Location: 'http://169.254.169.254/latest/meta-data/iam/security-credentials/' },
    });

  await assert.rejects(
    async () => {
      await openGuardedRemoteUrlStream({
        rawUrl: 'https://cdn.example.com/dokumen-aman.pdf',
        isAuthenticated: false,
        fetchImpl: mockMaliciousRedirectFetch,
      });
    },
    /169\.254\.169\.254|IP privat|diblokir/i,
    'Redirect hop to cloud metadata IP must be blocked immediately'
  );

  // Batch URL Quota Parity: Guest max 20 vs Galbay SSO max 50
  const twentyFiveUrls = Array.from(
    { length: 25 },
    (_, i) => `https://cdn.example.com/dokumen-${i + 1}.pdf`
  );

  const guestBatch = parseAndValidateUrlBatch({
    rawMultilineText: twentyFiveUrls,
    existingQueueCount: 0,
    isAuthenticated: false,
  });
  assert.equal(guestBatch.maxBatchAllowed, 20);
  assert.equal(guestBatch.allowed, false);
  assert.equal(guestBatch.requestedUrlCount, 25);

  const ssoBatch = parseAndValidateUrlBatch({
    rawMultilineText: twentyFiveUrls,
    existingQueueCount: 0,
    isAuthenticated: true,
  });
  assert.equal(ssoBatch.maxBatchAllowed, 50);
  assert.equal(ssoBatch.allowed, true);
  assert.equal(ssoBatch.entries.length, 25);

  // Live Streaming Byte-Cutoff Guard: abort stream if remote server lies about Content-Length and sends maxBytes + 1
  const maxBytesLimit = 1024; // 1 KB test boundary
  const oversizedPayload = new Uint8Array(maxBytesLimit + 1);
  oversizedPayload.set(new TextEncoder().encode('%PDF-1.7\n'), 0);

  const sourceStream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(oversizedPayload.subarray(0, 512));
      controller.enqueue(oversizedPayload.subarray(512));
      controller.close();
    },
  });

  const guardedStream = createQuotaAndMagicByteGuardedStream({
    sourceStream,
    claimedExt: 'pdf',
    fileName: 'oversized.pdf',
    maxAllowedBytes: maxBytesLimit,
    maxAllowedMb: 1,
    isAuthenticated: false,
  });

  const reader = guardedStream.getReader();
  await assert.rejects(
    async () => {
      while (true) {
        const { done } = await reader.read();
        if (done) break;
      }
    },
    /melebihi batas kuota/i,
    'Stream exceeding maxBytes by even 1 byte must be aborted mid-flight'
  );

  // VZ Desk serialization to VZ Open Package v2.0.0 (.vzdoc / .vzsheet / .vzdraw)
  const serializedPkg = await serializeVzDeskDocumentToPackage({
    title: 'Proposal Strategis 2026',
    type: 'docs',
    contentMarkdown: '# Proposal Strategis\n\nIsi dokumen resmi VZ Docs.',
  });
  assert.equal(serializedPkg.extension, 'vzdoc');
  assert.ok(serializedPkg.fileName.endsWith('.vzdoc'));
  assert.ok(serializedPkg.bytes.byteLength > 100);
});

test('8. Lightweight Server-Side Auto-Probe Metadata (Extensionless VZ Files, Google Drive, Magic-Byte Sniff, VZ Desk 4-Matrix DLP)', async () => {
  // 8a. Extensionless VZ Files (`files.vz.gay/?f=03Py8PJGBM` -> .png, `files.vz.gay/?f=t9I7VzxIbc` -> .mp4)
  // VikingFile `/api/check-file` returns a JSON array: `[{ exist, hash, name, size }]`
  const mockVikingFetch: typeof fetch = async (input) => {
    const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (urlStr.includes('vikingfile.com/api/check-file')) {
      return new Response(
        JSON.stringify([{ exist: true, hash: '03Py8PJGBM', name: 'banner-kampanye.png', size: 2_450_000 }]),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return new Response(null, { status: 404 });
  };

  const probePng = await probeRemoteUrlMetadata({
    rawUrl: 'https://files.vz.gay/?f=03Py8PJGBM',
    isAuthenticated: false,
    fetchImpl: mockVikingFetch,
  });
  assert.equal(probePng.ok, true);
  assert.equal(probePng.probedVia, 'viking_api');
  assert.equal(probePng.fileName, 'banner-kampanye.png');
  assert.equal(probePng.sourceExt, 'png');
  assert.equal(probePng.sizeBytes, 2_450_000);
  assert.equal(probePng.defaultTargetExt, 'webp', 'PNG should default to .webp rather than forcing .pdf');
  assert.ok(probePng.supportedTargets.includes('jpg') && probePng.supportedTargets.includes('pdf'));

  const mockVikingVideoFetch: typeof fetch = async () =>
    new Response(
      JSON.stringify({ exist: true, name: 'presentasi-produk.mp4', size: 15_000_000 }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  const probeMp4 = await probeRemoteUrlMetadata({
    rawUrl: 'https://files.vz.gay/?f=t9I7VzxIbc',
    isAuthenticated: false,
    fetchImpl: mockVikingVideoFetch,
  });
  assert.equal(probeMp4.ok, true);
  assert.equal(probeMp4.sourceExt, 'mp4');
  assert.equal(probeMp4.defaultTargetExt, 'webm', 'MP4 should default to .webm rather than .pdf');
  assert.ok(probeMp4.supportedTargets.includes('mp3'));

  // 8b. Extensionless Google Drive link resolved via Range: bytes=0-511 + Content-Disposition
  const mockDriveFetch: typeof fetch = async (_input, init) => {
    const rangeHeader = new Headers(init?.headers).get('range');
    assert.equal(rangeHeader, 'bytes=0-511', 'Probe must only request first 512 bytes');
    const docxZipHead = new Uint8Array([0x50, 0x4b, 0x03, 0x04, ...new TextEncoder().encode('word/document.xml')]);
    return new Response(docxZipHead, {
      status: 206,
      headers: {
        'Content-Disposition': 'attachment; filename="laporan-keuangan-q4.docx"',
        'Content-Range': 'bytes 0-511/420000',
        'Content-Type': 'application/octet-stream',
      },
    });
  };

  const probeDrive = await probeRemoteUrlMetadata({
    rawUrl: 'https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz012345/view',
    isAuthenticated: false,
    fetchImpl: mockDriveFetch,
  });
  assert.equal(probeDrive.ok, true);
  assert.equal(probeDrive.fileName, 'laporan-keuangan-q4.docx');
  assert.equal(probeDrive.sourceExt, 'docx');
  assert.equal(probeDrive.sizeBytes, 420000);
  assert.equal(probeDrive.defaultTargetExt, 'pdf');

  // 8c. Magic-byte sniffer detects real PNG from octet-stream & rejects disguised Windows MZ executable
  const pngMagic = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  assert.equal(sniffExtensionFromMagicBytes(pngMagic), 'png');

  const exeDisguisedAsPdf: typeof fetch = async () =>
    new Response(new Uint8Array([0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00]), {
      status: 206,
      headers: {
        'Content-Disposition': 'attachment; filename="invoice.pdf"',
        'Content-Range': 'bytes 0-511/10240',
      },
    });
  const probeMalware = await probeRemoteUrlMetadata({
    rawUrl: 'https://cdn.example.com/download/999',
    isAuthenticated: false,
    fetchImpl: exeDisguisedAsPdf,
  });
  assert.equal(probeMalware.ok, false);
  assert.match(probeMalware.error || '', /MZ\/PE|binary eksekusi/i);

  // 8d. VZ Desk 4-Matrix DLP check during metadata probe
  const mockVzDeskBlocked: typeof fetch = async () =>
    new Response(
      JSON.stringify({
        document: {
          title: 'Dokumen Rahasia',
          type: 'docs',
          sharing: {
            permissions: {
              allowDownload: true,
              allowCopy: false, // 1/4 blocked -> must reject!
              allowShortcut: true,
              allowPrint: true,
            },
          },
        },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  const probeDeskBlocked = await probeRemoteUrlMetadata({
    rawUrl: 'https://docs.vz.gay/s/rahasia-2026',
    isAuthenticated: true,
    fetchImpl: mockVzDeskBlocked,
  });
  assert.equal(probeDeskBlocked.ok, false);
  assert.match(probeDeskBlocked.error || '', /privasi|Salin/i);
});

test('9. Per-URL Independent Target Normalization & Smart Default Target Selection', () => {
  // Smart defaults vary per format category instead of forcing everything to PDF
  assert.equal(pickSmartDefaultTarget('png'), 'webp');
  assert.equal(pickSmartDefaultTarget('mp4'), 'webm');
  assert.equal(pickSmartDefaultTarget('wav'), 'mp3');
  assert.equal(pickSmartDefaultTarget('csv'), 'xlsx');
  assert.equal(pickSmartDefaultTarget('docx'), 'pdf');

  // Per-item conversion payload keeps independent targetFormat & options for every URL
  const normalized = normalizeUrlConversionItems({
    items: [
      {
        url: 'https://files.vz.gay/?f=03Py8PJGBM',
        targetFormat: 'webp',
        preferredSourceExt: 'png',
        options: { quality: 92 },
      },
      {
        url: 'https://files.vz.gay/?f=t9I7VzxIbc',
        targetFormat: 'mp3',
        preferredSourceExt: 'mp4',
        options: { audioBitrateKbps: 192 },
      },
    ],
  });

  assert.equal(normalized.urls.length, 2);
  assert.equal(normalized.perUrlSpec.get('https://files.vz.gay/?f=03Py8PJGBM')?.targetFormat, 'webp');
  assert.equal(normalized.perUrlSpec.get('https://files.vz.gay/?f=03Py8PJGBM')?.preferredSourceExt, 'png');
  assert.equal(normalized.perUrlSpec.get('https://files.vz.gay/?f=t9I7VzxIbc')?.targetFormat, 'mp3');
  assert.equal(normalized.perUrlSpec.get('https://files.vz.gay/?f=t9I7VzxIbc')?.preferredSourceExt, 'mp4');
});

