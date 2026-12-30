import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";

const dir = await fs.mkdtemp(path.join(os.tmpdir(), "reels-"));
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? "postgres://reels:reels@localhost:5432/reels_test";
process.env.DATA_DIR = dir;
process.env.STRIPE_SECRET_KEY = "sk_test_unused";
process.env.STRIPE_WEBHOOK_SECRET = "whsec_test";
const { pool, migrate, one } = await import("../server/db");
const { buildApp } = await import("../server/app");
const { failEdit } = await import("../server/credits");
const { config } = await import("../server/config");
const { probe, mediaUrl, prepareAsset } = await import("../server/media");
const { mediaFor } = await import("../server/worker");
const { default: Stripe } = await import("stripe");

let app: Awaited<ReturnType<typeof buildApp>>;
beforeAll(async () => { await pool.query("drop schema public cascade; create schema public"); await migrate(); app = await buildApp(); });
beforeEach(async () => { await pool.query("truncate users, teams, jobs cascade"); });
afterAll(async () => { await app.close(); await pool.end(); await fs.rm(dir, { recursive: true }); });

let n = 0;
const person = async () => {
  const r = await app.inject({ method: "POST", url: "/api/signup", remoteAddress: `10.0.0.${++n}`, payload: { email: `p${n}@example.com`, password: "long enough password" } });
  expect(r.statusCode).toBe(200);
  const cookies = { session: r.cookies[0].value }, remoteAddress = `10.0.0.${n}`;
  const call = (method: "GET" | "POST" | "PUT" | "DELETE", url: string, payload?: object) => app.inject({ method, url, payload, cookies, remoteAddress });
  const uid = (await one(pool, "select id from users order by created_at desc limit 1")).id as string;
  const credits = async () => (await call("GET", "/api/me")).json().credits as number;
  const video = async () => (await one(pool, "insert into projects (user_id,title,upload_key,status,duration) values ($1,'Clip','x/upload','ready',8) returning id", [uid])).id as string;
  return { call, uid, credits, video };
};
const words = [{ text: "Hello", start: 0, end: 1 }, { text: "there", start: 1, end: 2 }];
const settings = { title: "T", words, typed: false, pace: "off", style: {} };
const readyEdit = async (p: Awaited<ReturnType<typeof person>>) => {
  const eid = (await p.call("POST", `/api/projects/${await p.video()}/edits`, { templateId: "explainer", credits: 10, requestId: randomUUID() })).json().id as string;
  await pool.query("update edits set status='ready', settings=$2 where id=$1", [eid, JSON.stringify(settings)]);
  return eid;
};

