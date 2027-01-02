import { signature } from "./base44";
import { config } from "./config";
import { one, pool, type Db } from "./db";

/** Saves a message for Base44 together with the change it describes, so neither can happen without the other. Once per reel and kind. */
export const tellApp = async (db: Db, type: "reel.ready" | "reel.failed", editId: string) => {
  if (!config.app?.eventsUrl) return;
  await db.query("insert into app_events (type, edit_id, user_id) select $1, id, user_id from edits where id=$2 and user_id is not null on conflict (edit_id, type) do nothing", [type, editId]);
};

export const MAX_TRIES = 20; // about three days
/** Sends the next waiting message. Returns false when there is none. A failed one waits longer each time: 30 s, 1 min, 2 min, up to 6 hours. */
export const sendNext = async () => {
  // Moving the time forward first means a crash while sending only causes a retry.
  const e = await one(pool, `update app_events set tries=tries+1, run_after=now() + least(interval '30 seconds' * power(2, tries), interval '6 hours')
    where id = (select id from app_events where sent_at is null and tries < $1 and run_after <= now() order by run_after for update skip locked limit 1) returning *`, [MAX_TRIES]);
  if (!e) return false;
  const r = (await one(pool, "select u.external_id, u.email, e.template_id, e.failure, p.title from users u, edits e join projects p on p.id=e.project_id where u.id=$1 and e.id=$2", [e.user_id, e.edit_id]))!;
  if (!r) return true; // deleted meanwhile
  const body = JSON.stringify({
    id: e.id, type: e.type, createdAt: e.created_at, customer: { id: r.external_id, email: r.email },
    reel: { id: e.edit_id, title: r.title, templateId: r.template_id, url: `${config.app!.url}/edit/${e.edit_id}`, failure: e.type === "reel.failed" ? r.failure : null },
  });
  try {
    const res = await fetch(config.app!.eventsUrl!, { method: "POST", body, redirect: "error", signal: AbortSignal.timeout(20_000), headers: { "content-type": "application/json", "x-engine-signature": signature("event", body) } });
    await res.body?.cancel();
    if (!res.ok) throw new Error(`the app answered ${res.status}`);
    await pool.query("update app_events set sent_at=now() where id=$1", [e.id]);
  } catch (error) {
    console.error(`message ${e.id} ${e.type}, try ${e.tries} of ${MAX_TRIES}:`, String(error));
  }
  return true;
};
