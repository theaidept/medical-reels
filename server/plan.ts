import fs from "node:fs";
import path from "node:path";
import { getTemplate } from "../src/templates";
import type { EditSettings, Word } from "../src/types";
import { root } from "./config";

export const medicalTerms = fs.readFileSync(path.join(root, "server/medical-terms.txt"), "utf8").split("\n").map((x) => x.trim()).filter(Boolean);
const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
const common = new Set("about after again because before between could doctor every first other people really should their there these thing think those through today video where which while would another actually something".split(" "));

/** Puts back the customer's own spelling and capitals, for example "metformin" to "Metformin XR". */
export const applyDictionary = (words: Word[], terms: string[]): Word[] => {
  const single = new Map(terms.filter((t) => !/\s/.test(t)).map((t) => [norm(t), t]));
  return words.map((w) => {
    const hit = single.get(norm(w.text));
    return hit ? { ...w, text: w.text.replace(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/u, hit) } : w;
  });
};

/** Highlights medical terms, numbers and other weighty words, no closer than 1.5 seconds. */
export const markKeyWords = (words: Word[], terms: string[]): Word[] => {
  const known = new Set(terms.flatMap((t) => t.split(" ")).map(norm));
  const score = (w: Word) => {
    const n = norm(w.text);
    if (known.has(n)) return 3;
    if (/\d/.test(n)) return 2;
    return n.length >= 8 && !common.has(n) ? 1 : 0;
  };
  const chosen: number[] = [];
  words.map((w, i) => ({ i, s: score(w) })).filter((x) => x.s).sort((a, b) => b.s - a.s || a.i - b.i)
    .forEach(({ i }) => { if (chosen.every((c) => Math.abs(words[c].start - words[i].start) >= 1.5)) chosen.push(i); });
  return words.map((w, i) => (chosen.includes(i) ? { ...w, key: true } : w));
};

export type Brand = { logoId?: string | null; textColor?: string | null; activeColor?: string | null };
export const firstSettings = (templateId: string, projectTitle: string, words: Word[], terms: string[], brand: Brand = {}): EditSettings => ({
  title: projectTitle, words: markKeyWords(words, terms), typed: false, pace: getTemplate(templateId).pace,
  style: { ...(brand.textColor && { textColor: brand.textColor }), ...(brand.activeColor && { activeColor: brand.activeColor }) },
  logoId: brand.logoId ?? null,
});
