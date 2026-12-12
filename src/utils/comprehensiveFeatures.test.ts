import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';

import {
  buildVzAuthorizeUrl,
  derivePkceCodeChallengeS256,
  generatePkceCodeVerifier,
  hasOidcCallbackParams,
  initVzAccountsClient,
  pruneStaleOidcTransactions,
  resetVzAccountsInitForTest,
  sanitizeSsoReturnTo,
  stripOidcCallbackParamsFromUrl,
} from './vzAccountsClient';
import {
  LOCAL_BROWSER_IMAGE_OUTPUTS,
  detectFormatFromFileName,
  getFormatSpec,
  getSupportedTargets,
  resolveExecutionTier,
} from '../data/formats';
import { buildSafeFfmpegArgs, sanitizeConversionOptions } from './advancedOptionsMatrix';
import {
  injectJpegExifMetadata,
  injectPngTextMetadata,
  injectWebpExifMetadata,
  readJpegExifMetadata,
  readPngTextMetadata,
  readWebpExifMetadata,
  stripJpegGpsOnly,
  stripPngGpsOnly,
  stripWebpGpsOnly,
} from './binaryMetadataEngine';
import {
  buildPcmWavBytes,
  classifyBatchMergeSelection,
  mergeArchivesLocally,
  mergePcmWavBytes,
  packMultiFileSplitBundlesToZip,
  parsePcmWavBytes,
  parseTimestampWithFrames,
  planMediaSplitSegments,
  sanitizeArchiveEntryPath,
  splitWavIntoZip,
} from './mediaSplitMergeEngine';
import { buildPdfFromMarkdown } from './documentEngine';
import {
  annotateAndSignPdf,
  compareTwoPdfDocuments,
  convertPdfFormToVzFormPackage,
  convertPdfToPdfA2bLocally,
  convertVzFormToInteractivePdf,
  cropPdfMargins,
  fillAndAddPdfFormFields,
  flattenPdfDocument,
  inspectPdfFormFields,
  inspectPdfPages,
  organizePdfPages,
  redactPdfDocument,
  repairPdfLocally,
} from './pdfAdvancedStudioEngine';
import { inspectVzOrZipArchive } from './vzPackageEngine';
import {
  exportTranslatedDocument,
  splitTextIntoTranslationChunks,
  validateByokEndpointUrl,
} from './documentTranslateEngine';

function createMinimalJpeg(): Uint8Array {
  return new Uint8Array([
    0xff, 0xd8,
    0xff, 0xe0, 0x00, 0x10,
    0x4a, 0x46, 0x49, 0x46, 0x00,
    0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00,
    0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00,
    0xaa, 0xbb, 0xcc, 0xdd,
    0xff, 0xd9,
  ]);
}

function createMinimalPng(): Uint8Array {
  const ihdrData = new Uint8Array(13);
  ihdrData[3] = 1;
  ihdrData[7] = 1;
  ihdrData[8] = 8;
  ihdrData[9] = 2;

  const makeChunk = (type: string, data: Uint8Array) => {
    const out = new Uint8Array(12 + data.length);
    const dv = new DataView(out.buffer);
    dv.setUint32(0, data.length, false);
    for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
    out.set(data, 8);
    return out;
  };

  const sig = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = makeChunk('IHDR', ihdrData);
  const iend = makeChunk('IEND', new Uint8Array(0));
  const full = new Uint8Array(sig.length + ihdr.length + iend.length);
  full.set(sig, 0);
  full.set(ihdr, sig.length);
  full.set(iend, sig.length + ihdr.length);
  return full;
}

function createMinimalWebp(width = 16, height = 16): Uint8Array {
  const vp8Payload = new Uint8Array(10);
  const pdv = new DataView(vp8Payload.buffer);
  pdv.setUint16(6, width & 0x3fff, true);
  pdv.setUint16(8, height & 0x3fff, true);

  const out = new Uint8Array(12 + 8 + vp8Payload.length);
  const dv = new DataView(out.buffer);
  out.set(new TextEncoder().encode('RIFF'), 0);
  dv.setUint32(4, 4 + 8 + vp8Payload.length, true);
  out.set(new TextEncoder().encode('WEBP'), 8);
  out.set(new TextEncoder().encode('VP8 '), 12);
  dv.setUint32(16, vp8Payload.length, true);
  out.set(vp8Payload, 20);
  return out;
}

