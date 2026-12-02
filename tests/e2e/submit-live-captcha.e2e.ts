import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";

import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { z } from "zod";

import { browserBuildReady } from "../logic/browser-build.ts";
import { startGreenhouseFixtureBoard } from "../logic/greenhouse-fixture-server.ts";
import type { GreenhouseFixtureBoard } from "../logic/greenhouse-fixture-server.ts";
import {
  RECOVERY_ENGINE_TOKEN,
  startQuotaStandIn,
  startRecoveryEngine,
} from "./m2-recovery-engine.ts";
import type { RecoveryEngine } from "./m2-recovery-engine.ts";
import { mockShellGate } from "./shell-gate.ts";

/**
 * §10.5–§10.7 through the real UI and a real engine (`docs/SPEC.md` §6, §10.5, §10.6, §10.7, §20).
 *
 * A fixture Greenhouse captcha parks the card in `needs_you(captcha)`. The person opens Needs you, takes the Live
 * view wheel, solves the challenge with a click that travels the real WebSocket into the real Camoufox page, hands
 * the wheel back, and the engine resumes, fills, claims quota, submits to the loopback board and records the
 * dossier. Every value is invented and the only submission target is the fixture board.
 */
test.skip(
  !browserBuildReady,
  "the pinned Camoufox build is not installed (run `camoufox fetch official/159.0-beta.43`)",
);

test.setTimeout(360_000);

const SCREENSHOT_DIR = join(
  import.meta.dirname,
  "..",
  "..",
  "test-results",
  "screenshots",
);

const CAPTCHA_POSTING = "7006005010";

const SeedReceiptSchema = z.object({
  applicationId: z.string().min(1),
  dbPath: z.string().min(1),
  directory: z.string().min(1),
  key: z.string().min(1),
});

function bunBinary(): string {
  const real = join(
    process.env["HOME"] ?? "/home/ubuntu",
    ".bun",
    "bin",
    "bun",
  );

  return existsSync(real) ? real : "bun";
}

/**
 * Seeds the database in a Bun child, because the Playwright runner cannot open `bun:sqlite`.
 * @param boardUrl The fixture board origin.
 * @returns The database path, key and seeded ids.
 */
function seedDatabase(boardUrl: string): z.infer<typeof SeedReceiptSchema> {
  const child = spawnSync(
    bunBinary(),
    [
      join(import.meta.dirname, "m2-recovery-seed-cli.ts"),
      "seed",
      "--board-url",
      boardUrl,
      "--posting",
      CAPTCHA_POSTING,
      "--token",
      RECOVERY_ENGINE_TOKEN,
    ],
    { encoding: "utf8" },
  );

  if (child.status !== 0) {
    throw new Error(`the seed script failed: ${child.stderr}`);
  }

  return SeedReceiptSchema.parse(JSON.parse(child.stdout.trim()));
}

const DetailSummarySchema = z.object({
  needsYouReason: z.string().nullable(),
  state: z.string(),
});

interface Fixture {
  board: GreenhouseFixtureBoard;
  directory: string;
  engine: RecoveryEngine;
  applicationId: string;
  quota: Awaited<ReturnType<typeof startQuotaStandIn>>;
}

let fixture: Fixture | undefined;

test.beforeAll(async () => {
  const board = await startGreenhouseFixtureBoard();

  const quota = await startQuotaStandIn();
  const receipt = seedDatabase(board.url);

  const engine = await startRecoveryEngine({
    dbPath: receipt.dbPath,
    key: new Uint8Array(Buffer.from(receipt.key, "base64")),
    serverOrigin: quota.url,
  });

  fixture = {
    applicationId: receipt.applicationId,
    board,
    directory: receipt.directory,
    engine,
    quota,
  };
  mkdirSync(SCREENSHOT_DIR, { recursive: true });
});

test.afterAll(async () => {
  if (fixture !== undefined) {
    await fixture.engine.stop();
    await fixture.quota.close();
    await fixture.board.close();
    rmSync(fixture.directory, { force: true, recursive: true });
  }
});

function running(): Fixture {
  if (fixture === undefined) {
    throw new Error("the fixture engine is not running");
  }

  return fixture;
}

/**
 * Reads the application the way the UI's API does.
 * @param active The fixture.
 * @returns The fields this spec asserts on.
 */
async function detail(
  active: Fixture,
): Promise<z.infer<typeof DetailSummarySchema>> {
  const response = await fetch(
    `${active.engine.url}/api/v1/applications/${active.applicationId}`,
    { headers: { authorization: `Bearer ${active.engine.token}` } },
  );

  return DetailSummarySchema.parse(await response.json());
}

async function setTheme(page: Page, theme: "light" | "dark"): Promise<void> {
  await page.addInitScript((value: string) => {
    globalThis.localStorage.setItem("overture.theme", value);
  }, theme);
}

async function signInToEngine(
  page: Page,
  engine: RecoveryEngine,
): Promise<void> {
  await page.addInitScript(
    (config: { token: string; url: string }) => {
      Object.defineProperty(globalThis, "overture", {
        configurable: true,
        value: {
          engineBaseUrl: config.url,
          engineToken: config.token,
          serverOrigin: "http://127.0.0.1:8787",
        },
      });
    },
    { token: engine.token, url: engine.url },
  );
}

