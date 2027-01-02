import type { FastifyInstance, FastifyRequest } from "fastify";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { z } from "zod";
import { isLibrary } from "../src/library";
import type { EditSettings } from "../src/types";
import { config } from "./config";
import { UserError } from "./credits";
import { one, pool, transaction, type Db } from "./db";

export const MAX_MEMBERS = 50;
const INVITE_DAYS = 7;
const hash = (t: string) => createHash("sha256").update(t).digest("hex");

export const roleIn = async (db: Db, teamId: string, userId: string) =>
  (await one(db, "select role from team_members where team_id=$1 and user_id=$2", [teamId, userId]))?.role as "owner" | "member" | undefined;

export const assetIds = (s: Partial<EditSettings>) =>
  [...(s.inserts ?? []).map((x) => x.assetId), s.music?.assetId, s.logoId].filter((x): x is string => !!x && !isLibrary(x));

/** Using your own file in a team video shares it with that team, so everyone sees the same reel. */
export const shareAssets = (db: Db, teamId: string, userId: string, ids: string[]) =>
  db.query("insert into asset_teams (asset_id, team_id) select id, $1 from assets where user_id=$2 and id = any($3::uuid[]) on conflict do nothing", [teamId, userId, ids]);

/** Videos in a team stay with the team when the person who added them leaves. */
const leaveVideos = (db: Db, teamId: string, userId: string) =>
  db.query("update projects set user_id = (select user_id from team_members where team_id=$1 and role='owner') where team_id=$1 and user_id=$2", [teamId, userId]);

/** Hands over everything a person shared, before their account goes. Their personal videos and files are left alone. */
export const leaveAllTeams = async (db: Db, userId: string) => {
  const { rows } = await db.query("select team_id, role, (select count(*) from team_members x where x.team_id = m.team_id) as members, (select name from teams where id = m.team_id) as name from team_members m where user_id=$1", [userId]);
  const stuck = rows.find((t) => t.role === "owner" && t.members > 1);
  if (stuck) throw new UserError(409, "owns_team", `You own the team ${stuck.name}. Make someone else the owner, or remove its members, before you delete your account.`);
  for (const t of rows.filter((x) => x.role === "member")) {
    await leaveVideos(db, t.team_id, userId);
    await db.query("update assets a set user_id = (select user_id from team_members where team_id=$1 and role='owner') where user_id=$2 and exists (select 1 from asset_teams s where s.asset_id=a.id and s.team_id=$1)", [t.team_id, userId]);
  }
};

