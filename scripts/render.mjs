// Usage: node scripts/render.mjs [sample:template ...]
// FRAMES=90 renders only the first 90 frames. LOG=name.json sets the timing file.
import { renderMedia, selectComposition } from "@remotion/renderer";
import fs from "node:fs";
import path from "node:path";
import { browserExecutable, makeBundle, root } from "./lib.mjs";
import { samples } from "../src/samples.ts";
import { templates } from "../src/templates.ts";

const jobs = process.argv.length > 2 ? process.argv.slice(2).map((x) => x.split(":")) : [
  ...templates.map((t) => ["vertical-speech", t.id]),
  ["wide-speech", "explainer"], ["wide-speech", "quick-tips"],
  ["vertical-silent", "myth-or-fact"], ["vertical-silent", "step-by-step"],
];
const serveUrl = await makeBundle();
const log = [];
for (const [sample, templateId] of jobs) {
  const { file, ...rest } = samples[sample];
  const inputProps = { ...rest, src: `${file}.mp4`, templateId };
  const composition = await selectComposition({ serveUrl, id: "Reel", inputProps, browserExecutable });
  const out = path.join(root, "out", `${process.env.FRAMES ? "timing-" : ""}${sample}__${templateId}.mp4`);
  const t0 = performance.now();
  await renderMedia({ serveUrl, composition, inputProps, codec: "h264", colorSpace: "bt709", x264Preset: process.env.PRESET ?? "medium", concurrency: process.env.CONC ? +process.env.CONC : null, outputLocation: out, browserExecutable, overwrite: true, logLevel: "error", ...(process.env.FRAMES ? { frameRange: [0, +process.env.FRAMES - 1] } : {}) });
  const seconds = (performance.now() - t0) / 1000;
  log.push({ sample, templateId, videoSeconds: process.env.FRAMES ? process.env.FRAMES / 30 : rest.durationInSeconds, renderSeconds: +seconds.toFixed(1), megabytes: +(fs.statSync(out).size / 1e6).toFixed(1) });
  console.log(JSON.stringify(log.at(-1)));
}
fs.writeFileSync(path.join(root, "out", process.env.LOG ?? "render-times.json"), JSON.stringify(log, null, 2));
