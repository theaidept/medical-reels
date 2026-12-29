import type { ReelProps, Word } from "./types";

const line = (text: string, start: number, keys: string[]): Word[] => {
  let t = start;
  return text.split(" ").map((w) => {
    const d = 0.16 + w.length * 0.035;
    const word: Word = { text: w, start: +t.toFixed(3), end: +(t + d).toFixed(3) };
    if (keys.includes(w.replace(/\W/g, "").toLowerCase())) word.key = true;
    t += d + 0.05;
    return word;
  });
};

export const speech: Word[] = [
  ...line("Red blood cells carry oxygen to every part of your body.", 0.4, ["oxygen"]),
  ...line("Haemoglobin is the protein that holds it.", 5.2, ["haemoglobin"]),
];

type Sample = Omit<ReelProps, "src" | "templateId"> & { file: string };
export const samples: Record<string, Sample> = {
  "vertical-speech": { file: "vertical-speech", sourceWidth: 1080, sourceHeight: 1920, durationInSeconds: 9, title: "What do red blood cells do?", words: speech },
  "wide-speech": { file: "wide-speech", sourceWidth: 1920, sourceHeight: 1080, durationInSeconds: 9, title: "What do red blood cells do?", words: speech },
  "vertical-silent": { file: "vertical-silent", sourceWidth: 1080, sourceHeight: 1920, durationInSeconds: 9, title: "Inside your bloodstream", words: [] },
};
