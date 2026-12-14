/**
 * VZ Media Studio — Pure Subtitle (SRT / VTT / ASS), SSML Sanitization & Dubbing Timing Engine
 *
 * Strictly pure, deterministic, unit-testable TypeScript (runs identically in Browser, Node, and Cloudflare Workers).
 */
import type { SpeakerVoiceAssignment, SubtitleCue, SubtitleStyleConfig } from '../types/studio';

export const DEFAULT_SUBTITLE_STYLE: SubtitleStyleConfig = {
  fontSizePx: 26,
  position: 'bottom',
  textColor: '#FFFFFF',
  bgColor: '#090B10',
  bgOpacity: 0.72,
  outlineWidth: 2,
  bilingualMode: 'single',
  showSpeakerPrefix: false,
};

export function formatSrtTime(sec: number): string {
  const safe = Math.max(0, Number.isFinite(sec) ? sec : 0);
  const totalMs = Math.round(safe * 1000);
  const hours = Math.floor(totalMs / 3_600_000);
  const mins = Math.floor((totalMs % 3_600_000) / 60_000);
  const secs = Math.floor((totalMs % 60_000) / 1000);
  const ms = totalMs % 1000;
  return `${String(hours).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')},${String(ms).padStart(3, '0')}`;
}

export function formatVttTime(sec: number): string {
  return formatSrtTime(sec).replace(',', '.');
}