const SHOTS = [
  { height: 844, name: "390", theme: "light" as const, width: 390 },
  { height: 844, name: "390", theme: "dark" as const, width: 390 },
  { height: 900, name: "1280", theme: "light" as const, width: 1280 },
  { height: 900, name: "1280", theme: "dark" as const, width: 1280 },
];

/**
 * Captures the current screen at both widths and themes, one shot at a time.
 * @param page The page under test.
 * @param name The screenshot prefix.
 * @param options Whether the screen should show the Live frame or the dossier.
 * @param index Which shot comes next.
 * @returns Nothing; the shots are written to disk.
 */
/**
 * Captures one screen at both widths and themes, one shot at a time.
 * @param page The page under test.
 * @param url The route to open (the Live view, or the Tracker sheet).
 * @param name The screenshot prefix.
 * @param expectTheFrame Whether the screen should show the live frame or the submitted application.
 * @param index Which shot comes next.
 * @returns Nothing; the shots are written to disk.
 */
async function captureBothSizes(
  page: Page,
  url: string,
  name: string,
  expectTheFrame: boolean,
  index = 0,
): Promise<void> {
  const shot = SHOTS[index];

  if (shot === undefined) {
    return;
  }

  await page.setViewportSize({ height: shot.height, width: shot.width });
  await setTheme(page, shot.theme);
  await page.goto(url);

  if (expectTheFrame) {
    await expect(page.getByTestId("live-frame")).toBeVisible({
      timeout: 120_000,
    });
  } else {
    const sheet = page.getByRole("dialog", { name: "Application detail" });

    await expect(
      sheet.getByRole("heading", { name: "Data Analyst" }),
    ).toBeVisible({ timeout: 60_000 });
    await expect(sheet.getByText("Sent", { exact: true })).toBeVisible();
  }

  await page.screenshot({
    fullPage: true,
    path: join(SCREENSHOT_DIR, `${name}-${shot.name}-${shot.theme}.png`),
  });

  await captureBothSizes(page, url, name, expectTheFrame, index + 1);
}

test("a fixture captcha is solved through Live view and the engine finishes the application", async ({
  page,
}) => {
  const active = running();

  await expect
    .poll(async () => (await detail(active)).state, {
      intervals: [250, 500, 1000],
      timeout: 120_000,
    })
    .toBe("needs_you");

  expect((await detail(active)).needsYouReason).toBe("captcha");

  await setTheme(page, "light");
  await mockShellGate(page);
  await signInToEngine(page, active.engine);

  const liveUrl = `/live?applicationId=${encodeURIComponent(active.applicationId)}`;

  await page.goto(liveUrl);

  // The engine already started the screencast; the panel must show the latest frame, not a blank card.
  await expect(page.getByTestId("live-frame")).toBeVisible({
    timeout: 120_000,
  });

  await captureBothSizes(page, liveUrl, "live-captcha", true);

  await expect(page.getByRole("button", { name: "Take over" })).toBeVisible();
  await page.getByRole("button", { name: "Take over" }).click();
  await expect(page.getByRole("button", { name: "Hand back" })).toBeVisible();

  // The click travels UI → WebSocket → real Camoufox page. The fixture challenge removes itself when clicked.
  await page.getByTestId("live-frame").click();
  await page.getByRole("button", { name: "Hand back" }).click();

  // Wake the scheduler the way onboarding's Start does, so the spec does not wait a full minute.
  const started = await fetch(`${active.engine.url}/api/v1/onboarding/start`, {
    headers: { authorization: `Bearer ${active.engine.token}` },
    method: "POST",
  });

  expect(started.ok).toBe(true);

  await expect
    .poll(async () => (await detail(active)).state, {
      intervals: [500, 1000, 2000],
      timeout: 180_000,
    })
    .toBe("confirmed");

  // §2 rule 8 and §10.5: the only form post went to the loopback fixture, exactly once, after the person solved it.
  expect(active.board.state.submissions).toBe(1);
  expect(active.quota.claims).toHaveLength(1);
  expect(active.quota.claims[0]?.applicationId).toBe(active.applicationId);
  expect(active.quota.claims[0]?.token).toBe(RECOVERY_ENGINE_TOKEN);
  expect(active.quota.releases).toHaveLength(0);

  // The Tracker sheet shows what the engine recorded: the card is Sent, and its Answers tab holds the submitted
  // answers the fixture form asked for.
  const sheetUrl = `/tracker?application=${encodeURIComponent(active.applicationId)}`;
  await page.goto(sheetUrl);

  const sheet = page.getByRole("dialog", { name: "Application detail" });
  await expect(
    sheet.getByRole("heading", { name: "Data Analyst" }),
  ).toBeVisible({
    timeout: 60_000,
  });
  await expect(sheet.getByText("Sent", { exact: true })).toBeVisible();
  await sheet.getByRole("tab", { name: "Answers" }).click();
  await expect(sheet.getByText("First Name")).toBeVisible();
  await expect(sheet.getByText("Jane", { exact: true })).toBeVisible();

  await captureBothSizes(page, sheetUrl, "confirmed", false);
});
