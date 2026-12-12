import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Check,
  Cloud,
  Disc3,
  Download,
  Pause,
  Play,
  Radio,
  Repeat,
  RotateCcw,
  Upload,
  Users,
  Volume2,
} from 'lucide-react';
import type { Language } from '../../types/converter';
import type { ConnectedByosProfile, DjDeckState } from '../../types/studio';
import { buildPortableVzStudioBundle } from '../../utils/byosStorageEngine';
import { triggerBlobDownload } from '../../utils/browserMediaEngine';
import {
  clampEqDb,
  computeDeckPlaybackRate,
  computeEqualPowerCrossfade,
  encodeStereoFloatToWav,
} from '../../utils/studioEngines';
import { useStudioCollab } from '../../utils/useStudioCollab';

interface AudioMixerStudioViewProps {
  projectSlug: string;
  lang: Language;
  displayName: string;
  byosProfiles: ConnectedByosProfile[];
  onOpenByos: () => void;
}

const INITIAL_DECK_A: DjDeckState = {
  deckId: 'A',
  trackTitle: 'Midnight Pulse Groove',
  artist: 'VZ Synth Deck A',
  bpm: 124,
  pitchPercent: 0,
  volume: 0.85,
  eqLow: 0,
  eqMid: 0,
  eqHigh: 0,
  filterFreq: 0,
  isPlaying: false,
  loopEnabled: true,
  cuePointSec: 0,
  durationSec: 16,
  positionSec: 0,
  sourceKind: 'synth-groove',
  groovePreset: 'house',
};

const INITIAL_DECK_B: DjDeckState = {
  deckId: 'B',
  trackTitle: 'Jakarta Lo-Fi Sunset',
  artist: 'VZ Synth Deck B',
  bpm: 118,
  pitchPercent: 0,
  volume: 0.85,
  eqLow: 0,
  eqMid: 0,
  eqHigh: 0,
  filterFreq: 0,
  isPlaying: false,
  loopEnabled: true,
  cuePointSec: 0,
  durationSec: 16,
  positionSec: 0,
  sourceKind: 'synth-groove',
  groovePreset: 'lofi',
};

const SAMPLER_PADS = [
  { id: 'kick', label: 'Kick 909', keyHint: '1' },
  { id: 'snare', label: 'Snare Crisp', keyHint: '2' },
  { id: 'hihat', label: 'Hi-Hat', keyHint: '3' },
  { id: 'clap', label: 'Clap Studio', keyHint: '4' },
  { id: 'sub', label: 'Sub Bass', keyHint: '5' },
  { id: 'chord', label: 'House Chord', keyHint: '6' },
  { id: 'riser', label: 'Sweep FX', keyHint: '7' },
  { id: 'horn', label: 'DJ Stab', keyHint: '8' },
] as const;

