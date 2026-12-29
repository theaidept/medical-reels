import path from "node:path";
import { templates } from "../src/templates";

const production = process.env.NODE_ENV === "production";
const need = (name: string, dev: string) => {
  const v = process.env[name];
  if (v) return v;
  if (production) throw new Error(`${name} must be set`);
  return dev;
};
export const root = path.resolve(import.meta.dirname, "..");
export const config = {
  production,
  port: Number(process.env.PORT ?? 3000),
  publicUrl: need("PUBLIC_URL", `http://localhost:${process.env.PORT ?? 3000}`),
  databaseUrl: need("DATABASE_URL", "postgres://reels:reels@localhost:5432/reels"),
  mediaSecret: need("MEDIA_SECRET", "development-only"),
  dataDir: process.env.DATA_DIR ?? path.join(root, "data"),
  python: process.env.PYTHON ?? path.join(root, ".venv/bin/python"),
  whisperModel: process.env.WHISPER_MODEL ?? path.join(root, "data/models/small.en"),
  chrome: process.env.CHROME_PATH,
  stripeKey: process.env.STRIPE_SECRET_KEY,
  stripeWebhookSecret: process.env.STRIPE_WEBHOOK_SECRET,
  testCredits: !production && process.env.TEST_CREDITS === "1",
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
