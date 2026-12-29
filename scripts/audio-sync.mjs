// Finds each click in the exported audio and compares it with the caption word's start time.
import { execFileSync } from "node:child_process";
import path from "node:path";
import { root } from "./lib.mjs";
import { speech } from "../src/samples.ts";
const rate = 48000;
for (const f of process.argv.slice(2)) {
  const buf = execFileSync("ffmpeg", ["-loglevel", "error", "-i", path.join(root, "out", f), "-f", "s16le", "-ac", "1", "-ar", `${rate}`, "-"], { maxBuffer: 1e8 });
  const a = new Int16Array(buf.buffer, buf.byteOffset, buf.length / 2);
  const err = speech.map((w) => {
    const from = Math.max(0, Math.round((w.start - 0.1) * rate));
    for (let i = from; i < from + 0.2 * rate; i++) if (Math.abs(a[i]) > 3000) return (i / rate - w.start) * 1000;
    return NaN;
  });
  console.log(f, "words", err.length, "missing", err.filter(Number.isNaN).length, "worst offset ms", Math.max(...err.map(Math.abs)).toFixed(1));
}