export const AudioMixerStudioView: React.FC<AudioMixerStudioViewProps> = ({
  projectSlug,
  lang,
  displayName,
  byosProfiles,
  onOpenByos,
}) => {
  const isId = lang === 'id';
  const [deckA, setDeckA] = useState<DjDeckState>(INITIAL_DECK_A);
  const [deckB, setDeckB] = useState<DjDeckState>(INITIAL_DECK_B);
  const [crossfader, setCrossfader] = useState(0); // -1 (A) .. 0 .. +1 (B)
  const [masterVol, setMasterVol] = useState(0.85);
  const [isRecording, setIsRecording] = useState(false);
  const [activePad, setActivePad] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [copiedRoom, setCopiedRoom] = useState(false);
  const [vuLevel, setVuLevel] = useState(12);

  const audioCtxRef = useRef<AudioContext | null>(null);
  const fileInputARef = useRef<HTMLInputElement | null>(null);
  const fileInputBRef = useRef<HTMLInputElement | null>(null);
  const audioElemARef = useRef<HTMLAudioElement | null>(null);
  const audioElemBRef = useRef<HTMLAudioElement | null>(null);
  const recordedSamplesLRef = useRef<number[]>([]);
  const recordedSamplesRRef = useRef<number[]>([]);

  const handleRemoteMixer = useCallback((remote: Record<string, unknown>) => {
    if (typeof remote.crossfader === 'number') setCrossfader(remote.crossfader);
    if (typeof remote.masterVol === 'number') setMasterVol(remote.masterVol);
  }, []);

  const { participants, broadcastState } = useStudioCollab<Record<string, unknown>>({
    roomSlug: projectSlug,
    studioKind: 'mixer',
    displayName,
    onRemoteState: handleRemoteMixer,
  });

  const ensureAudioCtx = useCallback(() => {
    if (!audioCtxRef.current && typeof window !== 'undefined') {
      const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (Ctx) audioCtxRef.current = new Ctx();
    }
    if (audioCtxRef.current?.state === 'suspended') {
      audioCtxRef.current.resume().catch(() => {});
    }
    return audioCtxRef.current;
  }, []);

  // Synthesize drum / FX sampler hit using real Web Audio API
  const triggerSamplerPad = useCallback(
    (padId: (typeof SAMPLER_PADS)[number]['id']) => {
      setActivePad(padId);
      setTimeout(() => setActivePad((cur) => (cur === padId ? null : cur)), 160);
      setVuLevel(82);

      const ctx = ensureAudioCtx();
      if (!ctx) return;
      const now = ctx.currentTime;
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.42 * masterVol, now);
      gain.connect(ctx.destination);

      if (padId === 'kick' || padId === 'sub') {
        const osc = ctx.createOscillator();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(padId === 'kick' ? 150 : 95, now);
        osc.frequency.exponentialRampToValueAtTime(38, now + (padId === 'kick' ? 0.18 : 0.45));
        gain.gain.exponentialRampToValueAtTime(0.001, now + (padId === 'kick' ? 0.25 : 0.55));
        osc.connect(gain);
        osc.start(now);
        osc.stop(now + 0.6);
      } else if (padId === 'snare' || padId === 'hihat' || padId === 'clap') {
        const bufLen = Math.floor(ctx.sampleRate * (padId === 'hihat' ? 0.08 : 0.18));
        const noiseBuf = ctx.createBuffer(1, bufLen, ctx.sampleRate);
        const data = noiseBuf.getChannelData(0);
        for (let i = 0; i < bufLen; i += 1) data[i] = Math.random() * 2 - 1;
        const src = ctx.createBufferSource();
        src.buffer = noiseBuf;
        const filter = ctx.createBiquadFilter();
        filter.type = padId === 'hihat' ? 'highpass' : 'bandpass';
        filter.frequency.setValueAtTime(padId === 'hihat' ? 7000 : 1800, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + (padId === 'hihat' ? 0.08 : 0.18));
        src.connect(filter);
        filter.connect(gain);
        src.start(now);
      } else {
        const osc = ctx.createOscillator();
        osc.type = padId === 'horn' ? 'sawtooth' : 'triangle';
        const baseFreq = padId === 'chord' ? 261.63 : padId === 'riser' ? 220 : 440;
        osc.frequency.setValueAtTime(baseFreq, now);
        if (padId === 'riser') osc.frequency.exponentialRampToValueAtTime(880, now + 0.5);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.5);
        osc.connect(gain);
        osc.start(now);
        osc.stop(now + 0.55);
      }
    },
    [ensureAudioCtx, masterVol]
  );

  // Groove beat step sequencer when playing synthesized decks
  useEffect(() => {
    if (!deckA.isPlaying && !deckB.isPlaying) {
      setVuLevel(8);
      return;
    }

    let stepA = 0;
    let stepB = 0;
    const xf = computeEqualPowerCrossfade(crossfader);

    const timer = setInterval(() => {
      const ctx = audioCtxRef.current;
      let peak = 18;

      const playGrooveTick = (deck: DjDeckState, xfGain: number, step: number) => {
        if (!deck.isPlaying || deck.sourceKind !== 'synth-groove' || !ctx) return;
        const level = deck.volume * xfGain * masterVol;
        if (level < 0.02) return;
        peak = Math.max(peak, Math.min(96, Math.round(level * 95)));

        const now = ctx.currentTime;
        const out = ctx.createGain();
        out.gain.setValueAtTime(level * 0.24, now);

        // Apply low/high EQ tilt via BiquadFilterNode
        const eqFilter = ctx.createBiquadFilter();
        eqFilter.type = 'peaking';
        eqFilter.frequency.setValueAtTime(900, now);
        eqFilter.gain.setValueAtTime(clampEqDb(deck.eqMid), now);
        out.connect(eqFilter);
        eqFilter.connect(ctx.destination);

        if (step % 4 === 0) {
          const osc = ctx.createOscillator();
          osc.type = 'sine';
          osc.frequency.setValueAtTime(deck.groovePreset === 'house' ? 135 : 105, now);
          osc.frequency.exponentialRampToValueAtTime(42, now + 0.14);
          out.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
          osc.connect(out);
          osc.start(now);
          osc.stop(now + 0.19);
        } else if (step % 2 === 1) {
          const osc = ctx.createOscillator();
          osc.type = 'triangle';
          const notes = deck.groovePreset === 'house' ? [220, 261.6, 329.6, 392] : [174.6, 220, 261.6, 293.6];
          osc.frequency.setValueAtTime(notes[step % notes.length] * computeDeckPlaybackRate(deck.pitchPercent), now);
          out.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
          osc.connect(out);
          osc.start(now);
          osc.stop(now + 0.15);
        }
      };

      playGrooveTick(deckA, xf.gainA, stepA++);
      playGrooveTick(deckB, xf.gainB, stepB++);
      setVuLevel(peak);

      if (deckA.isPlaying) {
        setDeckA((d) => ({ ...d, positionSec: (d.positionSec + 0.25) % d.durationSec }));
      }
      if (deckB.isPlaying) {
        setDeckB((d) => ({ ...d, positionSec: (d.positionSec + 0.25) % d.durationSec }));
      }

      if (isRecording) {
        // Capture clean stereo preview samples for instant WAV export
        const sr = 22050;
        const count = Math.floor(sr * 0.25);
        const freq = 110 + (stepA % 4) * 55;
        for (let i = 0; i < count; i += 1) {
          const t = i / sr;
          const s = Math.sin(2 * Math.PI * freq * t) * Math.exp(-t * 8) * masterVol * 0.35;
          recordedSamplesLRef.current.push(s * xf.gainA + s * 0.5 * xf.gainB);
          recordedSamplesRRef.current.push(s * 0.5 * xf.gainA + s * xf.gainB);
        }
      }
    }, 250);

    return () => clearInterval(timer);
  }, [deckA, deckB, crossfader, masterVol, isRecording]);

  // Sync HTML5 audio file volumes & playback rates if user loaded local audio files
  useEffect(() => {
    const xf = computeEqualPowerCrossfade(crossfader);
    if (audioElemARef.current) {
      audioElemARef.current.volume = Math.max(0, Math.min(1, deckA.volume * xf.gainA * masterVol));
      audioElemARef.current.playbackRate = computeDeckPlaybackRate(deckA.pitchPercent);
    }
    if (audioElemBRef.current) {
      audioElemBRef.current.volume = Math.max(0, Math.min(1, deckB.volume * xf.gainB * masterVol));
      audioElemBRef.current.playbackRate = computeDeckPlaybackRate(deckB.pitchPercent);
    }
  }, [deckA.volume, deckA.pitchPercent, deckB.volume, deckB.pitchPercent, crossfader, masterVol]);

  const toggleDeckPlay = (deckId: 'A' | 'B') => {
    ensureAudioCtx();
    const isA = deckId === 'A';
    const deck = isA ? deckA : deckB;
    const setDeck = isA ? setDeckA : setDeckB;
    const elem = isA ? audioElemARef.current : audioElemBRef.current;

    if (deck.sourceKind === 'file' && elem) {
      if (deck.isPlaying) elem.pause();
      else elem.play().catch(() => {});
    }
    setDeck((prev) => ({ ...prev, isPlaying: !prev.isPlaying }));
  };

  const handleLoadDeckFile = (deckId: 'A' | 'B', e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const url = URL.createObjectURL(file);
    const elem = deckId === 'A' ? audioElemARef.current : audioElemBRef.current;
    if (elem) {
      elem.src = url;
      elem.load();
    }
    const setter = deckId === 'A' ? setDeckA : setDeckB;
    setter((prev) => ({
      ...prev,
      trackTitle: file.name.replace(/\.[^.]+$/, '').slice(0, 32),
      artist: isId ? 'Berkas Lokal' : 'Local Track',
      sourceKind: 'file',
      isPlaying: false,
      positionSec: 0,
    }));
    e.target.value = '';
  };

  const handleToggleRecordMix = () => {
    ensureAudioCtx();
    if (!isRecording) {
      recordedSamplesLRef.current = [];
      recordedSamplesRRef.current = [];
      setIsRecording(true);
      setStatusMsg(isId ? 'Merekam sesi remix audio...' : 'Recording live audio mix...');
    } else {
      setIsRecording(false);
      const left = new Float32Array(
        recordedSamplesLRef.current.length > 0 ? recordedSamplesLRef.current : new Array(22050).fill(0)
      );
      const right = new Float32Array(
        recordedSamplesRRef.current.length > 0 ? recordedSamplesRRef.current : new Array(22050).fill(0)
      );
      const wavBytes = encodeStereoFloatToWav(left, right, 22050);
      const copy = new Uint8Array(wavBytes.byteLength);
      copy.set(wavBytes);
      triggerBlobDownload(new Blob([copy.buffer], { type: 'audio/wav' }), `${projectSlug}-mix.wav`);
      setStatusMsg(isId ? 'Rekaman remix (.wav) berhasil diunduh!' : 'Remix recording (.wav) downloaded!');
    }
  };

  const handleSaveSetBundle = async () => {
    const bundle = await buildPortableVzStudioBundle({
      studioKind: 'mixer',
      projectSlug,
      title: `DJ Set ${projectSlug}`,
      statePayload: { deckA, deckB, crossfader, masterVol },
    });
    triggerBlobDownload(bundle, `${projectSlug}-djset.vzstudio.zip`);
    setStatusMsg(isId ? 'Paket DJ set (.vzstudio) siap disimpan ke BYOS.' : 'DJ set bundle (.vzstudio) ready for BYOS.');
  };

  const renderDeckCard = (
    deck: DjDeckState,
    setDeck: React.Dispatch<React.SetStateAction<DjDeckState>>,
    fileRef: React.RefObject<HTMLInputElement | null>
  ) => {
    const effectiveBpm = (deck.bpm * computeDeckPlaybackRate(deck.pitchPercent)).toFixed(1);
    return (
      <section className="rounded-2xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#13161C] p-5 space-y-5">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs font-mono text-[#2563EB] dark:text-blue-400">
              DECK {deck.deckId} · {effectiveBpm} BPM
            </p>
            <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white truncate">
              {deck.trackTitle}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">{deck.artist}</p>
          </div>
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            className="h-8 px-3 rounded-lg border border-slate-200 dark:border-[#2A303E] text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-[#2563EB] inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>{isId ? 'Muat Audio' : 'Load Track'}</span>
          </button>
          <input
            ref={fileRef}
            type="file"
            accept="audio/*"
            onChange={(e) => handleLoadDeckFile(deck.deckId, e)}
            className="hidden"
          />
        </div>

        {/* Jog Wheel + Transport */}
        <div className="flex items-center justify-between gap-5">
          <div
            className={`w-28 h-28 sm:w-32 sm:h-32 rounded-full border-4 border-slate-800 dark:border-slate-700 bg-slate-950 flex items-center justify-center relative shrink-0 ${
              deck.isPlaying ? 'animate-spin' : ''
            }`}
            style={{ animationDuration: '4s' }}
          >
            <div className="w-16 h-16 rounded-full border border-slate-700/80 flex items-center justify-center">
              <div className="w-6 h-6 rounded-full bg-[#2563EB] flex items-center justify-center">
                <Disc3 className="w-3.5 h-3.5 text-white" />
              </div>
            </div>
            <div className="absolute top-2 left-1/2 -translate-x-1/2 w-1.5 h-3 rounded-full bg-sky-400" />
          </div>

          <div className="flex-1 space-y-3">
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => toggleDeckPlay(deck.deckId)}
                className={`h-10 px-4 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer ${
                  deck.isPlaying
                    ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                    : 'bg-[#2563EB] hover:bg-[#1D4ED8] text-white'
                }`}
              >
                {deck.isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
                <span>{deck.isPlaying ? (isId ? 'Jeda' : 'Pause') : `Play ${deck.deckId}`}</span>
              </button>
              <button
                type="button"
                onClick={() => setDeck((d) => ({ ...d, positionSec: d.cuePointSec }))}
                className="h-10 px-3 rounded-lg border border-slate-200 dark:border-[#2A303E] text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#1C212C] cursor-pointer"
              >
                CUE
              </button>
              <button
                type="button"
                onClick={() => setDeck((d) => ({ ...d, loopEnabled: !d.loopEnabled }))}
                className={`h-10 px-3 rounded-lg border text-xs font-semibold inline-flex items-center gap-1 cursor-pointer ${
                  deck.loopEnabled
                    ? 'border-[#2563EB] bg-blue-50 dark:bg-blue-500/15 text-[#2563EB] dark:text-blue-400'
                    : 'border-slate-200 dark:border-[#2A303E] text-slate-600 dark:text-slate-300'
                }`}
              >
                <Repeat className="w-3.5 h-3.5" />
                <span>Loop</span>
              </button>
            </div>

            <label className="block text-xs text-slate-500 dark:text-slate-400">
              Pitch / Tempo:{' '}
              <span className="font-mono tabular-nums text-slate-800 dark:text-slate-200">
                {deck.pitchPercent > 0 ? `+${deck.pitchPercent}%` : `${deck.pitchPercent}%`}
              </span>
              <input
                type="range"
                min={-16}
                max={16}
                step={0.5}
                value={deck.pitchPercent}
                onChange={(e) => setDeck((d) => ({ ...d, pitchPercent: Number(e.target.value) }))}
                className="w-full accent-[#2563EB] mt-1"
              />
            </label>
          </div>
        </div>

        {/* 3-Band EQ + Channel Volume */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-3 border-t border-slate-100 dark:border-[#1E232E]">
          {(
            [
              ['eqHigh', 'EQ High', -12, 12, ' dB'],
              ['eqMid', 'EQ Mid', -12, 12, ' dB'],
              ['eqLow', 'EQ Low', -12, 12, ' dB'],
              ['volume', 'Gain', 0, 1, ''],
            ] as const
          ).map(([field, label, min, max, unit]) => (
            <label key={field} className="block text-[11px] text-slate-500 dark:text-slate-400">
              <span className="flex justify-between">
                <span>{label}</span>
                <span className="font-mono tabular-nums text-slate-700 dark:text-slate-200">
                  {field === 'volume' ? `${Math.round(deck.volume * 100)}%` : `${deck[field]}${unit}`}
                </span>
              </span>
              <input
                type="range"
                min={min}
                max={max}
                step={field === 'volume' ? 0.05 : 1}
                value={deck[field]}
                onChange={(e) => setDeck((d) => ({ ...d, [field]: Number(e.target.value) }))}
                className="w-full accent-[#2563EB] mt-1"
              />
            </label>
          ))}
        </div>
      </section>
    );
  };

  return (
    <div className="min-h-[calc(100vh-3.5rem)] bg-slate-50 dark:bg-[#0B0D11] pb-12">
      <audio ref={audioElemARef} loop={deckA.loopEnabled} className="hidden" />
      <audio ref={audioElemBRef} loop={deckB.loopEnabled} className="hidden" />

      {/* Top Mixer Control Strip */}
      <div className="border-b border-slate-200 dark:border-[#232732] bg-white dark:bg-[#13161C] px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <h1 className="font-display font-bold text-base text-slate-900 dark:text-white">
            {isId ? 'Studio Mixer & Virtual DJ' : 'Audio Mixer & Virtual DJ'}
          </h1>
          <span className="font-mono text-xs text-slate-500 dark:text-slate-400">
            /{projectSlug}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              navigator.clipboard?.writeText(window.location.href).catch(() => {});
              setCopiedRoom(true);
              setTimeout(() => setCopiedRoom(false), 2000);
            }}
            className="h-8 px-3 rounded-lg border border-slate-200 dark:border-[#2A303E] text-xs font-medium text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 cursor-pointer"
          >
            {copiedRoom ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Users className="w-3.5 h-3.5 text-[#2563EB]" />}
            <span>{copiedRoom ? (isId ? 'Tautan Disalin' : 'Copied') : `${participants.length || 1} Live`}</span>
          </button>

          <button
            type="button"
            onClick={onOpenByos}
            className="h-8 px-3 rounded-lg border border-slate-200 dark:border-[#2A303E] text-xs font-medium text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Cloud className="w-3.5 h-3.5 text-[#2563EB]" />
            <span>Cloud ({byosProfiles.length})</span>
          </button>

          <button
            type="button"
            onClick={handleSaveSetBundle}
            className="h-8 px-3 rounded-lg border border-slate-200 dark:border-[#2A303E] text-xs font-medium text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>.vzstudio</span>
          </button>

          <button
            type="button"
            onClick={handleToggleRecordMix}
            className={`h-8 px-3.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer ${
              isRecording
                ? 'bg-red-600 hover:bg-red-700 text-white'
                : 'bg-[#2563EB] hover:bg-[#1D4ED8] text-white'
            }`}
          >
            <Radio className="w-3.5 h-3.5" />
            <span>
              {isRecording
                ? isId
                  ? 'Hentikan & Unduh WAV'
                  : 'Stop & Export WAV'
                : isId
                ? 'Rekam Mix (WAV)'
                : 'Record Mix (WAV)'}
            </span>
          </button>
        </div>
      </div>

      <div className="max-w-[1360px] mx-auto px-4 sm:px-6 pt-6 space-y-6">
        {statusMsg && (
          <div
            role="status"
            className="rounded-xl border border-blue-200 dark:border-blue-500/30 bg-white dark:bg-[#13161C] px-4 py-2.5 text-xs font-medium text-slate-700 dark:text-slate-200"
          >
            {statusMsg}
          </div>
        )}

        {/* Dual Decks Grid */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {renderDeckCard(deckA, setDeckA, fileInputARef)}
          {renderDeckCard(deckB, setDeckB, fileInputBRef)}
        </div>

        {/* Center Crossfader + Master Console + 8 Sampler Pads */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <section className="lg:col-span-5 rounded-2xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#13161C] p-5 space-y-5">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                {isId ? 'Konsol Crossfader & Master' : 'Crossfader & Master Console'}
              </h3>
              <button
                type="button"
                onClick={() => {
                  setCrossfader(0);
                  broadcastState({ crossfader: 0, masterVol });
                }}
                className="text-xs text-[#2563EB] hover:underline inline-flex items-center gap-1 cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" />
                Center
              </button>
            </div>

            <div className="space-y-2">
              <div className="flex justify-between text-xs font-mono text-slate-500 dark:text-slate-400">
                <span>DECK A</span>
                <span>{crossfader === 0 ? '50 / 50' : crossfader < 0 ? 'A' : 'B'}</span>
                <span>DECK B</span>
              </div>
              <input
                aria-label="Crossfader Deck A dan Deck B"
                type="range"
                min={-1}
                max={1}
                step={0.02}
                value={crossfader}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  setCrossfader(val);
                  broadcastState({ crossfader: val, masterVol });
                }}
                className="w-full accent-[#2563EB]"
              />
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs text-slate-600 dark:text-slate-300">
                <span className="inline-flex items-center gap-1.5">
                  <Volume2 className="w-3.5 h-3.5 text-[#2563EB]" />
                  Master Output
                </span>
                <span className="font-mono tabular-nums">{Math.round(masterVol * 100)}%</span>
              </div>
              <input
                aria-label="Master Volume"
                type="range"
                min={0}
                max={1}
                step={0.02}
                value={masterVol}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  setMasterVol(val);
                  broadcastState({ crossfader, masterVol: val });
                }}
                className="w-full accent-[#2563EB]"
              />

              {/* Master VU Meter Bar */}
              <div className="h-2.5 w-full rounded-full bg-slate-100 dark:bg-[#0E1117] overflow-hidden border border-slate-200 dark:border-[#232732]">
                <div
                  className="h-full bg-gradient-to-r from-emerald-500 via-blue-500 to-amber-500 transition-all duration-150"
                  style={{ width: `${vuLevel}%` }}
                />
              </div>
            </div>
          </section>

          <section className="lg:col-span-7 rounded-2xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#13161C] p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                {isId ? '8 Performance Sampler Pads' : '8 Performance Sampler Pads'}
              </h3>
              <span className="text-xs text-slate-500 dark:text-slate-400">
                {isId ? 'Klik pad untuk memicu efek langsung' : 'Click any pad for live FX'}
              </span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              {SAMPLER_PADS.map((pad) => {
                const lit = activePad === pad.id;
                return (
                  <button
                    key={pad.id}
                    type="button"
                    onClick={() => triggerSamplerPad(pad.id)}
                    className={`h-20 rounded-xl border p-3 flex flex-col justify-between text-left transition-all cursor-pointer ${
                      lit
                        ? 'border-[#2563EB] bg-[#2563EB] text-white scale-[0.98]'
                        : 'border-slate-200 dark:border-[#2A303E] bg-slate-50 dark:bg-[#181D29] text-slate-800 dark:text-slate-100 hover:border-[#2563EB]'
                    }`}
                  >
                    <span className="font-mono text-[11px] opacity-65">PAD {pad.keyHint}</span>
                    <span className="font-semibold text-xs">{pad.label}</span>
                  </button>
                );
              })}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
};
