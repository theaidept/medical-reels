// Makes the short sample video on each template card.
import { renderMedia, selectComposition } from "@remotion/renderer";
import { execFileSync } from "node:child_process";
import path from "node:path";
import fs from "node:fs";
import { browserExecutable, makeBundle, root } from "./lib.mjs";
import { samples } from "../src/samples.ts";
import { templates } from "../src/templates.ts";
const titles = { explainer: "What do red blood cells do?", "myth-or-fact": "Is your blood ever blue?", "quick-tips": "3 ways to help your blood", "step-by-step": "How oxygen gets around", "question-answer": "Why is blood red?" };
const go = async (id, inputProps, out, opts = {}) => {
  const composition = await selectComposition({ serveUrl, id, inputProps, browserExecutable });
  await renderMedia({ serveUrl, composition, inputProps, codec: "h264", colorSpace: "bt709", outputLocation: out, browserExecutable, overwrite: true, muted: true, frameRange: [0, 179], logLevel: "error", ...opts });
};
let serveUrl = await makeBundle();
await go("StandInVertical", { code: false }, path.join(root, "samples/clean.mp4"));
serveUrl = await makeBundle(); // picks up the new clip
const { file, ...rest } = samples["vertical-speech"];
for (const t of templates) {
  const out = path.join(root, `web/public/templates/${t.id}`);
  await go("Reel", { ...rest, src: "clean.mp4", templateId: t.id, title: titles[t.id] }, `${out}.mp4`, { scale: 1 / 3, crf: 26 });
  execFileSync("ffmpeg", ["-loglevel", "error", "-y", "-ss", "1.5", "-i", `${out}.mp4`, "-frames:v", "1", "-q:v", "4", `${out}.jpg`]);
}
fs.rmSync(path.join(root, "samples/clean.mp4"));
