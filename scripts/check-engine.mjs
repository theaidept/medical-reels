// Plays the part of the Base44 app against a running engine: pass, balance, upload, edit, download, delete.
// Usage: ENGINE_SECRET=... APP_URL=... node scripts/check-engine.mjs https://engine-address [video.mp4]
// With TEAM_CODE instead of APP_URL it plays the part of a team member on the engine's own website.
// It makes its own customer and deletes it at the end, so it is safe on a live engine.
import { execFileSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { openAsBlob } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { callEngine, makePass } from "../docs/engine.js";

const [url, given] = process.argv.slice(2), { ENGINE_SECRET: secret, APP_URL: app, TEAM_CODE: code } = process.env;
if (!url || !(code || (secret && app))) { console.error("Usage: ENGINE_SECRET=... APP_URL=... node scripts/check-engine.mjs ENGINE_URL [VIDEO]"); process.exit(2); }
const origin = new URL(code ? url : app).origin, user = { id: `check-${randomUUID()}`, email: code ? `check-${randomUUID()}@example.com` : "engine-check@example.com" }, t0 = Date.now();
const password = randomBytes(24).toString("hex");
let cookie;
const ok = (c, m) => { if (!c) throw new Error(m); console.log(`ok  ${((Date.now() - t0) / 1000).toFixed(1)}s  ${m}`); };
const api = async (method, route, body) => {
  const form = body instanceof FormData;
  const r = await fetch(url + route, { method, body: form || !body ? body : JSON.stringify(body), headers: { origin, ...(!code ? { authorization: `Bearer ${await makePass(secret, user)}` } : cookie && { cookie }), ...(body && !form && { "content-type": "application/json" }) } });
  if (r.headers.getSetCookie().length) cookie = r.headers.getSetCookie()[0].split(";")[0];
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`${method} ${route} answered ${r.status} ${data.code ?? ""} ${data.message ?? ""}`);
  return data;
};
const until = async (what, route, done, failed) => {
  for (let end = Date.now() + 20 * 60_000; Date.now() < end; await new Promise((r) => setTimeout(r, 1000))) {
    const d = await api("GET", route);
    if (failed(d)) throw new Error(`${what} failed: ${d.failure ?? "see the engine's log"}`);
    if (done(d)) return d;
  }
  throw new Error(`${what} took more than 20 minutes`);
};
const dir = await fs.mkdtemp(path.join(os.tmpdir(), "check-"));
let made = false, bad;
try {
  ok((await fetch(`${url}/healthz`)).ok, "the engine is healthy");
  if (code) {
    const wrong = await fetch(`${url}/api/signup`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: user.email, password, code: "not the code" }) });
    ok(wrong.status === 403, "nobody can sign up without the team code");
    await api("POST", "/api/signup", { email: user.email, password, code });
    made = true;
    await api("POST", "/api/credits/test");
    ok((await (await fetch(url)).text()).includes("<div id="), "the website opens, and a new member gets test credits");
  } else ok((await fetch(`${url}/api/me`, { headers: { origin: "https://someone-else.example" } })).status === 403, "other websites are turned away");
  const before = (await api("GET", "/api/me")).credits;
  made = true;
  ok(before >= 10, `signing in works, and the new customer has ${before} credits`);
  let video = given;
  if (!video) execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-f", "lavfi", "-i", "testsrc2=s=720x1280:r=30:d=4", "-pix_fmt", "yuv420p", (video = path.join(dir, "test.mp4"))]);
  const form = new FormData();
  form.set("permission", "yes");
  form.set("file", await openAsBlob(video), "Engine check.mp4");
  const { id } = await api("POST", "/api/projects", form);
  const p = await until("Preparing the video", `/api/projects/${id}`, (d) => d.status === "ready", (d) => d.status === "failed");
  ok((code || p.preview.startsWith("http")) && (await fetch(new URL(p.preview, url))).ok, "the video uploaded, and its full address plays");
  const edit = await api("POST", `/api/projects/${id}/edits`, { templateId: "explainer", credits: 10, requestId: randomUUID() });
  const e = await until("The reel", `/api/edits/${edit.id}`, (d) => d.export.current, (d) => d.status === "failed" || d.export.status === "failed");
  const bytes = (await (await fetch(new URL(e.export.download, url))).arrayBuffer()).byteLength;
  ok(bytes > 10_000, `the reel is finished and downloads (${(bytes / 1e6).toFixed(1)} MB)`);
  ok((await api("GET", "/api/me")).credits === before - 10, "it cost 10 credits");
} catch (e) { bad = e; }
if (made) try {
  if (code) await api("POST", "/api/account/delete", { password });
  else await callEngine(url, secret, "/api/private/customers/delete", { customerId: user.id });
  ok(true, "the test customer and its files are deleted");
} catch (e) { bad ??= e; }
await fs.rm(dir, { recursive: true, force: true });
if (bad) { console.error(`FAILED: ${bad.message}${bad.cause ? ` (${bad.cause.message})` : ""}`); process.exit(1); }
console.log("The engine works.");
