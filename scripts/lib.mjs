import { bundle } from "@remotion/bundler";
import path from "node:path";
export const root = path.resolve(import.meta.dirname, "..");
export const browserExecutable = process.env.CHROME_PATH ?? undefined;
export const makeBundle = () => bundle({ entryPoint: path.join(root, "src/index.tsx"), publicDir: path.join(root, "samples") });
