export type Word = {
  text: string;
  start: number; // seconds in the source video
  end: number;
  key?: boolean; // highlighted, and triggers a zoom
  cut?: boolean; // removed from the video
  emoji?: string; // shown above the caption from this word on
};

export type Pace = "off" | "natural" | "fast" | "extra-fast";

export type CaptionStyle = {
  size?: number;
  textColor?: string;
  activeColor?: string;
  uppercase?: boolean;
  y?: number;
};

export type Template = {
  id: string;
  name: string;
  description: string;
  credits: number;
  font: { size: number; weight: 700 | 900; uppercase: boolean };
  colors: { text: string; active: string; accent: string; panel: string | null };
  captionY: number; // centre of the captions, as a share of the height
  wordsPerPage: number;
  zoom: { mode: "punch" | "drift" | "none"; scale: number };
  overlay: "none" | "stamp" | "counter" | "steps" | "question";
  grade: string; // CSS filter applied to the footage
  pace: Pace; // silence removal the template starts with
};

export type Format = "9:16" | "4:5" | "1:1" | "16:9";
/** A customer's own image or clip, shown over the footage. */
export type Insert = { id: string; assetId: string; start: number; duration: number }; // start is in source seconds
export type Range = { start: number; end: number }; // source seconds

/** Everything a customer can change. Saved with every version. */
export type EditSettings = {
  title: string;
  words: Word[];
  typed: boolean; // captions were typed, so they never drive cuts
  pace: Pace;
  style: CaptionStyle;
  // Added later, so older saved versions may not have them.
  format?: Format;
  cuts?: Range[]; // sections removed by hand
  inserts?: Insert[];
  music?: { assetId: string; /* an uploaded file, or a track in library.ts */ volume: number } | null;
  clean?: boolean; // background noise removed
  sounds?: boolean; // sound effects
  joins?: "none" | "zoom" | "flash"; // how cuts are covered
  logoId?: string | null;
};

export type Media = Record<string, { src: string; kind: "image" | "video" | "audio"; duration?: number }>;

export type ReelProps = EditSettings & {
  src: string;
  sourceWidth: number;
  sourceHeight: number;
  durationInSeconds: number;
  templateId: string;
  media?: Media;
  cleanSrc?: string;
  soundBase?: string;
};