export function formatAssTime(sec: number): string {
  const safe = Math.max(0, Number.isFinite(sec) ? sec : 0);
  const totalCs = Math.round(safe * 100);
  const hours = Math.floor(totalCs / 360_000);
  const mins = Math.floor((totalCs % 360_000) / 6000);
  const secs = Math.floor((totalCs % 6000) / 100);
  const cs = totalCs % 100;
  return `${hours}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}

export function parseSubtitleTimestamp(raw: string): number {
  const clean = raw.trim().replace(',', '.');
  const parts = clean.split(':').map((p) => Number.parseFloat(p));
  if (parts.some((n) => !Number.isFinite(n) || n < 0)) return 0;
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  return parts[0] || 0;
}

/**
 * Wraps long subtitle text cleanly into at most `maxLines` (default 2) lines of `maxCharsPerLine` (default 42).
 */
export function wrapSubtitleLines(text: string, maxCharsPerLine = 42, maxLines = 2): string {
  const normalized = text.replace(/\r\n?/g, '\n').replace(/[ \t]+/g, ' ').trim();
  if (!normalized) return '';
  const words = normalized.split(/\s+/);
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    if (!current) {
      current = word;
    } else if ((current + ' ' + word).length <= maxCharsPerLine) {
      current += ' ' + word;
    } else {
      lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);

  if (lines.length <= maxLines) {
    return lines.join('\n');
  }
  const head = lines.slice(0, maxLines - 1);
  const tail = lines.slice(maxLines - 1).join(' ');
  return [...head, tail].join('\n');
}

export function normalizeSubtitleCues(cues: SubtitleCue[]): SubtitleCue[] {
  return cues
    .map((cue, idx) => {
      const startSec = Math.max(0, Number.isFinite(cue.startSec) ? Number(cue.startSec.toFixed(3)) : 0);
      const endSec = Math.max(
        startSec + 0.2,
        Number.isFinite(cue.endSec) ? Number(cue.endSec.toFixed(3)) : startSec + 2.5
      );
      return {
        ...cue,
        id: cue.id || `cue-${idx + 1}`,
        startSec,
        endSec,
        text: cue.text.replace(/\r\n?/g, '\n').trim(),
        translatedText: cue.translatedText ? cue.translatedText.replace(/\r\n?/g, '\n').trim() : undefined,
      };
    })
    .filter((c) => c.text.length > 0 || (c.translatedText && c.translatedText.length > 0))
    .sort((a, b) => a.startSec - b.startSec);
}

export function resolveCueDisplayText(
  cue: SubtitleCue,
  bilingualMode: SubtitleStyleConfig['bilingualMode'] = 'single',
  showSpeakerPrefix = false
): string {
  const hasTrans = Boolean(cue.translatedText && cue.translatedText.trim().length > 0);
  const prefix = showSpeakerPrefix && (cue.speaker || cue.speakerId) ? `[${cue.speaker || cue.speakerId}] ` : '';
  if (bilingualMode === 'dual-stack' && hasTrans) {
    return `${prefix}${cue.translatedText!.trim()}\n${cue.text.trim()}`;
  }
  return `${prefix}${hasTrans ? cue.translatedText!.trim() : cue.text.trim()}`;
}

export function serializeCuesToSrt(
  cues: SubtitleCue[],
  bilingualMode: SubtitleStyleConfig['bilingualMode'] = 'single',
  showSpeakerPrefix = false
): string {
  const sorted = normalizeSubtitleCues(cues);
  return sorted
    .map((cue, idx) => {
      const display = resolveCueDisplayText(cue, bilingualMode, showSpeakerPrefix);
      return `${idx + 1}\n${formatSrtTime(cue.startSec)} --> ${formatSrtTime(cue.endSec)}\n${display}`;
    })
    .join('\n\n')
    .concat(sorted.length > 0 ? '\n' : '');
}

export function serializeCuesToVtt(
  cues: SubtitleCue[],
  bilingualMode: SubtitleStyleConfig['bilingualMode'] = 'single',
  showSpeakerPrefix = false
): string {
  const sorted = normalizeSubtitleCues(cues);
  const body = sorted
    .map((cue, idx) => {
      const display = resolveCueDisplayText(cue, bilingualMode, showSpeakerPrefix);
      return `${idx + 1}\n${formatVttTime(cue.startSec)} --> ${formatVttTime(cue.endSec)}\n${display}`;
    })
    .join('\n\n');
  return `WEBVTT\n\n${body}${sorted.length > 0 ? '\n' : ''}`;
}

/**
 * Parses both SubRip (`.srt`) and WebVTT (`.vtt`) files into clean `SubtitleCue[]`.
 */
export function parseSrtOrVtt(raw: string): SubtitleCue[] {
  const cleaned = raw.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim();
  if (!cleaned) return [];
  const withoutHeader = cleaned.replace(/^WEBVTT[^\n]*\n+/i, '');
  const blocks = withoutHeader.split(/\n{2,}/);
  const cues: SubtitleCue[] = [];

  for (let i = 0; i < blocks.length; i += 1) {
    const lines = blocks[i]
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length < 2) continue;

    const arrowIdx = lines.findIndex((l) => l.includes('-->'));
    if (arrowIdx === -1) continue;

    const timingLine = lines[arrowIdx];
    const [rawStart, rawEndRest] = timingLine.split('-->');
    if (!rawStart || !rawEndRest) continue;
    const rawEnd = rawEndRest.trim().split(/\s+/)[0];
    const startSec = parseSubtitleTimestamp(rawStart);
    const endSec = Math.max(startSec + 0.25, parseSubtitleTimestamp(rawEnd));
    const textLines = lines.slice(arrowIdx + 1);
    const text = textLines.join('\n').replace(/<[^>]+>/g, '').trim();
    if (!text) continue;

    cues.push({
      id: `cue-imp-${i + 1}-${Math.round(startSec * 100)}`,
      startSec: Number(startSec.toFixed(3)),
      endSec: Number(endSec.toFixed(3)),
      text,
    });
  }

  return normalizeSubtitleCues(cues);
}

/**
 * Converts hex `#RRGGBB` + opacity (0..1) into ASS `&HAABBGGRR` color string.
 */
function hexToAssColor(hex: string, alphaOpacity = 1): string {
  const clean = /^#[0-9a-fA-F]{6}$/.test(hex) ? hex.slice(1) : 'FFFFFF';
  const r = clean.slice(0, 2).toUpperCase();
  const g = clean.slice(2, 4).toUpperCase();
  const b = clean.slice(4, 6).toUpperCase();
  // ASS alpha is inverted: 00 = opaque, FF = fully transparent
  const aByte = Math.round((1 - Math.max(0, Math.min(1, alphaOpacity))) * 255)
    .toString(16)
    .padStart(2, '0')
    .toUpperCase();
  return `&H${aByte}${b}${g}${r}`;
}

/**
 * Strips ASS override tag injection (`{...}`) and control characters before FFmpeg libass burn-in.
 */
export function sanitizeAssText(text: string): string {
  return text
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
    .replace(/[{}]/g, '')
    .replace(/\\/g, '/')
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .join('\\N');
}

/**
 * Serializes `SubtitleCue[]` + `SubtitleStyleConfig` into a safe Advanced SubStation Alpha (`.ass`)
 * script ready for FFmpeg `-vf ass=...` hardsub burn-in.
 */
export function serializeCuesToAss(
  cues: SubtitleCue[],
  style: SubtitleStyleConfig = DEFAULT_SUBTITLE_STYLE,
  videoDims: { width: number; height: number } = { width: 1280, height: 720 }
): string {
  const sorted = normalizeSubtitleCues(cues);
  const alignment = style.position === 'top' ? 8 : style.position === 'middle' ? 5 : 2;
  const primaryCol = hexToAssColor(style.textColor, 1);
  const backCol = hexToAssColor(style.bgColor, style.bgOpacity);
  const outlineCol = hexToAssColor('#000000', 0.9);
  const fontSize = Math.max(14, Math.min(72, Math.round(style.fontSizePx * (videoDims.height / 540))));
  const outlineW = Math.max(0, Math.min(6, Math.round(style.outlineWidth)));

  const header = [
    '[Script Info]',
    'Title: VZ Studio Subtitles',
    'ScriptType: v4.00+',
    `PlayResX: ${Math.max(320, Math.round(videoDims.width))}`,
    `PlayResY: ${Math.max(240, Math.round(videoDims.height))}`,
    'ScaledBorderAndShadow: yes',
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    `Style: Default,DejaVu Sans,${fontSize},${primaryCol},${primaryCol},${outlineCol},${backCol},1,0,0,0,100,100,0,0,3,${outlineW},0,${alignment},36,36,42,1`,
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
  ];

  const events = sorted.map((cue) => {
    const rawDisplay = resolveCueDisplayText(cue, style.bilingualMode, Boolean(style.showSpeakerPrefix));
    const safeText = sanitizeAssText(rawDisplay);
    return `Dialogue: 0,${formatAssTime(cue.startSec)},${formatAssTime(cue.endSec)},Default,,0,0,0,,${safeText}`;
  });

  return [...header, ...events, ''].join('\n');
}

/**
 * Strictly escapes untrusted text before inserting into Azure Speech SSML XML.
 */
export function escapeAzureSsmlText(text: string): string {
  return text
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function buildAzureSsmlDocument(params: {
  langCode: string;
  voiceName: string;
  text: string;
  ratePercent?: number; // -40..+40
  pitchPercent?: number; // -20..+20
}): string {
  const safeLang = /^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/.test(params.langCode) ? params.langCode : 'id-ID';
  const safeVoice = /^[a-z]{2,3}-[A-Za-z0-9-]+Neural$/i.test(params.voiceName)
    ? params.voiceName
    : 'id-ID-GadisNeural';
  const clampedRate = Math.max(-40, Math.min(40, Math.round(params.ratePercent || 0)));
  const clampedPitch = Math.max(-20, Math.min(20, Math.round(params.pitchPercent || 0)));
  const rateStr = `${clampedRate >= 0 ? '+' : ''}${clampedRate}%`;
  const pitchStr = `${clampedPitch >= 0 ? '+' : ''}${clampedPitch}%`;
  const escaped = escapeAzureSsmlText(params.text);

  return [
    `<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xml:lang="${safeLang}">`,
    `  <voice name="${safeVoice}">`,
    `    <prosody rate="${rateStr}" pitch="${pitchStr}">${escaped}</prosody>`,
    `  </voice>`,
    `</speak>`,
  ].join('\n');
}

export interface ScheduledDubSegment {
  cueId: string;
  startSec: number;
  targetWindowSec: number;
  rawDurationSec: number;
  playbackRate: number;
  effectiveEndSec: number;
}

/**
 * Schedules dubbed TTS audio segments onto original cue timestamps without overlap,
 * applying gentle speed-up (up to 1.35x) if a translated line runs slightly longer than its cue slot.
 */
export function planDubbingTiming(
  segments: Array<{ cueId: string; startSec: number; endSec: number; rawDurationSec: number }>
): ScheduledDubSegment[] {
  const sorted = [...segments].sort((a, b) => a.startSec - b.startSec);
  const out: ScheduledDubSegment[] = [];
  let cursorEnd = 0;

  for (let i = 0; i < sorted.length; i += 1) {
    const seg = sorted[i];
    const nextStart = i + 1 < sorted.length ? sorted[i + 1].startSec : Number.POSITIVE_INFINITY;
    const startSec = Math.max(seg.startSec, cursorEnd + 0.04);
    const idealWindow = Math.max(0.4, seg.endSec - seg.startSec);
    const maxWindow = Number.isFinite(nextStart) ? Math.max(idealWindow, nextStart - startSec - 0.06) : idealWindow * 1.25;
    const rawDur = Math.max(0.2, seg.rawDurationSec);

    let playbackRate = 1;
    if (rawDur > maxWindow) {
      playbackRate = Math.min(1.35, Math.max(1, Number((rawDur / maxWindow).toFixed(3))));
    }
    const effectiveDur = rawDur / playbackRate;
    const effectiveEndSec = Number((startSec + effectiveDur).toFixed(3));
    cursorEnd = effectiveEndSec;

    out.push({
      cueId: seg.cueId,
      startSec: Number(startSec.toFixed(3)),
      targetWindowSec: Number(idealWindow.toFixed(3)),
      rawDurationSec: Number(rawDur.toFixed(3)),
      playbackRate,
      effectiveEndSec,
    });
  }

  return out;
}

export function getActiveSubtitleCueAtTime(cues: SubtitleCue[] | undefined, timeSec: number): SubtitleCue | null {
  if (!cues || cues.length === 0) return null;
  for (const cue of cues) {
    if (timeSec >= cue.startSec && timeSec <= cue.endSec) {
      return cue;
    }
  }
  return null;
}

// ── Multi-Language & 4+ Speaker Auto-Casting Engine ──────────────────────────

const SPEAKER_PALETTE = [
  '#2563EB', // Cobalt
  '#0D9488', // Teal
  '#D97706', // Amber
  '#7C3AED', // Violet
  '#E11D48', // Rose
  '#059669', // Emerald
  '#EA580C', // Orange
  '#4F46E5', // Indigo
];

export interface MultiLangSessionSummary {
  languages: Array<{ code: string; count: number }>;
  speakerCount: number;
  isMultiLanguage: boolean;
  isMultiSpeaker: boolean;
  hasShortTurns: boolean;
}

/**
 * Analyzes a set of cues (from 1 video/audio file or a multi-clip project)
 * to summarize all detected languages, speaker count (4+ speakers), and rapid short turns.
 */
export function summarizeDetectedLanguages(cues: SubtitleCue[]): MultiLangSessionSummary {
  const langCounts = new Map<string, number>();
  const speakers = new Set<string>();
  let shortTurns = 0;

  for (const cue of cues) {
    const code = (cue.detectedLang || cue.sourceLang || 'id-ID').trim();
    if (code) {
      langCounts.set(code, (langCounts.get(code) || 0) + 1);
    }
    if (cue.speakerId || cue.speaker) {
      speakers.add((cue.speakerId || cue.speaker || 'S1').trim());
    }
    if (cue.endSec - cue.startSec <= 2.6) {
      shortTurns += 1;
    }
  }

  const languages = Array.from(langCounts.entries())
    .map(([code, count]) => ({ code, count }))
    .sort((a, b) => b.count - a.count);

  const speakerCount = Math.max(1, speakers.size);
  return {
    languages,
    speakerCount,
    isMultiLanguage: languages.length > 1,
    isMultiSpeaker: speakerCount >= 2,
    hasShortTurns: shortTurns >= 2,
  };
}

/**
 * Automatically casts distinct target-language voices + natural pitch/rate offsets
 * for every diarized speaker (handles 4, 5, 6, 8+ speakers seamlessly without monotone voices!).
 */
export function buildAutoSpeakerVoiceCast(params: {
  cues: SubtitleCue[];
  availableVoices: Array<{ id: string; gender: 'female' | 'male' | 'neutral' }>;
  existingOverrides?: Record<string, Partial<Pick<SpeakerVoiceAssignment, 'voiceId' | 'pitchPercent' | 'ratePercent' | 'speakerLabel'>>>;
}): SpeakerVoiceAssignment[] {
  const map = new Map<
    string,
    {
      speakerId: string;
      speakerLabel: string;
      gender: 'female' | 'male' | 'neutral';
      langs: Set<string>;
      count: number;
    }
  >();

  for (const cue of params.cues) {
    const sid = (cue.speakerId || 'S1').trim();
    const existing = map.get(sid);
    const langCode = (cue.detectedLang || cue.sourceLang || 'id-ID').trim();
    if (existing) {
      existing.count += 1;
      if (langCode) existing.langs.add(langCode);
      if (existing.gender === 'neutral' && cue.speakerGender && cue.speakerGender !== 'neutral') {
        existing.gender = cue.speakerGender;
      }
    } else {
      map.set(sid, {
        speakerId: sid,
        speakerLabel: cue.speaker || `Pembicara ${map.size + 1}`,
        gender: cue.speakerGender || (map.size % 2 === 0 ? 'female' : 'male'),
        langs: new Set(langCode ? [langCode] : []),
        count: 1,
      });
    }
  }

  const femaleVoices = params.availableVoices.filter((v) => v.gender === 'female');
  const maleVoices = params.availableVoices.filter((v) => v.gender === 'male');
  const fallbackVoiceId = params.availableVoices[0]?.id || 'default';

  // Pitch variation ladder so speakers #3, #4, #5, #6+ sound genuinely distinct even if only 2 base voices exist
  const pitchLadder = [0, 0, 6, -6, 10, -10, 4, -8];
  const rateLadder = [0, 0, 4, -4, 6, -3, 3, -5];

  let fIdx = 0;
  let mIdx = 0;

  return Array.from(map.values()).map((entry, idx) => {
    let defaultVoiceId = fallbackVoiceId;
    if (entry.gender === 'female' && femaleVoices.length > 0) {
      defaultVoiceId = femaleVoices[fIdx % femaleVoices.length].id;
      fIdx += 1;
    } else if (entry.gender === 'male' && maleVoices.length > 0) {
      defaultVoiceId = maleVoices[mIdx % maleVoices.length].id;
      mIdx += 1;
    } else if (params.availableVoices.length > 0) {
      defaultVoiceId = params.availableVoices[idx % params.availableVoices.length].id;
    }

    const override = params.existingOverrides?.[entry.speakerId];
    return {
      speakerId: entry.speakerId,
      speakerLabel: override?.speakerLabel || entry.speakerLabel,
      gender: entry.gender,
      detectedLanguages: Array.from(entry.langs),
      utteranceCount: entry.count,
      voiceId: override?.voiceId || defaultVoiceId,
      pitchPercent: override?.pitchPercent ?? pitchLadder[idx % pitchLadder.length],
      ratePercent: override?.ratePercent ?? rateLadder[idx % rateLadder.length],
      colorHex: SPEAKER_PALETTE[idx % SPEAKER_PALETTE.length],
    };
  });
}
