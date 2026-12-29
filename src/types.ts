export type Word = {
  text: string;
  start: number; // seconds in the source video
  end: number;
  key?: boolean; // highlighted, and triggers a zoom
  cut?: boolean; // removed from the video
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

/** Everything a customer can change. Saved with every version. */
export type EditSettings = {
  title: string;
  words: Word[];
  typed: boolean; // captions were typed, so they never drive cuts
  pace: Pace;
  style: CaptionStyle;
};

export type ReelProps = EditSettings & {
  src: string;
  sourceWidth: number;
  sourceHeight: number;
  durationInSeconds: number;
  templateId: string;
};
