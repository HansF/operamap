import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const isPages =
  (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env?.GITHUB_PAGES === "true";

export default defineConfig({
  base: isPages ? "/operamap/" : "./",
  plugins: [react()],
  // Verovio ships its WASM inlined (~7 MB); it is code-split and only loaded by the Aria Wall.
  build: { chunkSizeWarningLimit: 9000 },
});
