import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { defineConfig } from "vite";

const viewerDir = dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  root: viewerDir,
  base: "./",
  plugins: [react()],
  build: {
    outDir: resolve(viewerDir, "dist"),
    emptyOutDir: true,
    chunkSizeWarningLimit: 1200,
  },
});
