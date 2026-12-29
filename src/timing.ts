import type { Format, Pace, Range, Word } from "./types";

export const FPS = 30;
export type Page = { words: Word[]; start: number; end: number };
export type Segment = { from: number; to: number }; // frames in the source video
export type Timeline = {
  segments: Segment[]; words: Word[]; frames: number;
  move: (sourceSeconds: number) => number;
  back: (reelSeconds: number) => number;
};

const THRESHOLD: Record<Pace, number> = { off: Infinity, natural: 0.6, fast: 0.35, "extra-fast": 0.18 };
const PAD = 0.08; // breathing room kept around words so they are not clipped

export const SIZES: Record<Format, { width: number; height: number }> = {
  "9:16": { width: 1080, height: 1920 }, "4:5": { width: 1080, height: 1350 }, "1:1": { width: 1080, height: 1080 }, "16:9": { width: 1920, height: 1080 },
};

type CutInput = { words: Word[]; pace: Pace; typed: boolean; durationInSeconds: number; cuts?: Range[] };

/** Silences and deleted words, as ranges of the source to remove. Typed captions never cut the video. */
const speechCuts = ({ words, pace, typed, durationInSeconds }: CutInput, kept: Word[]): Range[] => {
  if (typed || !kept.length) return [];
  const limit = THRESHOLD[pace];
  const out: Range[] = [];
  const consider = (from: number, to: number, atStart: boolean, atEnd: boolean) => {
    const removed = words.filter((w) => w.cut && w.start >= from - 0.001 && w.end <= to + 0.001);
    if (!removed.length && to - from <= limit) return;
    let start = atStart ? 0 : from + PAD;
    let end = atEnd ? durationInSeconds : to - PAD;
    if (removed.length) {
      start = Math.min(start, removed[0].start);
      end = Math.max(end, removed[removed.length - 1].end);
    }
    if (end - start > 1 / FPS) out.push({ start, end });
  };
  consider(0, kept[0].start, true, false);
  kept.forEach((w, i) => { if (kept[i + 1]) consider(w.end, kept[i + 1].start, false, false); });
  consider(kept[kept.length - 1].end, durationInSeconds, false, true);
  return out;
};

/**
 * Turns removed sections, deleted words and silences into the parts of the source that stay,
 * and moves every remaining word onto the new timeline.
 */
export const buildTimeline = (input: CutInput): Timeline => {
  const total = Math.max(1, Math.round(input.durationInSeconds * FPS));
  const manual = input.cuts ?? [];
  const inManual = (w: Word) => manual.some((c) => (w.start + w.end) / 2 >= c.start && (w.start + w.end) / 2 < c.end);
  const spoken = input.words.filter((w) => !w.cut);
  const frame = (s: number) => Math.max(0, Math.min(total, Math.round(s * FPS)));
  const cuts = [...speechCuts(input, spoken), ...manual].map((c) => ({ from: frame(c.start), to: frame(c.end) })).sort((a, b) => a.from - b.from);

  const segments: Segment[] = [];
  let at = 0;
  for (const c of cuts) {
    if (c.from > at) segments.push({ from: at, to: c.from });
    at = Math.max(at, c.to);
  }
  if (at < total) segments.push({ from: at, to: total });

  const move = (seconds: number) => {
    const f = seconds * FPS;
    let before = 0;
    for (const s of segments) {
      if (f < s.from) return before / FPS;
      if (f <= s.to) return (before + f - s.from) / FPS;
      before += s.to - s.from;
    }
    return before / FPS;
  };
  const back = (seconds: number) => {
    let f = seconds * FPS;
    for (const s of segments) {
      if (f < s.to - s.from) return (s.from + f) / FPS;
      f -= s.to - s.from;
    }
    return input.durationInSeconds;
  };
  return {
    segments, move, back,
    words: spoken.filter((w) => !inManual(w)).map((w) => ({ ...w, start: move(w.start), end: move(w.end) })),
    frames: segments.reduce((n, s) => n + s.to - s.from, 0),
  };
};

const plain = (w: Word) => w.text.toLowerCase().replace(/[^\p{L}\p{N}']/gu, "");
const FILLERS = new Set(["um", "umm", "uh", "uhh", "er", "erm", "hmm", "mm", "mhm"]);
const DOUBLES = new Set(["very", "really", "no", "had", "that", "so", "yes", "long", "many"]);

/** Finds "um"s and false starts, where the speaker repeats the same words straight away. Returns their positions. */
export const findSlips = (words: Word[]): number[] => {
  const at = words.map((_, i) => i).filter((i) => !words[i].cut);
  const out = new Set(at.filter((i) => FILLERS.has(plain(words[i]))));
  const rest = at.filter((i) => !out.has(i));
  const text = rest.map((i) => plain(words[i]));
  for (let i = 0; i < rest.length; i++) {
    for (let n = 8; n >= 1; n--) {
      if (i + 2 * n > rest.length) continue;
      let same = true;
      for (let k = 0; k < n && same; k++) same = !!text[i + k] && text[i + k] === text[i + n + k];
      if (!same || (n === 1 && (DOUBLES.has(text[i]) || /\d/.test(text[i])))) continue;
      for (let k = 0; k < n; k++) out.add(rest[i + k]);
      i += n - 1; // the second take is checked again, in case there is a third
      break;
    }
  }
  return [...out].sort((a, b) => a - b);
};

// Break on word count, a pause over 0.3 s, or the end of a sentence.
export const toPages = (words: Word[], perPage: number): Page[] => {
  const pages: Page[] = [];
  let cur: Word[] = [];
  const flush = () => {
    if (cur.length) pages.push({ words: cur, start: cur[0].start, end: cur[cur.length - 1].end });
    cur = [];
  };
  words.forEach((w, i) => {
    cur.push(w);
    const next = words[i + 1];
    if (!next || cur.length >= perPage || next.start - w.end > 0.3 || /[.!?]$/.test(w.text)) flush();
  });
  // Hold each page until the next one, up to 0.4 s, so captions do not flicker.
  return pages.map((p, i) => ({ ...p, end: Math.min(pages[i + 1]?.start ?? Infinity, p.end + 0.4) }));
};

// Zooms start on key words, at least 2 seconds apart. Footage with none gets one every 3 seconds.
export const zoomTimes = (words: Word[], duration: number): number[] => {
  const out: number[] = [];
  for (const w of words) if (w.key && (!out.length || w.start - out[out.length - 1] >= 2)) out.push(w.start);
  return out.length ? out : Array.from({ length: Math.floor(duration / 3) }, (_, i) => i * 3 + 1);
};

/** Spreads typed captions across the video, giving longer words more time. */
export const wordsFromText = (text: string, duration: number): Word[] => {
  const parts = text.split(/\s+/).filter(Boolean);
  if (!parts.length) return [];
  const lead = Math.min(0.4, duration * 0.05);
  const weight = parts.map((p) => 2 + p.length + (/[.!?]$/.test(p) ? 4 : 0));
  // Never slower than reading pace, so a short caption does not crawl across a long video.
  const span = Math.min(duration - lead * 2, parts.length * 0.6);
  const unit = span / weight.reduce((a, b) => a + b, 0);
  let t = lead;
  return parts.map((p, i) => {
    const start = t;
    t += weight[i] * unit;
    return { text: p, start: +start.toFixed(3), end: +t.toFixed(3) };
  });
};
