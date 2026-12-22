/** `npm run demo` — the real interface on sample data, no backend needed. */
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  root: "demo",
  publicDir: "../public",
  plugins: [react()],
  server: { port: 5174 },
  build: { outDir: "../dist-demo", emptyOutDir: true },
});
