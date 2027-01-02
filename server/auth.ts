import { createHash, randomBytes, scrypt as scryptCb, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { one, pool } from "./db";

const scrypt = promisify(scryptCb) as (p: string, s: Buffer, n: number) => Promise<Buffer>;
const hash = (t: string) => createHash("sha256").update(t).digest("hex");
export const SESSION_DAYS = 30;

export const hashPassword = async (password: string) => {
  const salt = randomBytes(16);
  return `${salt.toString("hex")}:${(await scrypt(password, salt, 64)).toString("hex")}`;
};
/** Compares without revealing, by how long it takes, how much was right. */
export const sameText = (a: string, b: string) => timingSafeEqual(Buffer.from(hash(a)), Buffer.from(hash(b)));
const DUMMY = `${"0".repeat(32)}:${"0".repeat(128)}`;
/** Always does the same work, so timing does not reveal which emails have accounts. */
export const checkPassword = async (password: string, stored = DUMMY) => {
  const [salt, key] = stored.split(":").map((x) => Buffer.from(x, "hex"));
  return timingSafeEqual(await scrypt(password, salt, 64), key);
};
export const createSession = async (userId: string) => {
  const token = randomBytes(32).toString("base64url");
  await pool.query("insert into sessions values ($1, $2, now() + make_interval(days => $3))", [hash(token), userId, SESSION_DAYS]);
  return token;
};
export const endSession = (token: string) => pool.query("delete from sessions where token_hash = $1", [hash(token)]);
export const userFromToken = (token?: string) =>
  token ? one<{ id: string; email: string; dictionary: string[]; brand: object; presets: object[] }>(pool, "select u.id, u.email, u.dictionary, u.brand, u.presets from sessions s join users u on u.id = s.user_id where s.token_hash = $1 and s.expires_at > now()", [hash(token)]) : undefined;