it("gives trial credits for one basic template, then charges the price shown", async () => {
  const p = await person();
  expect(await p.credits()).toBe(10);
  const v = await p.video();
  expect((await p.call("POST", `/api/projects/${v}/edits`, { templateId: "explainer", credits: 10, requestId: randomUUID() })).statusCode).toBe(200);
  expect(await p.credits()).toBe(0);
  expect((await p.call("POST", `/api/projects/${v}/edits`, { templateId: "explainer", credits: 10, requestId: randomUUID() })).statusCode).toBe(402);
});
it("charges once when the same click is sent many times", async () => {
  const p = await person(), v = await p.video(), requestId = randomUUID();
  const r = await Promise.all(Array.from({ length: 8 }, () => p.call("POST", `/api/projects/${v}/edits`, { templateId: "explainer", credits: 10, requestId })));
  expect(new Set(r.map((x) => x.json().id)).size).toBe(1);
  expect(await p.credits()).toBe(0);
});
it("cannot spend the same balance twice at the same moment", async () => {
  const p = await person(), v = await p.video();
  const r = await Promise.all(Array.from({ length: 8 }, () => p.call("POST", `/api/projects/${v}/edits`, { templateId: "explainer", credits: 10, requestId: randomUUID() })));
  expect(r.filter((x) => x.statusCode === 200)).toHaveLength(1);
  expect(await p.credits()).toBe(0);
});
it("does not charge a price the customer did not see", async () => {
  const p = await person();
  expect((await p.call("POST", `/api/projects/${await p.video()}/edits`, { templateId: "explainer", credits: 1, requestId: randomUUID() })).json().code).toBe("price_changed");
  expect(await p.credits()).toBe(10);
});
it("returns credits once when an edit fails", async () => {
  const p = await person();
  const eid = (await p.call("POST", `/api/projects/${await p.video()}/edits`, { templateId: "explainer", credits: 10, requestId: randomUUID() })).json().id;
  await Promise.all([failEdit(eid, "x"), failEdit(eid, "x")]);
  expect(await p.credits()).toBe(10);
});
it("adds bought credits once, and only for a genuine payment message", async () => {
  const p = await person();
  const payload = JSON.stringify({ id: "evt_1", object: "event", type: "checkout.session.completed", data: { object: { id: "cs_1", payment_status: "paid", client_reference_id: p.uid, metadata: { credits: "50" } } } });
  const send = (signature: string) => app.inject({ method: "POST", url: "/api/stripe/webhook", payload, headers: { "content-type": "application/json", "stripe-signature": signature } });
  const good = new Stripe("sk_test_unused").webhooks.generateTestHeaderString({ payload, secret: "whsec_test" });
  expect((await send("t=1,v1=bad")).statusCode).toBe(400);
  expect((await send(good)).statusCode).toBe(200);
  expect((await send(good)).statusCode).toBe(200);
  expect(await p.credits()).toBe(60);
});
it("keeps customers apart", async () => {
  const a = await person(), b = await person();
  const v = await a.video(), e = await readyEdit(a);
  expect((await b.call("GET", `/api/projects/${v}`)).statusCode).toBe(404);
  expect((await b.call("GET", `/api/edits/${e}`)).statusCode).toBe(404);
  expect((await b.call("GET", `/api/edits/${e}/download`)).statusCode).toBe(404);
  expect((await b.call("PUT", `/api/edits/${e}/share`, { enabled: true, allowDownload: true })).statusCode).toBe(404);
  expect((await b.call("DELETE", `/api/projects/${v}`)).statusCode).toBe(404);
  expect((await b.call("POST", `/api/projects/${v}/edits`, { templateId: "explainer", credits: 10, requestId: randomUUID() })).statusCode).toBe(404);
  expect((await app.inject("/api/projects")).statusCode).toBe(401);
});
it("share link works without an account, stops when turned off, and hides the original", async () => {
  const p = await person(), e = await readyEdit(p);
  await fs.mkdir(path.join(dir, "s"), { recursive: true });
  await fs.writeFile(path.join(dir, "s/e-v1.mp4"), "finished");
  await pool.query("update edits set export_status='ready', export_version=1, export_key='s/e-v1.mp4' where id=$1", [e]);
  const token = (r: any) => r.json().url.split("/p/")[1] as string;
  const t1 = token(await p.call("PUT", `/api/edits/${e}/share`, { enabled: true, allowDownload: false }));
  const open = await app.inject(`/api/share/${t1}`);
  expect(open.statusCode).toBe(200);
  expect(open.body).not.toMatch(/preview\.mp4|master|words|email/);
  expect((await app.inject(open.json().video)).body).toBe("finished");
  expect((await app.inject(`/api/share/${t1}/video?download`)).statusCode).toBe(403);
  await p.call("PUT", `/api/edits/${e}/share`, { enabled: false, allowDownload: false });
  expect((await app.inject(`/api/share/${t1}`)).statusCode).toBe(404);
  expect((await app.inject(`/api/share/${t1}/video`)).statusCode).toBe(404);
  const t2 = token(await p.call("PUT", `/api/edits/${e}/share`, { enabled: true, allowDownload: true }));
  expect(t2).not.toBe(t1);
  expect((await app.inject(`/api/share/${t1}`)).statusCode).toBe(404);
  expect((await app.inject(`/api/share/${t2}/video?download`)).statusCode).toBe(200);
});
it("saves changes for free, and refuses to overwrite a newer version", async () => {
  const p = await person(), e = await readyEdit(p), before = await p.credits();
  expect((await p.call("PUT", `/api/edits/${e}`, { version: 1, settings })).json().version).toBe(2);
  expect((await p.call("PUT", `/api/edits/${e}`, { version: 1, settings })).statusCode).toBe(409);
  expect((await p.call("PUT", `/api/edits/${e}`, { version: 2, settings: { ...settings, words: words.map((w) => ({ ...w, cut: true })) } })).json().code).toBe("all_cut");
  expect(await p.credits()).toBe(before);
});
it("media links cannot be guessed or altered", async () => {
  await fs.writeFile(path.join(dir, "a.txt"), "a");
  await fs.writeFile(path.join(dir, "b.txt"), "b");
  const url = mediaUrl("a.txt");
  expect((await app.inject(url)).body).toBe("a");
  expect((await app.inject(url.replace("a.txt", "b.txt"))).statusCode).toBe(403);
  expect((await app.inject("/media/a.txt")).statusCode).toBe(403);
});
it("rejects files that are not videos, are too long, or point somewhere else", async () => {
  const f = (x: string) => path.join(dir, x);
  await fs.writeFile(f("text"), "not a video");
  await expect(probe(f("text"))).rejects.toMatchObject({ code: "bad_format" });
  await fs.writeFile(f("list"), "#EXTM3U\n#EXT-X-TARGETDURATION:5\n#EXTINF:5,\nhttp://127.0.0.1:1/x.ts\n#EXT-X-ENDLIST\n");
  await expect(probe(f("list"))).rejects.toMatchObject({ code: "bad_format" });
  execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-f", "lavfi", "-i", `color=s=64x64:r=1:d=${config.maxSeconds + 20}`, f("long.mp4")]);
  await expect(probe(f("long.mp4"))).rejects.toMatchObject({ code: "too_long" });
});
it("needs a real password and gives the same answer for unknown emails", async () => {
  const post = (url: string, payload: object) => app.inject({ method: "POST", url, payload, remoteAddress: "10.9.9.9" });
  expect((await post("/api/signup", { email: "x@example.com", password: "short" })).statusCode).toBe(400);
  await post("/api/signup", { email: "x@example.com", password: "long enough password" });
  const a = await post("/api/login", { email: "x@example.com", password: "wrong" }), b = await post("/api/login", { email: "nobody@example.com", password: "wrong" });
  expect([a.statusCode, a.body]).toEqual([401, b.body]);
});
it("keeps files, brands and versions private, and saves every version", async () => {
  const a = await person(), b = await person(), e = await readyEdit(a);
  const aid = (await one(pool, "insert into assets (user_id,name,status,kind,master_key,preview_key) values ($1,'x.png','ready','image','a/x/image.webp','a/x/image.webp') returning id", [a.uid])).id;
  expect((await a.call("GET", "/api/assets")).json()).toHaveLength(1);
  expect((await b.call("GET", "/api/assets")).json()).toHaveLength(0);
  expect((await b.call("DELETE", `/api/assets/${aid}`)).statusCode).toBe(404);
  expect((await b.call("GET", `/api/edits/${e}/versions`)).statusCode).toBe(404);
  // Another customer's file id can be saved, but must never give access to the file.
  const theirs = await (async () => { await pool.query("update users set brand='{}'"); return readyEdit(b); })();
  await b.call("PUT", `/api/edits/${theirs}`, { version: 1, settings: { ...settings, logoId: aid, inserts: [{ id: "1", assetId: aid, start: 0, duration: 1 }] } });
  expect(await mediaFor(b.uid, { ...settings, pace: "off", logoId: aid })).toEqual({});
  expect(Object.keys(await mediaFor(a.uid, { ...settings, pace: "off", logoId: aid }))).toEqual([aid]);
  await a.call("PUT", `/api/edits/${e}`, { version: 1, settings: { ...settings, title: "Second" } });
  await a.call("PUT", `/api/edits/${e}`, { version: 2, settings: { ...settings, title: "Third" } });
  expect((await a.call("GET", `/api/edits/${e}/versions`)).json().map((v: any) => v.settings.title)).toEqual(["Third", "Second"]);
  expect((await a.call("PUT", `/api/edits/${e}`, { version: 3, settings: { ...settings, cuts: [{ start: 0, end: 7.9 }] } })).json().code).toBe("all_cut");
});
it("prepares images, clips and music, and refuses other files", async () => {
  const f = (x: string) => path.join(dir, x);
  const make = (name: string, ...args: string[]) => { execFileSync("ffmpeg", ["-y", "-loglevel", "error", ...args, f(name)]); return f(name); };
  for (const d of ["a1", "a2", "a3", "a4"]) await fs.mkdir(f(d));
  expect(await prepareAsset(make("i.png", "-f", "lavfi", "-i", "color=red:s=3000x1000:d=1", "-frames:v", "1"), "a1")).toMatchObject({ kind: "image" });
  expect(await prepareAsset(make("c.mp4", "-f", "lavfi", "-i", "color=blue:s=320x240:d=2"), "a2")).toMatchObject({ kind: "video", duration: 2 });
  expect(await prepareAsset(make("m.mp3", "-f", "lavfi", "-i", "sine=d=3"), "a3")).toMatchObject({ kind: "audio" });
  await fs.writeFile(f("bad.svg"), "<svg xmlns='http://www.w3.org/2000/svg'/>");
  await expect(prepareAsset(f("bad.svg"), "a4")).rejects.toMatchObject({ code: "bad_format" });
});

