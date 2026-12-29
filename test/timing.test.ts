import { describe, expect, it } from "vitest";
import { buildTimeline, wordsFromText, zoomTimes } from "../src/timing";
import type { Word } from "../src/types";

const words: Word[] = [
  { text: "One", start: 1, end: 1.4 }, { text: "two", start: 1.5, end: 1.9 },
  { text: "three", start: 4, end: 4.5 }, { text: "four.", start: 4.6, end: 5 },
];
const base = { words, typed: false, durationInSeconds: 6 } as const;

describe("buildTimeline", () => {
  it("keeps everything when silence removal is off", () => {
    const t = buildTimeline({ ...base, pace: "off" });
    expect(t.frames).toBe(180);
    expect(t.words).toEqual(words);
  });
  it("removes silences and closes the gap", () => {
    const t = buildTimeline({ ...base, pace: "natural" });
    expect(t.segments).toHaveLength(2);
    // The 2.1 s pause shrinks to the padding on each side.
    expect(t.words[2].start - t.words[1].end).toBeCloseTo(0.16, 1);
    expect(t.words[0].start).toBeLessThan(0.15);
    expect(t.frames).toBe(t.segments.reduce((n, s) => n + s.to - s.from, 0));
  });
  it("deleting a word removes its footage, and restoring it brings everything back", () => {
    const cut = buildTimeline({ ...base, pace: "off", words: words.map((w, i) => (i === 1 ? { ...w, cut: true } : w)) });
    expect(cut.words.map((w) => w.text)).toEqual(["One", "three", "four."]);
    for (const s of cut.segments) expect(s.to <= 45 || s.from >= 57).toBe(true); // 1.5 s to 1.9 s is gone
    expect(buildTimeline({ ...base, pace: "off" }).frames).toBe(180);
  });
  it("never moves words out of order or past the end", () => {
    for (const pace of ["off", "natural", "fast", "extra-fast"] as const) for (let mask = 0; mask < 15; mask++) {
      const t = buildTimeline({ ...base, pace, words: words.map((w, i) => ({ ...w, cut: !!(mask >> i & 1) })) });
      let last = 0;
      for (const w of t.words) { expect(w.start).toBeGreaterThanOrEqual(last - 1e-6); expect(w.end).toBeGreaterThan(w.start); last = w.end; }
      expect(last).toBeLessThanOrEqual(t.frames / 30 + 0.04);
    }
  });
  it("typed captions never cut the video", () => {
    expect(buildTimeline({ ...base, typed: true, pace: "extra-fast" }).frames).toBe(180);
  });
});
it("spreads typed captions inside the video", () => {
  const w = wordsFromText("Your heart beats about 100,000 times a day.", 8);
  expect(w[0].start).toBeGreaterThan(0);
  expect(w.at(-1)!.end).toBeLessThanOrEqual(8);
  expect(wordsFromText("  ", 8)).toEqual([]);
});
it("keeps zooms at least 2 seconds apart", () => {
  expect(zoomTimes(words.map((w) => ({ ...w, key: true })), 6)).toEqual([1, 4]);
});
