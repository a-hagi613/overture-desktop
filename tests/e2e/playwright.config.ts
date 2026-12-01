import { defineConfig } from "@playwright/test";

/**
 * The Playwright harness (§20). Wave 1 and Wave 2 specs live beside this file and run against a seeded engine.
 * `bun run e2e` is a smoke check until the first spec lands; `OVERTURE_E2E_FULL=1` runs the suite locally.
 */
export default defineConfig({
  testDir: ".",
  testMatch: /.*\.spec\.ts/u,
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [["list"]],
  use: {
    trace: "off",
    screenshot: "only-on-failure",
    viewport: { width: 1280, height: 900 },
  },
});