export const teamRoutes = (app: FastifyInstance, user: (req: FastifyRequest) => Promise<{ id: string; email: string }>, strict: object, presetSchema: z.ZodType<{ id: string; name: string; style: object }>) => {
  const params = z.object({ id: z.uuid() });
  const member = async (req: FastifyRequest, needOwner = false) => {
    const u = await user(req), teamId = params.parse(req.params).id;
    const role = await roleIn(pool, teamId, u.id);
    if (!role) throw new UserError(404, "not_found", "That team was not found.");
    if (needOwner && role !== "owner") throw new UserError(403, "owner_only", "Only the team owner can do this.");
    return { u, teamId, role };
  };

  app.get("/api/teams", async (req) => (await pool.query(
    `select t.id, t.name, t.presets, me.role, case when me.role='owner' and t.invite_until > now() then t.invite_until end as "inviteUntil",
       (select count(*) from projects where team_id=t.id) as videos,
       (select json_agg(json_build_object('id', u.id, 'email', u.email, 'role', m.role) order by m.joined_at) from team_members m join users u on u.id=m.user_id where m.team_id=t.id) as members
     from team_members me join teams t on t.id=me.team_id where me.user_id=$1 order by t.created_at`, [(await user(req)).id])).rows);

  app.post("/api/teams", async (req) => {
    const u = await user(req);
    const { name } = z.object({ name: z.string().trim().min(1, "Give the team a name.").max(60) }).parse(req.body);
    return transaction(async (db) => {
      await db.query("select 1 from users where id=$1 for update", [u.id]);
      if ((await one(db, "select count(*) as n from team_members where user_id=$1 and role='owner'", [u.id])).n >= 10) throw new UserError(409, "too_many", "You can own up to 10 teams.");
      const t = await one(db, "insert into teams (name) values ($1) returning id", [name]);
      await db.query("insert into team_members (team_id, user_id, role) values ($1,$2,'owner')", [t.id, u.id]);
      return { id: t.id as string };
    });
  });
  app.delete("/api/teams/:id", async (req) => {
    const { teamId } = await member(req, true);
    if ((await one(pool, "select count(*) as n from projects where team_id=$1", [teamId])).n) throw new UserError(409, "has_videos", "Delete the team's videos first.");
    await pool.query("delete from teams where id=$1", [teamId]);
    return { ok: true };
  });

  // Only a fingerprint of the link is stored, so making a new one is the only way to see it again. That switches the old one off.
  app.post("/api/teams/:id/invite", async (req) => {
    const { teamId } = await member(req, true);
    const token = randomBytes(24).toString("base64url");
    await pool.query("update teams set invite_hash=$2, invite_until=now() + make_interval(days => $3) where id=$1", [teamId, hash(token), INVITE_DAYS]);
    return { url: `${config.app?.url ?? config.publicUrl}/join/${token}`, days: INVITE_DAYS };
  });
  app.delete("/api/teams/:id/invite", async (req) => {
    await pool.query("update teams set invite_hash=null, invite_until=null where id=$1", [(await member(req, true)).teamId]);
    return { ok: true };
  });
  const invited = async (db: Db, req: FastifyRequest, lock = "") => {
    const { token } = z.object({ token: z.string().max(60) }).parse(req.params);
    const t = await one(db, `select id, name from teams where invite_hash=$1 and invite_until > now() ${lock}`, [hash(token)]);
    if (!t) throw new UserError(404, "invite_off", "This invitation has expired or was switched off. Ask the team owner for a new link.");
    return t as { id: string; name: string };
  };
  app.get("/api/invites/:token", strict, async (req) => {
    const u = await user(req), t = await invited(pool, req);
    const o = await one(pool, "select u.email from team_members m join users u on u.id=m.user_id where m.team_id=$1 and m.role='owner'", [t.id]);
    return { teamId: t.id, name: t.name, owner: o.email, member: !!(await roleIn(pool, t.id, u.id)) };
  });
  app.post("/api/invites/:token/accept", strict, async (req) => {
    const u = await user(req);
    return transaction(async (db) => {
      const t = await invited(db, req, "for update"); // one at a time, so the limit holds
      if (!(await roleIn(db, t.id, u.id))) {
        if ((await one(db, "select count(*) as n from team_members where team_id=$1", [t.id])).n >= MAX_MEMBERS) throw new UserError(409, "team_full", `This team already has ${MAX_MEMBERS} members.`);
        await db.query("insert into team_members (team_id, user_id, role) values ($1,$2,'member')", [t.id, u.id]);
      }
      return { id: t.id };
    });
  });

  const withUser = z.object({ id: z.uuid(), userId: z.uuid() });
  app.delete("/api/teams/:id/members/:userId", async (req) => {
    const { userId } = withUser.parse(req.params);
    const { u, teamId } = await member(req, withUser.parse(req.params).userId !== (await user(req)).id);
    const role = await roleIn(pool, teamId, userId);
    if (!role) throw new UserError(404, "not_found", "That person is not in this team.");
    if (role === "owner") throw new UserError(409, "is_owner", u.id === userId ? "Make someone else the owner before you leave." : "The owner cannot be removed.");
    await transaction(async (db) => {
      await leaveVideos(db, teamId, userId);
      await db.query("delete from team_members where team_id=$1 and user_id=$2", [teamId, userId]);
      await db.query("update teams set invite_hash=null, invite_until=null where id=$1", [teamId]); // or they could walk back in
    });
    return { ok: true };
  });
  app.post("/api/teams/:id/owner", async (req) => {
    const { u, teamId } = await member(req, true);
    const { userId } = z.object({ userId: z.uuid() }).parse(req.body);
    await transaction(async (db) => {
      await db.query("update team_members set role='member' where team_id=$1 and user_id=$2 and role='owner'", [teamId, u.id]);
      const r = await db.query("update team_members set role='owner' where team_id=$1 and user_id=$2", [teamId, userId]);
      if (!r.rowCount) throw new UserError(404, "not_found", "That person is not in this team.");
    });
    return { ok: true };
  });

  // Added and removed one at a time, so two people saving at once do not undo each other.
  app.post("/api/teams/:id/presets", async (req) => {
    const { teamId } = await member(req);
    const p = { ...presetSchema.parse({ ...(req.body as object), id: randomUUID() }) };
    const r = await pool.query("update teams set presets = presets || $2::jsonb where id=$1 and jsonb_array_length(presets) < 30", [teamId, JSON.stringify([p])]);
    if (!r.rowCount) throw new UserError(409, "too_many", "A team can keep up to 30 styles.");
    return { ok: true };
  });
  app.delete("/api/teams/:id/presets/:presetId", async (req) => {
    const { teamId } = await member(req);
    const { presetId } = z.object({ presetId: z.uuid() }).parse(req.params);
    await pool.query("update teams set presets = coalesce((select jsonb_agg(x) from jsonb_array_elements(presets) x where x->>'id' <> $2), '[]') where id=$1", [teamId, presetId]);
    return { ok: true };
  });
};
