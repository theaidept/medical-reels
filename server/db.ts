import fs from "node:fs";
import path from "node:path";
import pg from "pg";
import { config, root } from "./config";

pg.types.setTypeParser(20, Number); // bigint sums and counts
export const pool = new pg.Pool({ connectionString: config.databaseUrl, max: 10 });
export type Db = pg.Pool | pg.PoolClient;

export const one = async <T = any>(db: Db, sql: string, args: unknown[] = []): Promise<T | undefined> => (await db.query(sql, args)).rows[0];
export const migrate = () => pool.query(fs.readFileSync(path.join(root, "server/schema.sql"), "utf8"));

export const transaction = async <T>(fn: (db: pg.PoolClient) => Promise<T>): Promise<T> => {
  const c = await pool.connect();
  try {
    await c.query("begin");
    const out = await fn(c);
    await c.query("commit");
    return out;
  } catch (e) {
    await c.query("rollback");
    throw e;
  } finally {
    c.release();
  }
};
export const enqueue = (db: Db, kind: "prepare" | "edit" | "export" | "asset", target: string) =>
  db.query("insert into jobs (kind, target) values ($1, $2)", [kind, target]);
