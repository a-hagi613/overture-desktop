import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv } from "vite";
import type { Plugin } from "vite";

import { injectDevEngineConfig } from "./dev-config.ts";
import type { DevEngineEnv } from "./dev-config.ts";

/**
 * Injects the loopback engine URL and token while serving (`bun run dev`) so a browser can use the real engine.
 * `apply: "serve"` keeps the plugin out of `vite build`, so a production bundle can never contain a token.
 * @param env The OVERTURE_DEV_* environment Vite loaded.
 * @returns The dev-only HTML plugin.
 */
function devEngineConfig(env: DevEngineEnv): Plugin {
  return {
    apply: "serve",
    name: "overture-dev-engine-config",
    transformIndexHtml: (html) => injectDevEngineConfig(html, env),
  };
}

/**
 * The desktop UI (`docs/SPEC.md` §5). The shell serves this bundle; in development it runs on loopback only.
 * The public NIC on the devbox is firewalled, so the dev server never listens beyond 127.0.0.1 by default.
 * @param context The Vite command context.
 * @param context.mode The Vite mode, `development` for the dev server.
 * @returns The desktop UI Vite config.
 */
export default defineConfig(({ mode }) => {
  // `loadEnv` also reads the OVERTURE_DEV_* variables `scripts/dev.ts` puts in the environment, and works under
  // both Bun and Node (Playwright starts Vite through the Node bin). The plugin itself only runs while serving.
  const devEnv = loadEnv(mode, import.meta.dirname, "OVERTURE_DEV_");

  return {
    root: import.meta.dirname,
    plugins: [devEngineConfig(devEnv), react(), tailwindcss()],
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
      // Overture's own code-splitting groups (Overture 0f52307d vite.config.ts), so the bundle numbers compare
      // like for like with Overture.
      rolldownOptions: {
        output: {
          codeSplitting: {
            groups: [
              {
                name: "react-vendor",
                priority: 40,
                test: /node_modules\/(?:react|react-dom|scheduler|react-router|clsx)\//u,
              },
              {
                name: "charts",
                priority: 30,
                test: /node_modules\/(?:recharts|d3-[^/]+|victory-vendor|recharts-scale)\//u,
              },
              {
                name: "dnd",
                priority: 30,
                test: /node_modules\/@dnd-kit\//u,
              },
              {
                name: "motion",
                priority: 30,
                test: /node_modules\/(?:motion|motion-dom|motion-utils|framer-motion)\//u,
              },
              {
                name: "radix",
                priority: 25,
                test: /node_modules\/@radix-ui\//u,
              },
            ],
          },
        },
      },
    },
  };
});
