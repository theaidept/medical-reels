import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
export default defineConfig({ plugins: [react()], root: "preview", publicDir: "../samples", build: { outDir: "../dist", emptyOutDir: true } });
