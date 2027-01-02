import { afterAll, beforeAll, expect, it } from "vitest";

const CODE = "a1b2c3d4e5f6";
Object.assign(process.env, { DATABASE_URL: process.env.TEST_DATABASE_URL ?? "postgres://reels:reels@localhost:5432/reels_test", TEAM_CODE: CODE, APP_URL: "", ENGINE_SECRET: "" });
const { pool, migrate } = await import("../server/db");
const { buildApp } = await import("../server/app");

let app: Awaited<ReturnType<typeof buildApp>>;
beforeAll(async () => { await pool.query("drop schema public cascade; create schema public"); await migrate(); app = await buildApp(); });
afterAll(async () => { await app.close(); await pool.end(); });
const signup = (email: string, code?: unknown) => app.inject({ method: "POST", url: "/api/signup", payload: { email, password: "long enough password", code } });

it("lets only people with the team code sign up, and keeps search engines away", async () => {
  const site = await app.inject("/api/site");
  expect(site.json()).toEqual({ teamOnly: true });
  expect(site.headers["x-robots-tag"]).toContain("noindex");
  expect((await signup("a@example.com")).statusCode).toBe(403);
  expect((await signup("a@example.com", "")).statusCode).toBe(403);
  expect((await signup("a@example.com", "a1b2c3d4e5f7")).json().code).toBe("wrong_code");
  expect((await signup("a@example.com", [CODE])).statusCode).toBe(400);
  expect((await pool.query("select 1 from users")).rowCount).toBe(0);
  expect((await signup("a@example.com", ` ${CODE} `)).statusCode).toBe(200);
});
it("gives the team free credits", async () => {
  const cookies = { session: (await signup("b@example.com", CODE)).cookies[0].value };
  expect((await app.inject({ method: "POST", url: "/api/credits/test", cookies })).statusCode).toBe(200);
  const c = (await app.inject({ url: "/api/credits", cookies })).json();
  expect(c).toMatchObject({ credits: 60, testCredits: true, packs: [], canBuy: false });
});
