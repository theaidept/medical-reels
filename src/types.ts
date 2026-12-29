export type Word = { text: string; start: number; end: number; key?: boolean };

export type Template = {
  id: string;
  name: string;
  font: { size: number; weight: 700 | 900; uppercase: boolean };
  colors: { text: string; active: string; accent: string; panel: string | null };
  captionY: number; // centre of the captions, as a share of the height
  wordsPerPage: number;
  zoom: { mode: "punch" | "drift" | "none"; scale: number };
  overlay: "none" | "stamp" | "counter" | "steps" | "question";
  grade: string; // CSS filter applied to the footage
};

export type ReelProps = {
  src: string;
  sourceWidth: number;
  sourceHeight: number;
  durationInSeconds: number;
  title: string;
  words: Word[]; // empty when the footage has no speech and nothing was typed
  templateId: string;
};
