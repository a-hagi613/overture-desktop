import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

/**
 * The desktop UI (`docs/SPEC.md` §5). The shell serves this bundle; in development it runs on loopback only.
 * The public NIC on the devbox is firewalled, so the dev server never listens beyond 127.0.0.1 by default.
 */
export default defineConfig({
  root: import.meta.dirname,
  plugins: [react(), tailwindcss()],
  optimizeDeps: {
    // Every runtime dependency the UI imports, including the ones only a lazy route reaches (Radix Switch, Tabs,
    // Dialog, Tooltip; motion; sonner). The default scan does not crawl dynamic imports, so without this list the
    // first lazy load discovers a new dependency, Vite re-optimizes, and the in-flight route import fails with
    // `504 Outdated Optimize Dep`.
    include: [
      "@radix-ui/react-dialog",
      "@radix-ui/react-popover",
      "@radix-ui/react-separator",
      "@radix-ui/react-slot",
      "@radix-ui/react-switch",
      "@radix-ui/react-tabs",
      "@radix-ui/react-tooltip",
      "@tanstack/react-query",
      "class-variance-authority",
      "clsx",
      "drizzle-orm",
      "lucide-react",
      "motion",
      "react",
      "react-dom",
      "react-router",
      "sonner",
      "tailwind-merge",
      "zod",
    ],
  },
  // The desktop and phone dev servers run side by side; a shared cache directory lets one overwrite the other's
  // optimized deps and hash, which breaks an in-flight lazy import.
  cacheDir: "./node_modules/.vite-desktop",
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
