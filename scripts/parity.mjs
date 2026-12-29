// Compares the browser preview with the exported MP4, frame by frame.
// For each frame the preview must match export frame n better than n-1 or n+1.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { PNG } from "pngjs";
import { preview } from "vite";
import { root } from "./lib.mjs";
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH ?? "playwright");

const frames = [14, 40, 77, 101, 130, 164, 200, 239];
const W = 540, H = 960;
const dir = path.join(root, "out", "parity");
fs.rmSync(dir, { recursive: true, force: true });
fs.mkdirSync(dir, { recursive: true });
const read = (f) => PNG.sync.read(fs.readFileSync(f)).data;
const diff = (a, b) => {
  let sum = 0, off = 0;
  for (let i = 0; i < a.length; i += 4) {
    const d = (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2])) / 3;
    sum += d; if (d > 48) off++;
  }
  return { mean: sum / (W * H), off: (off / (W * H)) * 100 };
};

const server = await preview({ root: path.join(root, "preview"), configFile: path.join(root, "vite.config.ts"), preview: { port: 4179 } });
const browser = await chromium.launch();
const jobs = fs.readdirSync(path.join(root, "out")).filter((f) => /^(vertical|wide).*__.*\.mp4$/.test(f)).map((f) => f.slice(0, -4).split("__"));
const run = async ([sample, template]) => {
  const page = await browser.newPage({ viewport: { width: W, height: H } });
  await page.goto(`http://localhost:4179/?bare&sample=${sample}&template=${template}`);
  await page.waitForFunction(() => window.player && document.querySelector("video")?.readyState >= 2 && document.fonts.status === "loaded");
  const id = `${sample}__${template}`;
  const want = frames.flatMap((n) => [n - 1, n, n + 1]);
  execFileSync("ffmpeg", ["-loglevel", "error", "-i", path.join(root, "out", `${id}.mp4`), "-vf", `select='${want.map((n) => `eq(n,${n})`).join("+")}',scale=${W}:${H}`, "-fps_mode", "passthrough", path.join(dir, `${id}-e%03d.png`)]);
  const rows = [];
  for (const [i, n] of frames.entries()) {
    await page.evaluate((f) => window.player.seekTo(f), n);
    await page.waitForTimeout(120);
    await page.waitForFunction(() => { const v = document.querySelector("video"); return !v.seeking && v.readyState >= 2; });
    await page.waitForTimeout(80);
    const shot = path.join(dir, `${id}-p${n}.png`);
    await page.screenshot({ path: shot });
    const p = read(shot);
    const d = [0, 1, 2].map((k) => diff(p, read(path.join(dir, `${id}-e${String(i * 3 + k + 1).padStart(3, "0")}.png`))));
    const best = d.map((x) => x.mean).indexOf(Math.min(...d.map((x) => x.mean)));
    rows.push({ frame: n, mean: +d[1].mean.toFixed(2), offPercent: +d[1].off.toFixed(2), neighbours: [+d[0].mean.toFixed(2), +d[2].mean.toFixed(2)], sameFrame: best === 1 });
  }
  await page.close();
  return { id, rows };
};
const results = [];
for (let i = 0; i < jobs.length; i += 3) results.push(...(await Promise.all(jobs.slice(i, i + 3).map(run))));
for (const r of results) console.log(r.id.padEnd(36), "worst mean", Math.max(...r.rows.map((x) => x.mean)), "worst off%", Math.max(...r.rows.map((x) => x.offPercent)), "same frame", `${r.rows.filter((x) => x.sameFrame).length}/${r.rows.length}`);
fs.writeFileSync(path.join(root, "out", "parity.json"), JSON.stringify(results, null, 2));
await browser.close();
await server.close();
process.exit(0);
