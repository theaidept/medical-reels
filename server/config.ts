import path from "node:path";
import { templates } from "../src/templates";

const production = process.env.NODE_ENV === "production";
const need = (name: string, dev: string) => {
  const v = process.env[name];
  if (v) return v;
  if (production) throw new Error(`${name} must be set`);
  return dev;
};
/** With APP_URL set, a Base44 app is in front: it signs people in and takes payments, and only its pages may call us. */
const appSettings = () => {
  const url = process.env.APP_URL?.replace(/\/+$/, "");
  if (!url) return;
  const secret = process.env.ENGINE_SECRET ?? "";
  if (secret.length < 32) throw new Error("ENGINE_SECRET must be set to at least 32 random characters when APP_URL is set");
  const origins = [url, ...(process.env.APP_ORIGINS ?? "").split(",")].map((o) => o.trim()).filter(Boolean).map((o) => new URL(o).origin);
  return { url, origins, secret, eventsUrl: process.env.EVENTS_URL || undefined };
};
/** With TEAM_CODE set, our own website is a private test site: only people with the code can sign up, and credits are free. */
const teamCode = () => {
  const code = process.env.TEAM_CODE;
  if (!code || process.env.APP_URL) return;
  if (code.length < 10) throw new Error("TEAM_CODE must have at least 10 characters");
  return code;
};
export const root = path.resolve(import.meta.dirname, "..");
export const config = {
  production,
  port: Number(process.env.PORT ?? 3000),
  publicUrl: need("PUBLIC_URL", `http://localhost:${process.env.PORT ?? 3000}`).replace(/\/+$/, ""),
  app: appSettings(),
  databaseUrl: need("DATABASE_URL", "postgres://reels:reels@localhost:5432/reels"),
  mediaSecret: need("MEDIA_SECRET", "development-only"),
  dataDir: process.env.DATA_DIR ?? path.join(root, "data"),
  python: process.env.PYTHON ?? path.join(root, ".venv/bin/python"),
  whisperModel: process.env.WHISPER_MODEL ?? path.join(root, "data/models/small.en"),
  chrome: process.env.CHROME_PATH,
  stripeKey: process.env.STRIPE_SECRET_KEY,
  stripeWebhookSecret: process.env.STRIPE_WEBHOOK_SECRET,
  teamCode: teamCode(),
  testCredits: (!production && process.env.TEST_CREDITS === "1") || !!teamCode(),
  maxSeconds: 300,
  maxBytes: 2 * 1024 ** 3,
  trialCredits: Math.min(...templates.map((t) => t.credits)), // enough for one basic template
};
// PLACEHOLDER prices until the cost tests are finished.
export const packs = [
  { id: "small", credits: 50, cents: 900 },
  { id: "medium", credits: 150, cents: 2400 },
  { id: "large", credits: 400, cents: 5600 },
];
