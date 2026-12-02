import { join } from "node:path";

import { defineConfig } from "@playwright/test";

/**
 * The Playwright harness (§20). Wave 1 and Wave 2 specs live beside this file and run against a seeded engine.
 * `bun run e2e` is a smoke check until the first spec lands; `OVERTURE_E2E_FULL=1` runs the suite locally.
 */
const REPO = join(import.meta.dirname, "..", "..");

export default defineConfig({
  testDir: ".",
  webServer: [
    {
      command: "./node_modules/.bin/vite --config web/vite.config.ts",
      cwd: REPO,
      url: "http://127.0.0.1:5173",
      reuseExistingServer: true,
      timeout: 120_000,
    },
    {
      command: "./node_modules/.bin/vite --config web/vite.phone.config.ts",
      cwd: REPO,
      url: "http://127.0.0.1:5174/app/",
      reuseExistingServer: true,
      timeout: 120_000,
    },
  ],
  testMatch: /.*\.e2e\.ts/u,
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [["list"]],
  use: {
    baseURL: "http://127.0.0.1:5173",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    viewport: { width: 1280, height: 900 },
  },
});
