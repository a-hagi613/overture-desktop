/**
 * `bun run scripts/perf-web.ts` — the browser half of issue #68's measurement.
 *
 * It starts the real engine on the seeded ~500-job / ~100-card database, serves the built UI (`web/dist`) from
 * the engine origin exactly as the shell does, and records:
 *
 * - first load: navigation timing and the JavaScript the first paint downloads;
 * - route change: the time from a sidebar click to the destination heading for Review, Board, Needs you, Health;
 * - interaction: Approve, Reject and Edit, from the click to the refreshed card.
 *
 * No AI, no network, no real application: Approve/Reject/Edit act on fixture cards and only move local state.
 * Run `bun run scripts/check-bundle-size.ts` first (or any `vite build`) so `web/dist` exists.
 */

import { existsSync } from "node:fs";
import { join } from "node:path";

import { chromium } from "playwright-core";
import type { Browser, Page } from "playwright-core";

import { startEngineServer } from "../engine/src/api/server.ts";
import type { EngineServerHandle } from "../engine/src/api/server.ts";
import { createPerfHarness } from "./perf-seed.ts";

const REPO = join(import.meta.dirname, "..");
const DIST = join(REPO, "web", "dist");
const TOKEN = "perf-web-token-0123456789-abcdefghijklmnopqrstuvwxyz";
const ROUNDS = 3;

interface RouteTiming {
  name: string;
  cold: number;
  warm: number[];
}

interface InteractionTiming {
  name: string;
  milliseconds: number;
}

/** The engine gate's mutable config; the page's origin is added once the ephemeral port is known. */
interface MutableSecurity {
  token: string;
  allowedOrigins: string[];
}

function median(values: readonly number[]): number {
  if (values.length === 0) {
    return 0;
  }

  const sorted = values.toSorted((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);

  return sorted.length % 2 === 0
    ? ((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2
    : (sorted[middle] ?? 0);
}

function format(milliseconds: number): string {
  return `${milliseconds.toFixed(0)} ms`;
}

async function injectShell(
  page: Page,
  server: EngineServerHandle,
): Promise<void> {
  await page.addInitScript(
    ({ config }) => {
      Object.defineProperty(globalThis, "overture", {
        configurable: false,
        value: config,
      });
    },
    {
      config: {
        engineBaseUrl: server.url,
        engineToken: TOKEN,
        serverOrigin: "http://127.0.0.1:8787",
      },
    },
  );
}

interface InitialLoad {
  wall: number;
  domContentLoaded: number;
  load: number;
  scriptBytes: number;
  resourceCount: number;
}

async function measureInitialLoad(
  browser: Browser,
  server: EngineServerHandle,
): Promise<InitialLoad> {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 900 },
  });

  const page = await context.newPage();

  await injectShell(page, server);

  const started = performance.now();

  await page.goto(`${server.url}/`, { waitUntil: "load" });

  const wall = performance.now() - started;

  const timing = await page.evaluate(() => {
    const navigation = performance
      .getEntriesByType("navigation")
      .find((entry) => entry.entryType === "navigation");

    const resources = performance
      .getEntriesByType("resource")
      .filter((entry) => entry.entryType === "resource");

    let scriptBytes = 0;

    for (const resource of resources) {
      if (resource.name.endsWith(".js")) {
        scriptBytes +=
          "decodedBodySize" in resource ? Number(resource.decodedBodySize) : 0;
      }
    }

    return {
      domContentLoaded:
        navigation !== undefined && "domContentLoadedEventEnd" in navigation
          ? Number(navigation.domContentLoadedEventEnd)
          : 0,
      load:
        navigation !== undefined && "loadEventEnd" in navigation
          ? Number(navigation.loadEventEnd)
          : 0,
      scriptBytes,
      resourceCount: resources.length,
    };
  });

  await context.close();

  return { wall, ...timing };
}

async function measureRouteChange(
  page: Page,
  label: string,
  heading: string,
): Promise<number> {
  const link = page.getByRole("link", { name: label, exact: true });
  const started = performance.now();

  await link.click();
  await page.getByRole("heading", { name: heading, exact: true }).waitFor();

  return performance.now() - started;
}

