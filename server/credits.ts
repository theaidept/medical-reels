import { getTemplate } from "../src/templates";
import { canOpen } from "./access";
import { enqueue, one, transaction, type Db } from "./db";
import { tellApp } from "./events";

export class UserError extends Error {
  constructor(public status: number, public code: string, message: string) { super(message); }
}

export const balance = async (db: Db, userId: string): Promise<number> =>
  (await one(db, "select coalesce(sum(amount), 0) as n from credit_entries where user_id = $1", [userId])).n;

/** Adds credits once. The same payment or trial can never be counted twice. */
export const addCredits = (db: Db, userId: string, amount: number, reason: "trial" | "purchase" | "test", reference: string) =>
  db.query("insert into credit_entries (user_id, amount, reason, reference) values ($1,$2,$3,$4) on conflict (reason, reference) do nothing", [userId, amount, reason, reference]);

/** Charges the person starting the edit the template's flat price and starts it, together or not at all. */
export const startEdit = (userId: string, projectId: string, templateId: string, requestId: string, expectedCredits: number) =>
  transaction(async (db) => {
    // Locking the user makes simultaneous requests wait their turn, so a balance cannot be spent twice.
    await db.query("select 1 from users where id = $1 for update", [userId]);
    const project = await one(db, `select p.status from projects p where p.id = $1 and ${canOpen("$2")}`, [projectId, userId]);
    if (!project) throw new UserError(404, "not_found", "That video was not found.");
    const repeat = await one(db, "select id, project_id, user_id from edits where request_id = $1", [requestId]);
    if (repeat) {
      if (repeat.project_id !== projectId || repeat.user_id !== userId) throw new UserError(409, "conflict", "Please try again.");
      return repeat.id as string;
    }
    if (project.status !== "ready") throw new UserError(409, "not_ready", "This video is still being prepared.");
    const { credits } = getTemplate(templateId);
    if (credits !== expectedCredits) throw new UserError(409, "price_changed", "The price of this template has changed. Please check it and confirm again.");
    if ((await balance(db, userId)) < credits) throw new UserError(402, "not_enough_credits", "You do not have enough credits for this template.");
    const edit = await one(db, "insert into edits (project_id, request_id, template_id, credits, user_id) values ($1,$2,$3,$4,$5) returning id", [projectId, requestId, templateId, credits, userId]);
    await db.query("insert into credit_entries (user_id, amount, reason, reference) values ($1,$2,'edit',$3)", [userId, -credits, edit.id]);
    await enqueue(db, "edit", edit.id);
    return edit.id as string;
  });

/** Marks an edit as failed and returns its credits to whoever started it. Safe to run more than once. */
export const failEdit = (editId: string, message: string) =>
  transaction(async (db) => {
    await db.query("update edits set status = 'failed', failure = $2 where id = $1", [editId, message]);
    await db.query(
      `insert into credit_entries (user_id, amount, reason, reference)
       select user_id, credits, 'refund', id::text from edits where id = $1 and user_id is not null
       on conflict (reason, reference) do nothing`, [editId]);
    await tellApp(db, "reel.failed", editId);
  });