it("deletes an account completely, only with the right password", async () => {
  const a = await person(), b = await person(), v = await a.video();
  await readyEdit(a);
  await fs.mkdir(path.join(dir, v), { recursive: true });
  await fs.writeFile(path.join(dir, v, "master.mp4"), "x");
  expect((await a.call("GET", "/api/account/data")).json()).toMatchObject({ videos: [{}, {}], reels: [{}] });
  expect((await a.call("POST", "/api/account/delete", { password: "wrong" })).statusCode).toBe(403);
  expect((await a.call("POST", "/api/account/delete", { password: "long enough password" })).statusCode).toBe(200);
  expect((await a.call("GET", "/api/me")).statusCode).toBe(401);
  await expect(fs.stat(path.join(dir, v))).rejects.toThrow();
  expect((await one(pool, "select count(*) as n from projects")).n).toBe(0);
  expect((await b.call("GET", "/api/me")).statusCode).toBe(200);
});
it("saves styles, starter music and emojis, and refuses anything else", async () => {
  const p = await person(), e = await readyEdit(p);
  expect((await p.call("PUT", "/api/presets", { presets: [{ id: randomUUID(), name: "Mine", style: { size: 90 } }] })).statusCode).toBe(200);
  expect((await p.call("GET", "/api/me")).json().presets[0].style).toEqual({ size: 90 });
  const save = (version: number, x: object) => p.call("PUT", `/api/edits/${e}`, { version, settings: { ...settings, ...x } });
  expect((await save(1, { music: { assetId: "track-calm", volume: 0.5 }, words: [{ ...words[0], emoji: "🧠" }, words[1]] })).statusCode).toBe(200);
  expect(await mediaFor(p.uid, { ...settings, pace: "off", music: { assetId: "track-calm", volume: 1 } })).toEqual({});
  expect((await save(2, { music: { assetId: "../../etc/passwd", volume: 0.5 } })).statusCode).toBe(400);
  expect((await app.inject("/healthz")).json().ok).toBe(true);
});

