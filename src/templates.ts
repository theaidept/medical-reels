import type { Template } from "./types";

// Original styles, named by type of reel.
// Credit prices are PLACEHOLDERS until the Phase 0 cost tests are finished.
export const templates: Template[] = [
  {
    id: "explainer", name: "Explainer",
    description: "What a condition or treatment is", credits: 10, pace: "natural",
    font: { size: 78, weight: 900, uppercase: false },
    colors: { text: "#FFFFFF", active: "#5EE6D0", accent: "#0FB9A3", panel: null },
    captionY: 0.72, wordsPerPage: 4, zoom: { mode: "drift", scale: 1.12 },
    overlay: "none", grade: "contrast(1.06) saturate(1.05)",
  },
  {
    id: "myth-or-fact", name: "Myth or fact",
    description: "A common belief, then the truth", credits: 15, pace: "fast",
    font: { size: 88, weight: 900, uppercase: true },
    colors: { text: "#FFFFFF", active: "#FFD23F", accent: "#E5484D", panel: null },
    captionY: 0.7, wordsPerPage: 3, zoom: { mode: "punch", scale: 1.22 },
    overlay: "stamp", grade: "contrast(1.12) saturate(0.9)",
  },
  {
    id: "quick-tips", name: "Quick tips",
    description: "A numbered list of advice", credits: 10, pace: "fast",
    font: { size: 72, weight: 900, uppercase: false },
    colors: { text: "#10243E", active: "#1463FF", accent: "#1463FF", panel: "#FFFFFF" },
    captionY: 0.76, wordsPerPage: 4, zoom: { mode: "punch", scale: 1.14 },
    overlay: "counter", grade: "brightness(1.05)",
  },
  {
    id: "step-by-step", name: "Step by step",
    description: "How a procedure works", credits: 10, pace: "natural",
    font: { size: 70, weight: 700, uppercase: false },
    colors: { text: "#FFFFFF", active: "#FFB454", accent: "#FF8A1F", panel: "rgba(12,18,28,0.82)" },
    captionY: 0.78, wordsPerPage: 5, zoom: { mode: "drift", scale: 1.08 },
    overlay: "steps", grade: "none",
  },
  {
    id: "question-answer", name: "Question and answer",
    description: "One question, one clear answer", credits: 15, pace: "natural",
    font: { size: 80, weight: 900, uppercase: false },
    colors: { text: "#FFFFFF", active: "#C9A7FF", accent: "#7C4DFF", panel: null },
    captionY: 0.68, wordsPerPage: 4, zoom: { mode: "punch", scale: 1.16 },
    overlay: "question", grade: "contrast(1.04)",
  },
];

export const getTemplate = (id: string): Template => {
  const t = templates.find((x) => x.id === id);
  if (!t) throw new Error(`Unknown template: ${id}`);
  return t;
};
