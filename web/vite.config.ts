import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

/**
 * The desktop UI (`docs/SPEC.md` §5). The shell serves this bundle; in development it runs on loopback only.
 * The public NIC on the devbox is firewalled, so the dev server never listens beyond 127.0.0.1 by default.
 */
export default defineConfig({
  root: import.meta.dirname,
  // The phone dev server runs beside this one. A shared dependency cache lets either server re-optimize and
  // invalidate the other's pre-bundled hashes, which surfaces as a 504 "Outdated Optimize Dep" and a failed lazy
  // route import in the e2e flow.
  cacheDir: "node_modules/.vite-desktop",
  plugins: [react(), tailwindcss()],
  server: {
    host: "127.0.0.1",
    port: 5173,
    strictPort: true,
  },
  preview: {
    host: "127.0.0.1",
    port: 4173,
    strictPort: true,
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
  },
});