type P = Awaited<ReturnType<typeof person>>;
const team = async (owner: P, ...members: P[]) => {
  const tid = (await owner.call("POST", "/api/teams", { name: "Heart channel" })).json().id as string;
  const token = (await owner.call("POST", `/api/teams/${tid}/invite`)).json().url.split("/join/")[1] as string;
  for (const m of members) expect((await m.call("POST", `/api/invites/${token}/accept`)).statusCode).toBe(200);
  return { tid, token };
};
const start = (p: P, v: string, requestId = randomUUID()) => p.call("POST", `/api/projects/${v}/edits`, { templateId: "explainer", credits: 10, requestId });
const file1 = async (p: P) => (await one(pool, "insert into assets (user_id,name,status,kind,master_key,preview_key) values ($1,'x','ready','image','a/x','a/x') returning id", [p.uid])).id as string;

it("charges the member who starts a team reel, and refunds that same person", async () => {
  const a = await person(), b = await person(), { tid } = await team(a, b), v = await a.video();
  expect((await start(b, v)).statusCode).toBe(404); // still personal
  expect((await a.call("POST", `/api/projects/${v}/team`, { teamId: tid })).statusCode).toBe(200);
  const r = await start(b, v);
  expect(r.statusCode).toBe(200);
  expect([await a.credits(), await b.credits()]).toEqual([10, 0]);
  expect((await start(b, v)).statusCode).toBe(402); // a teammate's balance is never used
  await failEdit(r.json().id, "x");
  expect([await a.credits(), await b.credits()]).toEqual([10, 10]);
});
it("refunds a member who has already left the team", async () => {
  const a = await person(), b = await person(), { tid } = await team(a, b), v = await b.video();
  await b.call("POST", `/api/projects/${v}/team`, { teamId: tid });
  const eid = (await start(b, v)).json().id;
  expect((await b.call("DELETE", `/api/teams/${tid}/members/${b.uid}`)).statusCode).toBe(200);
  await failEdit(eid, "x");
  expect([await a.credits(), await b.credits()]).toEqual([10, 10]);
});
it("never reuses another member's request as your own", async () => {
  const a = await person(), b = await person(), { tid } = await team(a, b), v = await a.video(), same = randomUUID();
  await a.call("POST", `/api/projects/${v}/team`, { teamId: tid });
  expect((await start(a, v, same)).statusCode).toBe(200);
  expect((await start(b, v, same)).statusCode).toBeGreaterThanOrEqual(400);
  expect(await b.credits()).toBe(10);
});
it("opens team videos to members only, and keeps them when someone leaves", async () => {
  const a = await person(), b = await person(), c = await person(), { tid } = await team(a, b), e = await readyEdit(b);
  const v = (await b.call("GET", `/api/edits/${e}`)).json().project.id, mine = await b.video();
  await b.call("POST", `/api/projects/${v}/team`, { teamId: tid });
  expect((await a.call("PUT", `/api/edits/${e}`, { version: 1, settings })).statusCode).toBe(200);
  for (const url of [`/api/projects/${v}`, `/api/edits/${e}`, `/api/edits/${e}/versions`, `/api/assets?team=${tid}`]) expect((await c.call("GET", url)).statusCode).toBe(404);
  expect((await c.call("POST", `/api/teams/${tid}/invite`)).statusCode).toBe(404);
  expect((await a.call("GET", `/api/projects/${mine}`)).statusCode).toBe(404); // personal videos stay private
  expect((await a.call("DELETE", `/api/teams/${tid}/members/${b.uid}`)).statusCode).toBe(200);
  expect((await b.call("GET", `/api/edits/${e}`)).statusCode).toBe(404);
  expect((await b.call("PUT", `/api/edits/${e}`, { version: 2, settings })).statusCode).toBe(404);
  expect((await a.call("GET", `/api/edits/${e}`)).statusCode).toBe(200);
  expect((await b.call("GET", `/api/projects/${mine}`)).statusCode).toBe(200);
});
it("limits what members can do, and only the owner can hand over", async () => {
  const a = await person(), b = await person(), c = await person(), { tid } = await team(a, b, c), v = await a.video();
  await a.call("POST", `/api/projects/${v}/team`, { teamId: tid });
  const refused = [["DELETE", `/api/projects/${v}`], ["DELETE", `/api/teams/${tid}`], ["POST", `/api/teams/${tid}/invite`], ["DELETE", `/api/teams/${tid}/members/${c.uid}`]] as const;
  for (const [m, url] of refused) expect((await b.call(m, url)).statusCode).toBe(403);
  expect((await b.call("POST", `/api/teams/${tid}/owner`, { userId: b.uid })).statusCode).toBe(403);
  expect((await a.call("DELETE", `/api/teams/${tid}/members/${a.uid}`)).statusCode).toBe(409);
  expect((await a.call("POST", `/api/teams/${tid}/owner`, { userId: randomUUID() })).statusCode).toBe(404);
  expect((await a.call("POST", `/api/teams/${tid}/invite`)).statusCode).toBe(200); // the failed handover changed nothing
  expect((await a.call("POST", `/api/teams/${tid}/owner`, { userId: b.uid })).statusCode).toBe(200);
  expect((await a.call("POST", `/api/teams/${tid}/invite`)).statusCode).toBe(403);
  expect((await b.call("DELETE", `/api/teams/${tid}/members/${a.uid}`)).statusCode).toBe(200);
});
it("switches invitations off when replaced, expired, or someone is removed", async () => {
  const a = await person(), b = await person(), c = await person(), { tid, token } = await team(a, b);
  const join = async (t: string) => (await c.call("POST", `/api/invites/${t}/accept`)).statusCode;
  const fresh = async () => (await a.call("POST", `/api/teams/${tid}/invite`)).json().url.split("/join/")[1] as string;
  const second = await fresh();
  expect(await join(token)).toBe(404);
  await pool.query("update teams set invite_until=now() - interval '1 minute'");
  expect(await join(second)).toBe(404);
  const third = await fresh();
  await a.call("DELETE", `/api/teams/${tid}/members/${b.uid}`);
  expect((await b.call("POST", `/api/invites/${third}/accept`)).statusCode).toBe(404);
  expect(await join(await fresh())).toBe(200);
});
it("shares a file with the team only when it is used there", async () => {
  const a = await person(), b = await person(), { tid } = await team(a, b), used = await file1(b), unused = await file1(b);
  const e = await readyEdit(a), v = (await a.call("GET", `/api/edits/${e}`)).json().project.id;
  await a.call("POST", `/api/projects/${v}/team`, { teamId: tid });
  const s = { ...settings, logoId: used };
  expect((await b.call("PUT", `/api/edits/${e}`, { version: 1, settings: s })).statusCode).toBe(200);
  const seen = (await a.call("GET", `/api/assets?team=${tid}`)).json().map((x: any) => x.id);
  expect(seen).toContain(used);
  expect(seen).not.toContain(unused);
  expect((await a.call("GET", "/api/assets")).json()).toHaveLength(0);
  expect(Object.keys(await mediaFor(a.uid, s as any, tid))).toEqual([used]);
  expect(await mediaFor(a.uid, s as any)).toEqual({});
  expect(await mediaFor(a.uid, { ...s, logoId: unused } as any, tid)).toEqual({});
  expect((await a.call("DELETE", `/api/assets/${used}`)).statusCode).toBe(404);
});
it("keeps a team's work when a member deletes their account, and stops an owner from stranding a team", async () => {
  const a = await person(), b = await person(), { tid } = await team(a, b), e = await readyEdit(b), f = await file1(b);
  const v = (await b.call("GET", `/api/edits/${e}`)).json().project.id;
  await b.call("POST", `/api/projects/${v}/team`, { teamId: tid });
  await b.call("PUT", `/api/edits/${e}`, { version: 1, settings: { ...settings, logoId: f } });
  const bye = (p: P) => p.call("POST", "/api/account/delete", { password: "long enough password" });
  expect((await bye(a)).json().code).toBe("owns_team");
  expect((await a.call("GET", "/api/me")).statusCode).toBe(200);
  expect((await bye(b)).statusCode).toBe(200);
  expect((await a.call("GET", `/api/edits/${e}`)).statusCode).toBe(200);
  expect((await a.call("GET", `/api/assets?team=${tid}`)).json().map((x: any) => x.id)).toEqual([f]);
  expect((await bye(a)).statusCode).toBe(200);
  expect((await one(pool, "select (select count(*) from teams) + (select count(*) from projects) + (select count(*) from assets) as n")).n).toBe(0);
});
it("keeps both styles when two members save at once", async () => {
  const a = await person(), b = await person(), { tid } = await team(a, b);
  await Promise.all([a, b].map((p, i) => p.call("POST", `/api/teams/${tid}/presets`, { name: `S${i}`, style: {} })));
  const saved = (await a.call("GET", "/api/teams")).json()[0].presets;
  expect(saved).toHaveLength(2);
  await b.call("DELETE", `/api/teams/${tid}/presets/${saved[0].id}`);
  expect((await a.call("GET", "/api/teams")).json()[0].presets).toEqual([saved[1]]);
});
