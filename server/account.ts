import fs from "node:fs/promises";
import { transaction, type Db } from "./db";
import { file } from "./media";
import { leaveAllTeams } from "./teams";

/** Deletes a customer and everything they own, files included. `find` runs first, in the same transaction, and says who. */
export const deleteCustomer = async (find: (db: Db) => Promise<string | undefined>) => {
  const rows = await transaction(async (db) => {
    const id = await find(db);
    if (!id) return [];
    await leaveAllTeams(db, id);
    const mine = await db.query("select id::text as dir from projects where user_id=$1 union all select 'a/' || id from assets where user_id=$1", [id]);
    await db.query("delete from projects where user_id=$1", [id]);
    await db.query("delete from teams t where exists (select 1 from team_members m where m.team_id=t.id and m.user_id=$1 and m.role='owner')", [id]);
    await db.query("delete from users where id=$1", [id]);
    return mine.rows as { dir: string }[];
  });
  for (const { dir } of rows) await fs.rm(file(dir), { recursive: true, force: true });
};