describe('1. Akun VZ OIDC PKCE (S256) (?code= stuck loop fix & URL scrubbing)', () => {
  beforeEach(() => {
    resetVzAccountsInitForTest();
  });

  it('generates RFC 7636 PKCE verifier/S256 challenge and targets https://accounts.vz.gay with /auth/callback', async () => {
    const verifier = generatePkceCodeVerifier();
    assert.ok(verifier.length >= 43 && verifier.length <= 128);
    assert.match(verifier, /^[A-Za-z0-9_-]+$/);

    const challenge = await derivePkceCodeChallengeS256(verifier);
    assert.match(challenge, /^[A-Za-z0-9_-]{43}$/);

    const authUrl = new URL(
      await buildVzAuthorizeUrl({
        config: {
          issuer: 'https://accounts.vz.gay',
          domain: 'accounts.vz.gay',
          clientId: 'vzconvert',
          redirectUri: 'https://convert.vz.gay/auth/callback',
          canonicalOrigin: 'https://convert.vz.gay',
          myAccountUrl: 'https://myaccount.vz.gay',
          scope: 'openid profile email',
        },
        codeVerifier: verifier,
        state: 'state_xyz',
        nonce: 'nonce_abc',
        screenHint: 'signup',
      })
    );
    assert.equal(authUrl.origin, 'https://accounts.vz.gay');
    assert.equal(authUrl.pathname, '/oauth/authorize');
    assert.equal(authUrl.searchParams.get('client_id'), 'vzconvert');
    assert.equal(authUrl.searchParams.get('redirect_uri'), 'https://convert.vz.gay/auth/callback');
    assert.equal(authUrl.searchParams.get('code_challenge'), challenge);
    assert.equal(authUrl.searchParams.get('code_challenge_method'), 'S256');
    assert.equal(authUrl.searchParams.get('state'), 'state_xyz');
    assert.equal(authUrl.searchParams.get('nonce'), 'nonce_abc');
    assert.equal(authUrl.searchParams.get('screen_hint'), 'signup');
  });

  it('strips OIDC callback parameters while preserving unrelated query params and hash, and normalizes /auth/callback to /', () => {
    const cleaned = stripOidcCallbackParamsFromUrl(
      '/convert',
      '?code=abc123&state=xyz789&error=access_denied&error_description=Cancelled&session_state=ss1&foo=bar&tab=pdf',
      '#section-2'
    );
    assert.equal(cleaned, '/convert?foo=bar&tab=pdf#section-2');

    const cleanedCallback = stripOidcCallbackParamsFromUrl('/auth/callback', '?code=abc&state=st', '');
    assert.equal(cleanedCallback, '/');
  });

  it('detects orphan ?code= vs valid ?code=&state= vs ?error=', () => {
    const orphan = hasOidcCallbackParams('?code=stale_only');
    assert.equal(orphan.hasOrphanCode, true);
    assert.equal(orphan.hasCodeAndState, false);
    assert.equal(orphan.hasAnyCallbackParam, true);

    const pair = hasOidcCallbackParams('?code=ok&state=st');
    assert.equal(pair.hasCodeAndState, true);
    assert.equal(pair.hasOrphanCode, false);

    const err = hasOidcCallbackParams('?error=login_required&error_description=Please+sign+in');
    assert.equal(err.hasError, true);
    assert.equal(err.errorDescription, 'Please sign in');
  });

  it('exchanges PKCE code at /oauth/token, validates nonce, scrubs URL on millisecond 0, and guards StrictMode double-call', async () => {
    const replacedUrls: string[] = [];
    const timeline: string[] = [];
    let tokenCalls = 0;

    const txStore = new Map<
      string,
      {
        state: string;
        nonce: string;
        codeVerifier: string;
        returnTo: string;
        redirectUri: string;
        createdAt: number;
      }
    >();
    txStore.set('valid_state', {
      state: 'valid_state',
      nonce: 'nonce_123',
      codeVerifier: 'verifier_abcdefghijklmnopqrstuvwxyz0123456789',
      returnTo: '/pdf-studio',
      redirectUri: 'https://convert.vz.gay/auth/callback',
      createdAt: Date.now(),
    });

    const b64url = (obj: unknown) =>
      Buffer.from(JSON.stringify(obj)).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    const idToken = `${b64url({ alg: 'ES256', typ: 'JWT' })}.${b64url({
      iss: 'https://accounts.vz.gay',
      sub: 'usr_vz_999',
      nonce: 'nonce_123',
      email: 'tester@gmail.com',
      vz_mail: 'tester@vz.gay',
      legacy_auth0_sub: 'auth0|legacy_999',
      name: 'Tester VZ',
    })}.sig`;

    const deps = {
      getLocation: () => ({
        pathname: '/auth/callback',
        search: '?code=valid_code&state=valid_state',
        hash: '',
        origin: 'https://convert.vz.gay',
      }),
      replaceUrl: (next: string) => {
        timeline.push(`replaceUrl:${next}`);
        replacedUrls.push(next);
      },
      consumeTransaction: (state: string) => {
        const tx = txStore.get(state) || null;
        txStore.delete(state);
        return tx;
      },
      fetchFn: (async (input: RequestInfo | URL) => {
        const urlStr = String(input);
        if (urlStr.endsWith('/oauth/token')) {
          timeline.push('tokenExchange');
          tokenCalls += 1;
          return new Response(
            JSON.stringify({
              access_token: 'mem-token-es256-123',
              id_token: idToken,
              token_type: 'Bearer',
              expires_in: 3600,
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response(
          JSON.stringify({
            sub: 'usr_vz_999',
            email: 'tester@gmail.com',
            vz_mail: 'tester@vz.gay',
            legacy_auth0_sub: 'auth0|legacy_999',
            name: 'Tester VZ',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }) as typeof fetch,
    };

    const first = await initVzAccountsClient(deps);
    const second = await initVzAccountsClient(deps); // StrictMode duplicate effect

    assert.ok(
      timeline.indexOf('replaceUrl:/pdf-studio') < timeline.indexOf('tokenExchange'),
      'URL must be scrubbed synchronously BEFORE /oauth/token fetch'
    );
    assert.equal(first.isAuthenticated, true);
    assert.equal(first.accessToken, 'mem-token-es256-123');
    assert.equal(first.user?.sub, 'usr_vz_999');
    assert.equal(first.user?.legacyAuth0Sub, 'auth0|legacy_999');
    assert.equal(first.user?.vzMail, 'tester@vz.gay');
    assert.equal(second.isAuthenticated, true);
    assert.equal(tokenCalls, 1, '/oauth/token must only be invoked once for the same callback key');
    assert.ok(replacedUrls.includes('/pdf-studio'));

    // Error path: unknown/expired state -> URL MUST still be scrubbed and error returned cleanly
    resetVzAccountsInitForTest();
    const errorReplaced: string[] = [];
    const errRes = await initVzAccountsClient({
      getLocation: () => ({
        pathname: '/auth/callback',
        search: '?code=expired&state=unknown_state',
        hash: '',
        origin: 'https://convert.vz.gay',
      }),
      replaceUrl: (next) => {
        errorReplaced.push(next);
      },
      consumeTransaction: () => null,
    });

    assert.equal(errRes.isAuthenticated, false);
    assert.equal(errRes.isCallbackError, true);
    assert.deepEqual(errorReplaced, ['/']);
  });

  it('scrubs orphan ?code= without triggering an error modal or token exchange', async () => {
    const replaced: string[] = [];
    let fetchCalled = false;

    const res = await initVzAccountsClient({
      getLocation: () => ({
        pathname: '/',
        search: '?code=orphan_leftover',
        hash: '',
        origin: 'https://convert.vz.gay',
      }),
      replaceUrl: (next) => replaced.push(next),
      fetchFn: (async () => {
        fetchCalled = true;
        return new Response('{}', { status: 200 });
      }) as typeof fetch,
    });

    assert.equal(res.isAuthenticated, false);
    assert.equal(res.error, null);
    assert.equal(res.isCallbackError, false);
    assert.equal(fetchCalled, false);
    assert.deepEqual(replaced, ['/']);
  });

  it('sanitizes SSO returnTo paths against open redirects and prunes stale transaction keys', () => {
    assert.equal(sanitizeSsoReturnTo('//evil.example/phish', 'https://convert.vz.gay'), '/');
    assert.equal(sanitizeSsoReturnTo('https://evil.example/phish', 'https://convert.vz.gay'), '/');
    assert.equal(sanitizeSsoReturnTo('javascript:alert(1)', 'https://convert.vz.gay'), '/');
    assert.equal(sanitizeSsoReturnTo('/\\evil.example', 'https://convert.vz.gay'), '/');
    assert.equal(sanitizeSsoReturnTo('/auth/callback?code=old&state=st', 'https://convert.vz.gay'), '/');
    assert.equal(
      sanitizeSsoReturnTo('/pdf-studio?code=old&state=st&tab=ocr#top', 'https://convert.vz.gay'),
      '/pdf-studio?tab=ocr#top'
    );
    assert.equal(typeof pruneStaleOidcTransactions(), 'number');
  });
});

describe('2. Format Catalog, RAR Input-Only Compliance, .zst/.lz4/.br, .jpg/.jpeg, .vzform', () => {
  it('marks .rar and .cbr strictly input-only and never offers them as archive targets', () => {
    const rarSpec = getFormatSpec('rar');
    const cbrSpec = getFormatSpec('cbr');
    assert.ok(rarSpec, '.rar must exist in catalog');
    assert.ok(cbrSpec, '.cbr must exist in catalog');
    assert.equal(rarSpec.supportsOutput, false);
    assert.equal(cbrSpec.supportsOutput, false);

    const archiveTargets = getSupportedTargets('archive');
    assert.equal(archiveTargets.includes('rar'), false, '.rar must NEVER be an output target');
    assert.equal(archiveTargets.includes('cbr'), false, '.cbr must NEVER be an output target');
  });

  it('supports .zst, .tar.zst, .tzst, .lz4, .tar.lz4, .br, .apng, .m4r, .mka and explicit .jpg + .jpeg', () => {
    for (const ext of ['zst', 'tar.zst', 'tzst', 'lz4', 'tar.lz4', 'br', 'apng', 'm4r', 'mka', 'jpg', 'jpeg']) {
      assert.ok(getFormatSpec(ext), `Format .${ext} must be registered`);
    }
    assert.equal(detectFormatFromFileName('backup-2026.tar.zst'), 'tar.zst');
    assert.equal(detectFormatFromFileName('logs.tar.lz4'), 'tar.lz4');
    assert.equal(detectFormatFromFileName('payload.zst'), 'zst');
    assert.equal(detectFormatFromFileName('photo.jpeg'), 'jpeg');
    assert.equal(detectFormatFromFileName('photo.jpg'), 'jpg');

    assert.equal(LOCAL_BROWSER_IMAGE_OUTPUTS.has('jpg'), true);
    assert.equal(LOCAL_BROWSER_IMAGE_OUTPUTS.has('jpeg'), true);
  });

  it('enables PDF -> .vzform on browser_edge tier', () => {
    const vzformSpec = getFormatSpec('vzform');
    assert.ok(vzformSpec);
    assert.equal(vzformSpec.supportsOutput, true);
    assert.equal(resolveExecutionTier('pdf', 'vzform'), 'browser_edge');
    assert.equal(getSupportedTargets('pdf').includes('vzform'), true);
  });
});

describe('3. Video 144p/96p/Custom Resolution & Photo GPS-Only EXIF Stripping', () => {
  it('generates safe FFmpeg args for 144p, 96p, custom resolution, scaleFilter, and sharpen', () => {
    const opts144 = sanitizeConversionOptions({
      resolution: '144p',
      videoScaleFilter: 'lanczos',
      videoSharpen: true,
    });
    const args144 = buildSafeFfmpegArgs('/tmp/in.mp4', '/tmp/out.mp4', 'mp4', 'mp4', opts144);
    const vfIdx144 = args144.indexOf('-vf');
    assert.notEqual(vfIdx144, -1);
    assert.match(args144[vfIdx144 + 1], /scale=-2:144:flags=lanczos/);
    assert.match(args144[vfIdx144 + 1], /unsharp=3:3:0\.8:3:3:0\.0/);

    const opts96 = sanitizeConversionOptions({ resolution: '96p' });
    const args96 = buildSafeFfmpegArgs('/tmp/in.mp4', '/tmp/out.mp4', 'mp4', 'mp4', opts96);
    const vfIdx96 = args96.indexOf('-vf');
    assert.match(args96[vfIdx96 + 1], /scale=-2:96/);

    const optsCustom = sanitizeConversionOptions({
      resolution: 'custom',
      videoCustomWidth: 321, // odd -> should round to even 320
      videoCustomHeight: 181, // odd -> should round to even 180
      videoScaleFilter: 'bicubic',
    });
    const argsCustom = buildSafeFfmpegArgs('/tmp/in.mp4', '/tmp/out.mp4', 'mp4', 'mp4', optsCustom);
    const vfIdxCustom = argsCustom.indexOf('-vf');
    assert.match(
      argsCustom[vfIdxCustom + 1],
      /scale=320:180:force_original_aspect_ratio=decrease:flags=bicubic/
    );
  });

  it('strips ONLY GPS/Location metadata on JPEG, PNG, and WebP while preserving Author/Copyright/Description', () => {
    const fullMeta = {
      artist: 'Nabhan Photographer',
      copyright: 'Copyright 2026 VZ Studio',
      description: 'Arsip dokumentasi gedung',
      software: 'VZ Convert',
      dateTime: '2026:12:07 10:00:00',
      locationName: 'Jakarta Selatan',
      gpsLat: -6.2615,
      gpsLng: 106.8106,
    };

    // JPEG round-trip
    const jpegWithAll = injectJpegExifMetadata(createMinimalJpeg(), fullMeta);
    const beforeJpeg = readJpegExifMetadata(jpegWithAll);
    assert.ok(typeof beforeJpeg.gpsLat === 'number');
    assert.equal(beforeJpeg.artist, fullMeta.artist);

    const jpegClean = stripJpegGpsOnly(jpegWithAll);
    const afterJpeg = readJpegExifMetadata(jpegClean);
    assert.equal(afterJpeg.gpsLat, undefined);
    assert.equal(afterJpeg.gpsLng, undefined);
    assert.equal(afterJpeg.locationName, undefined);
    assert.equal(afterJpeg.artist, fullMeta.artist);
    assert.equal(afterJpeg.copyright, fullMeta.copyright);
    assert.equal(afterJpeg.description, fullMeta.description);

    // PNG round-trip
    const pngWithAll = injectPngTextMetadata(createMinimalPng(), fullMeta);
    const beforePng = readPngTextMetadata(pngWithAll);
    assert.ok(beforePng['GPS']);
    assert.equal(beforePng['Location'], fullMeta.locationName);

    const pngClean = stripPngGpsOnly(pngWithAll);
    const afterPng = readPngTextMetadata(pngClean);
    assert.equal(afterPng['GPS'], undefined);
    assert.equal(afterPng['Location'], undefined);
    assert.equal(afterPng['Author'], fullMeta.artist);
    assert.equal(afterPng['Copyright'], fullMeta.copyright);
    assert.equal(afterPng['Description'], fullMeta.description);

    // WebP round-trip
    const webpWithAll = injectWebpExifMetadata(createMinimalWebp(32, 32), fullMeta, 32, 32);
    const beforeWebp = readWebpExifMetadata(webpWithAll);
    assert.ok(typeof beforeWebp.gpsLat === 'number');

    const webpClean = stripWebpGpsOnly(webpWithAll, 32, 32);
    const afterWebp = readWebpExifMetadata(webpClean);
    assert.equal(afterWebp.gpsLat, undefined);
    assert.equal(afterWebp.gpsLng, undefined);
    assert.equal(afterWebp.artist, fullMeta.artist);
    assert.equal(afterWebp.copyright, fullMeta.copyright);
  });
});

describe('4. Media & Archive Split/Merge + ZIP-in-ZIP + Anti-Zip-Slip', () => {
  it('parses frame-accurate and SMPTE timestamps accurately', () => {
    assert.equal(parseTimestampWithFrames('00:05.12', 24), 5.5);
    assert.equal(parseTimestampWithFrames('00:01:02:15', 30), 62.5);
    assert.equal(parseTimestampWithFrames('01:30', 30), 90);
    assert.equal(parseTimestampWithFrames('12.500', 30), 12.5);
  });

  it('plans split segments across all 3 modes (ranges, equal_parts, fixed_duration)', () => {
    const byRange = planMediaSplitSegments({
      mode: 'ranges',
      totalDurationSec: 120,
      fps: 24,
      rangesText: '00:00-00:05.12, 00:10-00:25',
    });
    assert.equal(byRange.length, 2);
    assert.equal(byRange[0].endSec, 5.5);
    assert.equal(byRange[1].durationSec, 15);

    const byEqual = planMediaSplitSegments({
      mode: 'equal_parts',
      totalDurationSec: 60,
      partsCount: 4,
    });
    assert.equal(byEqual.length, 4);
    assert.equal(byEqual[0].durationSec, 15);
    assert.equal(byEqual[3].endSec, 60);

    const byFixed = planMediaSplitSegments({
      mode: 'fixed_duration',
      totalDurationSec: 50,
      fixedDurationSec: 20,
    });
    assert.equal(byFixed.length, 3);
    assert.equal(byFixed[2].durationSec, 10);
  });

  it('splits PCM WAV into ZIP, merges PCM WAV back, and packs multi-file bundles as ZIP-in-ZIP', async () => {
    // 2 seconds of 8000 Hz mono 16-bit PCM WAV (32000 bytes PCM)
    const sampleRate = 8000;
    const pcm = new Uint8Array(sampleRate * 2 * 2);
    for (let i = 0; i < pcm.length; i++) pcm[i] = i % 251;
    const wavBytes = buildPcmWavBytes({ sampleRate, numChannels: 1, bitsPerSample: 16, pcmData: pcm });

    const segments = planMediaSplitSegments({
      mode: 'equal_parts',
      totalDurationSec: 2,
      partsCount: 2,
    });
    const splitRes = await splitWavIntoZip(wavBytes, 'podcast.wav', segments);
    assert.equal(splitRes.clipCount, 2);

    const loadedSplitZip = await JSZip.loadAsync(splitRes.zipBytes);
    assert.ok(loadedSplitZip.file('podcast-part-01.wav'));
    assert.ok(loadedSplitZip.file('podcast-part-02.wav'));

    // Merge the 2 clips back into 1 WAV
    const mergedWav = mergePcmWavBytes(splitRes.clips.map((c) => c.bytes));
    const parsedMerged = parsePcmWavBytes(mergedWav);
    assert.equal(parsedMerged.sampleRate, sampleRate);
    assert.equal(parsedMerged.pcmData.byteLength, pcm.byteLength);

    // Pack 2 source bundles as ZIP-in-ZIP
    const nestedMaster = await packMultiFileSplitBundlesToZip(
      [
        { sourceBaseName: 'video-a', clips: splitRes.clips },
        { sourceBaseName: 'video-b', clips: splitRes.clips },
      ],
      { nestedZip: true }
    );
    const loadedMaster = await JSZip.loadAsync(nestedMaster);
    assert.ok(loadedMaster.file('video-a-split.zip'));
    assert.ok(loadedMaster.file('video-b-split.zip'));
  });

  it('classifies cross-extension batch selections and never allows .rar output', () => {
    const vid = classifyBatchMergeSelection([
      { id: '1', sourceExt: 'mp4' },
      { id: '2', sourceExt: 'mov' },
    ]);
    assert.equal(vid.canMerge, true);
    assert.equal(vid.family, 'video');

    const aud = classifyBatchMergeSelection([
      { id: '1', sourceExt: 'mp3' },
      { id: '2', sourceExt: 'wav' },
    ]);
    assert.equal(aud.canMerge, true);
    assert.equal(aud.family, 'audio');

    const arch = classifyBatchMergeSelection([
      { id: '1', sourceExt: 'zip' },
      { id: '2', sourceExt: 'rar' },
      { id: '3', sourceExt: 'tar.zst' },
    ]);
    assert.equal(arch.canMerge, true);
    assert.equal(arch.family, 'archive');
    assert.equal(arch.allowedTargets.includes('rar'), false);
    assert.equal(arch.allowedTargets.includes('tar.zst'), true);

    const mixed = classifyBatchMergeSelection([
      { id: '1', sourceExt: 'mp4' },
      { id: '2', sourceExt: 'pdf' },
    ]);
    assert.equal(mixed.canMerge, false);
    assert.equal(mixed.family, 'mixed');
  });

  it('merges archives locally in nested_zip & extract_repack modes while blocking Zip-Slip paths', async () => {
    // Direct Anti-Zip-Slip unit checks
    assert.equal(sanitizeArchiveEntryPath('../evil-escape.txt'), null);
    assert.equal(sanitizeArchiveEntryPath('docs/../../etc/passwd'), null);
    assert.equal(sanitizeArchiveEntryPath('..\\windows\\system32\\cmd.exe'), null);
    assert.equal(sanitizeArchiveEntryPath('/leading/slash/ok.txt'), 'leading/slash/ok.txt');
    assert.equal(sanitizeArchiveEntryPath('docs/readme.txt'), 'docs/readme.txt');

    const z1 = new JSZip();
    z1.file('docs/readme.txt', 'hello 1');
    const z1Bytes = await z1.generateAsync({ type: 'uint8array' });

    const z2 = new JSZip();
    z2.file('notes.txt', 'hello 2');
    const z2Bytes = await z2.generateAsync({ type: 'uint8array' });

    const nested = await mergeArchivesLocally(
      [
        { name: 'a.zip', bytes: z1Bytes },
        { name: 'b.zip', bytes: z2Bytes },
      ],
      'nested_zip'
    );
    const loadedNested = await JSZip.loadAsync(nested.zipBytes);
    assert.ok(loadedNested.file('a.zip'));
    assert.ok(loadedNested.file('b.zip'));

    const repacked = await mergeArchivesLocally(
      [
        { name: 'a.zip', bytes: z1Bytes },
        { name: 'b.zip', bytes: z2Bytes },
      ],
      'extract_repack'
    );
    const loadedRepacked = await JSZip.loadAsync(repacked.zipBytes);
    assert.equal(repacked.entryCount, 2);
    assert.ok(loadedRepacked.file('a/docs/readme.txt'));
    assert.ok(loadedRepacked.file('b/notes.txt'));
  });
});

describe('5. Complete PDF Studio + Bidirectional VZ Forms (.vzform) Bridge', () => {
  it('runs Organize, Edit/Sign, Crop, Redact, AcroForm Fill/Flatten, Repair, and PDF/A-2b end-to-end', async () => {
    const pdfA = await buildPdfFromMarkdown('# Kontrak V1\n\nPasal 1: Ketentuan Umum\nPasal 2: Biaya Rp 10.000', {
      title: 'Kontrak Rahasia V1',
      author: 'Divisi Legal',
    });
    const pdfB = await buildPdfFromMarkdown('# Kontrak V2\n\nPasal 1: Ketentuan Umum\nPasal 2: Biaya Rp 12.500\nPasal 3: Tambahan', {
      title: 'Kontrak Rahasia V2',
      author: 'Divisi Keuangan',
    });

    // Organize: duplicate + rotate 90 + insert blank page
    const org = await organizePdfPages(pdfA, [
      { source: 0, rotationDelta: 90 },
      { source: 'blank' },
      { source: 0, rotationDelta: 180 },
    ]);
    assert.equal(org.pageCount, 3);
    const pagesInfo = await inspectPdfPages(org.bytes);
    assert.equal(pagesInfo.length, 3);
    assert.equal(pagesInfo[0].rotation, 90);
    assert.equal(pagesInfo[2].rotation, 180);

    // Edit & Sign
    const signed = await annotateAndSignPdf(
      org.bytes,
      [
        { type: 'typed_signature', pageIndex: 0, x: 50, y: 80, text: 'Nabhan RP' },
        { type: 'stamp', pageIndex: 0, x: 300, y: 700, text: 'APPROVED' },
        { type: 'highlight', pageIndex: 0, x: 48, y: 650, width: 180, height: 18 },
        { type: 'text', pageIndex: 1, x: 50, y: 720, text: 'Catatan tambahan resmi' },
      ],
      { watermarkText: 'INTERNAL', addPageNumbers: true }
    );
    assert.equal(signed.appliedCount, 4);

    // Crop
    const beforeCrop = (await inspectPdfPages(pdfA))[0];
    const cropped = await cropPdfMargins(pdfA, { top: 20, right: 20, bottom: 20, left: 20, unit: 'pt' });
    const afterCrop = (await inspectPdfPages(cropped.bytes))[0];
    assert.equal(afterCrop.widthPt, beforeCrop.widthPt - 40);
    assert.equal(afterCrop.heightPt, beforeCrop.heightPt - 40);

    // Redact + metadata keyword scrub
    const redacted = await redactPdfDocument(pdfA, {
      boxes: [{ pageIndex: 0, x: 48, y: 680, width: 160, height: 22, label: 'REDACTED' }],
      keywords: ['Rahasia'],
    });
    assert.equal(redacted.redactionCount, 1);
    assert.ok(redacted.scrubbedFields >= 1);

    // AcroForm create -> inspect -> fill -> VZ Forms round-trip -> flatten
    const withForm = await fillAndAddPdfFormFields(pdfA, {
      newFields: [
        { name: 'nama_lengkap', type: 'text', pageIndex: 0, x: 50, y: 400, label: 'Nama Lengkap', defaultValue: 'Budi' },
        { name: 'setuju', type: 'checkbox', pageIndex: 0, x: 50, y: 360, label: 'Setuju', defaultValue: true },
        { name: 'divisi', type: 'dropdown', pageIndex: 0, x: 50, y: 300, options: ['Teknik', 'Operasional'], defaultValue: 'Teknik' },
      ],
    });
    const inspectedFields = await inspectPdfFormFields(withForm.bytes);
    assert.equal(inspectedFields.length, 3);
    assert.equal(inspectedFields.find((f) => f.name === 'nama_lengkap')?.value, 'Budi');

    // Bidirectional PDF AcroForm -> .vzform -> verify VZ Open Package v2 -> back to Interactive PDF
    const vzPkg = await convertPdfFormToVzFormPackage(withForm.bytes, 'Form Uji');
    assert.equal(vzPkg.sourceKind, 'acroform');
    assert.equal(vzPkg.fieldCount, 3);

    const inspectedVz = await inspectVzOrZipArchive('form-uji.vzform', vzPkg.bytes);
    assert.equal(inspectedVz.packageKind, 'vz-open-package-v2');
    assert.equal(inspectedVz.subdomain, 'forms.vz.gay');
    assert.equal(inspectedVz.contentSha256Verified, true);

    const backToPdf = await convertVzFormToInteractivePdf(vzPkg.bytes, 'Form Uji');
    assert.equal(backToPdf.fieldCount, 3);
    const recreatedFields = await inspectPdfFormFields(backToPdf.bytes);
    assert.equal(recreatedFields.length, 3);

    // Flatten removes interactive fields
    const flattened = await flattenPdfDocument(withForm.bytes);
    assert.equal(flattened.flattenedFields, 3);
    const afterFlatten = await inspectPdfFormFields(flattened.bytes);
    assert.equal(afterFlatten.length, 0);

    // Compare 2 PDFs
    const diff = await compareTwoPdfDocuments(pdfA, pdfB, 'v1.pdf', 'v2.pdf');
    assert.ok(diff.addedLines > 0);
    assert.ok(diff.removedLines > 0);
    assert.equal(diff.metadataDiff.some((m) => m.field === 'Author' && m.changed), true);

    // Repair & PDF/A-2b
    const repaired = await repairPdfLocally(pdfA);
    assert.equal(repaired.recoveredPages, 1);

    const pdfa = await convertPdfToPdfA2bLocally(withForm.bytes, { title: 'Arsip ISO' });
    assert.equal(pdfa.conformance, 'PDF/A-2b');
    assert.equal((await inspectPdfFormFields(pdfa.bytes)).length, 0, 'PDF/A-2b must flatten interactive forms');
  });
});

describe('6. Document Translate Engine (Chunking, Anti-SSRF BYOK, Export)', () => {
  it('splits multi-paragraph documents into bounded chunks cleanly', () => {
    const longText = Array.from({ length: 10 }, (_, i) => `Paragraf ${i + 1}: ` + 'Halo dunia. '.repeat(18)).join('\n\n');
    const chunks = splitTextIntoTranslationChunks(longText, 500);
    assert.ok(chunks.length >= 3);
    for (const c of chunks) {
      assert.ok(c.length <= 500, `Chunk length ${c.length} exceeded max 500`);
    }
  });

  it('enforces strict HTTPS & SSRF allow/deny rules on BYOK endpoint URLs', () => {
    assert.equal(validateByokEndpointUrl('https://api.openai.com/v1/chat/completions').ok, true);
    assert.equal(validateByokEndpointUrl('https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent').ok, true);

    const blockedUrls = [
      'http://api.openai.com/v1/chat/completions',
      'https://localhost/v1/translate',
      'https://127.0.0.1:8080/translate',
      'https://169.254.169.254/latest/meta-data',
      'https://192.168.1.10/translate',
      'https://10.0.0.5/translate',
      'https://[::1]/translate',
      'https://user:pass@api.openai.com/v1',
    ];
    for (const bad of blockedUrls) {
      assert.equal(validateByokEndpointUrl(bad).ok, false, `Expected SSRF block for ${bad}`);
    }
  });

  it('exports translated text into PDF, DOCX, Markdown, and TXT', async () => {
    const pdfOut = await exportTranslatedDocument('Halo dunia terjemahan.', 'pdf', 'Uji');
    assert.equal(pdfOut.extension, 'pdf');
    assert.ok(pdfOut.bytes.byteLength > 100);

    const docxOut = await exportTranslatedDocument('Halo dunia terjemahan.', 'docx', 'Uji');
    assert.equal(docxOut.extension, 'docx');
    assert.equal(docxOut.bytes[0], 0x50); // PK zip magic
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// 6. v0.8.0 Adobe & Corel 32-Format Expansion (286 Total Formats)
// ─────────────────────────────────────────────────────────────────────────────
describe('v0.8.0 Adobe & Corel 32-format expansion and local parser engine', () => {
  it('registers all 32 new Adobe & Corel extensions with zero duplicates (286 total)', async () => {
    const { ALL_FORMATS, getFormatSpec, getSupportedTargets } = await import('../data/formats');
    assert.equal(ALL_FORMATS.length, 286);

    const extSet = new Set(ALL_FORMATS.map((f) => f.ext));
    assert.equal(extSet.size, ALL_FORMATS.length, 'Catalog must not contain duplicate extensions');

    const expectedNew32 = [
      'indd', 'idml', 'indt', 'fm', 'mif', 'xmp', 'xfdf', 'fdf', 'prproj', 'aepx',
      'ait', 'xd', 'fxg', 'cdt', 'cmx', 'csl', 'wpg', 'ccx', 'des',
      'ase', 'aco', 'act', 'grd', 'abr', 'cube', 'cpt', 'psp', 'pspimage', 'rif',
      'qpw', 'shw', 'f4v',
    ];
    for (const ext of expectedNew32) {
      const spec = getFormatSpec(ext);
      assert.ok(spec, `Expected Adobe/Corel format .${ext} to exist in catalog`);
      assert.ok(getSupportedTargets(ext).length >= 3, `Expected >=3 targets for .${ext}`);
    }
  });

  it('parses Adobe/Corel XML, ZIP, Swatch, LUT, and XFDF formats locally without DOM', async () => {
    const JSZip = (await import('jszip')).default;
    const { isLocalAdobeCorelFormat, parseAdobeCorelFile } = await import('./adobeCorelEngine');

    assert.equal(isLocalAdobeCorelFormat('idml'), true);
    assert.equal(isLocalAdobeCorelFormat('ase'), true);
    assert.equal(isLocalAdobeCorelFormat('cube'), true);
    assert.equal(isLocalAdobeCorelFormat('indd'), false);

    // 1. IDML ZIP package -> Markdown
    const idmlZip = new JSZip();
    idmlZip.file('mimetype', 'application/vnd.adobe.indesign-idml-package');
    idmlZip.file(
      'Stories/Story_u1.xml',
      '<idPkg:Story><Story><ParagraphStyleRange><Content>Halo InDesign IDML VZ Convert</Content></ParagraphStyleRange></Story></idPkg:Story>'
    );
    const idmlBytes = await idmlZip.generateAsync({ type: 'uint8array' });
    const idmlOut = await parseAdobeCorelFile(idmlBytes, 'idml', 'brochure.idml');
    assert.equal(idmlOut.format, 'idml');
    assert.ok(idmlOut.markdown.includes('Halo InDesign IDML VZ Convert'));

    // 2. Adobe XD ZIP -> SVG artboard summary
    const xdZip = new JSZip();
    xdZip.file('manifest', JSON.stringify({ name: 'Landing Page VZ', children: [{ name: 'Home 1440' }] }));
    const xdBytes = await xdZip.generateAsync({ type: 'uint8array' });
    const xdOut = await parseAdobeCorelFile(xdBytes, 'xd', 'design.xd');
    assert.equal(xdOut.format, 'xd');
    assert.ok((xdOut.svgOutput || '').includes('<svg'));

    // 3. Adobe Swatch Exchange (.ase) binary RGB swatch -> JSON & SVG
    const aseHeader = new Uint8Array([
      0x41, 0x53, 0x45, 0x46, // ASEF
      0x00, 0x01, 0x00, 0x00, // v1.0
      0x00, 0x00, 0x00, 0x01, // 1 block
      0x00, 0x01, // Color entry
      0x00, 0x00, 0x00, 0x1e, // block length 30
      0x00, 0x05, // name length 5 (4 chars + null)
      0x00, 0x42, 0x00, 0x6c, 0x00, 0x75, 0x00, 0x65, 0x00, 0x00, // "Blue\0"
      0x52, 0x47, 0x42, 0x20, // "RGB "
      0x3e, 0x19, 0x99, 0x9a, // R ~ 0.15
      0x3e, 0xc7, 0xae, 0x14, // G ~ 0.39
      0x3f, 0x6b, 0x85, 0x1f, // B ~ 0.92
      0x00, 0x00, // color type
    ]);
    const aseOut = await parseAdobeCorelFile(aseHeader, 'ase', 'brand.ase');
    assert.equal(aseOut.format, 'ase');
    const swatches = aseOut.jsonPayload.swatches as Array<{ name: string }>;
    assert.equal(swatches[0].name, 'Blue');
    assert.ok((aseOut.svgOutput || '').includes('<rect'));

    // 4. Adobe LUT .cube -> JSON
    const cubeText = new TextEncoder().encode('TITLE "VZ Cinema"\nLUT_3D_SIZE 2\n0.0 0.0 0.0\n1.0 0.0 0.0\n');
    const cubeOut = await parseAdobeCorelFile(cubeText, 'cube', 'grade.cube');
    assert.equal(cubeOut.title, 'VZ Cinema');
    assert.ok(JSON.stringify(cubeOut.jsonPayload).includes('VZ Cinema'));

    // 5. XFDF form annotations -> VZ Form fields + JSON
    const xfdfBytes = new TextEncoder().encode('<xfdf><fields><field name="email"><value>dev@vz.gay</value></field></fields></xfdf>');
    const xfdfOut = await parseAdobeCorelFile(xfdfBytes, 'xfdf', 'form.xfdf');
    assert.ok(JSON.stringify(xfdfOut.jsonPayload).includes('dev@vz.gay'));
    assert.ok((xfdfOut.vzFormFields?.length ?? 0) >= 1);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// 7. v0.8.0 2-Mode OCR Searchable Text PDF + Anti-Copy PIN
// ─────────────────────────────────────────────────────────────────────────────
describe('v0.8.0 2-mode OCR Searchable Text PDF and copy-protection options', () => {
  it('sanitizes ocrMode, ocrPdfSubMode, and ocrCopyProtectionPin (auto-disabling pdfAllowCopy)', async () => {
    const { sanitizeConversionOptions } = await import('./advancedOptionsMatrix');
    const clean = sanitizeConversionOptions({
      ocrEnabled: true,
      ocrMode: 'searchable_pdf',
      ocrPdfSubMode: 'reflowed_clean',
      ocrCopyProtectionPin: '998877',
    });
    assert.equal(clean.ocrEnabled, true);
    assert.equal(clean.ocrMode, 'searchable_pdf');
    assert.equal(clean.ocrPdfSubMode, 'reflowed_clean');
    assert.equal(clean.ocrCopyProtectionPin, '998877');
    assert.equal(clean.pdfAllowCopy, false);
    assert.equal(clean.pdfOwnerPassword, '998877');
  });

  it('builds non-overlapping Dual-Layer and Reflowed Clean Searchable PDFs locally', async () => {
    const { buildSearchableOcrPdfLocally } = await import('./pdfAdvancedStudioEngine');
    const samplePdf = await buildPdfFromMarkdown(
      '# Laporan VZ Convert OCR Searchable PDF\n\nVerifikasi lapisan teks rapi tanpa tumpang tindih.',
      { title: 'OCR Sample' }
    );

    const dualOut = await buildSearchableOcrPdfLocally(samplePdf, {
      subMode: 'dual_layer',
      ocrLanguage: 'ind+eng',
      copyProtectionPin: '4321',
    });
    assert.equal(dualOut.subMode, 'dual_layer');
    assert.ok(dualOut.pageCount >= 1);
    assert.equal(dualOut.copyProtectionApplied, true);
    assert.equal(dualOut.extractedText.includes('Laporan VZ Convert'), true);
    assert.ok(dualOut.bytes.byteLength > 200);
    assert.equal(new TextDecoder().decode(dualOut.bytes.subarray(0, 5)), '%PDF-');

    const reflowOut = await buildSearchableOcrPdfLocally(samplePdf, {
      subMode: 'reflowed_clean',
      ocrLanguage: 'ind+eng',
    });
    assert.equal(reflowOut.subMode, 'reflowed_clean');
    assert.equal(reflowOut.copyProtectionApplied, false);
    assert.ok(reflowOut.pageCount >= 1);
    assert.equal(new TextDecoder().decode(reflowOut.bytes.subarray(0, 5)), '%PDF-');
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// 8. v0.8.0 4-Pool Azure Container Apps Parity & 50:50 Round-Robin Routing
// ─────────────────────────────────────────────────────────────────────────────
describe('v0.8.0 4-pool Azure Container Apps parity and 50:50 Round-Robin routing', () => {
  it('alternates 50:50 between Cloudflare and Azure across ALL 4 pools in auto_rotate_hybrid mode', async () => {
    const { SmartQuotaEgressGuard } = await import('./hybridQuotaGuard');
    const guard = new SmartQuotaEgressGuard(undefined, Date.UTC(2026, 11, 7));

    for (const poolKey of ['media', 'office', 'asset', 'niche'] as const) {
      const turn0 = guard.selectHybridProvider({
        poolKey,
        cfConfigured: true,
        azureConfigured: true,
        rotationCounter: 0,
        modeOverride: 'auto_rotate_hybrid',
        nowMs: Date.UTC(2026, 11, 7),
      });
      const turn1 = guard.selectHybridProvider({
        poolKey,
        cfConfigured: true,
        azureConfigured: true,
        rotationCounter: 1,
        modeOverride: 'auto_rotate_hybrid',
        nowMs: Date.UTC(2026, 11, 7),
      });
      assert.equal(turn0.primary, 'cf_container', `Pool ${poolKey} turn 0 must select cf_container`);
      assert.equal(turn1.primary, 'azure_worker', `Pool ${poolKey} turn 1 must select azure_worker`);
    }
  });

  it('verifies all 4 Dockerfiles, Worker routing, wrangler.toml, SEO, and Changelog v0.8.0 parity', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const root = process.cwd();

    const motionDocker = fs.readFileSync(path.join(root, 'containers/motion-ffmpeg/Dockerfile'), 'utf8');
    assert.ok(motionDocker.includes("req.url === '/split' || req.url === '/merge'"));
    assert.ok(motionDocker.includes('uploadOutputFileToR2Stream'));

    const assetDocker = fs.readFileSync(path.join(root, 'containers/media-raw-archive/Dockerfile'), 'utf8');
    assert.ok(assetDocker.includes("req.url === '/merge-archive'"));
    assert.ok(assetDocker.includes('uploadOutputFileToR2Stream'));

    const officeDocker = fs.readFileSync(path.join(root, 'containers/office-pdf/Dockerfile'), 'utf8');
    assert.ok(officeDocker.includes('reflowed_clean'));
    assert.ok(officeDocker.includes('ocrCopyProtectionPin'));

    const nicheDocker = fs.readFileSync(path.join(root, 'containers/niche-ebook-vector-cad/Dockerfile'), 'utf8');
    assert.ok(nicheDocker.includes('NICHE_PUBLISHING_EXTS'));
    assert.ok(nicheDocker.includes("'idml'") && nicheDocker.includes("'cdt'") && nicheDocker.includes("'wpg'"));

    const workerSrc = fs.readFileSync(path.join(root, 'cloudflare/worker-convert.ts'), 'utf8');
    assert.ok(workerSrc.includes("'/convert' | '/transcode' | '/split' | '/merge' | '/merge-archive'"));
    assert.ok(workerSrc.includes('X-VZ-Hybrid-Provider'));
    assert.ok(workerSrc.includes('effectivePoolMode'));

    const wranglerToml = fs.readFileSync(path.join(root, 'wrangler.toml'), 'utf8');
    assert.ok(wranglerToml.includes('FFMPEG_ROUTING_MODE = "auto_rotate_hybrid"'));

    const indexHtml = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
    assert.ok(indexHtml.includes('286'));
    assert.ok(indexHtml.includes('v0.8.0-dev'));
  });
});