async function measureInteractions(
  page: Page,
  server: EngineServerHandle,
): Promise<InteractionTiming[]> {
  await page.goto(`${server.url}/review`);
  await page.getByTestId("review-card").waitFor();

  const timings: InteractionTiming[] = [];

  // Approve: click to the refreshed card.
  {
    const before = (await page.getByTestId("review-card").textContent()) ?? "";

    const response = page.waitForResponse(
      (candidate) =>
        candidate.request().method() === "POST" &&
        candidate.url().endsWith("/approve"),
    );

    const started = performance.now();

    await page.getByTestId("approve").click();
    await response;
    await page.waitForFunction(
      (previous) =>
        document.querySelector('[data-testid="review-card"]')?.textContent !==
        previous,
      before,
    );
    timings.push({
      name: "approve",
      milliseconds: performance.now() - started,
    });
  }

  // Reject: confirm the optional reason prompt to the refreshed card.
  {
    const before = (await page.getByTestId("review-card").textContent()) ?? "";

    await page.keyboard.press("r");
    await page.getByTestId("reject-form").waitFor();

    const response = page.waitForResponse(
      (candidate) =>
        candidate.request().method() === "POST" &&
        candidate.url().endsWith("/reject"),
    );

    const started = performance.now();

    await page.getByTestId("confirm-reject").click();
    await response;
    await page.waitForFunction(
      (previous) =>
        document.querySelector('[data-testid="review-card"]')?.textContent !==
        previous,
      before,
    );
    timings.push({ name: "reject", milliseconds: performance.now() - started });
  }

  // Edit: save one answer and wait for the refreshed card.
  {
    await page.getByTestId("edit").click();
    await page.getByTestId("edit-form").waitFor();

    const first = page.locator('[data-testid="edit-form"] input').first();

    await first.fill("Alex Updated");

    const response = page.waitForResponse(
      (candidate) =>
        candidate.request().method() === "PATCH" &&
        candidate.url().includes("/answers"),
    );

    const started = performance.now();

    await page.getByTestId("save-edits").click();
    await response;
    await page.waitForFunction(
      () => !document.querySelector('[data-testid="edit-form"]'),
    );
    timings.push({ name: "edit", milliseconds: performance.now() - started });
  }

  return timings;
}

async function main(): Promise<void> {
  if (!existsSync(join(DIST, "index.html"))) {
    throw new Error(
      "web/dist is missing; run bun run scripts/check-bundle-size.ts first",
    );
  }

  const harness = createPerfHarness();

  const security: MutableSecurity = {
    token: TOKEN,
    allowedOrigins: [],
  };

  const server = startEngineServer({
    database: harness.database,
    applications: harness.applications,
    store: harness.store,
    health: harness.health,
    logger: harness.logger,
    clock: harness.clock,
    version: "0.1.0",
    security,
    bus: harness.bus,
    vault: harness.vault,
    webDistDir: DIST,
  });

  // The page's own origin calls the engine; the gate needs it once the ephemeral port is known.
  security.allowedOrigins.push(server.url);

  const browser = await chromium.launch({ headless: true });

  try {
    const initial = await measureInitialLoad(browser, server);

    const context = await browser.newContext({
      viewport: { width: 1280, height: 900 },
    });

    const page = await context.newPage();

    await injectShell(page, server);
    await page.goto(`${server.url}/settings`);
    await page.getByRole("heading", { name: "Settings" }).waitFor();

    const routes: readonly { label: string; heading: string }[] = [
      { label: "Board", heading: "Board" },
      { label: "Needs you", heading: "Needs you" },
      { label: "Health", heading: "Health" },
      { label: "Review", heading: "Review" },
    ];

    const timings: RouteTiming[] = routes.map((route) => ({
      name: route.label,
      cold: 0,
      warm: [],
    }));

    const visits = routes.flatMap((route) =>
      Array.from({ length: ROUNDS }, (_, round) => ({ route, round })),
    );

    // Each visit starts where the previous one ended, so they run in order rather than in parallel.
    const runVisit = async (index: number): Promise<void> => {
      const visit = visits[index];

      if (visit === undefined) {
        return;
      }

      const timing = timings.find(
        (candidate) => candidate.name === visit.route.label,
      );

      if (timing !== undefined) {
        const elapsed = await measureRouteChange(
          page,
          visit.route.label,
          visit.route.heading,
        );

        if (visit.round === 0) {
          timing.cold = elapsed;
        } else {
          timing.warm.push(elapsed);
        }
      }

      await runVisit(index + 1);
    };

    await runVisit(0);

    const interactions = await measureInteractions(page, server);

    process.stdout.write(
      `web: built UI from ${server.url}, 1280×900, ${String(ROUNDS)} route rounds\n\n`,
    );
    process.stdout.write(
      `initial load: ${format(initial.wall)} wall, DOMContentLoaded ${format(initial.domContentLoaded)}, load ${format(initial.load)}\n`,
    );
    process.stdout.write(
      `initial JS: ${(initial.scriptBytes / 1024).toFixed(1)} KiB decoded across ${String(initial.resourceCount)} resources\n\n`,
    );
    process.stdout.write(
      "route change                    cold        warm median\n",
    );

    for (const timing of timings) {
      process.stdout.write(
        `${timing.name.padEnd(30)} ${format(timing.cold).padStart(8)} ${format(median(timing.warm)).padStart(14)}\n`,
      );
    }

    process.stdout.write(
      "\ninteraction                     click to refreshed card\n",
    );

    for (const interaction of interactions) {
      process.stdout.write(
        `${interaction.name.padEnd(30)} ${format(interaction.milliseconds).padStart(12)}\n`,
      );
    }

    await context.close();
  } finally {
    await browser.close();
    await server.stop();
    harness.close();
  }
}

await main();
