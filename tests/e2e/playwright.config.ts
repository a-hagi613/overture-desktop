import { join } from "node:path";

import { defineConfig } from "@playwright/test";

/**
 * The Playwright harness (§20). Wave 1 and Wave 2 specs live beside this file and run against a seeded engine.
 * `bun run e2e` is a smoke check until the first spec lands; `OVERTURE_E2E_FULL=1` runs the suite locally.
 */
const REPO = join(import.meta.dirname, "..", "..");

/**
 * Dev-server ports. The defaults (5173 and 5174) are what CI and the shared specs expect. A local run on a shared box
 * sets `OVERTURE_E2E_WEB_PORT` and `OVERTURE_E2E_PHONE_PORT` to free ports; a custom port also stops Playwright from
 * reusing a server it did not start, so a run never attaches to another worktree's dev server.
 */
const WEB_PORT = Number(process.env.OVERTURE_E2E_WEB_PORT ?? 5173);
const PHONE_PORT = Number(process.env.OVERTURE_E2E_PHONE_PORT ?? 5174);
const CUSTOM_PORTS = process.env.OVERTURE_E2E_WEB_PORT !== undefined;

export default defineConfig({
  testDir: ".",
  webServer: [
    {
      command: `./node_modules/.bin/vite --config web/vite.config.ts --port ${String(WEB_PORT)} --strictPort`,
      cwd: REPO,
      url: `http://127.0.0.1:${String(WEB_PORT)}`,
      reuseExistingServer: !CUSTOM_PORTS,
      timeout: 120_000,
    },
    {
      command: `./node_modules/.bin/vite --config web/vite.phone.config.ts --port ${String(PHONE_PORT)} --strictPort`,
      cwd: REPO,
      url: `http://127.0.0.1:${String(PHONE_PORT)}/app/`,
      reuseExistingServer: !CUSTOM_PORTS,
      timeout: 120_000,
    },
  ],
  testMatch: /.*\.e2e\.ts/u,
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [["list"]],
  use: {
    baseURL: `http://127.0.0.1:${String(WEB_PORT)}`,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    viewport: { width: 1280, height: 900 },
  },
});
