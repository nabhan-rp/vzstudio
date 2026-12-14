import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AudioLines,
  Captions,
  CheckCircle2,
  Disc3,
  Download,
  Film,
  Languages,
  Loader2,
  Lock,
  Mic,
  Pause,
  Play,
  Plus,
  Search,
  Square,
  Trash2,
  Upload,
  Users,
  Volume2,
  Wand2,
} from 'lucide-react';
import type { Language } from '../../types/converter';
import type {
  DubMixMode,
  SpeakerVoiceAssignment,
  SubtitleCue,
  SubtitleStyleConfig,
  VoiceStudioHandoffPayload,
} from '../../types/studio';
import {
  renderDubbedAudioMix,
  writeVoiceStudioHandoff,
} from '../../utils/dubbingAudioMixer';
import {
  buildAutoSpeakerVoiceCast,
  DEFAULT_SUBTITLE_STYLE,
  formatVttTime,
  getActiveSubtitleCueAtTime,
  normalizeSubtitleCues,
  parseSrtOrVtt,
  resolveCueDisplayText,
  serializeCuesToSrt,
  serializeCuesToVtt,
  summarizeDetectedLanguages,
  wrapSubtitleLines,
} from '../../utils/subtitleEngine';
import {
  blobToBase64,
  generateStereoDemoTrackWav,
  requestStudioTts,
} from '../../utils/voiceClientHelpers';
import {
  findLanguageEntry,
  getVoicesForLanguage,
  GLOBAL_LANGUAGE_CATALOG,
} from '../../utils/voiceLanguageMatrix';
import { GlobalLanguagePicker } from './GlobalLanguagePicker';
import { TurnstileManagedWidget } from '../access/TurnstileManagedWidget';
import {
  resolveClientTurnstileMode,
  shouldShowProductionLoginLock,
  type StudioFeatureId,
} from '../../utils/accessPolicy';

interface VoiceStudioViewProps {
  projectSlug: string;
  lang: Language;
  onNavigate: (path: string) => void;
  isAuthenticated?: boolean;
  onRequireFeatureLogin?: (featureId: StudioFeatureId) => void;
}

type VoiceWorkspaceTab = 'stt' | 'dub' | 'tts' | 'cc';

const INITIAL_DEMO_CUES: SubtitleCue[] = [
  {
    id: 'cue-init-1',
    startSec: 0.4,
    endSec: 3.1,
    text: 'Selamat datang di VZ Media Studio.',
    sourceLang: 'id-ID',
  },
  {
    id: 'cue-init-2',
    startSec: 3.3,
    endSec: 6.6,
    text: 'Sekarang Anda dapat mentranskripsi suara dan membuat subtitle otomatis.',
    sourceLang: 'id-ID',
  },
  {
    id: 'cue-init-3',
    startSec: 6.9,
    endSec: 10.2,
    text: 'Aktifkan sulih suara cerdas agar musik latar tetap terdengar jernih.',
    sourceLang: 'id-ID',
  },
];

