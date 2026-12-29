import type { Word } from "./types";

export type Page = { words: Word[]; start: number; end: number };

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

// Zooms start on key words. Footage with no speech gets one every 3 seconds.
export const zoomTimes = (words: Word[], duration: number): number[] => {
  const keys = words.filter((w) => w.key).map((w) => w.start);
  if (keys.length) return keys;
  return Array.from({ length: Math.floor(duration / 3) }, (_, i) => i * 3 + 1);
};
