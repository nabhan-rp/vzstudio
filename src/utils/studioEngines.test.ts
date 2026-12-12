import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCanvasFilterString,
  buildVzVideoHandoffManifest,
  computeEqualPowerCrossfade,
  computeTimelineDurationSec,
  DEFAULT_DESIGN_ADJUSTMENTS,
  encodeStereoFloatToWav,
  reorderDesignLayer,
  serializeDesignDocumentToSvg,
  splitTimelineClipAtPlayhead,
} from './studioEngines';
import { BYOS_PROVIDERS, validateByosEndpoint } from './byosStorageEngine';
import type { DesignDocumentState, TimelineClip } from '../types/studio';

test('Design engine: filter builder, layer reorder, and SVG export', () => {
  assert.equal(buildCanvasFilterString(DEFAULT_DESIGN_ADJUSTMENTS), 'none');
  const css = buildCanvasFilterString({
    ...DEFAULT_DESIGN_ADJUSTMENTS,
    brightness: 115,
    grayscale: 100,
  });
  assert.equal(css, 'brightness(115%) grayscale(100%)');

  const doc: DesignDocumentState = {
    projectSlug: 'unit-test',
    title: 'Unit Test Poster',
    width: 800,
    height: 600,
    backgroundColor: '#0F172A',
    adjustments: DEFAULT_DESIGN_ADJUSTMENTS,
    layers: [
      {
        id: 'l1',
        type: 'rect',
        name: 'Bg Box',
        x: 10,
        y: 10,
        width: 200,
        height: 100,
        rotation: 0,
        opacity: 1,
        visible: true,
        locked: false,
        blendMode: 'source-over',
        fill: '#2563EB',
      },
      {
        id: 'l2',
        type: 'text',
        name: 'Title',
        x: 20,
        y: 30,
        width: 300,
        height: 50,
        rotation: 0,
        opacity: 1,
        visible: true,
        locked: false,
        blendMode: 'source-over',
        text: 'Hello <VZ>',
        fill: '#FFFFFF',
      },
    ],
    updatedAt: new Date().toISOString(),
  };

  const reordered = reorderDesignLayer(doc.layers, 'l1', 'up');
  assert.equal(reordered[0].id, 'l2');
  assert.equal(reordered[1].id, 'l1');

  const svg = serializeDesignDocumentToSvg(doc);
  assert.ok(svg.includes('<svg xmlns="http://www.w3.org/2000/svg"'));
  assert.ok(svg.includes('Hello &lt;VZ&gt;'));
});

test('Multimedia engine: split clip at playhead, duration, and video.vz.gay handoff', () => {
  const clips: TimelineClip[] = [
    {
      id: 'c1',
      track: 'video',
      name: 'Intro',
      startSec: 0,
      durationSec: 6,
      trimInSec: 0,
      trimOutSec: 6,
      opacity: 1,
      volume: 1,
      speed: 1,
      transition: 'fade',
      colorGrade: 'none',
    },
  ];
  assert.equal(computeTimelineDurationSec(clips), 6);

  const split = splitTimelineClipAtPlayhead(clips, 'c1', 2.5);
  assert.equal(split.length, 2);
  assert.equal(split[0].durationSec, 2.5);
  assert.equal(split[1].startSec, 2.5);
  assert.equal(split[1].durationSec, 3.5);

  const manifest = buildVzVideoHandoffManifest({
    title: 'Vlog Nusantara',
    description: 'Uji handoff PeerTube serverless',
    sourceProjectSlug: 'vlog-01',
    storageBackend: 'nostr-blossom',
    aspectRatio: '16:9',
    durationSec: 42,
    tags: ['travel', 'indonesia'],
  });
  assert.equal(manifest.targetService, 'video.vz.gay');
  assert.equal(manifest.serviceStatus, 'coming_soon_api_ready');
  assert.equal(manifest.nip71EventDraft.kind, 34235);
});

test('Mixer engine: equal-power crossfader and stereo PCM WAV header', () => {
  const leftOnly = computeEqualPowerCrossfade(-1);
  assert.equal(leftOnly.gainA, 1);
  assert.equal(leftOnly.gainB, 0);

  const center = computeEqualPowerCrossfade(0);
  assert.ok(Math.abs(center.gainA - 0.7071) < 0.002);
  assert.ok(Math.abs(center.gainB - 0.7071) < 0.002);

  const wav = encodeStereoFloatToWav(new Float32Array([0, 0.5]), new Float32Array([0, -0.5]), 44100);
  assert.equal(wav.byteLength, 44 + 8);
  assert.equal(String.fromCharCode(wav[0], wav[1], wav[2], wav[3]), 'RIFF');
  assert.equal(String.fromCharCode(wav[8], wav[9], wav[10], wav[11]), 'WAVE');
});

test('BYOS storage engine: covers 13+ providers and rejects SSRF private endpoints', () => {
  assert.ok(BYOS_PROVIDERS.length >= 13);
  assert.equal(validateByosEndpoint('nextcloud', 'https://127.0.0.1/dav').valid, false);
  assert.equal(validateByosEndpoint('s3-compatible', 'https://192.168.1.10/bucket').valid, false);
  assert.equal(validateByosEndpoint('nextcloud', 'https://cloud.example.com/remote.php/dav').valid, true);
  assert.equal(validateByosEndpoint('ipfs', 'ipfs://bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi').valid, true);
  assert.equal(validateByosEndpoint('torrent', 'magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567').valid, true);
});
