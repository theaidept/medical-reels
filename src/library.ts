/** Starter music, made by scripts/make-music.py. The id is also the file name. */
export const LIBRARY = [
  { id: "track-calm", name: "Calm" },
  { id: "track-bright", name: "Bright" },
  { id: "track-focus", name: "Focus" },
] as const;
export const isLibrary = (id: string) => LIBRARY.some((t) => t.id === id);
