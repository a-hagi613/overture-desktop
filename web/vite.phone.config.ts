import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { resolve } from "node:path";

import { defineConfig } from "vite";

/**
 * The phone PWA (`docs/SPEC.md` §4.3). Built under `/app/` and copied into `server/phone-dist`, which the Worker
 * serves through its assets binding and only under `/app`. The dev server listens on loopback only.
 */
export default defineConfig({
  root: `${import.meta.dirname}/phone`,
  base: "/app/",
  // Separate from the desktop server's cache; see web/vite.config.ts.
  cacheDir: "node_modules/.vite-phone",
  publicDir: "public",
  plugins: [react(), tailwindcss()],
  server: {
    host: "127.0.0.1",
    port: 5174,
    strictPort: true,
  },
  preview: {
    host: "127.0.0.1",
    port: 4174,
    strictPort: true,
  },
  build: {
    outDir: `${import.meta.dirname}/../server/phone-dist/app`,
    emptyOutDir: false,
    target: "es2023",
    rolldownOptions: {
      // The service worker is built beside the app at /app/sw.js, so its scope is /app/; the app bundles stay hashed.
      input: {
        index: resolve(import.meta.dirname, "phone/index.html"),
        sw: resolve(import.meta.dirname, "phone/sw.ts"),
      },
      output: {
        entryFileNames: (chunk) =>
          chunk.name === "sw" ? "sw.js" : "assets/[name]-[hash].js",
      },
    },
  },
});
