import fs from "node:fs/promises";
import { buildApp } from "./app";
import { config } from "./config";
import { migrate } from "./db";
import { getBundle, startWorker } from "./worker";

await fs.mkdir(config.dataDir, { recursive: true });
await migrate();
const app = await buildApp();
await app.listen({ port: config.port, host: "0.0.0.0" });
await getBundle();
const stop = startWorker();
console.log(`Medical Reels is running at ${config.publicUrl}`);
for (const s of ["SIGINT", "SIGTERM"] as const) process.on(s, () => { stop(); void app.close().then(() => process.exit(0)); });
