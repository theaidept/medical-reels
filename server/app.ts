import cookie from "@fastify/cookie";
import multipart from "@fastify/multipart";
import rateLimit from "@fastify/rate-limit";
import fastifyStatic from "@fastify/static";
import Fastify, { type FastifyReply, type FastifyRequest } from "fastify";
import { randomBytes, randomUUID } from "node:crypto";
import { createWriteStream, existsSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import Stripe from "stripe";
import { z } from "zod";
import { EMOJIS } from "../src/emoji";
import { LIBRARY } from "../src/library";
import { templates } from "../src/templates";
import { checkPassword, createSession, endSession, hashPassword, sameText, SESSION_DAYS, userFromToken } from "./auth";
import { config, packs, root } from "./config";
import { addCredits, balance, startEdit, UserError } from "./credits";
import { enqueue, one, pool, transaction, type Db } from "./db";
import { buildTimeline } from "../src/timing";
import { canOpen } from "./access";
import { deleteCustomer } from "./account";
import { appOnly, customerFromPass, privateRoutes } from "./base44";
import { assetIds, roleIn, shareAssets, teamRoutes } from "./teams";
import { file, mediaUrl, validMedia } from "./media";

const COOKIE = "session";
const id = z.object({ id: z.uuid() });
const credentials = z.object({ email: z.email().max(200).transform((e) => e.toLowerCase()), password: z.string().min(10, "Use at least 10 characters for your password.").max(200) });
const colour = z.string().regex(/^#[0-9a-fA-F]{6}$/);
const styleSchema = z.object({ size: z.number().min(36).max(130), textColor: colour, activeColor: colour, uppercase: z.boolean(), y: z.number().min(0.1).max(0.9) }).partial();
const presetSchema = z.object({ id: z.uuid(), name: z.string().trim().min(1).max(40), style: styleSchema });
const settingsSchema = z.object({
  title: z.string().max(120),
  typed: z.boolean(),
  pace: z.enum(["off", "natural", "fast", "extra-fast"]),
  style: styleSchema,
  words: z.array(z.object({ text: z.string().min(1).max(80), start: z.number().min(0), end: z.number().min(0), key: z.boolean().optional(), cut: z.boolean().optional(), emoji: z.enum(EMOJIS).optional() })).max(5000),
  format: z.enum(["9:16", "4:5", "1:1", "16:9"]).optional(),
  cuts: z.array(z.object({ start: z.number().min(0), end: z.number().min(0) }).refine((c) => c.end > c.start)).max(200).optional(),
  inserts: z.array(z.object({ id: z.string().max(40), assetId: z.uuid(), start: z.number().min(0).max(400), duration: z.number().min(0.5).max(60) })).max(100).optional(),
  music: z.object({ assetId: z.union([z.uuid(), z.enum(LIBRARY.map((t) => t.id))]), volume: z.number().min(0).max(1) }).nullable().optional(),
  clean: z.boolean().optional(), sounds: z.boolean().optional(), joins: z.enum(["none", "zoom", "flash"]).optional(), logoId: z.uuid().nullable().optional(),
});
const brandSchema = z.object({ logoId: z.uuid().nullable(), textColor: colour.nullable(), activeColor: colour.nullable() });

const queueExport = async (db: Db, editId: string) => {
  const r = await db.query("update edits set export_status='queued', export_version=version, export_progress=0 where id=$1 and status='ready' and not (export_version is not distinct from version and export_status in ('queued','rendering','ready'))", [editId]);
  if (r.rowCount) await enqueue(db, "export", editId);
};
const projectView = (p: any) => ({ team: p.team_id ? { id: p.team_id, name: p.team_name } : null,
  id: p.id, title: p.title, status: p.status, failure: p.failure, createdAt: p.created_at, width: p.width, height: p.height, duration: p.duration, hasAudio: p.has_audio,
  thumb: p.thumb_key && mediaUrl(p.thumb_key), preview: p.preview_key && mediaUrl(p.preview_key), clean: p.clean_key && mediaUrl(p.clean_key),
});
const isCurrent = (e: any) => e.export_version === e.version && e.export_status === "ready";
const fileName = (e: any) => `${(e.project_title ?? "").replace(/[^\w -]/g, "").trim() || "reel"}.mp4`;
const editView = (e: any) => ({
  id: e.id, templateId: e.template_id, credits: e.credits, madeBy: e.made_by, status: e.status, failure: e.failure, settings: e.settings, version: e.version, createdAt: e.created_at,
  export: { status: e.export_status, progress: e.export_progress, current: isCurrent(e), download: isCurrent(e) ? mediaUrl(e.export_key, fileName(e)) : null },
  share: e.token ? { url: `${config.app?.url ?? config.publicUrl}/p/${e.token}`, enabled: e.enabled, allowDownload: e.allow_download } : null,
});
const assetView = (a: any) => ({ id: a.id, name: a.name, status: a.status, failure: a.failure, kind: a.kind, duration: a.duration, src: a.preview_key && mediaUrl(a.preview_key), thumb: a.thumb_key && mediaUrl(a.thumb_key), mine: a.mine });
const PROJECT = "select p.*, t.name as team_name, o.email as added_by from projects p join users o on o.id = p.user_id left join teams t on t.id = p.team_id";
const EDIT = "select e.*, s.token, s.enabled, s.allow_download, p.title as project_title, p.duration as project_duration, p.team_id, m.email as made_by from edits e join projects p on p.id = e.project_id left join users m on m.id = e.user_id left join share_links s on s.edit_id = e.id";

export const buildApp = async () => {
  const app = Fastify({ logger: { level: process.env.LOG_LEVEL ?? "warn" }, trustProxy: config.production, bodyLimit: 2 * 1024 * 1024 });
  const stripe = config.stripeKey && !config.app ? new Stripe(config.stripeKey) : undefined;
  if (config.app) appOnly(app);
  await app.register(cookie);
  await app.register(rateLimit, { global: false });
  await app.register(multipart, { limits: { fileSize: config.maxBytes, files: 1, fields: 6 } });
  await app.register(fastifyStatic, { root: config.dataDir, serve: false });

  // The payment webhook needs the untouched body to check its signature.
  app.addContentTypeParser("application/json", { parseAs: "buffer" }, (req, body, done) => {
    (req as any).rawBody = body;
    try { done(null, body.length ? JSON.parse(body.toString()) : {}); } catch { done(new UserError(400, "bad_request", "That request could not be read.") as any); }
  });
  app.setErrorHandler((e: any, _req, reply) => {
    if (e instanceof UserError) return reply.code(e.status).send({ code: e.code, message: e.message });
    if (e instanceof z.ZodError) return reply.code(400).send({ code: "invalid", message: e.issues[0].message });
    if (e.statusCode === 429) return reply.code(429).send({ code: "slow_down", message: "Too many attempts. Please wait a minute and try again." });
    if (e.statusCode && e.statusCode < 500) return reply.code(e.statusCode).send({ code: "invalid", message: "That request could not be read." });
    console.error(e);
    return reply.code(500).send({ code: "server", message: "Something went wrong. Please try again." });
  });

  const user = async (req: FastifyRequest) => {
    const u = config.app ? await customerFromPass(req) : await userFromToken(req.cookies[COOKIE]);
    if (!u) throw new UserError(401, "signed_out", "Please sign in.");
    return u;
  };
  const ownProject = async (req: FastifyRequest) => {
    const p = await one(pool, `${PROJECT} where p.id=$1 and ${canOpen("$2")}`, [id.parse(req.params).id, (await user(req)).id]);
    if (!p) throw new UserError(404, "not_found", "That video was not found.");
    return p;
  };
  const ownEdit = async (req: FastifyRequest) => {
    const e = await one(pool, `${EDIT} where e.id=$1 and ${canOpen("$2")}`, [id.parse(req.params).id, (await user(req)).id]);
    if (!e) throw new UserError(404, "not_found", "That edit was not found.");
    return e;
  };
  const signIn = async (reply: FastifyReply, userId: string) => {
    // Never return the reply from here: awaiting it would wait for the response to be sent.
    reply.setCookie(COOKIE, await createSession(userId), { path: "/", httpOnly: true, sameSite: "lax", secure: config.production, maxAge: SESSION_DAYS * 86400 });
  };
  const strict = { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } };

  // Account. Behind Base44 none of these exist: it has the passwords and payments, and calls the private routes instead.
  if (config.app) privateRoutes(app);
  else {
    app.get("/api/site", async () => ({ teamOnly: !!config.teamCode }));
    app.post("/api/signup", strict, async (req, reply) => {
      if (config.teamCode && !sameText(z.object({ code: z.string().max(200).default("") }).parse(req.body).code.trim(), config.teamCode)) throw new UserError(403, "wrong_code", "That team code is not right. Ask your team for it.");
      const { email, password } = credentials.parse(req.body);
      const hash = await hashPassword(password);
      const u = await transaction(async (db) => {
        const row = await one(db, "insert into users (email, password_hash) values ($1,$2) on conflict (email) where external_id is null do nothing returning id", [email, hash]);
        if (row) await addCredits(db, row.id, config.trialCredits, "trial", row.id);
        return row;
      });
      if (!u) throw new UserError(409, "email_taken", "An account with this email already exists. Try signing in.");
      await signIn(reply, u.id);
      return { ok: true };
    });
    app.post("/api/login", strict, async (req, reply) => {
      const { email, password } = z.object({ email: z.string().max(200), password: z.string().max(200) }).parse(req.body);
      const u = await one(pool, "select id, password_hash from users where email=$1 and external_id is null", [email.toLowerCase()]);
      if (!(await checkPassword(password, u?.password_hash)) || !u) throw new UserError(401, "wrong_login", "That email and password do not match.");
      await signIn(reply, u.id);
      return { ok: true };
    });
    app.post("/api/logout", async (req, reply) => {
      if (req.cookies[COOKIE]) await endSession(req.cookies[COOKIE]!);
      reply.clearCookie(COOKIE, { path: "/" });
      return { ok: true };
    });
    app.post("/api/account/delete", strict, async (req, reply) => {
      const u = await user(req);
      const { password } = z.object({ password: z.string().max(200) }).parse(req.body);
      const row = await one(pool, "select password_hash from users where id=$1", [u.id]);
      if (!(await checkPassword(password, row.password_hash))) throw new UserError(403, "wrong_password", "That password is not right.");
      await deleteCustomer(async () => u.id);
      reply.clearCookie(COOKIE, { path: "/" });
      return { ok: true };
    });
  }
  app.get("/api/me", async (req) => {
    const u = await user(req);
    return { id: u.id, email: u.email, dictionary: u.dictionary, brand: u.brand, presets: u.presets, credits: await balance(pool, u.id) };
  });
  app.put("/api/dictionary", async (req) => {
    const { terms } = z.object({ terms: z.array(z.string().trim().min(1).max(60)).max(200) }).parse(req.body);
    await pool.query("update users set dictionary=$2 where id=$1", [(await user(req)).id, terms]);
    return { ok: true };
  });

  app.put("/api/brand", async (req) => {
    const brand = brandSchema.parse(req.body);
    await pool.query("update users set brand=$2 where id=$1", [(await user(req)).id, JSON.stringify(brand)]);
    return { ok: true };
  });

  app.put("/api/presets", async (req) => {
    const { presets } = z.object({ presets: z.array(presetSchema).max(30) }).parse(req.body);
    await pool.query("update users set presets=$2 where id=$1", [(await user(req)).id, JSON.stringify(presets)]);
    return { ok: true };
  });

  teamRoutes(app, user, strict, presetSchema);

  // The customer's data
  app.get("/api/account/data", async (req, reply) => {
    const u = await user(req);
    const all = async (sql: string) => (await pool.query(sql, [u.id])).rows;
    reply.header("content-disposition", 'attachment; filename="medical-reels-data.json"');
    return {
      email: u.email, dictionary: u.dictionary, brand: u.brand, savedStyles: u.presets,
      videos: await all("select id, title, language, duration, words, created_at from projects where user_id=$1"),
      reels: await all("select e.id, e.project_id, e.template_id, e.credits, e.status, e.settings, e.created_at from edits e join projects p on p.id=e.project_id where e.user_id=$1"),
      files: await all("select id, name, kind, created_at from assets where user_id=$1"),
      credits: await all("select amount, reason, created_at from credit_entries where user_id=$1 order by id"),
    };
  });

  // The customer's own images, clips and music
  app.get("/api/assets", async (req) => {
    const u = await user(req);
    const { team } = z.object({ team: z.uuid().optional() }).parse(req.query);
    if (team && !(await roleIn(pool, team, u.id))) throw new UserError(404, "not_found", "That team was not found.");
    return (await pool.query("select a.*, a.user_id=$1 as mine from assets a where a.user_id=$1 or exists (select 1 from asset_teams s where s.asset_id=a.id and s.team_id=$2) order by created_at desc", [u.id, team ?? null])).rows.map(assetView);
  });
  app.post("/api/assets", async (req) => {
    const u = await user(req);
    if ((await one(pool, "select count(*) as n from assets where user_id=$1", [u.id])).n >= 200) throw new UserError(409, "too_many", "You can keep up to 200 files. Delete some you no longer need.");
    const part = await req.file({ limits: { fileSize: 200 * 1024 * 1024 } });
    if (!part) throw new UserError(400, "no_file", "Choose a file to upload.");
    if ((part.fields.permission as any)?.value !== "yes") throw new UserError(400, "permission", "Please confirm that you have the right to use this file.");
    const aid = randomUUID();
    await fs.mkdir(file(`a/${aid}`), { recursive: true });
    try {
      await pipeline(part.file, createWriteStream(file(`a/${aid}/upload`)));
      if (part.file.truncated) throw new UserError(413, "too_large", "This file is larger than 200 MB.");
      await transaction(async (db) => {
        await db.query("insert into assets (id, user_id, name) values ($1,$2,$3)", [aid, u.id, path.basename(part.filename ?? "").slice(0, 100) || "File"]);
        await enqueue(db, "asset", aid);
      });
    } catch (e) {
      await fs.rm(file(`a/${aid}`), { recursive: true, force: true });
      throw e;
    }
    return { id: aid };
  });
  app.delete("/api/assets/:id", async (req) => {
    const aid = id.parse(req.params).id;
    const r = await pool.query("delete from assets where id=$1 and user_id=$2", [aid, (await user(req)).id]);
    if (!r.rowCount) throw new UserError(404, "not_found", "That file was not found.");
    await fs.rm(file(`a/${aid}`), { recursive: true, force: true });
    return { ok: true };
  });

  // Credits
  app.get("/api/credits", async (req) => {
    const u = await user(req);
    const { rows } = await pool.query(
      `select c.amount, c.reason, c.created_at as "createdAt", p.title, e.template_id as "templateId" from credit_entries c
       left join edits e on c.reason in ('edit','refund') and e.id::text = c.reference left join projects p on p.id = e.project_id
       where c.user_id=$1 order by c.id desc limit 100`, [u.id]);
    return { credits: await balance(pool, u.id), history: rows, packs: config.app || config.teamCode ? [] : packs, canBuy: !!stripe, testCredits: config.testCredits && !config.app };
  });
  if (!config.app) {
    app.post("/api/credits/checkout", async (req) => {
      const u = await user(req);
      const { packId } = z.object({ packId: z.string() }).parse(req.body);
      const pack = packs.find((p) => p.id === packId);
      if (!pack) throw new UserError(404, "not_found", "That credit pack was not found.");
      if (!stripe) throw new UserError(503, "payments_off", "Card payments are not set up yet.");
      const s = await stripe.checkout.sessions.create({
        mode: "payment", client_reference_id: u.id, customer_email: u.email, metadata: { credits: String(pack.credits) },
        line_items: [{ quantity: 1, price_data: { currency: "usd", unit_amount: pack.cents, product_data: { name: `${pack.credits} Medical Reels credits` } } }],
        success_url: `${config.publicUrl}/credits?paid=1`, cancel_url: `${config.publicUrl}/credits`,
      });
      return { url: s.url };
    });
    app.post("/api/stripe/webhook", async (req) => {
      if (!stripe || !config.stripeWebhookSecret) throw new UserError(404, "not_found", "Not found.");
      let event: Stripe.Event;
      try { event = stripe.webhooks.constructEvent((req as any).rawBody, String(req.headers["stripe-signature"]), config.stripeWebhookSecret); }
      catch { throw new UserError(400, "bad_signature", "Bad signature."); }
      if (event.type === "checkout.session.completed" || event.type === "checkout.session.async_payment_succeeded") {
        const s = event.data.object as Stripe.Checkout.Session;
        if (s.payment_status === "paid") await addCredits(pool, s.client_reference_id!, Number(s.metadata!.credits), "purchase", s.id);
      }
      return { ok: true };
    });
  }
  if (config.testCredits && !config.app) app.post("/api/credits/test", async (req) => {
    await addCredits(pool, (await user(req)).id, 50, "test", randomUUID());
    return { ok: true };
  });

  // Videos
  app.get("/api/templates", async () => templates.map(({ id, name, description, credits, colors }) => ({ id, name, description, credits, accent: colors.accent })));
  app.get("/api/projects", async (req) => {
    const { rows } = await pool.query(
      `select p.*, (select count(*) from edits e where e.project_id=p.id and e.status<>'failed') as edits, t.name as team_name from projects p left join teams t on t.id=p.team_id where ${canOpen("$1")} order by p.created_at desc limit 200`, [(await user(req)).id]);
    return rows.map((p) => ({ ...projectView(p), edits: p.edits }));
  });
  app.post("/api/projects", async (req) => {
    const u = await user(req);
    const part = await req.file();
    if (!part) throw new UserError(400, "no_file", "Choose a video to upload.");
    const field = (n: string) => (part.fields[n] as any)?.value as string | undefined;
    if (field("permission") !== "yes") throw new UserError(400, "permission", "Please confirm that you have permission to use this video.");
    const teamId = field("team") ? z.uuid().parse(field("team")) : null;
    if (teamId && !(await roleIn(pool, teamId, u.id))) throw new UserError(404, "not_found", "That team was not found.");
    const pid = randomUUID(), key = `${pid}/upload`;
    await fs.mkdir(file(pid), { recursive: true });
    try {
      await pipeline(part.file, createWriteStream(file(key)));
      if (part.file.truncated) throw new UserError(413, "too_large", "This file is larger than 2 GB.");
      const title = path.parse(part.filename ?? "").name.replace(/[_-]+/g, " ").trim().slice(0, 100) || "Untitled video";
      await transaction(async (db) => {
        await db.query("insert into projects (id, user_id, title, upload_key, team_id) values ($1,$2,$3,$4,$5)", [pid, u.id, title, key, teamId]);
        await enqueue(db, "prepare", pid);
      });
    } catch (e) {
      await fs.rm(file(pid), { recursive: true, force: true });
      throw e;
    }
    return { id: pid };
  });
  app.get("/api/projects/:id", async (req) => {
    const p = await ownProject(req);
    const { rows } = await pool.query(`${EDIT} where e.project_id=$1 order by e.created_at desc`, [p.id]);
    const me = (await user(req)).id;
    return { ...projectView(p), addedBy: p.added_by, mine: p.user_id === me, canDelete: p.user_id === me || (await roleIn(pool, p.team_id, me)) === "owner", edits: rows.map(editView) };
  });
  app.patch("/api/projects/:id", async (req) => {
    const { title } = z.object({ title: z.string().trim().min(1).max(100) }).parse(req.body);
    await pool.query("update projects set title=$2 where id=$1", [(await ownProject(req)).id, title]);
    return { ok: true };
  });
  // Moves a personal video into a team, with every file its reels use.
  app.post("/api/projects/:id/team", async (req) => {
    const u = await user(req), p = await ownProject(req);
    const { teamId } = z.object({ teamId: z.uuid() }).parse(req.body);
    await transaction(async (db) => {
      if (!(await roleIn(db, teamId, u.id))) throw new UserError(404, "not_found", "That team was not found.");
      const r = await db.query("update projects set team_id=$2 where id=$1 and team_id is null", [p.id, teamId]);
      if (!r.rowCount) throw new UserError(409, "in_team", "This video is already in a team.");
      const { rows } = await db.query("select v.settings from edit_versions v join edits e on e.id=v.edit_id where e.project_id=$1", [p.id]);
      await shareAssets(db, teamId, u.id, rows.flatMap((v) => assetIds(v.settings)));
    });
    return { ok: true };
  });
  app.delete("/api/projects/:id", async (req) => {
    const p = await ownProject(req), me = (await user(req)).id;
    if (p.user_id !== me && (await roleIn(pool, p.team_id, me)) !== "owner") throw new UserError(403, "not_yours", "Only the person who added this video or the team owner can delete it.");
    await pool.query("delete from projects where id=$1", [p.id]);
    await fs.rm(file(p.id), { recursive: true, force: true });
    return { ok: true };
  });

  // Edits
  app.post("/api/projects/:id/edits", async (req) => {
    const u = await user(req);
    const b = z.object({ templateId: z.enum(templates.map((t) => t.id)), requestId: z.uuid(), credits: z.number().int() }).parse(req.body);
    return { id: await startEdit(u.id, id.parse(req.params).id, b.templateId, b.requestId, b.credits) };
  });
  app.get("/api/edits/:id", async (req) => {
    const e = await ownEdit(req);
    const p = await one(pool, `${PROJECT} where p.id=$1`, [e.project_id]);
    return { ...editView(e), project: projectView(p) };
  });
  app.put("/api/edits/:id", async (req) => {
    const e = await ownEdit(req);
    const b = z.object({ version: z.number().int(), settings: settingsSchema }).parse(req.body);
    if (b.settings.words.length && b.settings.words.every((w) => w.cut)) throw new UserError(400, "all_cut", "Keep at least one word in the video.");
    if (buildTimeline({ ...b.settings, durationInSeconds: e.project_duration }).frames < 30) throw new UserError(400, "all_cut", "Keep at least 1 second of the video.");
    return transaction(async (db) => {
      const r = await db.query("update edits set settings=$3, version=version+1 where id=$1 and version=$2 and status='ready' returning version", [e.id, b.version, JSON.stringify(b.settings)]);
      if (!r.rowCount) throw new UserError(409, "stale", "This edit was changed in another tab or by someone in your team. Reload the page to see the latest version.");
      if (e.team_id) await shareAssets(db, e.team_id, (await user(req)).id, assetIds(b.settings));
      await db.query("insert into edit_versions (edit_id, version, settings) values ($1,$2,$3)", [e.id, r.rows[0].version, JSON.stringify(b.settings)]);
      await db.query("delete from edit_versions where edit_id=$1 and version <= $2", [e.id, r.rows[0].version - 50]);
      if (e.enabled) await queueExport(db, e.id); // people with the link always get the latest saved version
      return { version: r.rows[0].version as number };
    });
  });
  app.get("/api/edits/:id/versions", async (req) =>
    (await pool.query(`select version, settings, created_at as "createdAt" from edit_versions where edit_id=$1 order by version desc`, [(await ownEdit(req)).id])).rows);
  app.post("/api/edits/:id/export", async (req) => {
    const e = await ownEdit(req);
    await transaction((db) => queueExport(db, e.id));
    return { ok: true };
  });
  app.get("/api/edits/:id/download", async (req, reply) => {
    const e = await ownEdit(req);
    if (!isCurrent(e)) throw new UserError(409, "not_ready", "The video is still being made.");
    return reply.download(e.export_key, fileName(e));
  });
  app.put("/api/edits/:id/share", async (req) => {
    const e = await ownEdit(req);
    const b = z.object({ enabled: z.boolean(), allowDownload: z.boolean() }).parse(req.body);
    if (e.status !== "ready") throw new UserError(409, "not_ready", "This edit is not ready to share yet.");
    await transaction(async (db) => {
      // Turning a link back on makes a new address, so an old link that was switched off stays dead.
      await db.query(`insert into share_links values ($1,$2,$3,$4) on conflict (edit_id) do update set
        token = case when excluded.enabled and not share_links.enabled then excluded.token else share_links.token end, enabled=excluded.enabled, allow_download=excluded.allow_download`,
        [e.id, randomBytes(18).toString("base64url"), b.enabled, b.allowDownload]);
      if (b.enabled) await queueExport(db, e.id);
    });
    return editView(await one(pool, `${EDIT} where e.id=$1`, [e.id])).share;
  });

  // Public preview: only the finished video, never the original upload or the deleted parts.
  const shared = async (req: FastifyRequest) => {
    const { token } = z.object({ token: z.string().max(60) }).parse(req.params);
    const e = await one(pool, `${EDIT} where s.token=$1 and s.enabled`, [token]);
    if (!e) throw new UserError(404, "link_off", "This preview link is no longer available.");
    return e;
  };
  app.get("/api/share/:token", async (req, reply) => {
    const e = await shared(req);
    reply.header("cache-control", "no-store");
    return { title: e.project_title, video: e.export_key ? `${config.app ? config.publicUrl : ""}/api/share/${e.token}/video?v=${e.export_key.split("-v").pop()}` : null, updating: ["queued", "rendering"].includes(e.export_status), allowDownload: e.allow_download };
  });
  app.get("/api/share/:token/video", async (req, reply) => {
    const e = await shared(req);
    if (!e.export_key) throw new UserError(404, "not_ready", "The video is still being made.");
    reply.header("cache-control", "private, no-store");
    if ("download" in (req.query as object)) {
      if (!e.allow_download) throw new UserError(403, "no_download", "The owner has not allowed downloads.");
      return reply.download(e.export_key, "reel.mp4", { cacheControl: false });
    }
    return reply.sendFile(e.export_key, { cacheControl: false });
  });

  app.get("/media/*", async (req, reply) => {
    const key = (req.params as any)["*"] as string;
    const { exp, sig, save } = req.query as Record<string, string>;
    if (!validMedia(key, exp, sig, save)) throw new UserError(403, "expired", "This link has expired. Reload the page.");
    return save ? reply.download(key, save) : reply.sendFile(key, { maxAge: "1h" });
  });

  // For uptime monitoring: fails when the database is down, jobs are stuck or the disk is nearly full.
  app.get("/healthz", async (_req, reply) => {
    const { waiting } = (await one(pool, "select coalesce(extract(epoch from now() - min(run_after)), 0)::int as waiting from jobs where status='queued' and kind <> 'export' and run_after <= now()"))!;
    const disk = await fs.statfs(config.dataDir), lowDisk = disk.bavail * disk.bsize < 3 * 1024 ** 3; // less than one large upload needs
    const ok = waiting <= 600 && !lowDisk;
    return reply.code(ok ? 200 : 503).send({ ok, oldestJobSeconds: waiting, lowDisk });
  });

  // Web app
  const web = path.join(root, "dist-web");
  if (config.app) { // only what the editor and the exports need: the website itself is the app's job
    for (const d of ["sounds", "templates"]) if (existsSync(path.join(web, d))) await app.register(fastifyStatic, { root: path.join(web, d), prefix: `/${d}/`, decorateReply: false });
  } else if (existsSync(web)) await app.register(fastifyStatic, { root: web, decorateReply: false });
  app.setNotFoundHandler(async (req, reply) => {
    if (config.app || req.method !== "GET" || /^\/(api|media|assets|templates|sounds)\//.test(req.url)) return reply.code(404).send({ code: "not_found", message: "Not found." });
    if (/^\/(p|join)\//.test(req.url)) reply.header("x-robots-tag", "noindex, nofollow").header("referrer-policy", "no-referrer");
    return reply.type("text/html").send(await fs.readFile(path.join(web, "index.html"), "utf8"));
  });
  app.addHook("onSend", async (_req, reply) => {
    reply.header("x-content-type-options", "nosniff").header("x-frame-options", "DENY");
    if (config.teamCode) reply.header("x-robots-tag", "noindex, nofollow");
  });
  return app;
};