function downloadTextFile(filename: string, content: string, mime = 'text/plain;charset=utf-8') {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const VoiceStudioView: React.FC<VoiceStudioViewProps> = ({
  projectSlug,
  lang,
  onNavigate,
  isAuthenticated = false,
  onRequireFeatureLogin,
}) => {
  const isId = lang === 'id';
  const currentHostname = typeof window !== 'undefined' ? window.location.hostname : '';
  const isSttLocked = shouldShowProductionLoginLock({
    featureId: 'voice_stt',
    hostname: currentHostname,
    isAuthenticated,
  });
  const isTranslateLocked = shouldShowProductionLoginLock({
    featureId: 'voice_translate',
    hostname: currentHostname,
    isAuthenticated,
  });
  const isTtsLocked = shouldShowProductionLoginLock({
    featureId: 'voice_tts',
    hostname: currentHostname,
    isAuthenticated,
  });
  const sttTurnstileMode = resolveClientTurnstileMode({
    featureId: 'voice_stt',
    hostname: currentHostname,
    isAuthenticated,
  });
  const dubTurnstileMode = resolveClientTurnstileMode({
    featureId: 'voice_tts',
    hostname: currentHostname,
    isAuthenticated,
  });
  const ttsTurnstileMode = resolveClientTurnstileMode({
    featureId: 'voice_tts',
    hostname: currentHostname,
    isAuthenticated,
  });

  const [activeTab, setActiveTab] = useState<VoiceWorkspaceTab>('stt');
  const [sttTurnstileToken, setSttTurnstileToken] = useState<string | null>(null);
  const [sttTurnstileReset, setSttTurnstileReset] = useState(0);
  const [dubTurnstileToken, setDubTurnstileToken] = useState<string | null>(null);
  const [dubTurnstileReset, setDubTurnstileReset] = useState(0);
  const [ttsTurnstileToken, setTtsTurnstileToken] = useState<string | null>(null);
  const [ttsTurnstileReset, setTtsTurnstileReset] = useState(0);

  // ── Shared Cue & Style State ───────────────────────────────────────────────
  const [cues, setCues] = useState<SubtitleCue[]>(INITIAL_DEMO_CUES);
  const [subtitleStyle, setSubtitleStyle] = useState<SubtitleStyleConfig>(DEFAULT_SUBTITLE_STYLE);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // ── Tab 1: STT / Transcription State ───────────────────────────────────────
  const [sttLang, setSttLang] = useState<string>('auto');
  const [multiLangDiarization, setMultiLangDiarization] = useState<boolean>(true);
  const [sourceAudioBlob, setSourceAudioBlob] = useState<Blob | null>(null);
  const [sourceAudioUrl, setSourceAudioUrl] = useState<string | null>(null);
  const [sourceAudioName, setSourceAudioName] = useState<string>('');
  const [mediaQueue, setMediaQueue] = useState<Array<{ id: string; name: string; blob: Blob }>>([]);
  const [isRecording, setIsRecording] = useState(false);
  const [recordingSec, setRecordingSec] = useState(0);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [detectedLang, setDetectedLang] = useState<string>('id-ID');
  const [transcriptText, setTranscriptText] = useState<string>(
    INITIAL_DEMO_CUES.map((c) => c.text).join(' ')
  );
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordedChunksRef = useRef<Blob[]>([]);
  const recordTimerRef = useRef<number | null>(null);

  // ── Tab 2: Translate & Auto-Dubbing State ──────────────────────────────────
  const [dubOutputMode, setDubOutputMode] = useState<'subtitle-only' | 'translate-and-dub'>(
    'translate-and-dub'
  );
  const [targetLang, setTargetLang] = useState<string>('en-US');
  const [dubVoiceId, setDubVoiceId] = useState<string>('');
  const [dubMixMode, setDubMixMode] = useState<DubMixMode>('vocal-remove');
  const [dubRatePercent, setDubRatePercent] = useState<number>(0);
  const [bilingualSubtitles, setBilingualSubtitles] = useState<boolean>(false);
  const [speakerCastOverrides, setSpeakerCastOverrides] = useState<
    Record<string, Partial<Pick<SpeakerVoiceAssignment, 'voiceId' | 'pitchPercent' | 'ratePercent' | 'speakerLabel'>>>
  >({});
  const [dubStep, setDubStep] = useState<0 | 1 | 2 | 3 | 4>(0);
  const [isProcessingDub, setIsProcessingDub] = useState(false);
  const [dubAudioUrl, setDubAudioUrl] = useState<string | null>(null);
  const [dubAudioDataUrl, setDubAudioDataUrl] = useState<string | null>(null);
  const [dubDurationSec, setDubDurationSec] = useState<number>(0);

  // ── Tab 3: Standalone TTS State ────────────────────────────────────────────
  const [ttsLang, setTtsLang] = useState<string>('id-ID');
  const [ttsVoiceId, setTtsVoiceId] = useState<string>('');
  const [ttsDualSpeaker, setTtsDualSpeaker] = useState<boolean>(false);
  const [speaker1Name, setSpeaker1Name] = useState<string>('Host');
  const [speaker2Name, setSpeaker2Name] = useState<string>('Tamu');
  const [ttsRate, setTtsRate] = useState<number>(0);
  const [ttsPitch, setTtsPitch] = useState<number>(0);
  const [ttsText, setTtsText] = useState<string>(
    'Halo kreator! Kini Anda dapat membuat sulih suara multi-bahasa dan subtitle otomatis langsung di VZ Media Studio.'
  );
  const [isSynthesizingTts, setIsSynthesizingTts] = useState(false);
  const [ttsAudioUrl, setTtsAudioUrl] = useState<string | null>(null);
  const [ttsAudioDataUrl, setTtsAudioDataUrl] = useState<string | null>(null);
  const [ttsAudioDuration, setTtsAudioDuration] = useState<number>(5);

  // ── Tab 4: Subtitle Editor & Live CC Preview ───────────────────────────────
  const [cueSearch, setCueSearch] = useState<string>('');
  const [previewTime, setPreviewTime] = useState<number>(0.8);
  const [previewPlaying, setPreviewPlaying] = useState<boolean>(false);

  const dubVoices = useMemo(() => getVoicesForLanguage(targetLang), [targetLang]);
  const ttsVoices = useMemo(() => getVoicesForLanguage(ttsLang), [ttsLang]);
  const targetLangEntry = useMemo(() => findLanguageEntry(targetLang), [targetLang]);
  const sessionSummary = useMemo(() => summarizeDetectedLanguages(cues), [cues]);
  const speakerCast = useMemo(
    () =>
      buildAutoSpeakerVoiceCast({
        cues,
        availableVoices: dubVoices,
        existingOverrides: speakerCastOverrides,
      }),
    [cues, dubVoices, speakerCastOverrides]
  );
  const speakerColorMap = useMemo(() => {
    const m = new Map<string, string>();
    for (const sp of speakerCast) m.set(sp.speakerId, sp.colorHex);
    return m;
  }, [speakerCast]);

  useEffect(() => {
    // Reset voice overrides when target language changes so new language voices auto-cast cleanly
    setSpeakerCastOverrides({});
  }, [targetLang]);

  useEffect(() => {
    if (dubVoices.length > 0 && !dubVoices.some((v) => v.id === dubVoiceId)) {
      setDubVoiceId(dubVoices[0].id);
    }
  }, [dubVoices, dubVoiceId]);

  useEffect(() => {
    if (ttsVoices.length > 0 && !ttsVoices.some((v) => v.id === ttsVoiceId)) {
      setTtsVoiceId(ttsVoices[0].id);
    }
  }, [ttsVoices, ttsVoiceId]);

  // Cleanup object URLs & recorder timer
  useEffect(() => {
    return () => {
      if (recordTimerRef.current) window.clearInterval(recordTimerRef.current);
      if (sourceAudioUrl && sourceAudioUrl.startsWith('blob:')) URL.revokeObjectURL(sourceAudioUrl);
      if (dubAudioUrl && dubAudioUrl.startsWith('blob:')) URL.revokeObjectURL(dubAudioUrl);
      if (ttsAudioUrl && ttsAudioUrl.startsWith('blob:')) URL.revokeObjectURL(ttsAudioUrl);
    };
  }, [sourceAudioUrl, dubAudioUrl, ttsAudioUrl]);

  // Live CC preview playback ticker
  const totalSubtitleDuration = useMemo(
    () => Math.max(10, cues.reduce((max, c) => Math.max(max, c.endSec), 0) + 0.5),
    [cues]
  );

  useEffect(() => {
    if (!previewPlaying) return;
    const timer = window.setInterval(() => {
      setPreviewTime((prev) => {
        const next = prev + 0.1;
        if (next >= totalSubtitleDuration) {
          setPreviewPlaying(false);
          return 0;
        }
        return Number(next.toFixed(2));
      });
    }, 100);
    return () => window.clearInterval(timer);
  }, [previewPlaying, totalSubtitleDuration]);

  const activePreviewCue = useMemo(
    () => getActiveSubtitleCueAtTime(cues, previewTime),
    [cues, previewTime]
  );

  const filteredCues = useMemo(() => {
    const q = cueSearch.trim().toLowerCase();
    if (!q) return cues;
    return cues.filter(
      (c) =>
        c.text.toLowerCase().includes(q) ||
        (c.translatedText || '').toLowerCase().includes(q)
    );
  }, [cues, cueSearch]);

  // ── Handlers: Recording & File Upload ──────────────────────────────────────
  const setLoadedSourceAudio = (blob: Blob, fileName: string) => {
    if (sourceAudioUrl && sourceAudioUrl.startsWith('blob:')) {
      URL.revokeObjectURL(sourceAudioUrl);
    }
    const url = URL.createObjectURL(blob);
    setSourceAudioBlob(blob);
    setSourceAudioUrl(url);
    setSourceAudioName(fileName);
    setErrorMessage(null);
  };

  const handleLoadDemoAudio = () => {
    const wav = generateStereoDemoTrackWav();
    setLoadedSourceAudio(wav, 'sampel-musik-dan-vokal-studio.wav');
    setStatusMessage(
      isId
        ? 'Sampel audio stereo (vokal + musik latar) dimuat. Klik "Mulai Transkripsi" untuk membuat CC otomatis.'
        : 'Stereo sample audio (voice + background music) loaded. Click "Start Transcription".'
    );
  };

  const handleUploadMediaFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;
    setLoadedSourceAudio(files[0], files[0].name);
    if (files.length > 1) {
      setMediaQueue(
        files.map((f, idx) => ({
          id: `clip-q-${idx + 1}-${Date.now().toString(36)}`,
          name: f.name,
          blob: f,
        }))
      );
      setStatusMessage(
        isId
          ? `${files.length} berkas proyek dimuat ke antrean. Klik "Mulai Transkripsi" untuk menggabungkan CC lintas klip & bahasa secara otomatis.`
          : `${files.length} project clips queued. Click "Start Transcription" to transcribe all clips sequentially.`
      );
    } else {
      setMediaQueue([]);
      setStatusMessage(
        isId ? `Berkas "${files[0].name}" siap ditranskripsi.` : `File "${files[0].name}" ready to transcribe.`
      );
    }
    e.target.value = '';
  };

  const handleToggleRecording = async () => {
    setErrorMessage(null);
    if (isRecording) {
      mediaRecorderRef.current?.stop();
      setIsRecording(false);
      if (recordTimerRef.current) {
        window.clearInterval(recordTimerRef.current);
        recordTimerRef.current = null;
      }
      return;
    }

    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setErrorMessage(
        isId
          ? 'Mikrofon tidak tersedia di peramban ini. Anda dapat mengunggah berkas audio atau memakai sampel demo.'
          : 'Microphone is unavailable in this browser. Upload an audio file or use the demo sample.'
      );
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const rec = new MediaRecorder(stream);
      recordedChunksRef.current = [];
      rec.ondataavailable = (ev) => {
        if (ev.data.size > 0) recordedChunksRef.current.push(ev.data);
      };
      rec.onstop = () => {
        stream.getTracks().forEach((tr) => tr.stop());
        const blob = new Blob(recordedChunksRef.current, { type: rec.mimeType || 'audio/webm' });
        setLoadedSourceAudio(blob, `rekaman-mikrofon-${Date.now().toString(36)}.webm`);
        setStatusMessage(
          isId ? 'Rekaman mikrofon selesai. Klik "Mulai Transkripsi" sekarang.' : 'Microphone recording finished.'
        );
      };
      mediaRecorderRef.current = rec;
      rec.start();
      setRecordingSec(0);
      setIsRecording(true);
      recordTimerRef.current = window.setInterval(() => {
        setRecordingSec((s) => s + 1);
      }, 1000);
    } catch {
      setErrorMessage(
        isId
          ? 'Izin mikrofon ditolak. Aktifkan izin mikrofon atau unggah berkas audio.'
          : 'Microphone permission denied. Allow mic access or upload an audio file.'
      );
    }
  };

  const handleRunTranscription = async (options?: { demoPreset?: 'multi-speaker-5' }) => {
    if (isSttLocked && onRequireFeatureLogin) {
      onRequireFeatureLogin('voice_stt');
      return;
    }
    if (sttTurnstileMode === 'managed_explicit' && !sttTurnstileToken) {
      setErrorMessage(
        isId
          ? 'Selesaikan verifikasi keamanan singkat terlebih dahulu sebelum menjalankan transkripsi.'
          : 'Please complete the quick security check before starting transcription.'
      );
      return;
    }
    setErrorMessage(null);
    setStatusMessage(null);
    const useMultiSpeakerDemo = options?.demoPreset === 'multi-speaker-5';
    const effectiveDiarization = useMultiSpeakerDemo ? true : multiLangDiarization;

    let itemsToTranscribe: Array<{ id: string; name: string; blob: Blob }> = [];
    if (useMultiSpeakerDemo) {
      const demoWav = generateStereoDemoTrackWav();
      setLoadedSourceAudio(demoWav, 'sampel-5-pembicara-multibahasa.wav');
      setMediaQueue([]);
      setSttLang('auto');
      setMultiLangDiarization(true);
      itemsToTranscribe = [{ id: 'demo-5spk', name: 'sampel-5-pembicara-multibahasa.wav', blob: demoWav }];
    } else if (mediaQueue.length > 1) {
      itemsToTranscribe = mediaQueue;
    } else {
      let audioBlob = sourceAudioBlob;
      let name = sourceAudioName || 'sampel-musik-dan-vokal-studio.wav';
      if (!audioBlob) {
        audioBlob = generateStereoDemoTrackWav();
        setLoadedSourceAudio(audioBlob, name);
      }
      itemsToTranscribe = [{ id: 'clip-1', name, blob: audioBlob }];
    }

    setIsTranscribing(true);
    try {
      const mergedCues: SubtitleCue[] = [];
      let cumulativeOffset = 0;
      let primaryDetected = sttLang === 'auto' ? 'id-ID' : sttLang;

      for (let i = 0; i < itemsToTranscribe.length; i += 1) {
        const item = itemsToTranscribe[i];
        const audioBase64 = await blobToBase64(item.blob);
        const headers: Record<string, string> = {
          'Content-Type': 'application/json',
          'X-Requested-With': 'XMLHttpRequest',
        };
        if (i === 0 && sttTurnstileToken) {
          headers['X-Turnstile-Token'] = sttTurnstileToken;
        }
        const res = await fetch('/api/v1/voice/transcribe', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            audioBase64,
            mimeType: item.blob.type || 'audio/wav',
            langCode: useMultiSpeakerDemo ? 'auto' : sttLang,
            multiLangDiarization: effectiveDiarization,
            clipId: item.id,
            timeOffsetSec: Number(cumulativeOffset.toFixed(3)),
            demoPreset: useMultiSpeakerDemo ? 'multi-speaker-5' : undefined,
            ...(i === 0 && sttTurnstileToken ? { turnstileToken: sttTurnstileToken } : {}),
          }),
        });
        const json = (await res.json()) as {
          ok?: boolean;
          text?: string;
          detectedLanguage?: string;
          cues?: SubtitleCue[];
          error?: string;
        };
        if (!res.ok || !json.ok) {
          throw new Error(json.error || 'Gagal mentranskripsi audio.');
        }

        const chunkCues = normalizeSubtitleCues(json.cues || []);
        if (i === 0 && json.detectedLanguage) primaryDetected = json.detectedLanguage;
        mergedCues.push(...chunkCues);
        const maxEnd = chunkCues.reduce((mx, c) => Math.max(mx, c.endSec), cumulativeOffset);
        cumulativeOffset = maxEnd + 0.35;
      }

      const finalCues = normalizeSubtitleCues(mergedCues);
      const summary = summarizeDetectedLanguages(finalCues);
      setCues(finalCues);
      setTranscriptText(finalCues.map((c) => (c.speaker ? `${c.speaker}: ${c.text}` : c.text)).join('\n'));
      setDetectedLang(summary.isMultiLanguage ? 'multi' : primaryDetected);
      setStatusMessage(
        summary.isMultiLanguage || summary.speakerCount > 1
          ? isId
            ? `Transkripsi cerdas selesai: ${finalCues.length} segmen · ${summary.languages.length} bahasa terdeteksi · ${summary.speakerCount} pembicara berbeda.`
            : `Smart transcription complete: ${finalCues.length} cues · ${summary.languages.length} languages · ${summary.speakerCount} speakers detected.`
          : isId
            ? `Transkripsi selesai: ${finalCues.length} segmen subtitle berhasil disusun.`
            : `Transcription complete: ${finalCues.length} subtitle segments generated.`
      );
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Gagal mentranskripsi audio.');
    } finally {
      setIsTranscribing(false);
      setSttTurnstileToken(null);
      setSttTurnstileReset((n) => n + 1);
    }
  };

  // ── Handler: Translate Subtitle Only OR Auto-Dubbing Pipeline ───────────────
  const handleRunTranslateOrDub = async () => {
    const reqFeature: StudioFeatureId =
      dubOutputMode === 'subtitle-only' ? 'voice_translate' : 'voice_tts';
    if ((isTranslateLocked || isTtsLocked) && onRequireFeatureLogin) {
      onRequireFeatureLogin(reqFeature);
      return;
    }
    if (dubTurnstileMode === 'managed_explicit' && !dubTurnstileToken) {
      setErrorMessage(
        isId
          ? 'Selesaikan verifikasi keamanan singkat terlebih dahulu sebelum menjalankan terjemahan atau sulih suara.'
          : 'Please complete the quick security check before running translation or auto-dubbing.'
      );
      return;
    }
    setErrorMessage(null);
    setStatusMessage(null);
    if (cues.length === 0) {
      setErrorMessage(
        isId
          ? 'Belum ada segmen subtitle. Jalankan Transkripsi atau impor SRT/VTT terlebih dahulu.'
          : 'No subtitle cues yet. Run transcription or import SRT/VTT first.'
      );
      return;
    }

    setIsProcessingDub(true);
    setDubStep(1);
    try {
      // Step 2: Translate cues
      setDubStep(2);
      const transHeaders: Record<string, string> = {
        'Content-Type': 'application/json',
        'X-Requested-With': 'XMLHttpRequest',
      };
      if (dubTurnstileToken) {
        transHeaders['X-Turnstile-Token'] = dubTurnstileToken;
      }
      const transRes = await fetch('/api/v1/voice/subtitles/translate', {
        method: 'POST',
        headers: transHeaders,
        body: JSON.stringify({
          cues,
          targetLang,
          dubbingDurationFit: dubOutputMode === 'translate-and-dub',
          ...(dubTurnstileToken ? { turnstileToken: dubTurnstileToken } : {}),
        }),
      });
      const transJson = (await transRes.json()) as {
        ok?: boolean;
        cues?: SubtitleCue[];
        error?: string;
      };
      if (!transRes.ok || !transJson.ok || !transJson.cues) {
        throw new Error(transJson.error || 'Gagal menerjemahkan subtitle.');
      }

      const translatedCues = normalizeSubtitleCues(transJson.cues);
      setCues(translatedCues);
      setSubtitleStyle((prev) => ({
        ...prev,
        bilingualMode: bilingualSubtitles ? 'dual-stack' : 'single',
      }));

      if (dubOutputMode === 'subtitle-only') {
        setDubStep(4);
        setStatusMessage(
          isId
            ? `Terjemahan subtitle ke ${targetLangEntry?.nameId || targetLang} selesai (${translatedCues.length} segmen).`
            : `Subtitle translation to ${targetLangEntry?.nameEn || targetLang} complete (${translatedCues.length} cues).`
        );
        return;
      }

      // Step 3: Synthesize TTS per cue (distinct voice + pitch per speaker, concurrency=3 for fast dubbing)
      setDubStep(3);
      const castBySpeaker = new Map(speakerCast.map((s) => [s.speakerId, s]));
      const validCues = translatedCues.filter((cue) => (cue.translatedText || cue.text).replace(/\n/g, ' ').trim().length > 0);
      const segs: Array<{ cueId: string; startSec: number; endSec: number; audioBlob: Blob }> = new Array(validCues.length);

      let nextIndex = 0;
      const workerCount = Math.min(3, validCues.length);
      await Promise.all(
        Array.from({ length: workerCount }, async () => {
          while (nextIndex < validCues.length) {
            const idx = nextIndex;
            nextIndex += 1;
            const cue = validCues[idx];
            const lineText = (cue.translatedText || cue.text).replace(/\n/g, ' ').trim();
            const assigned = cue.speakerId ? castBySpeaker.get(cue.speakerId) : undefined;
            const effectiveVoiceId = assigned?.voiceId || dubVoiceId;
            const effectivePitch = assigned ? assigned.pitchPercent : 0;
            const effectiveRate = Math.max(
              -40,
              Math.min(40, dubRatePercent + (assigned ? assigned.ratePercent : 0))
            );
            const ttsResult = await requestStudioTts({
              text: lineText,
              langCode: targetLang,
              voiceId: effectiveVoiceId,
              ratePercent: effectiveRate,
              pitchPercent: effectivePitch,
              speakBrowserPreview: false,
            });
            segs[idx] = {
              cueId: cue.id,
              startSec: cue.startSec,
              endSec: cue.endSec,
              audioBlob: ttsResult.blob,
            };
          }
        })
      );

      // Step 4: Align & Mix Audio Track (replace-full | duck-bg | vocal-remove)
      setDubStep(4);
      const originalBlob =
        sourceAudioBlob || (dubMixMode !== 'replace-full' ? generateStereoDemoTrackWav() : null);

      const mixed = await renderDubbedAudioMix({
        segments: segs,
        originalMediaBlob: originalBlob,
        mixMode: dubMixMode,
      });

      if (dubAudioUrl && dubAudioUrl.startsWith('blob:')) URL.revokeObjectURL(dubAudioUrl);
      const nextUrl = URL.createObjectURL(mixed.wavBlob);
      setDubAudioUrl(nextUrl);
      setDubAudioDataUrl(mixed.dataUrl);
      setDubDurationSec(mixed.durationSec);

      const mixLabel =
        dubMixMode === 'vocal-remove'
          ? isId
            ? 'Dub Cerdas (Vokal Asli Diredam, Backsound Dipertahankan)'
            : 'Smart Dub (Original Vocals Suppressed, Backsound Kept)'
          : dubMixMode === 'duck-bg'
            ? isId
              ? 'Voice-Over Ducking (Audio Asli 20%)'
              : 'Voice-Over Ducking (20% Background)'
            : isId
              ? 'Ganti Penuh (Backsound Hilang)'
              : 'Full Replace (Original Muted)';

      setStatusMessage(
        isId
          ? `Sulih suara selesai (${mixed.segmentCount} segmen · ${mixed.durationSec} dtk · ${mixLabel}).`
          : `Auto-dubbing complete (${mixed.segmentCount} segments · ${mixed.durationSec}s · ${mixLabel}).`
      );
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Gagal memproses terjemahan/sulih suara.');
    } finally {
      setIsProcessingDub(false);
      setDubTurnstileToken(null);
      setDubTurnstileReset((n) => n + 1);
    }
  };

  // ── Handler: Standalone TTS Synthesis ──────────────────────────────────────
  const handleSynthesizeTts = async () => {
    if (isTtsLocked && onRequireFeatureLogin) {
      onRequireFeatureLogin('voice_tts');
      return;
    }
    if (ttsTurnstileMode === 'managed_explicit' && !ttsTurnstileToken) {
      setErrorMessage(
        isId
          ? 'Selesaikan verifikasi keamanan singkat terlebih dahulu sebelum membuat suara.'
          : 'Please complete the quick security check before generating voice audio.'
      );
      return;
    }
    setErrorMessage(null);
    setStatusMessage(null);
    const clean = ttsText.trim();
    if (!clean) {
      setErrorMessage(isId ? 'Tulis naskah yang ingin diubah menjadi suara.' : 'Enter text to synthesize.');
      return;
    }

    setIsSynthesizingTts(true);
    try {
      const res = await requestStudioTts({
        text: clean,
        langCode: ttsLang,
        voiceId: ttsVoiceId,
        ratePercent: ttsRate,
        pitchPercent: ttsPitch,
        dualSpeaker: ttsDualSpeaker,
        speaker1Name,
        speaker2Name,
        speakBrowserPreview: true,
        turnstileToken: ttsTurnstileToken,
      });
      if (ttsAudioUrl && ttsAudioUrl.startsWith('blob:')) URL.revokeObjectURL(ttsAudioUrl);
      setTtsAudioUrl(URL.createObjectURL(res.blob));
      setTtsAudioDataUrl(res.dataUrl);
      const estDur = Math.max(1.5, Math.min(30, clean.split(/\s+/).length * 0.42));
      setTtsAudioDuration(Number(estDur.toFixed(1)));
      setStatusMessage(
        isId
          ? 'Suara berhasil dibuat. Anda dapat memutar, mengunduh WAV, atau mengirim ke Multimedia & Mixer.'
          : 'Voice audio generated. Play, download WAV, or send to Multimedia & Mixer.'
      );
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Gagal menghasilkan audio suara.');
    } finally {
      setIsSynthesizingTts(false);
      setTtsTurnstileToken(null);
      setTtsTurnstileReset((n) => n + 1);
    }
  };

  // ── Handlers: Cue Editing & SRT/VTT Import/Export ─────────────────────────
  const handleUpdateCue = (id: string, patch: Partial<SubtitleCue>) => {
    setCues((prev) => prev.map((c) => (c.id === id ? { ...c, ...patch } : c)));
  };

  const handleAddCue = () => {
    const lastEnd = cues.length > 0 ? cues[cues.length - 1].endSec : 0;
    const startSec = Number((lastEnd + 0.2).toFixed(2));
    const endSec = Number((startSec + 2.8).toFixed(2));
    setCues((prev) => [
      ...prev,
      {
        id: `cue-new-${Date.now().toString(36)}`,
        startSec,
        endSec,
        text: isId ? 'Baris subtitle baru...' : 'New subtitle line...',
        sourceLang: detectedLang,
      },
    ]);
  };

  const handleDeleteCue = (id: string) => {
    setCues((prev) => prev.filter((c) => c.id !== id));
  };

  const handleWrapAllCues = () => {
    setCues((prev) =>
      prev.map((c) => ({
        ...c,
        text: wrapSubtitleLines(c.text, 42, 2),
        translatedText: c.translatedText ? wrapSubtitleLines(c.translatedText, 42, 2) : undefined,
      }))
    );
    setStatusMessage(
      isId
        ? 'Semua baris subtitle telah dirapikan (maks. 2 baris · 42 karakter).'
        : 'All subtitle lines wrapped cleanly (max 2 lines · 42 chars).'
    );
  };

  const handleImportSubtitleFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const content = await file.text();
      const parsed = parseSrtOrVtt(content);
      if (parsed.length === 0) {
        setErrorMessage(isId ? 'Berkas SRT/VTT tidak berisi cue yang valid.' : 'No valid cues found in file.');
      } else {
        setCues(parsed);
        setTranscriptText(parsed.map((c) => c.text).join(' '));
        setStatusMessage(
          isId ? `Berhasil mengimpor ${parsed.length} segmen dari "${file.name}".` : `Imported ${parsed.length} cues.`
        );
      }
    } catch {
      setErrorMessage(isId ? 'Gagal membaca berkas subtitle.' : 'Failed reading subtitle file.');
    }
    e.target.value = '';
  };

  // ── Handoff to Multimedia Studio & Audio Mixer ─────────────────────────────
  const handleSendToMultimedia = async (mode: 'subtitles' | 'dub' | 'tts') => {
    if (mode === 'subtitles') {
      const payload: VoiceStudioHandoffPayload = {
        kind: 'multimedia-subtitles',
        cues,
        subtitleStyle,
        createdAt: new Date().toISOString(),
      };
      writeVoiceStudioHandoff(payload);
      onNavigate(`/multimedia/${projectSlug}`);
      return;
    }

    if (mode === 'dub' && dubAudioDataUrl) {
      const payload: VoiceStudioHandoffPayload = {
        kind: 'multimedia-dub',
        cues,
        subtitleStyle,
        audioDataUrl: dubAudioDataUrl,
        audioName: `Sulih Suara (${targetLangEntry?.nameId || targetLang})`,
        audioDurationSec: Math.max(2, dubDurationSec || totalSubtitleDuration),
        dubMixMode,
        createdAt: new Date().toISOString(),
      };
      writeVoiceStudioHandoff(payload);
      onNavigate(`/multimedia/${projectSlug}`);
      return;
    }

    if (mode === 'tts' && ttsAudioDataUrl) {
      const payload: VoiceStudioHandoffPayload = {
        kind: 'multimedia-voiceover',
        audioDataUrl: ttsAudioDataUrl,
        audioName: `Voice-Over (${findLanguageEntry(ttsLang)?.nameId || ttsLang})`,
        audioDurationSec: Math.max(2, ttsAudioDuration),
        createdAt: new Date().toISOString(),
      };
      writeVoiceStudioHandoff(payload);
      onNavigate(`/multimedia/${projectSlug}`);
    }
  };

  const handleSendTtsToMixer = (deck: 'A' | 'B') => {
    if (!ttsAudioDataUrl) return;
    const payload: VoiceStudioHandoffPayload = {
      kind: deck === 'A' ? 'mixer-deck-a' : 'mixer-deck-b',
      audioDataUrl: ttsAudioDataUrl,
      audioName: `Voice Drop · ${ttsText.trim().slice(0, 28)}`,
      audioDurationSec: Math.max(2, ttsAudioDuration),
      createdAt: new Date().toISOString(),
    };
    writeVoiceStudioHandoff(payload);
    onNavigate(`/mixer/${projectSlug}`);
  };

  const tabs: Array<{ id: VoiceWorkspaceTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'stt', label: isId ? 'Transkripsi & CC' : 'Transcribe & CC', icon: Mic },
    { id: 'dub', label: isId ? 'Terjemahan & Sulih Suara' : 'Translate & Dubbing', icon: Languages },
    { id: 'tts', label: isId ? 'Text-to-Voice' : 'Text-to-Voice', icon: Volume2 },
    { id: 'cc', label: isId ? 'Editor Subtitle & Ekspor' : 'Subtitle Editor & Export', icon: Captions },
  ];

  const mixModes: Array<{
    id: DubMixMode;
    title: string;
    desc: string;
    badge: string;
  }> = [
    {
      id: 'vocal-remove',
      title: isId ? 'Dub Cerdas (Pertahankan Backsound)' : 'Smart Dub (Keep Backsound)',
      desc: isId
        ? 'Meredam ucapan pembicara asli sambil menjaga musik latar dan suasana stereo tetap terdengar jernih.'
        : 'Suppresses original center vocals while preserving stereo background music and ambience.',
      badge: isId ? 'Rekomendasi' : 'Recommended',
    },
    {
      id: 'replace-full',
      title: isId ? 'Ganti Penuh (Backsound Hilang)' : 'Full Replace (Mute Original)',
      desc: isId
        ? 'Menghapus audio asli sepenuhnya sehingga hanya terdengar suara sulih suara baru yang bersih.'
        : 'Completely mutes the original track so only the clean dubbed voice track plays.',
      badge: isId ? 'Vokal Bersih' : 'Clean Voice',
    },
    {
      id: 'duck-bg',
      title: isId ? 'Voice-Over Ducking (20%)' : 'Voice-Over Ducking (20%)',
      desc: isId
        ? 'Mengecilkan audio asli otomatis saat sulih suara berbicara dan mengangkatnya kembali saat jeda.'
        : 'Smoothly ducks original audio to ~20% during dubbed lines and raises it during pauses.',
      badge: isId ? 'Dokumenter' : 'Documentary',
    },
  ];

  return (
    <div className="max-w-[1380px] mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8 space-y-6">
      {/* Compact Workspace Header */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 border-b border-slate-200 dark:border-[#232732] pb-5">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs font-medium text-[#2563EB] dark:text-blue-400">
            <span className="inline-flex items-center gap-1.5">
              <AudioLines className="w-4 h-4 shrink-0" />
              <span>{isId ? 'Studio Suara & Sulih Suara' : 'Voice & Auto-Dubbing Studio'}</span>
            </span>
            <span className="text-slate-400 hidden sm:inline">·</span>
            <span className="font-mono text-slate-500 dark:text-slate-400">
              {GLOBAL_LANGUAGE_CATALOG.length}+ {isId ? 'Bahasa Dunia & Nusantara' : 'Global Languages'}
            </span>
          </div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
            {isId ? 'Transkripsi Suara, CC & Sulih Suara Multi-Bahasa' : 'Multi-Language Transcription, CC & Dubbing'}
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => handleSendToMultimedia('subtitles')}
            className="h-9 px-3.5 rounded-lg border border-slate-200 dark:border-[#2A303E] bg-white dark:bg-[#13161C] hover:border-[#2563EB] text-xs font-semibold text-slate-800 dark:text-slate-100 inline-flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <Film className="w-3.5 h-3.5 text-[#2563EB]" />
            <span>{isId ? 'Kirim CC ke Timeline Multimedia' : 'Send CC to Multimedia'}</span>
          </button>
          <button
            type="button"
            onClick={() =>
              downloadTextFile(
                `${projectSlug}.srt`,
                serializeCuesToSrt(cues, subtitleStyle.bilingualMode, Boolean(subtitleStyle.showSpeakerPrefix))
              )
            }
            className="h-9 px-3.5 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>{isId ? 'Unduh .SRT' : 'Download .SRT'}</span>
          </button>
        </div>
      </div>

      {/* Primary Workspace Tabs */}
      <div
        role="tablist"
        aria-label={isId ? 'Mode Studio Suara' : 'Voice Studio Modes'}
        className="flex flex-wrap items-center gap-1.5 p-1 rounded-xl bg-slate-100 dark:bg-[#13161C] border border-slate-200 dark:border-[#232732]"
      >
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              role="tab"
              aria-selected={active}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`flex-1 min-w-[140px] h-10 px-3 rounded-lg text-xs sm:text-sm font-semibold transition-colors inline-flex items-center justify-center gap-2 cursor-pointer ${
                active
                  ? 'bg-white dark:bg-[#1E2433] text-[#2563EB] dark:text-blue-400 shadow-xs border border-slate-200 dark:border-[#2F374A]'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <Icon className="w-4 h-4 shrink-0" />
              <span className="truncate">{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* Feedback Banner */}
      {(statusMessage || errorMessage) && (
        <div
          role={errorMessage ? 'alert' : 'status'}
          className={`px-4 py-3 rounded-xl border text-sm flex items-center justify-between gap-3 ${
            errorMessage
              ? 'bg-rose-50 dark:bg-rose-950/30 border-rose-200 dark:border-rose-800/60 text-rose-800 dark:text-rose-200'
              : 'bg-blue-50 dark:bg-blue-950/30 border-blue-200 dark:border-blue-800/60 text-blue-900 dark:text-blue-200'
          }`}
        >
          <span className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{errorMessage || statusMessage}</span>
          </span>
          <button
            type="button"
            onClick={() => {
              setStatusMessage(null);
              setErrorMessage(null);
            }}
            className="text-xs font-semibold underline cursor-pointer shrink-0"
          >
            {isId ? 'Tutup' : 'Dismiss'}
          </button>
        </div>
      )}

      {/* ═══════════════════════════════════════════════════════════════════════
          TAB 1: TRANSKRIPSI SUARA & SUBTITLE OTOMATIS (STT)
         ═══════════════════════════════════════════════════════════════════════ */}
      {activeTab === 'stt' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Left: Audio Input & Language */}
          <section className="lg:col-span-5 rounded-2xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#13161C] p-5 space-y-5">
            <div className="space-y-1">
              <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                {isId ? '1. Sumber Audio atau Video' : '1. Audio or Video Source'}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {isId
                  ? 'Rekam langsung dari mikrofon, unggah berkas audio/video, atau uji dengan sampel stereo.'
                  : 'Record via microphone, upload audio/video, or load the built-in stereo sample.'}
              </p>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={handleToggleRecording}
                className={`h-11 px-3 rounded-lg text-xs font-semibold transition-colors inline-flex items-center justify-center gap-2 cursor-pointer ${
                  isRecording
                    ? 'bg-rose-600 hover:bg-rose-700 text-white'
                    : 'bg-slate-900 hover:bg-slate-800 dark:bg-[#1E2433] dark:hover:bg-[#272F42] text-white'
                }`}
              >
                {isRecording ? <Square className="w-3.5 h-3.5" /> : <Mic className="w-3.5 h-3.5" />}
                <span>
                  {isRecording
                    ? `${isId ? 'Hentikan' : 'Stop'} (${recordingSec}s)`
                    : isId
                      ? 'Rekam Mikrofon'
                      : 'Record Mic'}
                </span>
              </button>

              <label className="h-11 px-3 rounded-lg border border-slate-200 dark:border-[#2A303E] bg-slate-50 dark:bg-[#0E1117] hover:border-[#2563EB] text-xs font-semibold text-slate-800 dark:text-slate-100 inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap">
                <Upload className="w-3.5 h-3.5 text-[#2563EB] shrink-0" />
                <span>{isId ? 'Unggah Media' : 'Upload Media'}</span>
                <input
                  type="file"
                  accept="audio/*,video/*"
                  multiple
                  onChange={handleUploadMediaFile}
                  className="hidden"
                />
              </label>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <button
                type="button"
                onClick={handleLoadDemoAudio}
                className="h-9 px-2.5 rounded-lg border border-dashed border-slate-300 dark:border-[#2F374A] hover:border-[#2563EB] text-[11px] font-medium text-slate-600 dark:text-slate-300 transition-colors cursor-pointer truncate"
              >
                {isId ? 'Sampel Stereo (Vokal + Musik)' : 'Stereo Sample (Voice + Music)'}
              </button>
              <button
                type="button"
                disabled={isTranscribing}
                onClick={() => handleRunTranscription({ demoPreset: 'multi-speaker-5' })}
                className="h-9 px-2.5 rounded-lg border border-blue-200 dark:border-blue-500/40 bg-blue-50/70 dark:bg-blue-500/10 hover:bg-blue-100 dark:hover:bg-blue-500/20 text-[11px] font-semibold text-[#2563EB] dark:text-blue-300 transition-colors inline-flex items-center justify-center gap-1.5 cursor-pointer truncate"
              >
                <Users className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">
                  {isId ? 'Uji 5 Pembicara Multi-Bahasa' : 'Test 5-Speaker Multi-Lang'}
                </span>
              </button>
            </div>

            {mediaQueue.length > 1 && (
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-[#0E1117] border border-slate-200 dark:border-[#232732] space-y-1.5">
                <div className="flex items-center justify-between text-[11px] font-semibold text-slate-700 dark:text-slate-200">
                  <span>
                    {isId ? `Antrean Proyek (${mediaQueue.length} klip)` : `Project Queue (${mediaQueue.length} clips)`}
                  </span>
                  <button
                    type="button"
                    onClick={() => setMediaQueue([])}
                    className="text-rose-500 hover:underline cursor-pointer"
                  >
                    {isId ? 'Kosongkan' : 'Clear'}
                  </button>
                </div>
                <ul className="space-y-1 max-h-24 overflow-y-auto text-[11px] text-slate-600 dark:text-slate-400">
                  {mediaQueue.map((item, idx) => (
                    <li key={item.id} className="truncate font-mono">
                      {idx + 1}. {item.name}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {sourceAudioUrl && (
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-[#0E1117] border border-slate-200 dark:border-[#232732] space-y-2">
                <p className="text-xs font-medium text-slate-700 dark:text-slate-200 truncate">
                  {sourceAudioName}
                </p>
                <audio controls src={sourceAudioUrl} className="w-full h-9" />
              </div>
            )}

            <GlobalLanguagePicker
              id="stt-source-language"
              label={isId ? 'Bahasa Pembicara (Atau Deteksi Otomatis Multi-Bahasa)' : 'Spoken Language (Or Auto Multi-Language)'}
              value={sttLang}
              onChange={setSttLang}
              lang={lang}
              capabilityMode="stt"
              allowAutoDetect
            />

            <label className="flex items-start gap-2.5 p-3 rounded-xl border border-slate-200 dark:border-[#232732] bg-slate-50/70 dark:bg-[#0E1117] cursor-pointer">
              <input
                type="checkbox"
                checked={multiLangDiarization}
                onChange={(e) => setMultiLangDiarization(e.target.checked)}
                className="mt-0.5 w-4 h-4 rounded text-[#2563EB]"
              />
              <span className="space-y-0.5">
                <span className="block text-xs font-semibold text-slate-800 dark:text-slate-100">
                  {isId
                    ? 'Deteksi Multi-Bahasa per Segmen & Pemisahan 4+ Pembicara'
                    : 'Per-Segment Multi-Language & 4+ Speaker Separation'}
                </span>
                <span className="block text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                  {isId
                    ? 'Cocok untuk 1 video atau proyek multi-klip dengan percakapan cepat, campur bahasa (code-switching), dan lebih dari 4 pembicara.'
                    : 'Ideal for 1 file or multi-clip projects with rapid code-switching and 4+ distinct speakers.'}
                </span>
              </span>
            </label>

            <TurnstileManagedWidget
              action="voice-transcribe"
              mode={sttTurnstileMode}
              resetTrigger={sttTurnstileReset}
              onTokenChange={setSttTurnstileToken}
              lang={lang}
              compact
            />

            <button
              type="button"
              disabled={isTranscribing}
              onClick={() => handleRunTranscription()}
              className="w-full h-11 px-4 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] disabled:opacity-60 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              {isTranscribing ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>{isId ? 'Mentranskripsi Audio...' : 'Transcribing Audio...'}</span>
                </>
              ) : (
                <>
                  {isSttLocked ? <Lock className="w-4 h-4" /> : <Wand2 className="w-4 h-4" />}
                  <span>{isId ? 'Mulai Transkripsi & Buat CC' : 'Start Transcription & CC'}</span>
                </>
              )}
            </button>
          </section>

          {/* Right: Transcript & Timestamped Cues */}
          <section className="lg:col-span-7 rounded-2xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#13161C] p-5 flex flex-col justify-between gap-4">
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                    {isId ? '2. Hasil Transkripsi & Penanda Waktu' : '2. Transcript & Timestamped Cues'}
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {sessionSummary.isMultiLanguage ? (
                      <>
                        {isId ? 'Terdeteksi' : 'Detected'}{' '}
                        <span className="font-semibold text-[#2563EB] dark:text-blue-400">
                          {sessionSummary.languages.length} {isId ? 'bahasa' : 'languages'}
                        </span>{' '}
                        ·{' '}
                        <span className="font-semibold text-slate-800 dark:text-slate-100">
                          {sessionSummary.speakerCount} {isId ? 'pembicara' : 'speakers'}
                        </span>
                      </>
                    ) : (
                      <>
                        {isId ? 'Bahasa terdeteksi:' : 'Detected language:'}{' '}
                        <span className="font-mono font-semibold text-slate-700 dark:text-slate-200">
                          {findLanguageEntry(detectedLang)?.nameId || detectedLang}
                        </span>
                      </>
                    )}{' '}
                    · {cues.length} {isId ? 'segmen' : 'cues'}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setActiveTab('dub')}
                    className="h-8 px-3 rounded-lg bg-blue-50 dark:bg-blue-500/15 text-[#2563EB] dark:text-blue-300 text-xs font-semibold hover:bg-blue-100 dark:hover:bg-blue-500/25 transition-colors cursor-pointer"
                  >
                    {isId ? 'Lanjut Terjemahan / Sulih Suara' : 'Translate / Dub'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveTab('cc')}
                    className="h-8 px-3 rounded-lg border border-slate-200 dark:border-[#2A303E] text-xs font-semibold text-slate-700 dark:text-slate-200 hover:border-[#2563EB] transition-colors cursor-pointer"
                  >
                    {isId ? 'Sunting CC' : 'Edit CC'}
                  </button>
                </div>
              </div>

              {(sessionSummary.isMultiLanguage || sessionSummary.speakerCount >= 2) && (
                <div
                  data-testid="multilang-summary-bar"
                  className="flex flex-wrap items-center gap-2 p-2.5 rounded-xl bg-slate-50 dark:bg-[#0E1117] border border-slate-200 dark:border-[#232732] text-[11px]"
                >
                  <span className="inline-flex items-center gap-1 font-semibold text-slate-700 dark:text-slate-200">
                    <Users className="w-3.5 h-3.5 text-[#2563EB]" />
                    <span>
                      {sessionSummary.speakerCount} {isId ? 'Pembicara' : 'Speakers'}
                    </span>
                  </span>
                  <span className="text-slate-300 dark:text-slate-700">|</span>
                  {sessionSummary.languages.map((item) => {
                    const entry = findLanguageEntry(item.code);
                    return (
                      <span
                        key={item.code}
                        className="px-2 py-0.5 rounded-md bg-white dark:bg-[#161B26] border border-slate-200 dark:border-[#2A303E] font-mono text-slate-700 dark:text-slate-200"
                      >
                        {entry ? `${entry.nameId} (${item.code})` : item.code} ×{item.count}
                      </span>
                    );
                  })}
                </div>
              )}

              <textarea
                aria-label={isId ? 'Teks transkripsi lengkap' : 'Full transcript text'}
                rows={3}
                value={transcriptText}
                onChange={(e) => setTranscriptText(e.target.value)}
                className="w-full p-3 rounded-xl border border-slate-200 dark:border-[#2A303E] bg-slate-50 dark:bg-[#0E1117] text-sm text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-[#2563EB]/40"
              />

              <div className="max-h-72 overflow-y-auto divide-y divide-slate-100 dark:divide-[#1E232E] rounded-xl border border-slate-200 dark:border-[#232732]">
                {cues.map((cue, idx) => {
                  const cueLang = cue.detectedLang || cue.sourceLang;
                  const spColor = cue.speakerId ? speakerColorMap.get(cue.speakerId) || '#2563EB' : null;
                  return (
                    <div key={cue.id} className="px-3.5 py-2.5 flex items-start gap-3">
                      <span className="font-mono text-[11px] tabular-nums text-slate-400 pt-0.5 shrink-0">
                        #{idx + 1} · {formatVttTime(cue.startSec).slice(3, 8)}–{formatVttTime(cue.endSec).slice(3, 8)}
                      </span>
                      <div className="min-w-0 flex-1 space-y-1">
                        {(cue.speaker || cue.speakerId || cueLang) && (
                          <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                            {(cue.speaker || cue.speakerId) && (
                              <span
                                style={spColor ? { borderColor: spColor, color: spColor } : undefined}
                                className="px-1.5 py-0.5 rounded border font-semibold bg-white dark:bg-[#0E1117]"
                              >
                                {cue.speakerId ? `${cue.speakerId} · ` : ''}
                                {cue.speaker || cue.speakerId}
                              </span>
                            )}
                            {cueLang && (
                              <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-[#1B2130] font-mono text-slate-600 dark:text-slate-300">
                                {findLanguageEntry(cueLang)?.nameId || cueLang}
                              </span>
                            )}
                          </div>
                        )}
                        <p className="text-sm text-slate-900 dark:text-slate-100 whitespace-pre-line">{cue.text}</p>
                        {cue.translatedText && (
                          <p className="text-xs text-[#2563EB] dark:text-blue-400 whitespace-pre-line">
                            {cue.translatedText}
                          </p>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </section>
        </div>
      )}

      {/* ═══════════════════════════════════════════════════════════════════════
          TAB 2: TERJEMAHAN & SULIH SUARA OTOMATIS (AUTO-DUBBING)
         ═══════════════════════════════════════════════════════════════════════ */}
      {activeTab === 'dub' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <section className="lg:col-span-7 rounded-2xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#13161C] p-5 space-y-5">
            <div className="space-y-1">
              <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                {isId ? 'Pilih Mode Keluaran Terjemahan' : 'Choose Translation Output Mode'}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {isId
                  ? 'Pilih apakah Anda hanya memerlukan teks subtitle terjemahan atau lengkap dengan sulih suara otomatis.'
                  : 'Choose subtitle-only translation or full automatic voice dubbing.'}
              </p>
            </div>

            {/* Output Mode Toggle */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => setDubOutputMode('subtitle-only')}
                className={`p-4 rounded-xl border text-left transition-colors cursor-pointer space-y-1 ${
                  dubOutputMode === 'subtitle-only'
                    ? 'border-[#2563EB] bg-blue-50/70 dark:bg-blue-500/10'
                    : 'border-slate-200 dark:border-[#2A303E] hover:border-slate-300 dark:hover:border-[#3A4356]'
                }`}
              >
                <div className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white">
                  <Captions className="w-4 h-4 text-[#2563EB]" />
                  <span>{isId ? 'Terjemahkan → Subtitle Saja' : 'Translate → Subtitles Only'}</span>
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-400">
                  {isId
                    ? 'Hanya menerjemahkan teks CC/SRT/VTT tanpa mengganti audio asli. Bisa dwibahasa.'
                    : 'Translates CC/SRT/VTT text only without modifying original audio. Supports bilingual stack.'}
                </p>
              </button>

              <button
                type="button"
                onClick={() => setDubOutputMode('translate-and-dub')}
                className={`p-4 rounded-xl border text-left transition-colors cursor-pointer space-y-1 ${
                  dubOutputMode === 'translate-and-dub'
                    ? 'border-[#2563EB] bg-blue-50/70 dark:bg-blue-500/10'
                    : 'border-slate-200 dark:border-[#2A303E] hover:border-slate-300 dark:hover:border-[#3A4356]'
                }`}
              >
                <div className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white">
                  <Languages className="w-4 h-4 text-[#2563EB]" />
                  <span>{isId ? 'Terjemahkan & Sulih Suara' : 'Translate & Auto-Dubbing'}</span>
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-400">
                  {isId
                    ? 'Alur lengkap: transkripsi → terjemahkan teks sesuai durasi → sintesis suara → gabungkan track audio.'
                    : 'Full pipeline: transcribe → duration-matched translation → synthesize speech → mix audio track.'}
                </p>
              </button>
            </div>

            {/* Target Language + Voice */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <GlobalLanguagePicker
                id="dub-target-language"
                label={isId ? 'Bahasa Target' : 'Target Language'}
                value={targetLang}
                onChange={setTargetLang}
                lang={lang}
                capabilityMode={dubOutputMode === 'translate-and-dub' ? 'tts' : 'all'}
              />

              {dubOutputMode === 'translate-and-dub' ? (
                <div>
                  <label
                    htmlFor="dub-voice-select"
                    className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5"
                  >
                    {isId ? 'Karakter Suara Pengisi' : 'Dubbing Voice'}
                  </label>
                  <select
                    id="dub-voice-select"
                    value={dubVoiceId}
                    onChange={(e) => setDubVoiceId(e.target.value)}
                    className="w-full h-10 px-3 rounded-lg border border-slate-200 dark:border-[#2A303E] bg-white dark:bg-[#0E1117] text-sm text-slate-900 dark:text-white"
                  >
                    {dubVoices.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.label}
                      </option>
                    ))}
                  </select>
                </div>
              ) : (
                <div className="flex items-end pb-1">
                  <label className="inline-flex items-center gap-2.5 text-sm text-slate-700 dark:text-slate-200 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={bilingualSubtitles}
                      onChange={(e) => setBilingualSubtitles(e.target.checked)}
                      className="w-4 h-4 rounded border-slate-300 text-[#2563EB] focus:ring-[#2563EB]"
                    />
                    <span>
                      {isId ? 'Tampilkan Subtitle Dwibahasa (Atas & Bawah)' : 'Stack Bilingual Subtitles'}
                    </span>
                  </label>
                </div>
              )}
            </div>

            {/* 3 Smart Audio Mix Mode Options (Only for Auto-Dubbing) */}
            {dubOutputMode === 'translate-and-dub' && (
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                    {isId ? 'Mode Pengolahan Audio Asli & Backsound' : 'Original Audio & Backsound Mix Mode'}
                  </span>
                  <label className="inline-flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={bilingualSubtitles}
                      onChange={(e) => setBilingualSubtitles(e.target.checked)}
                      className="w-3.5 h-3.5 rounded text-[#2563EB]"
                    />
                    <span>{isId ? 'CC Dwibahasa' : 'Bilingual CC'}</span>
                  </label>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  {mixModes.map((m) => {
                    const selected = dubMixMode === m.id;
                    return (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => setDubMixMode(m.id)}
                        className={`p-3 rounded-xl border text-left transition-colors cursor-pointer flex flex-col justify-between gap-2 ${
                          selected
                            ? 'border-[#2563EB] bg-blue-50/70 dark:bg-blue-500/10'
                            : 'border-slate-200 dark:border-[#2A303E] hover:border-slate-300 dark:hover:border-[#3A4356]'
                        }`}
                      >
                        <div className="space-y-1">
                          <span className="inline-block text-[10px] font-semibold uppercase tracking-wider text-[#2563EB] dark:text-blue-400">
                            {m.badge}
                          </span>
                          <p className="text-xs font-bold text-slate-900 dark:text-white leading-snug">
                            {m.title}
                          </p>
                        </div>
                        <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed">
                          {m.desc}
                        </p>
                      </button>
                    );
                  })}
                </div>

                <div>
                  <div className="flex items-center justify-between text-xs text-slate-600 dark:text-slate-300 mb-1">
                    <span>{isId ? 'Kecepatan Sulih Suara' : 'Dubbing Speaking Speed'}</span>
                    <span className="font-mono tabular-nums">
                      {dubRatePercent >= 0 ? `+${dubRatePercent}%` : `${dubRatePercent}%`}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={-25}
                    max={25}
                    step={5}
                    value={dubRatePercent}
                    onChange={(e) => setDubRatePercent(Number(e.target.value))}
                    className="w-full accent-[#2563EB]"
                  />
                </div>

                {/* Per-Speaker Auto-Casting Matrix for 2..8+ speakers */}
                {speakerCast.length >= 2 && (
                  <div
                    data-testid="speaker-autocast-panel"
                    className="rounded-xl border border-slate-200 dark:border-[#232732] bg-slate-50/70 dark:bg-[#0E1117] p-3.5 space-y-2.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-800 dark:text-slate-100 inline-flex items-center gap-1.5">
                        <Users className="w-3.5 h-3.5 text-[#2563EB]" />
                        <span>
                          {isId
                            ? `Auto-Casting Suara (${speakerCast.length} Pembicara Terdeteksi)`
                            : `Auto-Voice Casting (${speakerCast.length} Speakers Detected)`}
                        </span>
                      </span>
                      <span className="text-[10px] text-slate-500">
                        {isId ? 'Suara & nada dibedakan otomatis per orang' : 'Distinct voice & pitch per speaker'}
                      </span>
                    </div>
                    <div className="space-y-2 max-h-52 overflow-y-auto pr-0.5">
                      {speakerCast.map((sp) => (
                        <div
                          key={sp.speakerId}
                          className="grid grid-cols-12 gap-2 items-center p-2 rounded-lg bg-white dark:bg-[#13161C] border border-slate-200 dark:border-[#232732] text-xs"
                        >
                          <div className="col-span-5 min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span
                                style={{ backgroundColor: sp.colorHex }}
                                className="w-2 h-2 rounded-full shrink-0"
                              />
                              <span className="font-semibold text-slate-800 dark:text-slate-100 truncate">
                                {sp.speakerId} · {sp.speakerLabel}
                              </span>
                            </div>
                            <p className="text-[10px] font-mono text-slate-500 truncate mt-0.5">
                              {sp.detectedLanguages.join(', ')} · {sp.utteranceCount} {isId ? 'segmen' : 'lines'}
                            </p>
                          </div>
                          <div className="col-span-5">
                            <select
                              aria-label={`Suara untuk ${sp.speakerLabel}`}
                              value={sp.voiceId}
                              onChange={(e) =>
                                setSpeakerCastOverrides((prev) => ({
                                  ...prev,
                                  [sp.speakerId]: { ...prev[sp.speakerId], voiceId: e.target.value },
                                }))
                              }
                              className="w-full h-8 px-2 rounded-md border border-slate-200 dark:border-[#2A303E] bg-slate-50 dark:bg-[#0E1117] text-[11px]"
                            >
                              {dubVoices.map((v) => (
                                <option key={v.id} value={v.id}>
                                  {v.label}
                                </option>
                              ))}
                            </select>
                          </div>
                          <div className="col-span-2 text-right font-mono text-[11px] tabular-nums text-slate-600 dark:text-slate-300">
                            {sp.pitchPercent >= 0 ? `+${sp.pitchPercent}%` : `${sp.pitchPercent}%`}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            <TurnstileManagedWidget
              action="voice-tts"
              mode={dubTurnstileMode}
              resetTrigger={dubTurnstileReset}
              onTokenChange={setDubTurnstileToken}
              lang={lang}
              compact
            />

            <button
              type="button"
              disabled={isProcessingDub}
              onClick={handleRunTranslateOrDub}
              className="w-full h-11 px-4 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] disabled:opacity-60 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              {isProcessingDub ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>
                    {dubStep === 2
                      ? isId
                        ? 'Menerjemahkan Subtitle...'
                        : 'Translating Subtitles...'
                      : dubStep === 3
                        ? isId
                          ? 'Menyintesis Segmen Sulih Suara...'
                          : 'Synthesizing Dubbed Segments...'
                        : isId
                          ? 'Menyelaraskan Track Audio...'
                          : 'Mixing Audio Track...'}
                  </span>
                </>
              ) : (
                <>
                  {isTranslateLocked || isTtsLocked ? <Lock className="w-4 h-4" /> : <Wand2 className="w-4 h-4" />}
                  <span>
                    {dubOutputMode === 'subtitle-only'
                      ? isId
                        ? 'Terjemahkan Subtitle Sekarang'
                        : 'Translate Subtitles Now'
                      : isId
                        ? 'Jalankan Terjemahan & Sulih Suara'
                        : 'Run Translate & Auto-Dubbing'}
                  </span>
                </>
              )}
            </button>
          </section>

          {/* Right: Pipeline Progress & Output Preview */}
          <section className="lg:col-span-5 rounded-2xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#13161C] p-5 flex flex-col justify-between gap-5">
            <div className="space-y-4">
              <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                {isId ? 'Hasil Terjemahan & Audio Sulih Suara' : 'Translation & Dubbing Output'}
              </h2>

              {/* Step progress indicator */}
              <div className="grid grid-cols-4 gap-1.5 text-center">
                {[
                  { step: 1, label: isId ? '1. Teks' : '1. Cues' },
                  { step: 2, label: isId ? '2. Terjemah' : '2. Translate' },
                  { step: 3, label: isId ? '3. Suara' : '3. Voice' },
                  { step: 4, label: isId ? '4. Selesai' : '4. Ready' },
                ].map((item) => (
                  <div
                    key={item.step}
                    className={`py-1.5 px-1 rounded-lg border text-[11px] font-semibold ${
                      dubStep >= item.step
                        ? 'border-[#2563EB] bg-blue-50 dark:bg-blue-500/15 text-[#2563EB] dark:text-blue-300'
                        : 'border-slate-200 dark:border-[#232732] text-slate-400 dark:text-slate-500'
                    }`}
                  >
                    {item.label}
                  </div>
                ))}
              </div>

              {dubAudioUrl ? (
                <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-[#0E1117] border border-slate-200 dark:border-[#232732] space-y-3">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-slate-800 dark:text-slate-100">
                      {isId ? 'Pratinjau Audio Sulih Suara' : 'Dubbed Audio Preview'}
                    </span>
                    <span className="font-mono tabular-nums text-slate-500">{dubDurationSec}s</span>
                  </div>
                  <audio controls src={dubAudioUrl} className="w-full h-9" />
                  <div className="grid grid-cols-2 gap-2">
                    <a
                      href={dubAudioUrl}
                      download={`${projectSlug}-dub-${targetLang}.wav`}
                      className="h-9 px-3 rounded-lg border border-slate-200 dark:border-[#2A303E] bg-white dark:bg-[#13161C] text-xs font-semibold text-slate-800 dark:text-slate-100 inline-flex items-center justify-center gap-1.5"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>{isId ? 'Unduh WAV' : 'Download WAV'}</span>
                    </a>
                    <button
                      type="button"
                      onClick={() => handleSendToMultimedia('dub')}
                      className="h-9 px-3 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Film className="w-3.5 h-3.5" />
                      <span>{isId ? 'Ke Timeline (A1+C1)' : 'To Timeline'}</span>
                    </button>
                  </div>
                </div>
              ) : (
                <div className="p-4 rounded-xl border border-dashed border-slate-200 dark:border-[#2A303E] text-xs text-slate-500 dark:text-slate-400">
                  {isId
                    ? 'Audio hasil sulih suara akan muncul di sini setelah proses selesai, lengkap dengan tombol kirim langsung ke Timeline Multimedia.'
                    : 'Your dubbed audio preview will appear here once processing completes.'}
                </div>
              )}

              {/* Preview of translated cues */}
              <div className="max-h-56 overflow-y-auto divide-y divide-slate-100 dark:divide-[#1E232E] rounded-xl border border-slate-200 dark:border-[#232732]">
                {cues.map((c) => (
                  <div key={c.id} className="px-3 py-2 text-xs space-y-0.5">
                    <p className="text-slate-500 dark:text-slate-400">{c.text}</p>
                    <p
                      dir={targetLangEntry?.rtl ? 'rtl' : 'ltr'}
                      className="font-medium text-slate-900 dark:text-white"
                    >
                      {c.translatedText || (isId ? '— Belum diterjemahkan —' : '— Not translated yet —')}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          </section>
        </div>
      )}

      {/* ═══════════════════════════════════════════════════════════════════════
          TAB 3: TEXT-TO-VOICE (TTS) STANDALONE
         ═══════════════════════════════════════════════════════════════════════ */}
      {activeTab === 'tts' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <section className="lg:col-span-7 rounded-2xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#13161C] p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                {isId ? 'Generator Suara dari Teks (TTS)' : 'Text-to-Voice Generator'}
              </h2>
              <div className="inline-flex rounded-lg border border-slate-200 dark:border-[#2A303E] p-0.5 bg-slate-50 dark:bg-[#0E1117]">
                <button
                  type="button"
                  onClick={() => setTtsDualSpeaker(false)}
                  className={`px-2.5 py-1 rounded-md text-xs font-semibold cursor-pointer ${
                    !ttsDualSpeaker ? 'bg-[#2563EB] text-white' : 'text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {isId ? 'Suara Tunggal' : 'Single Voice'}
                </button>
                <button
                  type="button"
                  onClick={() => setTtsDualSpeaker(true)}
                  className={`px-2.5 py-1 rounded-md text-xs font-semibold cursor-pointer ${
                    ttsDualSpeaker ? 'bg-[#2563EB] text-white' : 'text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {isId ? 'Dialog 2 Pembicara' : '2-Speaker Dialog'}
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <GlobalLanguagePicker
                id="tts-language-picker"
                label={isId ? 'Bahasa & Aksen Suara (Termasuk Bahasa Khusus TTS)' : 'Voice Language & Accent'}
                value={ttsLang}
                onChange={setTtsLang}
                lang={lang}
                capabilityMode="tts"
              />
              <div>
                <label
                  htmlFor="tts-voice-select"
                  className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5"
                >
                  {isId ? 'Pilihan Karakter Suara' : 'Voice Character'}
                </label>
                <select
                  id="tts-voice-select"
                  value={ttsVoiceId}
                  onChange={(e) => setTtsVoiceId(e.target.value)}
                  className="w-full h-10 px-3 rounded-lg border border-slate-200 dark:border-[#2A303E] bg-white dark:bg-[#0E1117] text-sm text-slate-900 dark:text-white"
                >
                  {ttsVoices.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {ttsDualSpeaker && (
              <div className="grid grid-cols-2 gap-3 p-3 rounded-xl bg-slate-50 dark:bg-[#0E1117] border border-slate-200 dark:border-[#232732]">
                <div>
                  <label className="block text-[11px] font-medium text-slate-500 mb-1">
                    {isId ? 'Nama Pembicara 1' : 'Speaker 1 Name'}
                  </label>
                  <input
                    type="text"
                    value={speaker1Name}
                    onChange={(e) => setSpeaker1Name(e.target.value)}
                    className="w-full h-8 px-2.5 rounded-lg border border-slate-200 dark:border-[#2A303E] bg-white dark:bg-[#13161C] text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-500 mb-1">
                    {isId ? 'Nama Pembicara 2' : 'Speaker 2 Name'}
                  </label>
                  <input
                    type="text"
                    value={speaker2Name}
                    onChange={(e) => setSpeaker2Name(e.target.value)}
                    className="w-full h-8 px-2.5 rounded-lg border border-slate-200 dark:border-[#2A303E] bg-white dark:bg-[#13161C] text-xs"
                  />
                </div>
              </div>
            )}

            <div>
              <div className="flex items-center justify-between text-xs text-slate-600 dark:text-slate-300 mb-1.5">
                <label htmlFor="tts-script-textarea" className="font-medium">
                  {isId ? 'Naskah Suara' : 'Voice Script'}
                </label>
                <span className="font-mono tabular-nums text-slate-400">{ttsText.length}/5000</span>
              </div>
              <textarea
                id="tts-script-textarea"
                rows={5}
                maxLength={5000}
                value={ttsText}
                onChange={(e) => setTtsText(e.target.value)}
                placeholder={
                  ttsDualSpeaker
                    ? `${speaker1Name}: Halo, selamat datang di episode baru!\n${speaker2Name}: Terima kasih, senang bisa bergabung hari ini.`
                    : isId
                      ? 'Ketik narasi, voice-over video, atau DJ drop di sini...'
                      : 'Type narration, video voice-over, or DJ drop here...'
                }
                className="w-full p-3 rounded-xl border border-slate-200 dark:border-[#2A303E] bg-slate-50 dark:bg-[#0E1117] text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#2563EB]/40"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <div className="flex justify-between text-xs text-slate-600 dark:text-slate-300 mb-1">
                  <span>{isId ? 'Kecepatan Bicara' : 'Speaking Rate'}</span>
                  <span className="font-mono tabular-nums">{ttsRate >= 0 ? `+${ttsRate}%` : `${ttsRate}%`}</span>
                </div>
                <input
                  type="range"
                  min={-40}
                  max={40}
                  step={5}
                  value={ttsRate}
                  onChange={(e) => setTtsRate(Number(e.target.value))}
                  className="w-full accent-[#2563EB]"
                />
              </div>
              <div>
                <div className="flex justify-between text-xs text-slate-600 dark:text-slate-300 mb-1">
                  <span>{isId ? 'Nada Suara (Pitch)' : 'Voice Pitch'}</span>
                  <span className="font-mono tabular-nums">{ttsPitch >= 0 ? `+${ttsPitch}%` : `${ttsPitch}%`}</span>
                </div>
                <input
                  type="range"
                  min={-20}
                  max={20}
                  step={2}
                  value={ttsPitch}
                  onChange={(e) => setTtsPitch(Number(e.target.value))}
                  className="w-full accent-[#2563EB]"
                />
              </div>
            </div>

            <TurnstileManagedWidget
              action="voice-tts"
              mode={ttsTurnstileMode}
              resetTrigger={ttsTurnstileReset}
              onTokenChange={setTtsTurnstileToken}
              lang={lang}
              compact
            />

            <button
              type="button"
              disabled={isSynthesizingTts}
              onClick={handleSynthesizeTts}
              className="w-full h-11 px-4 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] disabled:opacity-60 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              {isSynthesizingTts ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>{isId ? 'Menghasilkan Audio Suara...' : 'Generating Voice Audio...'}</span>
                </>
              ) : (
                <>
                  {isTtsLocked ? <Lock className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
                  <span>{isId ? 'Buat Audio Suara' : 'Generate Voice Audio'}</span>
                </>
              )}
            </button>
          </section>

          {/* Right: TTS Playback & Studio Handoffs */}
          <section className="lg:col-span-5 rounded-2xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#13161C] p-5 space-y-4">
            <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
              {isId ? 'Pratinjau & Kirim ke Studio Lain' : 'Preview & Send to Studios'}
            </h2>

            {ttsAudioUrl ? (
              <div className="space-y-4">
                <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-[#0E1117] border border-slate-200 dark:border-[#232732] space-y-2.5">
                  <p className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                    {findLanguageEntry(ttsLang)?.nameId || ttsLang} · ~{ttsAudioDuration}s
                  </p>
                  <audio controls src={ttsAudioUrl} className="w-full h-9" />
                </div>

                <div className="space-y-2">
                  <a
                    href={ttsAudioUrl}
                    download={`${projectSlug}-tts-${ttsLang}.wav`}
                    className="w-full h-10 px-4 rounded-lg border border-slate-200 dark:border-[#2A303E] hover:bg-slate-50 dark:hover:bg-[#1A1F2B] text-xs font-semibold text-slate-800 dark:text-slate-100 inline-flex items-center justify-center gap-2"
                  >
                    <Download className="w-4 h-4 text-[#2563EB]" />
                    <span>{isId ? 'Unduh Berkas Audio WAV' : 'Download WAV File'}</span>
                  </a>

                  <button
                    type="button"
                    onClick={() => handleSendToMultimedia('tts')}
                    className="w-full h-10 px-4 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <Film className="w-4 h-4" />
                    <span>{isId ? 'Kirim sebagai Voice-Over ke Timeline Multimedia' : 'Send Voice-Over to Multimedia'}</span>
                  </button>

                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => handleSendTtsToMixer('A')}
                      className="h-9 px-3 rounded-lg border border-slate-200 dark:border-[#2A303E] hover:border-[#2563EB] text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Disc3 className="w-3.5 h-3.5 text-[#2563EB]" />
                      <span>{isId ? 'Muat ke Deck A' : 'Load Deck A'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleSendTtsToMixer('B')}
                      className="h-9 px-3 rounded-lg border border-slate-200 dark:border-[#2A303E] hover:border-[#2563EB] text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Disc3 className="w-3.5 h-3.5 text-[#2563EB]" />
                      <span>{isId ? 'Muat ke Deck B' : 'Load Deck B'}</span>
                    </button>
                  </div>
                </div>
              </div>
            ) : (
              <div className="p-6 rounded-xl border border-dashed border-slate-200 dark:border-[#2A303E] text-center space-y-2">
                <Volume2 className="w-7 h-7 text-slate-400 mx-auto" />
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {isId
                    ? 'Klik "Buat Audio Suara" untuk mendengarkan hasil sintesis dan mengirimkannya ke Multimedia atau Mixer DJ.'
                    : 'Click "Generate Voice Audio" to preview and send directly to Multimedia or DJ Mixer.'}
                </p>
              </div>
            )}
          </section>
        </div>
      )}

      {/* ═══════════════════════════════════════════════════════════════════════
          TAB 4: EDITOR SUBTITLE (CC), GAYA & EKSPOR SRT / VTT
         ═══════════════════════════════════════════════════════════════════════ */}
      {activeTab === 'cc' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Left: Compact Cue Table */}
          <section className="lg:col-span-7 rounded-2xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#13161C] p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="relative flex-1 min-w-[180px]">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={cueSearch}
                  onChange={(e) => setCueSearch(e.target.value)}
                  placeholder={isId ? 'Cari teks subtitle...' : 'Search subtitle text...'}
                  className="w-full h-9 pl-8 pr-3 rounded-lg border border-slate-200 dark:border-[#2A303E] bg-slate-50 dark:bg-[#0E1117] text-xs"
                />
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <label className="h-9 px-3 rounded-lg border border-slate-200 dark:border-[#2A303E] text-xs font-semibold text-slate-700 dark:text-slate-200 hover:border-[#2563EB] inline-flex items-center gap-1.5 cursor-pointer">
                  <Upload className="w-3.5 h-3.5" />
                  <span>{isId ? 'Impor SRT/VTT' : 'Import'}</span>
                  <input
                    type="file"
                    accept=".srt,.vtt,text/plain,text/vtt"
                    onChange={handleImportSubtitleFile}
                    className="hidden"
                  />
                </label>
                <button
                  type="button"
                  onClick={handleWrapAllCues}
                  className="h-9 px-3 rounded-lg border border-slate-200 dark:border-[#2A303E] text-xs font-semibold text-slate-700 dark:text-slate-200 hover:border-[#2563EB] cursor-pointer"
                >
                  {isId ? 'Rapikan Baris' : 'Auto-Wrap'}
                </button>
                <button
                  type="button"
                  onClick={handleAddCue}
                  className="h-9 px-3 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>{isId ? 'Baris' : 'Cue'}</span>
                </button>
              </div>
            </div>

            <div className="max-h-[420px] overflow-y-auto divide-y divide-slate-100 dark:divide-[#1E232E] rounded-xl border border-slate-200 dark:border-[#232732]">
              {filteredCues.map((cue, idx) => (
                <div key={cue.id} className="p-3 space-y-2 hover:bg-slate-50/70 dark:hover:bg-[#181D27]/60">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 font-mono text-xs tabular-nums">
                      <span className="text-slate-400">#{idx + 1}</span>
                      <input
                        type="number"
                        step={0.1}
                        min={0}
                        aria-label="Mulai (detik)"
                        value={cue.startSec}
                        onChange={(e) => handleUpdateCue(cue.id, { startSec: Math.max(0, Number(e.target.value)) })}
                        className="w-20 h-7 px-2 rounded border border-slate-200 dark:border-[#2A303E] bg-white dark:bg-[#0E1117]"
                      />
                      <span className="text-slate-400">→</span>
                      <input
                        type="number"
                        step={0.1}
                        min={0.2}
                        aria-label="Selesai (detik)"
                        value={cue.endSec}
                        onChange={(e) =>
                          handleUpdateCue(cue.id, {
                            endSec: Math.max(cue.startSec + 0.2, Number(e.target.value)),
                          })
                        }
                        className="w-20 h-7 px-2 rounded border border-slate-200 dark:border-[#2A303E] bg-white dark:bg-[#0E1117]"
                      />
                      <span className="text-[11px] text-slate-400">dtk</span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setPreviewTime(cue.startSec + 0.1)}
                        className="h-7 px-2 rounded border border-slate-200 dark:border-[#2A303E] text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:border-[#2563EB] cursor-pointer"
                      >
                        {isId ? 'Pratinjau' : 'Preview'}
                      </button>
                      <button
                        type="button"
                        aria-label="Hapus cue"
                        onClick={() => handleDeleteCue(cue.id)}
                        className="h-7 w-7 rounded border border-slate-200 dark:border-[#2A303E] text-slate-400 hover:text-rose-500 inline-flex items-center justify-center cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  <textarea
                    rows={2}
                    value={cue.text}
                    onChange={(e) => handleUpdateCue(cue.id, { text: e.target.value })}
                    className="w-full p-2 rounded-lg border border-slate-200 dark:border-[#2A303E] bg-white dark:bg-[#0E1117] text-xs text-slate-900 dark:text-white"
                  />

                  {cue.translatedText !== undefined && (
                    <textarea
                      rows={1}
                      value={cue.translatedText}
                      onChange={(e) => handleUpdateCue(cue.id, { translatedText: e.target.value })}
                      placeholder={isId ? 'Teks terjemahan...' : 'Translated text...'}
                      className="w-full p-2 rounded-lg border border-blue-200 dark:border-blue-500/30 bg-blue-50/40 dark:bg-blue-500/10 text-xs text-blue-900 dark:text-blue-200"
                    />
                  )}
                </div>
              ))}
            </div>
          </section>

          {/* Right: Live Subtitle Stage Preview + Style + Export */}
          <section className="lg:col-span-5 rounded-2xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#13161C] p-5 space-y-4">
            <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
              {isId ? 'Pratinjau & Gaya Subtitle (CC)' : 'Live Subtitle Preview & Style'}
            </h2>

            {/* 16:9 Live Preview Canvas Box */}
            <div className="relative aspect-video rounded-xl overflow-hidden bg-slate-950 border border-slate-800 flex flex-col justify-between p-4">
              <div className="text-[10px] font-mono tabular-nums text-slate-400 flex items-center justify-between">
                <span>16:9 CC STAGE</span>
                <span>{formatVttTime(previewTime).slice(3, 11)}</span>
              </div>

              <div
                className={`w-full flex justify-center ${
                  subtitleStyle.position === 'top'
                    ? 'self-start -mt-auto mb-auto pt-2'
                    : subtitleStyle.position === 'middle'
                      ? 'my-auto'
                      : 'mt-auto pb-1'
                }`}
              >
                {activePreviewCue ? (
                  <div
                    style={{
                      fontSize: `${Math.max(12, Math.round(subtitleStyle.fontSizePx * 0.62))}px`,
                      color: subtitleStyle.textColor,
                      backgroundColor: `${subtitleStyle.bgColor}${Math.round(subtitleStyle.bgOpacity * 255)
                        .toString(16)
                        .padStart(2, '0')}`,
                    }}
                    className="px-3 py-1.5 rounded-md font-semibold text-center whitespace-pre-line leading-snug max-w-[92%]"
                  >
                    {resolveCueDisplayText(
                      activePreviewCue,
                      subtitleStyle.bilingualMode,
                      Boolean(subtitleStyle.showSpeakerPrefix)
                    )}
                  </div>
                ) : (
                  <span className="text-[11px] text-slate-500 font-mono">
                    {isId ? '(Tidak ada subtitle pada detik ini)' : '(No cue at current time)'}
                  </span>
                )}
              </div>
            </div>

            {/* Scrub Bar */}
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={() => setPreviewPlaying((p) => !p)}
                className="h-8 w-8 rounded-lg bg-[#2563EB] text-white inline-flex items-center justify-center shrink-0 cursor-pointer"
                aria-label={previewPlaying ? 'Jeda pratinjau' : 'Putar pratinjau'}
              >
                {previewPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
              </button>
              <input
                type="range"
                min={0}
                max={totalSubtitleDuration}
                step={0.1}
                value={previewTime}
                onChange={(e) => setPreviewTime(Number(e.target.value))}
                className="flex-1 accent-[#2563EB]"
              />
              <span className="font-mono text-xs tabular-nums text-slate-500 w-12 text-right">
                {previewTime.toFixed(1)}s
              </span>
            </div>

            {/* Style Controls */}
            <div className="grid grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block text-slate-500 mb-1">{isId ? 'Posisi' : 'Position'}</label>
                <select
                  value={subtitleStyle.position}
                  onChange={(e) =>
                    setSubtitleStyle((s) => ({
                      ...s,
                      position: e.target.value as SubtitleStyleConfig['position'],
                    }))
                  }
                  className="w-full h-9 px-2.5 rounded-lg border border-slate-200 dark:border-[#2A303E] bg-white dark:bg-[#0E1117]"
                >
                  <option value="bottom">{isId ? 'Bawah' : 'Bottom'}</option>
                  <option value="middle">{isId ? 'Tengah' : 'Middle'}</option>
                  <option value="top">{isId ? 'Atas' : 'Top'}</option>
                </select>
              </div>
              <div>
                <label className="block text-slate-500 mb-1">
                  {isId ? 'Ukuran Huruf' : 'Font Size'} ({subtitleStyle.fontSizePx}px)
                </label>
                <input
                  type="range"
                  min={16}
                  max={44}
                  value={subtitleStyle.fontSizePx}
                  onChange={(e) => setSubtitleStyle((s) => ({ ...s, fontSizePx: Number(e.target.value) }))}
                  className="w-full accent-[#2563EB] mt-2"
                />
              </div>
              <div>
                <label className="block text-slate-500 mb-1">{isId ? 'Warna Teks' : 'Text Color'}</label>
                <input
                  type="color"
                  value={subtitleStyle.textColor}
                  onChange={(e) => setSubtitleStyle((s) => ({ ...s, textColor: e.target.value }))}
                  className="w-full h-9 rounded-lg border border-slate-200 dark:border-[#2A303E] bg-transparent cursor-pointer"
                />
              </div>
              <div>
                <label className="block text-slate-500 mb-1">{isId ? 'Mode Tampilan' : 'Display Mode'}</label>
                <select
                  value={subtitleStyle.bilingualMode}
                  onChange={(e) =>
                    setSubtitleStyle((s) => ({
                      ...s,
                      bilingualMode: e.target.value as SubtitleStyleConfig['bilingualMode'],
                    }))
                  }
                  className="w-full h-9 px-2.5 rounded-lg border border-slate-200 dark:border-[#2A303E] bg-white dark:bg-[#0E1117]"
                >
                  <option value="single">{isId ? 'Satu Bahasa' : 'Single Language'}</option>
                  <option value="dual-stack">{isId ? 'Dwibahasa (Tumpuk)' : 'Bilingual Stack'}</option>
                </select>
              </div>
            </div>

            <label className="inline-flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={Boolean(subtitleStyle.showSpeakerPrefix)}
                onChange={(e) =>
                  setSubtitleStyle((s) => ({ ...s, showSpeakerPrefix: e.target.checked }))
                }
                className="w-3.5 h-3.5 rounded text-[#2563EB]"
              />
              <span>
                {isId ? 'Sertakan Label Pembicara di Subtitle ([Pembicara 1])' : 'Show Speaker Prefix ([Speaker 1])'}
              </span>
            </label>

            {/* Export Actions */}
            <div className="pt-2 border-t border-slate-200 dark:border-[#232732] space-y-2">
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() =>
                    downloadTextFile(
                      `${projectSlug}.srt`,
                      serializeCuesToSrt(cues, subtitleStyle.bilingualMode, Boolean(subtitleStyle.showSpeakerPrefix))
                    )
                  }
                  className="h-9 px-3 rounded-lg border border-slate-200 dark:border-[#2A303E] hover:border-[#2563EB] text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5 text-[#2563EB]" />
                  <span>{isId ? 'Ekspor .SRT' : 'Export .SRT'}</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    downloadTextFile(
                      `${projectSlug}.vtt`,
                      serializeCuesToVtt(cues, subtitleStyle.bilingualMode, Boolean(subtitleStyle.showSpeakerPrefix)),
                      'text/vtt;charset=utf-8'
                    )
                  }
                  className="h-9 px-3 rounded-lg border border-slate-200 dark:border-[#2A303E] hover:border-[#2563EB] text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5 text-[#2563EB]" />
                  <span>{isId ? 'Ekspor .VTT' : 'Export .VTT'}</span>
                </button>
              </div>
              <button
                type="button"
                onClick={() => handleSendToMultimedia('subtitles')}
                className="w-full h-10 px-4 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
              >
                <Film className="w-4 h-4" />
                <span>{isId ? 'Kirim Track CC ke Studio Multimedia (Hardsub & Timeline)' : 'Send CC Track to Multimedia Studio'}</span>
              </button>
            </div>
          </section>
        </div>
      )}
    </div>
  );
};
