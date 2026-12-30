import { describe, expect, it } from "vitest";
import { buildTimeline, findSlips, wordsFromText, zoomTimes } from "../src/timing";
import { addEmojis, EMOJIS } from "../src/emoji";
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
describe("sections cut by hand", () => {
  it("cuts a section, drops its captions, and maps times both ways", () => {
    const t = buildTimeline({ ...base, pace: "off", cuts: [{ start: 1.45, end: 3 }] });
    expect(t.words.map((w) => w.text)).toEqual(["One", "three", "four."]);
    expect(t.frames).toBe(180 - (90 - 44));
    for (const s of [0.5, 1.2, 3.5, 5.5]) expect(t.back(t.move(s))).toBeCloseTo(s, 5);
  });
  it("works on footage with no speech, and with overlapping sections", () => {
    const t = buildTimeline({ words: [], typed: false, pace: "natural", durationInSeconds: 6, cuts: [{ start: 0, end: 1 }, { start: 0.5, end: 2 }, { start: 5, end: 9 }] });
    expect(t.segments).toEqual([{ from: 60, to: 150 }]);
  });
});
it("finds ums, repeated words and false starts, but keeps real repeats", () => {
  const say = (s: string) => s.split(" ").map((text, i) => ({ text, start: i, end: i + 0.9 }));
  const found = (s: string) => { const w = say(s); return findSlips(w).map((i) => w[i].text).join(" "); };
  expect(found("Um statins are uh safe")).toBe("Um uh");
  expect(found("Statins are the statins are the most used")).toBe("Statins are the");
  expect(found("take take two two pills it is very very safe")).toBe("take two");
  expect(found("the pain the pain the pain stops")).toBe("the pain the pain");
  expect(found("A normal careful sentence")).toBe("");
});

it("adds fitting emojis, spaced out, and keeps chosen ones", () => {
  const w = "Your heart pumps blood to the brain".split(" ").map((text, i) => ({ text, start: i, end: i + 0.9 }));
  expect(addEmojis(w).map((x: Word) => x.emoji ?? "-").join(" ")).toBe("- ❤️ - - - - 🧠");
  expect(addEmojis(w.map((x, i) => (i === 3 ? { ...x, emoji: "✅" } : x)))[3].emoji).toBe("✅");
  for (const x of addEmojis(w)) if (x.emoji) expect(EMOJIS).toContain(x.emoji);
});
