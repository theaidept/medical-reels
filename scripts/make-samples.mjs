// Renders stand-in footage, then adds audio with a click at the start of every caption word.
import { renderMedia, selectComposition } from "@remotion/renderer";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { browserExecutable, makeBundle, root } from "./lib.mjs";
import { speech } from "../src/samples.ts";

const dir = path.join(root, "samples");
const rate = 48000, pcm = new Int16Array(rate * 9);
for (const w of speech) {
  const s = Math.round(w.start * rate);
  for (let i = 0; i < rate * 0.04; i++) pcm[s + i] = Math.sin((i / rate) * 2 * Math.PI * 1000) * 14000 * (1 - i / (rate * 0.04));
}
fs.writeFileSync(path.join(dir, "clicks.raw"), Buffer.from(pcm.buffer));
const serveUrl = await makeBundle();
const ff = (...a) => execFileSync("ffmpeg", ["-y", "-loglevel", "error", ...a]);
for (const [id, name] of [["StandInVertical", "vertical"], ["StandInWide", "wide"]]) {
  const composition = await selectComposition({ serveUrl, id, browserExecutable });
  const base = path.join(dir, `${name}-silent.mp4`);
  await renderMedia({ serveUrl, composition, codec: "h264", colorSpace: "bt709", outputLocation: base, browserExecutable, muted: true });
  ff("-i", base, "-f", "s16le", "-ar", `${rate}`, "-ac", "1", "-i", path.join(dir, "clicks.raw"), "-c:v", "copy", "-c:a", "aac", "-shortest", path.join(dir, `${name}-speech.mp4`));
}
fs.rmSync(path.join(dir, "clicks.raw"));
await import("./make-previews.mjs");
