import { createHmac, timingSafeEqual } from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { deleteCustomer } from "./account";
import { config } from "./config";
import { addCredits, balance, UserError } from "./credits";
import { one, pool, transaction, type Db } from "./db";

// Base44 runs the app and its sign-in. The two sides share one secret, which is never sent: it only signs.
// Every use signs a different kind of text, so a pass can never be replayed as a private request or the other way round.
const PASS_SECONDS = 15 * 60, LEEWAY = 60, FRESH_SECONDS = 5 * 60;
const hmac = (text: string) => createHmac("sha256", config.app!.secret).update(text).digest();
const same = (a: Buffer, b: Buffer) => a.length === b.length && timingSafeEqual(a, b);
const now = () => Math.floor(Date.now() / 1000);

const customerId = z.string().trim().min(1).max(100);
const email = z.email().max(200).transform((e) => e.toLowerCase());
const passSchema = z.object({ aud: z.literal("engine"), sub: customerId, email, iat: z.number().int(), exp: z.number().int() });

/** Reads a signed pass (a JWT, HS256). Gives nothing back unless every part of it is right. */
export const readPass = (token: string) => {
  const [head, body, sig, extra] = token.split(".");
  if (!head || !body || !sig || extra !== undefined) return;
  if (!same(hmac(`${head}.${body}`), Buffer.from(sig, "base64url"))) return;
  try {
    if (JSON.parse(Buffer.from(head, "base64url").toString()).alg !== "HS256") return;
    const p = passSchema.parse(JSON.parse(Buffer.from(body, "base64url").toString()));
    if (p.exp <= now() || p.iat > now() + LEEWAY || p.exp - p.iat > PASS_SECONDS) return;
    return p;
  } catch { return; }
};

/** Signs or checks the header `t=SECONDS,v1=HEX` on private requests and on our messages to Base44. */
export const signature = (kind: string, body: string, t = now()) => `t=${t},v1=${hmac(`${kind}.${t}.${body}`).toString("hex")}`;
const signedNow = (kind: string, body: string, header: unknown) => {
  const t = Number(/^t=(\d{1,12}),v1=[0-9a-f]{64}$/.exec(String(header))?.[1]);
  return Math.abs(now() - t) <= FRESH_SECONDS && same(Buffer.from(signature(kind, body, t)), Buffer.from(String(header)));
};

const USER = "select id, email, dictionary, brand, presets from users where external_id=$1";
type Customer = { id: string; email: string; dictionary: string[]; brand: object; presets: object[] };
// One thing at a time for each Base44 user, so two first visits make one customer, and a visit cannot undo a deletion.
const lock = (db: Db, sub: string) => db.query("select pg_advisory_xact_lock(hashtextextended($1, 0))", [sub]);
const closedHash = (sub: string) => hmac(`closed.${sub}`).toString("hex");

/** Finds the customer by Base44 user id, never by email. The first visit creates them, with their trial credits. */
export const customer = async (sub: string, mail: string): Promise<Customer> => {
  const found = await one<Customer>(pool, USER, [sub]);
  if (found?.email === mail) return found;
  return transaction(async (db) => {
    await lock(db, sub);
    if (await one(db, "select 1 from closed_customers where id_hash=$1", [closedHash(sub)])) throw new UserError(410, "account_closed", "This account was deleted.");
    const made = await one(db, "insert into users (external_id, email) values ($1,$2) on conflict (external_id) do nothing returning id", [sub, mail]);
    if (made) await addCredits(db, made.id, config.trialCredits, "trial", made.id);
    else await db.query("update users set email=$2 where external_id=$1", [sub, mail]);
    return (await one<Customer>(db, USER, [sub]))!;
  });
};

export const customerFromPass = async (req: FastifyRequest) => {
  const p = readPass(/^Bearer (.+)$/.exec(req.headers.authorization ?? "")?.[1] ?? "");
  return p && customer(p.sub, p.email);
};

/** Lets a browser in only when the page it is on belongs to the app. Links to videos carry no origin, and have their own signature. */
export const appOnly = (app: FastifyInstance) => app.addHook("onRequest", async (req, reply) => {
  const origin = req.headers.origin;
  if (!origin) return;
  reply.header("vary", "Origin");
  if (!config.app!.origins.includes(origin)) return reply.code(403).send({ code: "wrong_site", message: "This address is not allowed to use the video engine." });
  reply.header("access-control-allow-origin", origin).header("access-control-expose-headers", "content-disposition");
  if (req.method === "OPTIONS") return reply.code(204).headers({ "access-control-allow-methods": "GET, POST, PUT, PATCH, DELETE", "access-control-allow-headers": "authorization, content-type, range", "access-control-max-age": "7200" }).send();
});

/** Routes only Base44's server functions can call. Each can safely be sent again. */
export const privateRoutes = (app: FastifyInstance) => {
  const check = async (req: FastifyRequest) => {
    const body = ((req as any).rawBody as Buffer | undefined)?.toString() ?? "";
    if (!signedNow(`private.${req.routeOptions.url}`, body, req.headers["x-engine-signature"])) throw new UserError(401, "bad_signature", "Bad signature.");
  };

  app.post("/api/private/credits", async (req) => {
    await check(req);
    const b = z.object({ customerId, email, credits: z.number().int().min(1).max(100_000), paymentId: z.string().min(3).max(200) }).parse(req.body);
    const u = await customer(b.customerId, b.email); // someone can pay before the engine has ever seen them
    const added = !!(await addCredits(pool, u.id, b.credits, "purchase", b.paymentId)).rowCount;
    if (!added) {
      const before = await one(pool, "select user_id, amount from credit_entries where reason='purchase' and reference=$1", [b.paymentId]);
      if (before?.user_id !== u.id || before?.amount !== b.credits) throw new UserError(409, "payment_used", "This payment id was already used for a different purchase.");
    }
    return { added, credits: await balance(pool, u.id) };
  });

  app.post("/api/private/customers/delete", async (req) => {
    await check(req);
    const b = z.object({ customerId }).parse(req.body);
    await deleteCustomer(async (db) => {
      await lock(db, b.customerId);
      // Only a fingerprint stays, so a pass that is still valid cannot bring the customer back with new trial credits.
      await db.query("insert into closed_customers (id_hash) values ($1) on conflict do nothing", [closedHash(b.customerId)]);
      return (await one(db, "select id from users where external_id=$1", [b.customerId]))?.id;
    });
    return { ok: true };
  });
};
