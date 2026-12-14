import React, { useEffect, useMemo, useState } from 'react';
import { Captions, Loader2, Upload, Users, Volume2, Wand2, X } from 'lucide-react';
import type { Language } from '../../types/converter';
import type { SubtitleCue } from '../../types/studio';
import { normalizeSubtitleCues, parseSrtOrVtt, summarizeDetectedLanguages } from '../../utils/subtitleEngine';
import { blobToBase64, generateStereoDemoTrackWav, requestStudioTts } from '../../utils/voiceClientHelpers';
import { findLanguageEntry, getVoicesForLanguage } from '../../utils/voiceLanguageMatrix';
import { GlobalLanguagePicker } from './GlobalLanguagePicker';

interface MultimediaVoiceModalProps {
  isOpen: boolean;
  onClose: () => void;
  lang: Language;
  playheadSec: number;
  existingCues: SubtitleCue[];
  onApplySubtitles: (cues: SubtitleCue[], notice: string) => void;
  onAddVoiceoverClip: (clip: {
    name: string;
    audioUrl: string;
    durationSec: number;
    startSec: number;
  }) => void;
}

export const MultimediaVoiceModal: React.FC<MultimediaVoiceModalProps> = ({
  isOpen,
  onClose,
  lang,
  playheadSec,
  existingCues,
  onApplySubtitles,
  onAddVoiceoverClip,
}) => {
  const isId = lang === 'id';
  const [tab, setTab] = useState<'cc' | 'tts'>('cc');
  const [sttLang, setSttLang] = useState<string>('auto');
  const [multiSpeaker, setMultiSpeaker] = useState<boolean>(true);
  const [translateTarget, setTranslateTarget] = useState<string>('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  // Voice-over TTS fields
  const [ttsLang, setTtsLang] = useState<string>('id-ID');
  const [ttsVoiceId, setTtsVoiceId] = useState<string>('');
  const [ttsText, setTtsText] = useState<string>(
    isId
      ? 'Selamat datang kembali! Mari lihat hasil pengeditan video terbaru di timeline ini.'
      : 'Welcome back! Let us preview the latest timeline edit right here.'
  );

  const ttsVoices = useMemo(() => getVoicesForLanguage(ttsLang), [ttsLang]);

  useEffect(() => {
    if (ttsVoices.length > 0 && !ttsVoices.some((v) => v.id === ttsVoiceId)) {
      setTtsVoiceId(ttsVoices[0].id);
    }
  }, [ttsVoices, ttsVoiceId]);

  if (!isOpen) return null;

  const handleRunAutoCc = async (demoPreset?: 'multi-speaker-5') => {
    setErr(null);
    setBusy(true);
    try {
      const sampleWav = generateStereoDemoTrackWav();
      const audioBase64 = await blobToBase64(sampleWav);
      const res = await fetch('/api/v1/voice/transcribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
        body: JSON.stringify({
          audioBase64,
          mimeType: 'audio/wav',
          langCode: demoPreset ? 'auto' : sttLang,
          multiLangDiarization: demoPreset ? true : multiSpeaker,
          demoPreset,
        }),
      });
      const json = (await res.json()) as { ok?: boolean; cues?: SubtitleCue[]; error?: string };
      if (!res.ok || !json.ok || !json.cues) {
        throw new Error(json.error || 'Gagal membuat subtitle otomatis.');
      }

      let finalCues = normalizeSubtitleCues(json.cues);
      if (translateTarget) {
        const tRes = await fetch('/api/v1/voice/subtitles/translate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
          body: JSON.stringify({ cues: finalCues, targetLang: translateTarget }),
        });
        const tJson = (await tRes.json()) as { ok?: boolean; cues?: SubtitleCue[] };
        if (tRes.ok && tJson.ok && tJson.cues) {
          finalCues = normalizeSubtitleCues(tJson.cues);
        }
      }

      const summary = summarizeDetectedLanguages(finalCues);
      onApplySubtitles(
        finalCues,
        isId
          ? `Track C1 diperbarui: ${finalCues.length} segmen CC (${summary.languages.length} bahasa · ${summary.speakerCount} pembicara).`
          : `Track C1 updated: ${finalCues.length} cues (${summary.languages.length} languages · ${summary.speakerCount} speakers).`
      );
      onClose();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Gagal membuat subtitle otomatis.');
    } finally {
      setBusy(false);
    }
  };

  const handleImportSrtVtt = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const parsed = parseSrtOrVtt(await file.text());
      if (parsed.length === 0) {
        setErr(isId ? 'Berkas SRT/VTT kosong atau tidak valid.' : 'Invalid or empty SRT/VTT file.');
        return;
      }
      onApplySubtitles(
        parsed,
        isId ? `${parsed.length} segmen CC diimpor dari "${file.name}".` : `Imported ${parsed.length} cues.`
      );
      onClose();
    } catch {
      setErr(isId ? 'Gagal membaca berkas subtitle.' : 'Failed to parse subtitle file.');
    }
    e.target.value = '';
  };

  const handleGenerateVoiceover = async () => {
    setErr(null);
    const clean = ttsText.trim();
    if (!clean) {
      setErr(isId ? 'Masukkan teks narasi voice-over.' : 'Enter voice-over script.');
      return;
    }
    setBusy(true);
    try {
      const result = await requestStudioTts({
        text: clean,
        langCode: ttsLang,
        voiceId: ttsVoiceId,
        speakBrowserPreview: false,
      });
      const estDur = Math.max(2, Math.min(25, Number((clean.split(/\s+/).length * 0.42).toFixed(1))));
      onAddVoiceoverClip({
        name: `VO · ${findLanguageEntry(ttsLang)?.nameId || ttsLang}`,
        audioUrl: result.dataUrl,
        durationSec: estDur,
        startSec: playheadSec,
      });
      onClose();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Gagal membuat voice-over.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={isId ? 'Auto-CC & Voice-Over Studio Multimedia' : 'Multimedia Auto-CC & Voice-Over'}
      className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4"
    >
      <div className="w-full max-w-lg rounded-2xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#13161C] p-5 space-y-4 shadow-2xl">
        <div className="flex items-center justify-between">
          <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">
            {isId ? 'Subtitle Otomatis (C1) & Voice-Over (A1)' : 'Auto-CC (C1) & Voice-Over (A1)'}
          </h3>
          <button
            type="button"
            onClick={onClose}
            aria-label={isId ? 'Tutup dialog' : 'Close dialog'}
            className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Mode Tabs */}
        <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-slate-100 dark:bg-[#0E1117]">
          <button
            type="button"
            onClick={() => setTab('cc')}
            className={`h-9 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer ${
              tab === 'cc'
                ? 'bg-white dark:bg-[#1E2433] text-[#2563EB] dark:text-blue-400 shadow-xs'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            <Captions className="w-3.5 h-3.5" />
            <span>{isId ? `Auto-CC (${existingCues.length})` : `Auto-CC (${existingCues.length})`}</span>
          </button>
          <button
            type="button"
            onClick={() => setTab('tts')}
            className={`h-9 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer ${
              tab === 'tts'
                ? 'bg-white dark:bg-[#1E2433] text-[#2563EB] dark:text-blue-400 shadow-xs'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            <Volume2 className="w-3.5 h-3.5" />
            <span>{isId ? 'Voice-Over TTS' : 'Voice-Over TTS'}</span>
          </button>
        </div>

        {err && (
          <p role="alert" className="text-xs text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/30 px-3 py-2 rounded-lg">
            {err}
          </p>
        )}

        {tab === 'cc' ? (
          <div className="space-y-3.5">
            <GlobalLanguagePicker
              id="mm-stt-lang"
              label={isId ? 'Bahasa Sumber Audio' : 'Source Speech Language'}
              value={sttLang}
              onChange={setSttLang}
              lang={lang}
              capabilityMode="stt"
              allowAutoDetect
            />

            <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-200 cursor-pointer">
              <input
                type="checkbox"
                checked={multiSpeaker}
                onChange={(e) => setMultiSpeaker(e.target.checked)}
                className="w-4 h-4 rounded text-[#2563EB]"
              />
              <span>
                {isId
                  ? 'Deteksi Multi-Bahasa & Pemisahan 4+ Pembicara otomatis'
                  : 'Per-segment Multi-Language & 4+ Speaker diarization'}
              </span>
            </label>

            <div>
              <label htmlFor="mm-cc-trans" className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                {isId ? 'Terjemahkan Subtitle Sekaligus (Opsional)' : 'Translate Subtitles Immediately (Optional)'}
              </label>
              <select
                id="mm-cc-trans"
                value={translateTarget}
                onChange={(e) => setTranslateTarget(e.target.value)}
                className="w-full h-9 px-2.5 rounded-lg border border-slate-200 dark:border-[#2A303E] bg-white dark:bg-[#0E1117] text-xs"
              >
                <option value="">{isId ? 'Biarkan dalam bahasa asli' : 'Keep original language'}</option>
                <option value="id-ID">Bahasa Indonesia</option>
                <option value="en-US">English (US)</option>
                <option value="ja-JP">日本語 (Jepang)</option>
                <option value="ar-SA">العربية (Arab)</option>
                <option value="es-ES">Español (Spanyol)</option>
                <option value="ko-KR">한국어 (Korea)</option>
              </select>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => handleRunAutoCc()}
                className="h-10 px-3 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] disabled:opacity-60 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Wand2 className="w-3.5 h-3.5" />}
                <span>{isId ? 'Buat CC ke Track C1' : 'Generate CC to C1'}</span>
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => handleRunAutoCc('multi-speaker-5')}
                className="h-10 px-3 rounded-lg border border-blue-200 dark:border-blue-500/40 bg-blue-50 dark:bg-blue-500/10 text-[#2563EB] dark:text-blue-300 text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Users className="w-3.5 h-3.5" />
                <span>{isId ? 'CC 5 Pembicara Multi-Bahasa' : '5-Speaker Multi-Lang CC'}</span>
              </button>
            </div>

            <label className="w-full h-9 rounded-lg border border-dashed border-slate-300 dark:border-[#2A303E] hover:border-[#2563EB] text-xs font-medium text-slate-600 dark:text-slate-300 inline-flex items-center justify-center gap-1.5 cursor-pointer">
              <Upload className="w-3.5 h-3.5 text-[#2563EB]" />
              <span>{isId ? 'Atau Impor Berkas .SRT / .VTT ke Track C1' : 'Or Import .SRT / .VTT to Track C1'}</span>
              <input type="file" accept=".srt,.vtt,text/plain,text/vtt" onChange={handleImportSrtVtt} className="hidden" />
            </label>
          </div>
        ) : (
          <div className="space-y-3.5">
            <GlobalLanguagePicker
              id="mm-tts-lang"
              label={isId ? 'Bahasa Voice-Over' : 'Voice-Over Language'}
              value={ttsLang}
              onChange={setTtsLang}
              lang={lang}
              capabilityMode="tts"
            />
            <div>
              <label htmlFor="mm-tts-voice" className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                {isId ? 'Karakter Suara' : 'Voice Character'}
              </label>
              <select
                id="mm-tts-voice"
                value={ttsVoiceId}
                onChange={(e) => setTtsVoiceId(e.target.value)}
                className="w-full h-9 px-2.5 rounded-lg border border-slate-200 dark:border-[#2A303E] bg-white dark:bg-[#0E1117] text-xs"
              >
                {ttsVoices.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="mm-tts-script" className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                {isId ? 'Naskah Narasi' : 'Narration Script'}
              </label>
              <textarea
                id="mm-tts-script"
                rows={3}
                value={ttsText}
                onChange={(e) => setTtsText(e.target.value)}
                className="w-full p-2.5 rounded-lg border border-slate-200 dark:border-[#2A303E] bg-slate-50 dark:bg-[#0E1117] text-xs"
              />
            </div>
            <button
              type="button"
              disabled={busy}
              onClick={handleGenerateVoiceover}
              className="w-full h-10 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] disabled:opacity-60 text-white text-xs font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
            >
              {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Volume2 className="w-4 h-4" />}
              <span>{isId ? 'Buat & Masukkan ke Track A1' : 'Generate & Insert on Track A1'}</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
