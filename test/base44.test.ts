import { createHmac, randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import { createServer, type IncomingHttpHeaders } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";

// The engine with a Base44 app in front of it. This file plays the part of Base44, and signs everything by itself.
const SECRET = "test-secret-shared-by-both-sides-0123456789", APP = "https://reels.example.com", ENGINE = "https://engine.example.com";
const received: { headers: IncomingHttpHeaders; body: string }[] = [];
let answer = 200;
const base44 = createServer((req, res) => {
  let body = "";
  req.on("data", (d) => (body += d)).on("end", () => { received.push({ headers: req.headers, body }); res.writeHead(answer).end(); });
});
await new Promise<void>((r) => base44.listen(0, "127.0.0.1", r));
const dir = await fs.mkdtemp(path.join(os.tmpdir(), "reels-"));
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? "postgres://reels:reels@localhost:5432/reels_test";
Object.assign(process.env, { DATA_DIR: dir, APP_URL: `${APP}/`, APP_ORIGINS: "https://preview.example.com", PUBLIC_URL: ENGINE, ENGINE_SECRET: SECRET, TEST_CREDITS: "1",
  EVENTS_URL: `http://127.0.0.1:${(base44.address() as AddressInfo).port}/events`, STRIPE_SECRET_KEY: "sk_test_unused", STRIPE_WEBHOOK_SECRET: "whsec_test" });
const { pool, migrate, one, transaction } = await import("../server/db");
const { buildApp } = await import("../server/app");
const { failEdit } = await import("../server/credits");
const { sendNext, tellApp } = await import("../server/events");

let app: Awaited<ReturnType<typeof buildApp>>;
beforeAll(async () => { await pool.query("drop schema public cascade; create schema public"); await migrate(); await migrate(); app = await buildApp(); });
beforeEach(async () => { await pool.query("truncate users, teams, jobs, closed_customers cascade"); received.length = 0; answer = 200; });
afterAll(async () => { await app.close(); await pool.end(); base44.close(); await fs.rm(dir, { recursive: true }); });

const now = () => Math.floor(Date.now() / 1000);
const b64 = (x: object) => Buffer.from(JSON.stringify(x)).toString("base64url");
const mac = (text: string, secret = SECRET) => createHmac("sha256", secret).update(text);
const pass = (claims: object = {}, { secret = SECRET, alg = "HS256" } = {}) => {
  const text = `${b64({ alg, typ: "JWT" })}.${b64({ aud: "engine", sub: "u1", email: "u1@example.com", iat: now(), exp: now() + 900, ...claims })}`;
  return `${text}.${mac(text, secret).digest("base64url")}`;
};
const get = (url: string, token?: string, headers: object = {}) => app.inject({ url, headers: { ...(token && { authorization: `Bearer ${token}` }), ...headers } });
const person = (sub: string, email = `${sub}@example.com`) => {
  const call = (method: "GET" | "POST" | "PUT" | "DELETE", url: string, payload?: object) => app.inject({ method, url, payload, headers: { authorization: `Bearer ${pass({ sub, email })}`, origin: APP } });
  return { sub, email, call, credits: async () => (await call("GET", "/api/me")).json().credits as number };
};
const secretly = (route: string, body: object, { t = now(), secret = SECRET, signedFor = route } = {}) => {
  const payload = JSON.stringify(body);
  return app.inject({ method: "POST", url: route, payload, headers: { "content-type": "application/json", "x-engine-signature": `t=${t},v1=${mac(`private.${signedFor}.${t}.${payload}`, secret).digest("hex")}` } });
};
const buy = (p: { sub: string; email: string }, credits: number, paymentId: string) => secretly("/api/private/credits", { customerId: p.sub, email: p.email, credits, paymentId });
const remove = (sub: string) => secretly("/api/private/customers/delete", { customerId: sub });
const reel = async (p: ReturnType<typeof person>) => {
  const uid = (await p.call("GET", "/api/me")).json().id;
  const v = (await one(pool, "insert into projects (user_id,title,upload_key,status,duration,preview_key) values ($1,'Heart: health','x/upload','ready',8,'x/preview.mp4') returning id", [uid])).id as string;
  const e = (await p.call("POST", `/api/projects/${v}/edits`, { templateId: "explainer", credits: 10, requestId: randomUUID() })).json().id as string;
  return { uid, v, e };
};
const finish = async (e: string) => {
  await fs.mkdir(path.join(dir, "s"), { recursive: true });
  await fs.writeFile(path.join(dir, "s/r-v1.mp4"), "finished");
  await pool.query("update edits set status='ready', settings='{}', export_status='ready', export_version=1, export_key='s/r-v1.mp4' where id=$1", [e]);
};

it("creates the customer and trial credits once, on their first visit", async () => {
  const p = person("u1");
  const r = await Promise.all(Array.from({ length: 8 }, () => p.call("GET", "/api/me")));
  expect(r.map((x) => [x.statusCode, x.json().credits])).toEqual(Array(8).fill([200, 10]));
  expect((await one(pool, "select count(*) as n from users")).n).toBe(1);
});
it("knows customers by their Base44 id, never by email", async () => {
  const a = person("a", "same@example.com"), b = person("b", "same@example.com");
  const [x, y] = [(await a.call("GET", "/api/me")).json(), (await b.call("GET", "/api/me")).json()];
  expect(x.id).not.toBe(y.id);
  const moved = (await person("a", "new@example.com").call("GET", "/api/me")).json();
  expect(moved).toMatchObject({ id: x.id, email: "new@example.com", credits: 10 });
});
it("refuses a pass that is missing, forged, old, too long, or meant for something else", async () => {
  const [h, , s] = pass().split(".");
  const bad = [undefined, "x", "a.b.c", pass({}, { secret: "another-secret-another-secret-123456" }), pass({}, { alg: "none" }), `${b64({ alg: "none" })}.${b64({ sub: "u1" })}.`, `${h}.${b64({ aud: "engine", sub: "other", email: "o@example.com", iat: now(), exp: now() + 900 })}.${s}`,
    pass({ iat: now() - 1000, exp: now() - 1 }), pass({ exp: now() + 3600 }), pass({ iat: now() + 600, exp: now() + 1200 }), pass({ aud: "events" }), pass({ sub: "" }), pass({ email: undefined })];
  for (const t of bad) expect((await get("/api/me", t)).statusCode).toBe(401);
  expect((await get("/api/me", pass())).statusCode).toBe(200);
});
it("answers browsers only on the app's own pages", async () => {
  const ok = await get("/api/me", pass(), { origin: APP });
  expect([ok.statusCode, ok.headers["access-control-allow-origin"]]).toEqual([200, APP]);
  expect((await get("/api/me", pass(), { origin: "https://preview.example.com" })).statusCode).toBe(200);
  for (const origin of ["https://evil.example", "https://reels.example.com.evil.example", "http://reels.example.com", "null"]) {
    const r = await get("/api/me", pass(), { origin });
    expect([r.statusCode, r.headers["access-control-allow-origin"]]).toEqual([403, undefined]);
  }
  const ask = (origin: string) => app.inject({ method: "OPTIONS", url: "/api/projects", headers: { origin, "access-control-request-method": "POST", "access-control-request-headers": "authorization" } });
  expect([(await ask(APP)).statusCode, (await ask(APP)).headers["access-control-allow-headers"], (await ask("https://evil.example")).statusCode]).toEqual([204, "authorization, content-type, range", 403]);
  // The page must be able to read errors too, or it cannot ask for a new pass.
  const out = await get("/api/me", undefined, { origin: APP });
  expect([out.statusCode, out.headers["access-control-allow-origin"], out.json().code]).toEqual([401, APP, "signed_out"]);
});
it("adds bought credits once for each payment, even for someone it has never seen", async () => {
  const p = person("buyer");
  const r = await Promise.all(Array.from({ length: 6 }, () => buy(p, 50, "cs_1")));
  expect(r.map((x) => x.statusCode)).toEqual(Array(6).fill(200));
  expect(r.filter((x) => x.json().added)).toHaveLength(1);
  expect(await p.credits()).toBe(60);
  expect((await buy(p, 120, "in_2")).json()).toEqual({ added: true, credits: 180 });
  expect((await buy(p, 400, "cs_1")).json().code).toBe("payment_used");
  expect((await buy(person("other"), 50, "cs_1")).statusCode).toBe(409);
  expect([await p.credits(), await person("other").credits()]).toEqual([180, 10]);
  for (const n of [0, -50, 1.5]) expect((await buy(p, n, `cs_bad${n}`)).statusCode).toBe(400);
});
it("keeps the private routes for Base44's server", async () => {
  const body = { customerId: "u1", email: "u1@example.com", credits: 50, paymentId: "cs_9" }, url = "/api/private/credits";
  expect((await secretly(url, body, { secret: "another-secret-another-secret-123456" })).statusCode).toBe(401);
  expect((await secretly(url, body, { t: now() - 600 })).statusCode).toBe(401);
  expect((await secretly(url, body, { signedFor: "/api/private/customers/delete" })).statusCode).toBe(401);
  const withPass = await app.inject({ method: "POST", url, payload: body, headers: { authorization: `Bearer ${pass()}` } });
  expect(withPass.statusCode).toBe(401);
  expect((await one(pool, "select count(*) as n from users")).n).toBe(0);
});
it("deletes a customer and everything they own, and a pass still in use cannot bring them back", async () => {
  const p = person("gone"), other = person("stays"), { v } = await reel(p);
  await other.credits();
  await fs.mkdir(path.join(dir, v), { recursive: true });
  await fs.writeFile(path.join(dir, v, "master.mp4"), "x");
  expect((await remove("gone")).statusCode).toBe(200);
  expect((await remove("gone")).statusCode).toBe(200); // safe to send again
  expect((await p.call("GET", "/api/me")).json().code).toBe("account_closed");
  expect((await buy(p, 50, "cs_late")).statusCode).toBe(410);
  await expect(fs.stat(path.join(dir, v))).rejects.toThrow();
  expect((await one(pool, "select (select count(*) from projects) + (select count(*) from edits) as n")).n).toBe(0);
  expect((await pool.query("select email from users")).rows).toEqual([{ email: "stays@example.com" }]);
  expect(JSON.stringify((await pool.query("select * from closed_customers")).rows)).not.toContain("gone");
});
it("does not delete an owner whose team still has members", async () => {
  const a = person("owner"), b = person("member");
  const tid = (await a.call("POST", "/api/teams", { name: "Heart" })).json().id;
  const { url } = (await a.call("POST", `/api/teams/${tid}/invite`)).json();
  expect(url.startsWith(`${APP}/join/`)).toBe(true);
  expect((await b.call("POST", `/api/invites/${url.split("/join/")[1]}/accept`)).statusCode).toBe(200);
  expect((await remove("owner")).json().code).toBe("owns_team");
  expect(await a.credits()).toBe(10); // still a customer
  expect((await remove("member")).statusCode).toBe(200);
  expect((await remove("owner")).statusCode).toBe(200);
});
it("tells Base44 once when a reel is ready or failed, in a message only we can sign", async () => {
  const p = person("u7"), { e } = await reel(p);
  await transaction((db) => tellApp(db, "reel.ready", e));
  await transaction((db) => tellApp(db, "reel.ready", e));
  await failEdit(e, "No speech."); await failEdit(e, "No speech.");
  while (await sendNext());
  expect(received.map((r) => JSON.parse(r.body).type).sort()).toEqual(["reel.failed", "reel.ready"]);
  for (const { headers, body } of received) {
    const [, t, v1] = /^t=(\d+),v1=(.+)$/.exec(String(headers["x-engine-signature"]))!;
    expect(v1).toBe(mac(`event.${t}.${body}`).digest("hex"));
    expect(JSON.parse(body)).toMatchObject({ customer: { id: "u7", email: "u7@example.com" }, reel: { id: e, title: "Heart: health", url: `${APP}/edit/${e}` } });
  }
  expect(JSON.parse(received.find((r) => r.body.includes("reel.failed"))!.body).reel.failure).toBe("No speech.");
});
it("sends a message again with the same id until it is received", async () => {
  const p = person("u8"), { e } = await reel(p);
  answer = 503;
  await failEdit(e, "x");
  expect(await sendNext()).toBe(true);
  expect(await sendNext()).toBe(false); // it waits before trying again
  const wait = (await one(pool, "select extract(epoch from run_after - now())::int as s, sent_at from app_events"));
  expect(wait.sent_at).toBeNull();
  expect(wait.s).toBeGreaterThan(20);
  answer = 200;
  await pool.query("update app_events set run_after=now()");
  await sendNext();
  expect(new Set(received.map((r) => JSON.parse(r.body).id)).size).toBe(1);
  expect(received).toHaveLength(2);
  await pool.query("update app_events set run_after=now()");
  expect(await sendNext()).toBe(false);
});
it("gives full addresses that expire, for playing and for downloading", async () => {
  const p = person("u9"), { v, e } = await reel(p);
  await finish(e);
  expect((await p.call("GET", `/api/projects/${v}`)).json().preview).toMatch(/^https:\/\/engine\.example\.com\/media\/x\/preview\.mp4\?exp=\d+&sig=/);
  const url = (await p.call("GET", `/api/edits/${e}`)).json().export.download as string;
  const file = await app.inject(url.replace(ENGINE, "")); // no pass: a plain link works
  expect([file.statusCode, file.body, file.headers["content-disposition"]]).toEqual([200, "finished", 'attachment; filename="Heart health.mp4"']);
  for (const changed of [url.replace(/&save=.*/, ""), url.replace("Heart", "Virus"), url.replace(/exp=\d+/, `exp=${now() - 5}`)]) expect((await app.inject(changed.replace(ENGINE, ""))).statusCode).toBe(403);
  const share = (await p.call("PUT", `/api/edits/${e}/share`, { enabled: true, allowDownload: false })).json().url as string;
  expect(share.startsWith(`${APP}/p/`)).toBe(true);
  const seen = (await app.inject({ url: `/api/share/${share.split("/p/")[1]}`, headers: { origin: APP } })).json();
  expect(seen.video.startsWith(`${ENGINE}/api/share/`)).toBe(true);
  expect((await app.inject(seen.video.replace(ENGINE, ""))).body).toBe("finished");
});
it("works with the signing code the Base44 app uses", async () => {
  const { makePass, callEngine, readEvent } = (await import("../docs/engine.js" as string)) as any;
  const user = { id: "real", email: "zoe@example.com" };
  expect((await get("/api/me", await makePass(SECRET, user), { origin: APP })).json()).toMatchObject({ email: "zoe@example.com", credits: 10 });
  const at = await app.listen({ port: 0, host: "127.0.0.1" });
  expect(await callEngine(at, SECRET, "/api/private/credits", { customerId: "real", email: user.email, credits: 50, paymentId: "cs_é" })).toEqual({ added: true, credits: 60 });
  const { e } = await reel(person("real", user.email));
  await failEdit(e, "Zu laut – “noise”");
  await sendNext();
  const { headers, body } = received[0];
  expect(await readEvent(SECRET, body, headers["x-engine-signature"])).toMatchObject({ type: "reel.failed", customer: { id: "real" } });
  expect(await readEvent(SECRET, body.replace("real", "fake"), headers["x-engine-signature"])).toBeNull();
  expect(await readEvent(SECRET, body, undefined)).toBeNull();
  await callEngine(at, SECRET, "/api/private/customers/delete", { customerId: "real" });
  await expect(callEngine(at, SECRET, "/api/private/credits", { customerId: "real", email: user.email, credits: 50, paymentId: "x_1" })).rejects.toMatchObject({ status: 410, code: "account_closed" });
});
it("has no sign-up, password or payment routes, and no website of its own", async () => {
  for (const url of ["/api/signup", "/api/login", "/api/logout", "/api/account/delete", "/api/credits/checkout", "/api/credits/test", "/api/stripe/webhook"])
    expect((await app.inject({ method: "POST", url, payload: { email: "x@example.com", password: "long enough password" }, headers: { authorization: `Bearer ${pass()}` } })).statusCode).toBe(404);
  for (const url of ["/", "/index.html", "/credits"]) expect((await app.inject(url)).statusCode).toBe(404);
  expect((await get("/api/credits", pass())).json()).toMatchObject({ credits: 10, packs: [], canBuy: false, testCredits: false });
  expect((await app.inject("/healthz")).json().ok).toBe(true);
});
it("will not start with a missing or short secret", async () => {
  const { execFileSync } = await import("node:child_process");
  const start = (ENGINE_SECRET: string) => execFileSync("npx", ["tsx", "-e", "import('./server/config.ts')"], { env: { ...process.env, ENGINE_SECRET }, stdio: "pipe" });
  for (const s of ["", "short"]) expect(() => start(s)).toThrow(/at least 32/);
});
